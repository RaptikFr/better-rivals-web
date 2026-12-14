import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { utilisateurDepuisAuthHeader } from '@/lib/auth-token';
import { rateLimit } from '@/lib/rate-limit';
import { traceValide, nbSecteurs, secteursDepuisTrace } from '@/lib/lap-validation';
import { analyserPilotage, analyseThermique } from '@/lib/coachPilotage';
import { getCarteCircuit } from '@/lib/trackGeometry';
import { detecterVirages } from '@/lib/circuitGeometry';
import { analyserVirages, viragesDuTour, type RapportVirages } from '@/lib/coachVirages';
import { erreurServeur } from '@/lib/api-error';
import { invaliderClassements } from '@/lib/cacheTags';

export const dynamic = 'force-dynamic';

// GET /api/coach — COACH DE PILOTAGE (rapport post-tour). Authentifié par le token
// de session du joueur (Bearer = access_token, comme /api/traces côté relais). À
// partir de SON meilleur tour tracé sur la config exacte + des meilleurs secteurs
// de la config (best_sectors), renvoie un rapport par secteur : où il perd du
// temps, freinage, roue libre, réaccélération… Aucune donnée de réglage ici (ça,
// c'est la Phase 2, copilote de réglage) ; on ne parle que de CONDUITE. Tout passe
// par le service role car lap_traces est fermé à anon/authenticated. 204 si le
// joueur n'a pas encore de tour tracé sur cette config.
export async function GET(request: NextRequest) {
  try {
    const limited = await rateLimit(request, 'coach', 60, 60_000);
    if (limited) return limited;

    const authHeader = request.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Token manquant.' }, { status: 401 });
    }
    const user = await utilisateurDepuisAuthHeader(authHeader);
    if (!user) {
      return NextResponse.json({ error: 'Token invalide ou expiré.' }, { status: 401 });
    }

    const params     = request.nextUrl.searchParams;
    const trackId    = parseInt(params.get('track_id')    ?? '', 10);
    const carOrdinal = parseInt(params.get('car_ordinal') ?? '', 10);
    const carClass   = params.get('car_class')  ?? '';
    const drivetrain = params.get('drivetrain') ?? '';
    if (!Number.isFinite(trackId) || !Number.isFinite(carOrdinal) || !carClass || !drivetrain) {
      return NextResponse.json({ error: 'Paramètres de config incomplets.' }, { status: 400 });
    }

    const { data: player } = await supabaseAdmin
      .from('players').select('id').eq('user_id', user.id).single();
    if (!player) return NextResponse.json({ error: 'Profil joueur introuvable.' }, { status: 404 });

    // Le meilleur tour DU JOUEUR sur la config exacte qui possède une trace
    // (jointure interne sur lap_traces — même logique que GET /api/traces).
    const { data: lap } = await supabaseAdmin
      .from('lap_times')
      .select('id, time_ms, track_id, sectors_ms, lap_traces!inner(samples)')
      .eq('player_id',   player.id)
      .eq('track_id',    trackId)
      .eq('car_ordinal', carOrdinal)
      .eq('car_class',   carClass)
      .eq('drivetrain',  drivetrain)
      .order('time_ms', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (!lap) return new NextResponse(null, { status: 204 }); // pas de tour tracé sur cette config

    const traceRow = Array.isArray(lap.lap_traces) ? lap.lap_traces[0] : lap.lap_traces;
    const trace = traceValide(traceRow?.samples);
    if (!trace) return new NextResponse(null, { status: 204 });

    // Tes temps de secteur : ceux déjà calculés depuis la trace (POST /api/traces),
    // sinon on les reconstruit à la volée (longueur du circuit → N secteurs égaux).
    let sectorsMs = lap.sectors_ms ?? null;
    if (!sectorsMs || sectorsMs.length < 2) {
      const { data: track } = await supabaseAdmin
        .from('tracks').select('length_km').eq('id', lap.track_id).maybeSingle();
      sectorsMs = secteursDepuisTrace(trace, nbSecteurs(track?.length_km), lap.time_ms);
    }
    if (!sectorsMs || sectorsMs.length < 2) return new NextResponse(null, { status: 204 });
    const N = sectorsMs.length;

    // Meilleurs secteurs de la config (tour optimal) → référence par index.
    const { data: best } = await supabaseAdmin
      .from('best_sectors')
      .select('sector_index, best_ms, player_id')
      .eq('track_id',    trackId)
      .eq('car_ordinal', carOrdinal)
      .eq('car_class',   carClass)
      .eq('drivetrain',  drivetrain);

    // `sector_index` commence à 1 (cf. la RPC enregistrer_meilleurs_secteurs) et
    // la table est PAR JOUEUR : on prend le MIN entre joueurs pour chaque index.
    const bestMs: (number | null)[] = Array.from({ length: N }, () => null);
    const heldByYou: boolean[] = Array.from({ length: N }, () => false);
    for (const row of best ?? []) {
      const i = row.sector_index - 1;
      if (i >= 0 && i < N && (bestMs[i] === null || row.best_ms < bestMs[i]!)) {
        bestMs[i] = row.best_ms;
        heldByYou[i] = row.player_id === player.id;
      }
    }

    const report = analyserPilotage(trace, sectorsMs, bestMs);
    const thermal = analyseThermique(trace);  // équilibre thermique (relais ≥ 2.1)
    const virages = await coachVirages(trackId, carOrdinal, carClass, drivetrain, player.id, trace);
    return NextResponse.json({ time_ms: lap.time_ms, sectorsMs, heldByYou, report, thermal, virages }, { status: 200 });
  } catch {
    return NextResponse.json({ error: 'Erreur interne du serveur.' }, { status: 500 });
  }
}

