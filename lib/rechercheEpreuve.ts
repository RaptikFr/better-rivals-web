/** Recherche d'épreuve par saisie : accents, casse, apostrophes et tirets ignorés. */

export interface EpreuveChoix { id: number; name: string; type: string; is_official: boolean }

export function normaliserRecherche(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’'`\-]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Tous les mots de la recherche doivent apparaître dans le nom ou le type. */
export function filtrerEpreuves<T extends EpreuveChoix>(epreuves: T[], recherche: string): T[] {
  const mots = normaliserRecherche(recherche).split(' ').filter(Boolean);
  if (mots.length === 0) return epreuves;
  return epreuves.filter((e) => {
    const cible = normaliserRecherche(`${e.name} ${e.type}`);
    return mots.every((m) => cible.includes(m));
  });
}
