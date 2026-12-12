import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { requireAdmin } from '@/lib/admin-auth';
import { erreurServeur } from '@/lib/api-error';
import { tempsDansBornes } from '@/lib/lap-validation';
import { CLASSES_RIVAUX, type ClasseRival } from '@/lib/recordsMondiaux';

export const dynamic = 'force-dynamic';

/** Records de référence actuels (toutes épreuves), pour la page admin. */
export async function GET(request: NextRequest) {
  const { error: authError } = await requireAdmin(request);
  if (authError) return authError;

  const { data, error } = await supabaseAdmin
    .from('world_records')
    .select('track_id, car_class, time_ms, updated_at')
    .range(0, 4999);
  if (error) return erreurServeur(error, 'admin/world-records.GET');
  return NextResponse.json({ records: data ?? [] });
}

interface RecordEntrant { track_id: number; car_class: ClasseRival; time_ms: number }

function estRecord(r: unknown): r is RecordEntrant {
  if (!r || typeof r !== 'object') return false;
  const o = r as Record<string, unknown>;
  return Number.isInteger(o.track_id)
    && typeof o.car_class === 'string' && (CLASSES_RIVAUX as readonly string[]).includes(o.car_class)
    && Number.isInteger(o.time_ms) && (o.time_ms as number) > 0;
}

/**
 * Enregistre des records relevés en jeu (upsert par épreuve × classe). Tout ou
 * rien : un record invalide (épreuve inconnue, temps hors bornes) refuse le lot.
 */
export async function POST(request: NextRequest) {
  const { error: authError } = await requireAdmin(request);
  if (authError) return authError;

  const body = await request.json().catch(() => null);
  const records: unknown = body?.records;
  if (!Array.isArray(records) || records.length === 0 || records.length > 1000 || !records.every(estRecord)) {
    return NextResponse.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const ids = [...new Set(records.map((r) => r.track_id))];
  const { data: tracks, error: tracksError } = await supabaseAdmin
    .from('tracks')
    .select('id, name, length_km, is_sprint, status')
    .in('id', ids);
  if (tracksError) return erreurServeur(tracksError, 'admin/world-records.tracks');

  const parId = new Map((tracks ?? []).map((t) => [t.id, t]));
  for (const r of records) {
    const t = parId.get(r.track_id);
    if (!t || t.status !== 'approved') {
      return NextResponse.json({ error: `Épreuve ${r.track_id} introuvable.` }, { status: 400 });
    }
    if (!tempsDansBornes(r.time_ms, Number(t.length_km), !!t.is_sprint)) {
      return NextResponse.json({ error: `Temps hors bornes pour ${t.name} (${r.car_class}).` }, { status: 400 });
    }
  }

  // Une seule ligne par épreuve × classe dans le lot (la dernière l'emporte).
  const uniques = new Map(records.map((r) => [`${r.track_id}-${r.car_class}`, r]));
  const maintenant = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('world_records')
    .upsert(
      [...uniques.values()].map((r) => ({ ...r, updated_at: maintenant })),
      { onConflict: 'track_id,car_class' },
    );
  if (error) return erreurServeur(error, 'admin/world-records.POST');
  return NextResponse.json({ success: true, count: uniques.size });
}