const PAGE = 1000;  // taille de page PostgREST (max-rows par défaut)
const LOT  = 100;   // ids par requête .in() (URL raisonnable)

// DELETE /api/coach — REMISE À ZÉRO DU COACH : le joueur repart d'une page
// vierge. Supprime SES traces de tours (lap_traces), SES meilleurs secteurs
// (best_sectors, donc sa part du tour optimal) et SES défis coach. Les chronos
// (lap_times, sectors_ms et vmax compris) et les classements ne bougent pas.
// Conséquence assumée : plus de replay ni de delta live sur ses tours jusqu'au
// prochain record tracé. Bearer session ; tout est borné à player_id.
// Avec ?track_id&car_ordinal&car_class&drivetrain : uniquement cette config.
export async function DELETE(request: NextRequest) {
  try {
    const limited = await rateLimit(request, 'coach-delete', 5, 60_000);
    if (limited) return limited;

    const authHeader = request.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Token manquant.' }, { status: 401 });
    }
    const user = await utilisateurDepuisAuthHeader(authHeader);
    if (!user) {
      return NextResponse.json({ error: 'Token invalide ou expiré.' }, { status: 401 });
    }
    const { data: player } = await supabaseAdmin
      .from('players').select('id').eq('user_id', user.id).single();
    if (!player) return NextResponse.json({ error: 'Profil joueur introuvable.' }, { status: 404 });

    const config = configDesParams(request.nextUrl.searchParams);
    if (config === 'invalide') {
      return NextResponse.json({ error: 'Paramètres de config incomplets.' }, { status: 400 });
    }
    // Restreint une requête à la config demandée (aucune restriction sans config).
    const surConfig = <Q extends { eq: (col: string, val: string | number) => Q }>(q: Q): Q =>
      config
        ? q.eq('track_id', config.trackId).eq('car_ordinal', config.carOrdinal)
            .eq('car_class', config.carClass).eq('drivetrain', config.drivetrain)
        : q;

    // 1) Traces : lap_traces n'a pas de player_id → on passe par les ids de
    //    SES lap_times (paginés), supprimés par lots.
    const lapIds: string[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await surConfig(supabaseAdmin
        .from('lap_times').select('id')
        .eq('player_id', player.id))
        .order('id')
        .range(from, from + PAGE - 1);
      if (error) return erreurServeur(error, 'coach.DELETE.laps');
      lapIds.push(...(data ?? []).map(r => r.id as string));
      if (!data || data.length < PAGE) break;
    }
    for (let i = 0; i < lapIds.length; i += LOT) {
      const { error } = await supabaseAdmin
        .from('lap_traces').delete().in('lap_time_id', lapIds.slice(i, i + LOT));
      if (error) return erreurServeur(error, 'coach.DELETE.traces');
    }

    // 2) Meilleurs secteurs et 3) défis coach du joueur.
    const [bs, defis] = await Promise.all([
      surConfig(supabaseAdmin.from('best_sectors').delete().eq('player_id', player.id)),
      surConfig(supabaseAdmin.from('coach_defis').delete().eq('player_id', player.id)),
    ]);
    if (bs.error)    return erreurServeur(bs.error, 'coach.DELETE.best_sectors');
    if (defis.error) return erreurServeur(defis.error, 'coach.DELETE.defis');

    // Le tour optimal et les secteurs disputés des pages circuit lisent best_sectors.
    invaliderClassements();
    return NextResponse.json({ success: true }, { status: 200 });
  } catch {
    return NextResponse.json({ error: 'Erreur interne du serveur.' }, { status: 500 });
  }
}

