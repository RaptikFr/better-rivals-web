/**
 * Records mondiaux de référence (table `world_records`) : analyse d'un
 * classement « Changer de rival » relevé en jeu (top 11 d'une épreuve pour une
 * classe) et choix du temps à retenir, en écartant les tricheurs probables.
 *
 * Logique pure, sans dépendance navigateur : la lecture des captures est dans
 * `recordsCapture.ts`. Couvert par `recordsMondiaux.test.ts`.
 *
 * Le record sert d'anti-triche à /api/times (un chrono plus rapide que lui de
 * plus de 1,5 % est rejeté). Se tromper dans le sens « trop lent » fait donc
 * rejeter de vrais chronos ; dans le doute on garde le temps le plus rapide qui
 * passe les critères OBJECTIFS (IP — sauf en drag —, assistances). L'écart de temps n'est
 * qu'une alerte : deux très bons pilotes peuvent être détachés du reste.
 */

import type { Cellule, Feuille } from './xlsx';

/** Classes ayant des rivaux en jeu (pas de X). */
export const CLASSES_RIVAUX = ['D', 'C', 'B', 'A', 'S1', 'S2', 'R'] as const;
export type ClasseRival = (typeof CLASSES_RIVAUX)[number];

/** IP maximum de chaque classe dans FH6 (la borne basse = max de la précédente + 1). */
export const PI_MAX: Record<ClasseRival, number> = {
  D: 400, C: 500, B: 600, A: 700, S1: 800, S2: 900, R: 998,
};

export function classeDepuisPi(pi: number | null | undefined): ClasseRival | null {
  if (pi == null || !Number.isInteger(pi) || pi < 100 || pi > 998) return null;
  for (const c of CLASSES_RIVAUX) if (pi <= PI_MAX[c]) return c;
  return null;
}

export type Boite = 'M' | 'ME' | 'A';

/** Une ligne du classement telle que lue sur la capture (null = illisible). */
export interface LigneClassement {
  rang: number;
  pilote: string;
  voiture: string;
  pi: number | null;
  tempsMs: number | null;
  abs: boolean | null;
  tcs: boolean | null;
  esp: boolean | null;
  boite: Boite | null;
}

export type Gravite = 'exclu' | 'alerte';

export interface Signalement {
  code: 'temps-illisible' | 'pi-illisible' | 'hors-classe' | 'pi-pas-max'
      | 'trois-aides' | 'boite-auto' | 'detache' | 'voiture-unique';
  gravite: Gravite;
  message: string;
}

export interface LigneAnalysee extends LigneClassement {
  classe: ClasseRival | null;
  signalements: Signalement[];
  /** Au moins un signalement de gravité « exclu ». */
  exclue: boolean;
}

export interface AnalyseClassement {
  /** Classe du classement (forcée, sinon majoritaire d'après les IP). */
  classe: ClasseRival | null;
  lignes: LigneAnalysee[];
  /** Index (dans `lignes`) du temps proposé comme record, null si aucun. */
  proposition: number | null;
  /** Problèmes de lecture qui concernent tout le classement. */
  alertes: string[];
}

export interface OptionsAnalyse {
  /** Classe imposée (sinon déduite des IP). */
  classe?: ClasseRival | null;
  /** Écart minimal (fraction du temps) pour signaler un temps détaché. Défaut 0,5 %. */
  seuilDetache?: number;
  /** Multiple de l'écart habituel entre deux places au-delà duquel on signale. Défaut 4. */
  multipleEcartHabituel?: number;
  /**
   * Points d'IP sous le maximum de la classe encore acceptés. Défaut 5 : certaines
   * voitures plafonnent juste sous la limite (Peel P50 à 499 en C), un tel écart
   * ne donne pas d'avantage notable.
   */
  tolerancePi?: number;
  /**
   * Pas d'exigence d'IP maximum (seul « hors classe » reste exclu). Pour les
   * courses de drag : des voitures sous le plafond de la classe y dominent.
   */
  piLibre?: boolean;
}

