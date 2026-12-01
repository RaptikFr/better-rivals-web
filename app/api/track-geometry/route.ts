import { NextRequest, NextResponse } from 'next/server';
import { revalidateTag, unstable_cache } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { utilisateurDepuisAuthHeader } from '@/lib/auth-token';
import { rateLimit } from '@/lib/rate-limit';
import type { Json } from '@/types/database.types';
import { avecServerTiming } from '@/lib/serverTiming';

export const dynamic = 'force-dynamic';

// ============================================================
// /api/track-geometry — tracé (géométrie x/z) d'un circuit  [relais ≥ v3.1.0]
// ============================================================
// Forza n'expose aucun checkpoint : pour découper/visualiser les secteurs sur une
// carte, le relais échantillonne la position monde (PositionX/Z) le long d'un tour
// et l'envoie ICI. UN seul tracé par circuit (track_id = clé primaire) → dédup :
// le premier tour propre gagne, les envois suivants sont ignorés. Best-effort.

const MIN_POINTS = 20;
const MAX_POINTS = 5000;

// Vérifie l'authentification Bearer et renvoie l'utilisateur, ou une réponse d'erreur.
async function authUser(request: NextRequest) {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return { error: NextResponse.json({ error: 'Token manquant.' }, { status: 401 }) };
  }
  const user = await utilisateurDepuisAuthHeader(authHeader);
  if (!user) {
    return { error: NextResponse.json({ error: 'Token invalide ou expiré.' }, { status: 401 }) };
  }
  return { user };
}

/** Nombre de points d'une signature de tracé (matching auto-détection). */
const SIGNATURE_POINTS = 50;

/** Sous-échantillonne un tableau à `n` points répartis uniformément (premier et
 *  dernier inclus), valeurs arrondies au décimètre pour alléger la réponse. */
function signature(valeurs: number[], n: number): number[] {
  if (valeurs.length <= n) return valeurs.map(v => Math.round(v * 10) / 10);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    out[i] = Math.round(valeurs[Math.round((i * (valeurs.length - 1)) / (n - 1))] * 10) / 10;
  }
  return out;
}

// Signatures de tous les tracés : identiques pour tous les joueurs et ne
// changent qu'à l'arrivée d'un NOUVEAU tracé (POST ci-dessous, qui invalide le
// tag). Mises en cache côté serveur pour ne plus relire les points complets
// (jusqu'à 5000 par circuit) à chaque ouverture de l'écran de sélection du relais.
// L'authentification Bearer reste vérifiée à chaque appel, seul le calcul est caché.
const TAG_SIGNATURES = 'track-signatures';

async function calculerSignatures() {
  const { data } = await supabaseAdmin
    .from('track_geometries')
    .select('track_id, points')
    .order('track_id');
  return (data ?? []).flatMap(row => {
    const p = row.points as { x?: unknown; z?: unknown } | null;
    if (!p || !Array.isArray(p.x) || !Array.isArray(p.z)) return [];
    return [{
      track_id: row.track_id,
      x: signature(p.x as number[], SIGNATURE_POINTS),
      z: signature(p.z as number[], SIGNATURE_POINTS),
    }];
  });
}

const getSignatures = unstable_cache(calculerSignatures, ['track-signatures'], {
  revalidate: 3600,
  tags: [TAG_SIGNATURES],
});

// GET /api/track-geometry?track_id=X — le relais demande si le tracé existe déjà
// (déduplication). Renvoie { exists: boolean }.
// GET /api/track-geometry?all=1 — signatures compactes (~50 points x/z par
// circuit) de TOUS les tracés connus, pour l'auto-détection du circuit dans le
// relais (matcher ~20 s de positions contre chaque polyline).
export const GET = avecServerTiming(getGeometry);

async function getGeometry(request: NextRequest) {
  try {
    const limited = await rateLimit(request, 'track-geometry-get', 60, 60_000);
    if (limited) return limited;

    const auth = await authUser(request);
    if (auth.error) return auth.error;

    if (request.nextUrl.searchParams.get('all') === '1') {
      const tracks = await getSignatures();
      return NextResponse.json({ tracks }, { status: 200 });
    }

    const trackId = parseInt(request.nextUrl.searchParams.get('track_id') ?? '', 10);
    if (!Number.isInteger(trackId) || trackId <= 0) {
      return NextResponse.json({ error: 'track_id invalide.' }, { status: 400 });
    }

    const { data } = await supabaseAdmin
      .from('track_geometries')
      .select('track_id')
      .eq('track_id', trackId)
      .maybeSingle();

    return NextResponse.json({ exists: !!data }, { status: 200 });
  } catch {
    return NextResponse.json({ error: 'Erreur interne du serveur.' }, { status: 500 });
  }
}

