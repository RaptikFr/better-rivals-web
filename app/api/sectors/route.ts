import { NextRequest, NextResponse, after } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { utilisateurDepuisAuthHeader } from '@/lib/auth-token';
import { rateLimit } from '@/lib/rate-limit';
import { nbSecteurs, secteursValides, secteursPlausibles } from '@/lib/lap-validation';
import { enregistrerMeilleursSecteurs } from '@/lib/best-sectors';
import { formatTime } from '@/components/formatTime';
import { avecServerTiming } from '@/lib/serverTiming';

export const dynamic = 'force-dynamic';

// Fenêtre glissante des tours conservés pour la régularité (session_laps).
const RETENTION_JOURS = 90;

// POST /api/sectors — le relais (≥ v1.15) envoie les secteurs de CHAQUE tour
// complet (pas seulement les PB), pour que le « tour optimal » capte aussi le
// meilleur secteur d'un tour qui n'a pas battu le PB (raté à 0,1 s mais bon sur
// un secteur). On ne stocke pas le tour lui-même : on alimente juste l'agrégat
// best_sectors (meilleur temps par index, par config). 100 % bonus, best-effort.
export const POST = avecServerTiming(postSectors);

async function postSectors(request: NextRequest) {
  try {
    const limited = await rateLimit(request, 'sectors', 60, 60_000);
    if (limited) return limited;

    const authHeader = request.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Token manquant.' }, { status: 401 });
    }
    const user = await utilisateurDepuisAuthHeader(authHeader);
    if (!user) {
      return NextResponse.json({ error: 'Token invalide ou expiré.' }, { status: 401 });
    }

    const body = await request.json();
    const { track_id, car_ordinal, car_class, drivetrain, sectors, lap_time, lap_number } = body;

    const trackId    = parseInt(track_id, 10);
    const carOrdinal = parseInt(car_ordinal, 10);
    const lapTimeMs  = Math.round(Number(lap_time) * 1000);
    if (!Number.isInteger(trackId) || trackId <= 0 ||
        !Number.isInteger(carOrdinal) || carOrdinal <= 0 ||
        typeof car_class !== 'string' || !car_class ||
        typeof drivetrain !== 'string' || !drivetrain ||
        !Number.isFinite(lapTimeMs) || lapTimeMs <= 0) {
      return NextResponse.json({ error: 'Données de config incomplètes.' }, { status: 400 });
    }

    // Le nombre de secteurs doit correspondre à celui déduit de la longueur du
    // circuit (indices alignés entre tours d'une même config). Circuit et joueur
    // sont indépendants → lus en parallèle (appelé à CHAQUE tour par le relais).
    const [trackRes, playerRes] = await Promise.all([
      supabaseAdmin.from('tracks').select('length_km, name').eq('id', trackId).maybeSingle(),
      supabaseAdmin.from('players').select('id').eq('user_id', user.id).single(),
    ]);
    const track = trackRes.data;
    const n = nbSecteurs(track?.length_km);
    if (!Array.isArray(sectors) || sectors.length !== n) {
      return NextResponse.json({ error: 'Nombre de secteurs inattendu.' }, { status: 400 });
    }

    // secteursValides : durées positives + somme ≈ temps du tour → tableau en ms.
    // secteursPlausibles : aucun secteur plus rapide que la physique (rejette les
    // tours fantômes d'anciens relais — tour interrompu finalisé avec le temps du
    // tour précédent, dont la somme est valide mais les tranches impossibles).
    const secteursMs = secteursValides(sectors, lapTimeMs);
    if (!secteursMs || !secteursPlausibles(secteursMs, track?.length_km)) {
      return NextResponse.json({ error: 'Secteurs incohérents.' }, { status: 400 });
    }

    const player = playerRes.data;
    if (!player) return NextResponse.json({ error: 'Profil joueur introuvable.' }, { status: 404 });

    await enregistrerMeilleursSecteurs({
      trackId, carOrdinal, carClass: car_class, drivetrain,
      playerId: player.id, sectorsMs: secteursMs,
    });

    // Score de régularité : on garde aussi le temps du tour (léger, fenêtre
    // glissante de 90 jours) — différé après la réponse, jamais bloquant.
    // Numéro du tour (relais ≥ v3.4.1, optionnel) : le tour n°1 part de
    // l'arrêt en course circuit, la régularité l'écarte du calcul.
    const lapNumber = Number.isInteger(Number(lap_number)) && Number(lap_number) > 0
      ? Number(lap_number) : null;

    after(async () => {
      try {
        await supabaseAdmin.from('session_laps').insert({
          player_id: player.id, track_id: trackId, car_ordinal: carOrdinal,
          car_class, drivetrain, lap_ms: lapTimeMs, lap_number: lapNumber,
        });
        await supabaseAdmin.from('session_laps').delete()
          .eq('player_id', player.id)
          .lt('created_at', new Date(Date.now() - RETENTION_JOURS * 86_400_000).toISOString());
      } catch { /* bonus : un échec n'affecte ni best_sectors ni le relais */ }

      // Défis coach : un secteur de CE tour passe-t-il sous la cible d'un défi
      // actif de la config ? (sector_index 1-based en base, comme best_sectors.)
      try {
        const { data: defis } = await supabaseAdmin
          .from('coach_defis')
          .select('id, sector_index, target_ms')
          .eq('player_id',   player.id)
          .eq('track_id',    trackId)
          .eq('car_ordinal', carOrdinal)
          .eq('car_class',   car_class)
          .eq('drivetrain',  drivetrain)
          .is('achieved_at', null);
        for (const d of defis ?? []) {
          const ms = secteursMs[d.sector_index - 1];
          if (ms === undefined || ms > d.target_ms) continue;
          // Garde .is('achieved_at', null) : deux tours quasi simultanés ne
          // valident (et ne notifient) qu'une seule fois.
          const { data: valide } = await supabaseAdmin
            .from('coach_defis')
            .update({ achieved_ms: ms, achieved_at: new Date().toISOString() })
            .eq('id', d.id)
            .is('achieved_at', null)
            .select('id')
            .maybeSingle();
          if (!valide) continue;
          await supabaseAdmin.from('notifications').insert([{
            player_id: player.id,
            message:   `🎯 Défi coach réussi ! Secteur ${d.sector_index} en ${formatTime(ms)} sur ${track?.name ?? 'ce circuit'} (objectif : passer sous ${formatTime(d.target_ms)}).`,
            type:      'defi',
            link:      '/profil',
            read:      false,
          }]);
        }
      } catch { /* best-effort : jamais bloquant pour le relais */ }
    });

    return NextResponse.json({ success: true }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Erreur interne du serveur.' }, { status: 500 });
  }
}
