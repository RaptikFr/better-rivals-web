// Vitesses d'un chrono : maximale (mesurée par le relais sur chaque paquet du
// tour record, colonne lap_times.vmax_kmh) et moyenne (longueur / temps,
// calculée à l'affichage). Logique pure, testée (vitesse.test.ts).

/** Plafond physique accepté pour une vitesse maximale (km/h). */
export const VMAX_PLAFOND_KMH = 600;

/** Vitesse moyenne (km/h) d'un chrono, ou null si la longueur est inconnue. */
export function vitesseMoyenneKmh(lengthKm: number | null | undefined, timeMs: number): number | null {
  if (!lengthKm || lengthKm <= 0 || !(timeMs > 0)) return null;
  return lengthKm / (timeMs / 3_600_000);
}

/**
 * Vitesse maximale envoyée par le relais, normalisée (arrondie au dixième), ou
 * null si absente ou invraisemblable. Jamais bloquant : une valeur rejetée fait
 * juste perdre la colonne, pas le chrono.
 *
 * Un pic plus faible que la moyenne du tour est impossible (5 % de marge pour
 * une longueur de circuit un peu approximative).
 */
export function vitesseMaxValide(
  vmax: unknown,
  lengthKm: number | null | undefined,
  timeMs: number,
): number | null {
  if (vmax === null || vmax === undefined || vmax === '') return null;
  const v = Number(vmax);
  if (!Number.isFinite(v) || v <= 0 || v > VMAX_PLAFOND_KMH) return null;
  const moy = vitesseMoyenneKmh(lengthKm, timeMs);
  if (moy !== null && v < moy * 0.95) return null;
  return Math.round(v * 10) / 10;
}

/** Pic du tableau de vitesses d'une trace (km/h), ou null s'il est vide. */
export function vmaxDepuisTrace(v: readonly number[]): number | null {
  let max = 0;
  for (const x of v) if (Number.isFinite(x) && x > max) max = x;
  return max > 0 && max <= VMAX_PLAFOND_KMH ? Math.round(max * 10) / 10 : null;
}

/** « 287 km/h » / « 172,4 km/h » — tiret si inconnue. */
export function formatVitesse(kmh: number | null | undefined, decimales = 0): string {
  if (kmh === null || kmh === undefined || !Number.isFinite(kmh)) return '—';
  return `${kmh.toLocaleString('fr-FR', { minimumFractionDigits: decimales, maximumFractionDigits: decimales })} km/h`;
}