// POST /api/track-geometry — le relais envoie le tracé d'un tour complet. Stocké
// une seule fois par circuit (dédup par track_id ; les envois suivants → skipped).
export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit(request, 'track-geometry', 20, 60_000);
    if (limited) return limited;

    const auth = await authUser(request);
    if (auth.error) return auth.error;
    const user = auth.user;

    const body = await request.json();
    const { track_id, sample_dist_m, lap_time, points, car_ordinal, car_class } = body;

    const trackId = parseInt(track_id, 10);
    if (!Number.isInteger(trackId) || trackId <= 0) {
      return NextResponse.json({ error: 'track_id invalide.' }, { status: 400 });
    }

    // Un circuit communautaire pas encore approuvé ne doit pas figer sa
    // géométrie avant validation (le premier tracé envoyé gagne définitivement).
    const { data: track } = await supabaseAdmin
      .from('tracks').select('status').eq('id', trackId).maybeSingle();
    if (!track || track.status !== 'approved') {
      return NextResponse.json({ error: 'Circuit inconnu ou non approuvé.' }, { status: 403 });
    }

    // Validation du tracé : trois tableaux (x, z, d) de MÊME longueur, faits de
    // nombres finis, en quantité plausible.
    const xs = points?.x, zs = points?.z, ds = points?.d;
    if (!Array.isArray(xs) || !Array.isArray(zs) || !Array.isArray(ds)) {
      return NextResponse.json({ error: 'points.x/z/d manquants.' }, { status: 400 });
    }
    const n = xs.length;
    if (n < MIN_POINTS || n > MAX_POINTS || zs.length !== n || ds.length !== n) {
      return NextResponse.json({ error: 'Tracé incohérent (longueurs).' }, { status: 400 });
    }
    const finite = (a: unknown[]) => a.every((v) => typeof v === 'number' && Number.isFinite(v));
    if (!finite(xs) || !finite(zs) || !finite(ds)) {
      return NextResponse.json({ error: 'Tracé incohérent (valeurs).' }, { status: 400 });
    }

    // Déduplication : si le circuit a déjà un tracé, on ne le remplace pas.
    const { data: existing } = await supabaseAdmin
      .from('track_geometries')
      .select('track_id')
      .eq('track_id', trackId)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ success: true, skipped: true }, { status: 200 });
    }

    // Bornes pré-calculées (min/max) pour normaliser le tracé dans un viewBox SVG.
    const bounds = {
      minX: (xs as number[]).reduce((m, v) => Math.min(m, v), Infinity),
      maxX: (xs as number[]).reduce((m, v) => Math.max(m, v), -Infinity),
      minZ: (zs as number[]).reduce((m, v) => Math.min(m, v), Infinity),
      maxZ: (zs as number[]).reduce((m, v) => Math.max(m, v), -Infinity),
    };

    const { data: player } = await supabaseAdmin
      .from('players').select('id').eq('user_id', user.id).single();

    const lapTimeMs  = Number.isFinite(Number(lap_time)) ? Math.round(Number(lap_time) * 1000) : null;
    const sampleDist = Number.isInteger(sample_dist_m) && sample_dist_m > 0 ? sample_dist_m : 5;
    const carOrdinal = Number.isInteger(parseInt(car_ordinal, 10)) ? parseInt(car_ordinal, 10) : null;

    const { error } = await supabaseAdmin.from('track_geometries').insert({
      track_id:         trackId,
      points:           { x: xs, z: zs, d: ds } as unknown as Json,
      point_count:      n,
      sample_dist_m:    sampleDist,
      lap_time_ms:      lapTimeMs,
      bounds:           bounds as unknown as Json,
      car_ordinal:      carOrdinal,
      car_class:        typeof car_class === 'string' ? car_class.slice(0, 16) : null,
      source_player_id: player?.id ?? null,
    });

    // Conflit de clé (deux relais en même temps sur un circuit neuf) → déjà là = ok.
    if (error) {
      return NextResponse.json({ success: true, skipped: true }, { status: 200 });
    }

    // Nouveau tracé → les signatures d'auto-détection doivent l'inclure.
    try { revalidateTag(TAG_SIGNATURES, { expire: 0 }); } catch { /* bonus */ }
    return NextResponse.json({ success: true }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Erreur interne du serveur.' }, { status: 500 });
  }
}
