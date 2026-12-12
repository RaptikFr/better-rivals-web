/**
 * Records mondiaux du jeu (table `world_records`, relevés à l'écran « Changer
 * de rival ») affichés au public : le meilleur temps de la classe sur
 * l'épreuve, toutes voitures confondues. Sert de repère (« écart au top
 * mondial ») sur la page circuit et dans l'overlay du relais (via GET /api/times).
 */

import { supabaseAdmin } from './supabase-admin';
import { CLASSES_RIVAUX, type ClasseRival } from './recordsMondiaux';

export type RecordsJeu = Partial<Record<ClasseRival, { time_ms: number; updated_at: string | null }>>;

export function estClasseRival(k: string): k is ClasseRival {
  return (CLASSES_RIVAUX as readonly string[]).includes(k);
}

/** Records du jeu d'une épreuve, par classe (vide si aucun ou en cas d'erreur). */
export async function getRecordsJeu(trackId: number): Promise<RecordsJeu> {
  const { data, error } = await supabaseAdmin
    .from('world_records')
    .select('car_class, time_ms, updated_at')
    .eq('track_id', trackId);
  if (error || !data) return {};
  const out: RecordsJeu = {};
  for (const r of data) if (estClasseRival(r.car_class)) out[r.car_class] = { time_ms: r.time_ms, updated_at: r.updated_at };
  return out;
}

/** Écart d'un temps au record du jeu, signé (« +1,234 s » ; « −0,120 s » si plus rapide). */
export function formatEcartRecordJeu(tempsMs: number, recordMs: number): string {
  const d = tempsMs - recordMs;
  const signe = d > 0 ? '+' : d < 0 ? '−' : '±';
  return `${signe}${(Math.abs(d) / 1000).toFixed(3).replace('.', ',')} s`;
}
