import { normaliserRecherche } from './rechercheEpreuve';

// Choix de la config affichée par la carte du circuit (sélecteur en haut à
// droite) — logique pure, testée.

export interface ConfigChoix {
  key:        string;
  carClass:   string;
  drivetrain: string;
  carLabel:   string;
}

/** Libellé affiché dans le sélecteur : « 2021 Porsche 911 · S1/AWD ». */
export const libelleConfig = (c: ConfigChoix) => `${c.carLabel} · ${c.carClass}/${c.drivetrain}`;

/**
 * Config affichée : le choix fait dans la carte s'il est encore disponible,
 * sinon la voiture choisie dans les filtres de la page (une config où j'ai des
 * secteurs de préférence), sinon une config où j'ai des secteurs, sinon la
 * première.
 */
export function configParDefaut<C extends ConfigChoix>(
  dispo: C[],
  opts: { choix: string | null; voiture: string | null; mienne: (c: C) => boolean },
): C | null {
  if (opts.choix) {
    const choisie = dispo.find(c => c.key === opts.choix);
    if (choisie) return choisie;
  }
  const candidates = opts.voiture ? dispo.filter(c => c.carLabel === opts.voiture) : [];
  const pool = candidates.length > 0 ? candidates : dispo;
  return pool.find(opts.mienne) ?? pool[0] ?? null;
}

/** Filtre de recherche : chaque mot tapé (sans accents ni casse) doit
 *  apparaître dans « voiture classe transmission ». */
export function filtrerConfigs<C extends ConfigChoix>(configs: C[], recherche: string): C[] {
  const mots = normaliserRecherche(recherche).split(' ').filter(Boolean);
  if (mots.length === 0) return configs;
  return configs.filter(c => {
    const texte = normaliserRecherche(`${c.carLabel} ${c.carClass} ${c.drivetrain}`);
    return mots.every(m => texte.includes(m));
  });
}