/** Type d'épreuve où l'IP maximum n'est pas exigé (voir `OptionsAnalyse.piLibre`). */
export const TYPE_DRAG = 'Course de drag';

/**
 * Temps tel qu'affiché par le jeu (« 01:20,279 ») → ms. Tolère les variantes
 * de lecture OCR : point au lieu de virgule, minute sur un chiffre, espaces.
 */
export function parseTempsJeu(brut: string | null | undefined): number | null {
  if (!brut) return null;
  const s = brut.replace(/\s+/g, '').replace(/[;.]/g, (c) => (c === ';' ? ':' : ','));
  const m = /(\d{1,2}):(\d{2})[,](\d{3})/.exec(s);
  if (!m) return null;
  const min = Number(m[1]), sec = Number(m[2]), ms = Number(m[3]);
  if (sec > 59) return null;
  return (min * 60 + sec) * 1000 + ms;
}

/** ms → format du jeu « 01:20,279 ». */
export function formatTempsJeu(ms: number): string {
  const min = Math.floor(ms / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  const mil = ms % 1000;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(mil).padStart(3, '0')}`;
}

/** Nom de voiture normalisé pour comparer des lectures OCR (casse, ponctuation). */
export function normaliserVoiture(nom: string): string {
  return nom.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}

function distance(a: string, b: string): number {
  const d: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prec = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prec + (a[i - 1] === b[j - 1] ? 0 : 1));
      prec = tmp;
    }
  }
  return d[b.length];
}

/** Même voiture, en tolérant une ou deux lettres mal lues sur les noms longs. */
export function memeVoiture(a: string, b: string): boolean {
  const na = normaliserVoiture(a), nb = normaliserVoiture(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const tolerance = Math.min(na.length, nb.length) >= 8 ? 2 : Math.min(na.length, nb.length) >= 5 ? 1 : 0;
  return distance(na, nb) <= tolerance;
}

function mediane(v: number[]): number | null {
  if (v.length === 0) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function secondes(ms: number): string {
  return (ms / 1000).toFixed(3).replace('.', ',') + ' s';
}

export function analyserClassement(
  lignes: LigneClassement[],
  options: OptionsAnalyse = {},
): AnalyseClassement {
  const seuilDetache = options.seuilDetache ?? 0.005;
  const multiple     = options.multipleEcartHabituel ?? 4;
  const tolerancePi  = options.tolerancePi ?? 5;
  const alertes: string[] = [];

  // Classe visée : imposée, sinon la plus fréquente parmi les IP lus.
  let classe: ClasseRival | null = options.classe ?? null;
  if (!classe) {
    const compte = new Map<ClasseRival, number>();
    for (const l of lignes) {
      const c = classeDepuisPi(l.pi);
      if (c) compte.set(c, (compte.get(c) ?? 0) + 1);
    }
    let meilleur = 0;
    for (const [c, n] of compte) if (n > meilleur) { meilleur = n; classe = c; }
    if (!classe) alertes.push('Classe introuvable : aucun indice de performance lisible.');
  }

  // Ordre des temps : le jeu trie par temps croissant, un désordre trahit une erreur de lecture.
  const temps = lignes.map((l) => l.tempsMs).filter((t): t is number => t != null);
  if (temps.some((t, i) => i > 0 && t < temps[i - 1])) {
    alertes.push('Les temps lus ne sont pas dans l’ordre croissant : vérifier la lecture.');
  }

  // Écart habituel entre deux places consécutives (médiane), pour juger un temps « détaché ».
  const ecarts: number[] = [];
  for (let i = 1; i < temps.length; i++) if (temps[i] >= temps[i - 1]) ecarts.push(temps[i] - temps[i - 1]);
  const ecartHabituel = mediane(ecarts);

  const analysees: LigneAnalysee[] = lignes.map((l, i) => {
    const sig: Signalement[] = [];
    const cl = classeDepuisPi(l.pi);

    if (l.tempsMs == null) {
      sig.push({ code: 'temps-illisible', gravite: 'exclu', message: 'Temps illisible.' });
    }
    if (l.pi == null) {
      sig.push({ code: 'pi-illisible', gravite: 'alerte', message: 'Indice de performance illisible.' });
    } else if (classe && cl !== classe) {
      sig.push({ code: 'hors-classe', gravite: 'exclu', message: `IP ${l.pi} hors de la classe ${classe}.` });
    } else if (classe && !options.piLibre && l.pi < PI_MAX[classe] - tolerancePi) {
      sig.push({ code: 'pi-pas-max', gravite: 'exclu', message: `IP ${l.pi} trop sous le maximum de la classe (${PI_MAX[classe]}, tolérance ${tolerancePi}).` });
    }
    if (l.abs && l.tcs && l.esp) {
      sig.push({ code: 'trois-aides', gravite: 'exclu', message: 'ABS, TCS et ESP activés.' });
    }
    if (l.boite === 'A') {
      sig.push({ code: 'boite-auto', gravite: 'exclu', message: 'Boîte automatique.' });
    }

    // Seul de son modèle dans le top : aucune comparaison possible à voiture identique.
    if (l.voiture.trim() && !lignes.some((m, j) => j !== i && memeVoiture(m.voiture, l.voiture))) {
      sig.push({
        code: 'voiture-unique', gravite: 'alerte',
        message: `Seul avec cette voiture (${l.voiture}) dans le top 11 : rien à quoi comparer son temps.`,
      });
    }

    // Temps détaché du suivant ayant la même voiture.
    if (l.tempsMs != null) {
      const suivant = lignes.slice(i + 1).find((m) => m.tempsMs != null && memeVoiture(m.voiture, l.voiture));
      if (suivant?.tempsMs != null) {
        const ecart = suivant.tempsMs - l.tempsMs;
        const seuil = Math.max(l.tempsMs * seuilDetache, (ecartHabituel ?? 0) * multiple);
        if (ecart > seuil) {
          sig.push({
            code: 'detache', gravite: 'alerte',
            message: `${secondes(ecart)} d’avance sur le suivant avec la même voiture (${(ecart / l.tempsMs * 100).toFixed(2).replace('.', ',')} %).`,
          });
        }
      }
    }

    return { ...l, classe: cl, signalements: sig, exclue: sig.some((s) => s.gravite === 'exclu') };
  });

  // Proposition : le plus rapide qui n'est pas exclu.
  let proposition: number | null = null;
  analysees.forEach((l, i) => {
    if (l.exclue || l.tempsMs == null) return;
    if (proposition == null || l.tempsMs < (analysees[proposition].tempsMs as number)) proposition = i;
  });

  return { classe, lignes: analysees, proposition, alertes };
}

/** Comparaison d'un nouveau record avec l'ancien : message d'alerte ou null. */
export function alerteAncienRecord(nouveauMs: number, ancienMs: number | null | undefined): string | null {
  if (!ancienMs) return null;
  if (nouveauMs > ancienMs) {
    return `Plus lent que le record actuel (+${secondes(nouveauMs - ancienMs)}) : ancien record douteux, ou erreur de lecture.`;
  }
  if (nouveauMs < ancienMs * 0.97) {
    return `Plus de 3 % plus rapide que le record actuel : vérifier.`;
  }
  return null;
}

/**
 * Cohérence entre classes d'une même épreuve : une classe inférieure ne doit
 * pas être plus rapide qu'une classe supérieure. Renvoie les classes fautives.
 */
export function incoherencesClasses(records: Partial<Record<ClasseRival, number>>): ClasseRival[] {
  const fautives = new Set<ClasseRival>();
  CLASSES_RIVAUX.forEach((basse, i) => {
    const tb = records[basse];
    if (tb == null) return;
    for (const haute of CLASSES_RIVAUX.slice(i + 1)) {
      const th = records[haute];
      if (th != null && tb < th) { fautives.add(basse); fautives.add(haute); }
    }
  });
  return CLASSES_RIVAUX.filter((c) => fautives.has(c));
}

// ─── Export Excel (sauvegarde) ───────────────────────────────────────────────

export interface EpreuveExport { id: number; name: string; type: string; is_official: boolean }
export interface RecordExport { track_id: number; car_class: string; time_ms: number; updated_at: string | null }
export interface HistoriqueExport {
  track_id: number; car_class: string; time_ms: number;
  valid_from: string | null; replaced_at: string; new_time_ms: number | null;
}

function dateFr(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR');
}

/**
 * Feuilles du classeur de sauvegarde des records : un tableau lisible
 * (épreuve × classe) et le détail brut (identifiants + millisecondes) qui
 * suffit à tout restaurer. Les épreuves sans record restent listées dans le
 * tableau (cases vides = records à relever).
 */
export function feuillesRecords(epreuves: EpreuveExport[], records: RecordExport[], historique: HistoriqueExport[] = []): Feuille[] {
  const parEpreuve = new Map<number, Map<string, RecordExport>>();
  for (const r of records) {
    if (!parEpreuve.has(r.track_id)) parEpreuve.set(r.track_id, new Map());
    parEpreuve.get(r.track_id)!.set(r.car_class, r);
  }
  const connues = new Map(epreuves.map((e) => [e.id, e]));
  const listees = [
    ...epreuves.filter((e) => e.is_official || parEpreuve.has(e.id)),
    // Records d'une épreuve absente de la liste (supprimée, en attente…) : jamais perdus.
    ...[...parEpreuve.keys()].filter((id) => !connues.has(id))
      .map((id) => ({ id, name: `Épreuve #${id}`, type: '', is_official: false })),
  ].sort((a, b) => a.type.localeCompare(b.type, 'fr') || a.name.localeCompare(b.name, 'fr'));

  const tableau: Cellule[][] = [
    ['Épreuve', 'Type', 'Officielle', ...CLASSES_RIVAUX, 'Dernière mise à jour'],
    ...listees.map((e) => {
      const recs = parEpreuve.get(e.id);
      const maj = [...(recs?.values() ?? [])].map((r) => r.updated_at ?? '').sort().pop();
      return [
        e.name, e.type, e.is_official ? 'oui' : 'non',
        ...CLASSES_RIVAUX.map((k) => { const r = recs?.get(k); return r ? formatTempsJeu(r.time_ms) : ''; }),
        dateFr(maj),
      ];
    }),
  ];

  const ordreClasse = (k: string) => { const i = (CLASSES_RIVAUX as readonly string[]).indexOf(k); return i < 0 ? 99 : i; };
  const nomDe = (id: number) => connues.get(id)?.name ?? `Épreuve #${id}`;
  const detail: Cellule[][] = [
    ['track_id', 'Épreuve', 'Classe', 'Temps', 'Temps (ms)', 'Mis à jour le'],
    ...[...records]
      .sort((a, b) => nomDe(a.track_id).localeCompare(nomDe(b.track_id), 'fr') || ordreClasse(a.car_class) - ordreClasse(b.car_class))
      .map((r) => [r.track_id, nomDe(r.track_id), r.car_class, formatTempsJeu(r.time_ms), r.time_ms, r.updated_at ?? '']),
  ];

  // Historique : chaque record remplacé, le plus récent d'abord ; évolution négative = plus rapide.
  const evolution = (h: HistoriqueExport) => {
    if (h.new_time_ms == null) return ['supprimé', ''];
    const d = h.new_time_ms - h.time_ms;
    const signe = d > 0 ? '+' : d < 0 ? '−' : '';
    return [`${signe}${(Math.abs(d) / 1000).toFixed(3).replace('.', ',')} s`, `${signe}${(Math.abs(d) / h.time_ms * 100).toFixed(2).replace('.', ',')} %`];
  };
  const histo: Cellule[][] = [
    ['Remplacé le', 'Épreuve', 'Classe', 'Ancien temps', 'Posé le', 'Nouveau temps', 'Évolution', 'Évolution (%)', 'track_id', 'Ancien (ms)', 'Nouveau (ms)'],
    ...[...historique]
      .sort((a, b) => b.replaced_at.localeCompare(a.replaced_at) || nomDe(a.track_id).localeCompare(nomDe(b.track_id), 'fr') || ordreClasse(a.car_class) - ordreClasse(b.car_class))
      .map((h) => [
        dateFr(h.replaced_at), nomDe(h.track_id), h.car_class, formatTempsJeu(h.time_ms), dateFr(h.valid_from),
        h.new_time_ms == null ? '' : formatTempsJeu(h.new_time_ms), ...evolution(h),
        h.track_id, h.time_ms, h.new_time_ms,
      ]),
  ];

  return [
    { nom: 'Records', lignes: tableau, largeurs: [30, 18, 10, ...CLASSES_RIVAUX.map(() => 11), 20] },
    { nom: 'Détail', lignes: detail, largeurs: [9, 30, 7, 11, 11, 26] },
    { nom: 'Historique', lignes: histo, largeurs: [12, 30, 7, 13, 12, 14, 11, 13, 9, 11, 12] },
  ];
}