/** Config visée par un DELETE : null = toutes, 'invalide' = paramètres partiels. */
function configDesParams(params: URLSearchParams):
  { trackId: number; carOrdinal: number; carClass: string; drivetrain: string } | null | 'invalide' {
  const cles = ['track_id', 'car_ordinal', 'car_class', 'drivetrain'];
  if (cles.every(k => !params.has(k))) return null;
  const trackId    = parseInt(params.get('track_id')    ?? '', 10);
  const carOrdinal = parseInt(params.get('car_ordinal') ?? '', 10);
  const carClass   = params.get('car_class')  ?? '';
  const drivetrain = params.get('drivetrain') ?? '';
  if (!Number.isFinite(trackId) || !Number.isFinite(carOrdinal) || !carClass || !drivetrain) return 'invalide';
  return { trackId, carOrdinal, carClass, drivetrain };
}

/**
 * Vue « par virage » : virages détectés sur le tracé, comparés au tour le plus
 * rapide d'un AUTRE pilote sur la config exacte (le record, s'il est tracé).
 * null si le tracé de l'épreuve n'a pas encore été capturé. Best-effort : une
 * erreur ici ne casse jamais le rapport par secteur.
 */
async function coachVirages(
  trackId: number, carOrdinal: number, carClass: string, drivetrain: string,
  playerId: string, trace: NonNullable<ReturnType<typeof traceValide>>,
): Promise<{ reference: { pseudo: string | null; time_ms: number } | null; rapport: RapportVirages; longueurM: number } | null> {
  try {
    const carte = await getCarteCircuit(trackId);
    if (!carte) return null;
    const virages = viragesDuTour(detecterVirages(carte), carte.longueurM);
    if (virages.length === 0) return null;

    const { data: refLap } = await supabaseAdmin
      .from('lap_times')
      .select('time_ms, players ( pseudo ), lap_traces!inner(samples)')
      .eq('track_id',    trackId)
      .eq('car_ordinal', carOrdinal)
      .eq('car_class',   carClass)
      .eq('drivetrain',  drivetrain)
      .neq('player_id',  playerId)
      .order('time_ms', { ascending: true })
      .limit(1)
      .maybeSingle();
    const refRow = refLap ? (Array.isArray(refLap.lap_traces) ? refLap.lap_traces[0] : refLap.lap_traces) : null;
    const refTrace = traceValide(refRow?.samples);
    const reference = refLap && refTrace
      ? { pseudo: (Array.isArray(refLap.players) ? refLap.players[0] : refLap.players)?.pseudo ?? null, time_ms: refLap.time_ms }
      : null;

    return { reference, rapport: analyserVirages(trace, refTrace, virages, carte.longueurM), longueurM: carte.longueurM };
  } catch {
    return null;
  }
}
