// Invalidation des caches serveur quand un chrono change (POST /api/times).
// Sans ça, un nouveau temps n'apparaissait qu'après expiration des caches
// (jusqu'à 5 min). Tous les `unstable_cache` qui dépendent des lap_times portent
// le tag TAG_CHRONOS ; les pages ISR (revalidate = 300) sont invalidées par
// chemin, puisque leur rendu (secteurs disputés, progression…) n'est pas
// entièrement couvert par des données taggées.
//
// Next 16 : `revalidateTag(tag)` à un seul argument est déprécié. `{ expire: 0 }`
// expire immédiatement (prochaine visite = recalcul) — voulu ici : le joueur qui
// vient de rouler doit voir son temps au premier rechargement. Trafic faible →
// pas de risque de tempête de recalculs. À appeler dans le corps du handler
// (pas dans `after()`), après l'écriture en base.

import { revalidatePath, revalidateTag } from 'next/cache';

export const TAG_CHRONOS = 'chronos';

export function invaliderClassements(): void {
  try {
    revalidateTag(TAG_CHRONOS, { expire: 0 });
    revalidatePath('/circuits/[slug]', 'page');
    revalidatePath('/voitures/[slug]', 'page');
    revalidatePath('/circuits');
  } catch {
    // Invalidation = confort d'affichage : ne doit jamais faire échouer le chrono.
  }
}