// ─── Épreuve probable d'un groupe de captures ────────────────────────────────

export interface SuggestionEpreuve {
  trackId: number;
  /** Écart relatif moyen entre les temps relevés et les records (0,01 = 1 %). */
  ecartMoyen: number;
  /** Nombre de classes comparées. */
  classes: number;
  /** Assez net pour être présélectionnée. */
  sure: boolean;
}

/**
 * L'écran « Changer de rival » n'affiche pas le nom de l'épreuve : on la
 * devine en comparant les temps relevés (par classe) aux records enregistrés
 * de chaque épreuve. Les records peuvent dater (les temps du jeu baissent avec
 * le temps), d'où une tolérance de quelques pour cent. Une épreuve sans aucun
 * record ne peut évidemment pas être reconnue. Rend les candidates triées.
 */
export function suggererEpreuves(
  temps: Partial<Record<ClasseRival, number>>,
  records: { track_id: number; car_class: string; time_ms: number }[],
  { ecartMax = 0.06, ecartSur = 0.03 }: { ecartMax?: number; ecartSur?: number } = {},
): SuggestionEpreuve[] {
  const releves = Object.entries(temps).filter(([, t]) => t != null && t > 0) as [string, number][];
  if (releves.length === 0) return [];
  const parEpreuve = new Map<number, Map<string, number>>();
  for (const r of records) {
    if (!parEpreuve.has(r.track_id)) parEpreuve.set(r.track_id, new Map());
    parEpreuve.get(r.track_id)!.set(r.car_class, r.time_ms);
  }
  // Il faut comparer au moins 2 classes (ou la seule relevée).
  const minClasses = Math.min(2, releves.length);
  const candidates: SuggestionEpreuve[] = [];
  for (const [trackId, recs] of parEpreuve) {
    const ecarts = releves.filter(([k]) => recs.has(k)).map(([k, t]) => Math.abs(t - recs.get(k)!) / recs.get(k)!);
    if (ecarts.length < minClasses) continue;
    const ecartMoyen = ecarts.reduce((s, e) => s + e, 0) / ecarts.length;
    if (ecartMoyen <= ecartMax) candidates.push({ trackId, ecartMoyen, classes: ecarts.length, sure: false });
  }
  candidates.sort((a, b) => a.ecartMoyen - b.ecartMoyen || b.classes - a.classes);
  const [premiere, seconde] = candidates;
  if (premiere) {
    // Sûre : proche des records, et nettement devant la suivante (épreuves de longueur voisine).
    premiere.sure = premiere.ecartMoyen <= ecartSur && (!seconde
      || seconde.ecartMoyen >= premiere.ecartMoyen * 2 + 0.005
      || seconde.ecartMoyen - premiere.ecartMoyen >= 0.01);
  }
  return candidates;
}
