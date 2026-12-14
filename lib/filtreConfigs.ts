/**
 * Filtres en cascade d'une liste de configs (circuit > classe > transmission >
 * voiture), pour les onglets Coach et Copilote du profil. Chaque niveau ne
 * propose que les valeurs présentes dans les configs qui passent les niveaux
 * au-dessus ; une valeur devenue impossible retombe à « tous ».
 */
import { normaliserRecherche } from './rechercheEpreuve';

export interface ConfigFiltrable {
  trackId:    number;
  trackName:  string;
  carOrdinal: number;
  carLabel:   string;
  carClass:   string;
  drivetrain: string;
}

/** null = pas de filtre sur ce niveau. */
export interface FiltreConfig {
  trackId:    number | null;
  carClass:   string | null;
  drivetrain: string | null;
  carOrdinal: number | null;
}

export const FILTRE_VIDE: FiltreConfig = { trackId: null, carClass: null, drivetrain: null, carOrdinal: null };

const ORDRE_CLASSES = ['D', 'C', 'B', 'A', 'S1', 'S2', 'R', 'X'];
const ORDRE_TRANSMISSIONS = ['AWD', 'RWD', 'FWD'];

const passeCircuit = (c: ConfigFiltrable, f: FiltreConfig) => f.trackId === null || c.trackId === f.trackId;
const passeClasse  = (c: ConfigFiltrable, f: FiltreConfig) => f.carClass === null || c.carClass === f.carClass;
const passeTransm  = (c: ConfigFiltrable, f: FiltreConfig) => f.drivetrain === null || c.drivetrain === f.drivetrain;
const passeVoiture = (c: ConfigFiltrable, f: FiltreConfig) => f.carOrdinal === null || c.carOrdinal === f.carOrdinal;

export function filtrerConfigsCascade<C extends ConfigFiltrable>(configs: C[], f: FiltreConfig): C[] {
  return configs.filter(c => passeCircuit(c, f) && passeClasse(c, f) && passeTransm(c, f) && passeVoiture(c, f));
}

export interface OptionsFiltre {
  circuits:      { id: number; nom: string }[];
  classes:       string[];
  transmissions: string[];
  voitures:      { ordinal: number; nom: string }[];
}

/** Valeurs proposées à chaque niveau, d'après les niveaux au-dessus. */
export function optionsFiltre(configs: ConfigFiltrable[], f: FiltreConfig): OptionsFiltre {
  const circuits = new Map<number, string>();
  const classes = new Set<string>();
  const transmissions = new Set<string>();
  const voitures = new Map<number, string>();
  for (const c of configs) {
    circuits.set(c.trackId, c.trackName);
    if (!passeCircuit(c, f)) continue;
    classes.add(c.carClass);
    if (!passeClasse(c, f)) continue;
    transmissions.add(c.drivetrain);
    if (!passeTransm(c, f)) continue;
    voitures.set(c.carOrdinal, c.carLabel);
  }
  const rang = (ordre: string[], x: string) => { const i = ordre.indexOf(x); return i < 0 ? ordre.length : i; };
  return {
    circuits:      [...circuits].map(([id, nom]) => ({ id, nom })).sort((a, b) => a.nom.localeCompare(b.nom)),
    classes:       [...classes].sort((a, b) => rang(ORDRE_CLASSES, a) - rang(ORDRE_CLASSES, b) || a.localeCompare(b)),
    transmissions: [...transmissions].sort((a, b) => rang(ORDRE_TRANSMISSIONS, a) - rang(ORDRE_TRANSMISSIONS, b) || a.localeCompare(b)),
    voitures:      [...voitures].map(([ordinal, nom]) => ({ ordinal, nom })).sort((a, b) => a.nom.localeCompare(b.nom)),
  };
}

/** Remet à « tous » chaque niveau dont la valeur n'existe plus sous les niveaux au-dessus. */
export function ajusterFiltre(configs: ConfigFiltrable[], f: FiltreConfig): FiltreConfig {
  const r = { ...f };
  if (r.trackId !== null && !configs.some(c => c.trackId === r.trackId)) r.trackId = null;
  let o = optionsFiltre(configs, r);
  if (r.carClass !== null && !o.classes.includes(r.carClass)) { r.carClass = null; o = optionsFiltre(configs, r); }
  if (r.drivetrain !== null && !o.transmissions.includes(r.drivetrain)) { r.drivetrain = null; o = optionsFiltre(configs, r); }
  if (r.carOrdinal !== null && !o.voitures.some(v => v.ordinal === r.carOrdinal)) r.carOrdinal = null;
  return r;
}

/** Tous les mots de la recherche doivent apparaître dans le libellé (accents et casse ignorés). */
export function rechercherLibelles<T>(items: T[], libelle: (x: T) => string, recherche: string): T[] {
  const mots = normaliserRecherche(recherche).split(' ').filter(Boolean);
  if (mots.length === 0) return items;
  return items.filter(x => {
    const cible = normaliserRecherche(libelle(x));
    return mots.every(m => cible.includes(m));
  });
}

/** Filtre qui désigne exactement cette config. */
export function filtreDe(c: ConfigFiltrable): FiltreConfig {
  return { trackId: c.trackId, carClass: c.carClass, drivetrain: c.drivetrain, carOrdinal: c.carOrdinal };
}
