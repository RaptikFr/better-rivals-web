import type { TraceSamples } from './lap-validation';
import { interpoler, typeVirage, type Virage } from './circuitGeometry';

// ============================================================================
// COACH PAR VIRAGE — analyse d'un tour virage par virage, contre une trace de
// référence (record de la config sur le site, PB du joueur dans le relais).
// PUR & testable. Port Python à l'identique dans le relais (virages.py).
//
// Les virages viennent du tracé (detecterVirages, distances GÉOMÉTRIQUES). Le
// compteur `d` de la télémétrie sous-compte (~15 %) : on place donc tout en
// FRACTION du tour (distance / longueur), qui reste juste malgré ce biais.
// Les distances affichées (freinage, plein gaz) sont reconverties en mètres
// géométriques : fraction × longueur du tracé.
//
// Zone d'un virage : du point de freinage possible (au plus 200 m avant
// l'entrée) jusqu'à un peu après la sortie (au plus 100 m). Entre deux
// virages proches, la ligne droite est partagée : un tiers (≤ 100 m) à la
// sortie du premier, le reste (≤ 200 m) au freinage du suivant ; le milieu
// d'une longue ligne droite n'appartient à aucun virage. Les zones ne se
// chevauchent pas : leurs écarts de temps s'additionnent sans double compte.
// ============================================================================

const FREIN_ON  = 5;    // brk > 5 % = on freine
const GAZ_PLEIN = 95;   // thr ≥ 95 % = plein gaz
const APPROCHE_MAX_M = 200;
const SORTIE_MAX_M   = 100;
/** On ne conseille un virage que s'il coûte plus que ça (sinon bruit). */
export const SEUIL_PERTE_VIRAGE_MS = 50;
const SEUIL_KMH     = 3;
const SEUIL_METRES  = 15;

/** Un virage placé en fractions du tour (0 = départ, 1 = arrivée). Contrat
 *  public (GET /api/virages, lu par le relais). */
export interface VirageTour {
  numero:    number;
  direction: 'gauche' | 'droite';
  /** épingle / serré / moyen / rapide (typeVirage). */
  type:      string;
  angleDeg:  number;
  debut:     number;
  apex:      number;
  fin:       number;
  /** Bornes de la zone analysée (freinage → sortie), en fractions. */
  zoneDebut: number;
  zoneFin:   number;
}

const arrondi4 = (x: number) => Math.round(x * 10000) / 10000;

/** Virages du tracé → fractions du tour + zones d'analyse sans chevauchement. */
export function viragesDuTour(virages: Virage[], longueurM: number): VirageTour[] {
  if (!(longueurM > 0) || virages.length === 0) return [];
  const tries = [...virages].sort((a, b) => a.distDebutM - b.distDebutM);
  // Frontière après le virage i (= début de zone du virage i+1).
  const frontieres = tries.map((v, i) => {
    const suivant = tries[i + 1];
    if (!suivant) return Math.min(longueurM, v.distFinM + SORTIE_MAX_M);
    const ecart = Math.max(0, suivant.distDebutM - v.distFinM);
    return v.distFinM + Math.min(SORTIE_MAX_M, ecart / 3);
  });
  return tries.map((v, i) => {
    const zoneDebutM = Math.max(i === 0 ? 0 : frontieres[i - 1], v.distDebutM - APPROCHE_MAX_M);
    return {
      numero:    v.numero,
      direction: v.direction,
      type:      typeVirage(v),
      angleDeg:  Math.round(v.angleDeg),
      debut:     arrondi4(v.distDebutM / longueurM),
      apex:      arrondi4(v.distApexM / longueurM),
      fin:       arrondi4(v.distFinM / longueurM),
      zoneDebut: arrondi4(Math.max(0, zoneDebutM) / longueurM),
      zoneFin:   arrondi4(Math.min(longueurM, frontieres[i]) / longueurM),
    };
  });
}

/** Mesures d'un tour dans un virage. */
export interface MesuresVirage {
  /** Temps passé dans la zone (freinage → sortie), ms. */
  tempsMs:   number;
  entreeKmh: number;
  /** Vitesse minimale dans le virage (passage à la corde). */
  apexKmh:   number;
  sortieKmh: number;
  /** Mètres AVANT l'entrée du virage où le freinage commence (négatif = dans
   *  le virage) ; null = virage passé sans freiner. */
  freinageM: number | null;
  /** Mètres APRÈS la corde où le plein gaz revient (négatif = avant) ; null =
   *  pas de plein gaz dans la zone. */
  pleinGazM: number | null;
}

/** Trace normalisée : distance en fraction du tour. */
interface TraceNorm {
  f: number[]; t: number[]; v: number[]; thr: number[]; brk: number[];
}

function normaliser(trace: TraceSamples): TraceNorm | null {
  const { d, t, v, thr, brk } = trace;
  const n = d.length;
  if (n < 2 || t.length !== n || v.length !== n || thr.length !== n || brk.length !== n) return null;
  const total = d[n - 1];
  if (!(total > 0)) return null;
  return { f: d.map(x => x / total), t, v, thr, brk };
}

function mesurer(tr: TraceNorm, vt: VirageTour, longueurM: number): MesuresVirage {
  const at = (ys: number[], x: number) => interpoler(tr.f, ys, x);
  const tempsMs = Math.round((at(tr.t, vt.zoneFin) - at(tr.t, vt.zoneDebut)) * 1000);

  let apexKmh = Math.min(at(tr.v, vt.debut), at(tr.v, vt.fin));
  let freinF: number | null = null;
  let gazF: number | null = null;
  for (let j = 0; j < tr.f.length; j++) {
    const f = tr.f[j];
    if (f < vt.zoneDebut) continue;
    if (f > vt.zoneFin) break;
    if (f >= vt.debut && f <= vt.fin && tr.v[j] < apexKmh) apexKmh = tr.v[j];
    if (freinF === null && f <= vt.apex && tr.brk[j] > FREIN_ON) freinF = f;
    if (gazF === null && f >= vt.apex && tr.thr[j] >= GAZ_PLEIN) gazF = f;
  }
  return {
    tempsMs,
    entreeKmh: Math.round(at(tr.v, vt.debut)),
    apexKmh:   Math.round(apexKmh),
    sortieKmh: Math.round(at(tr.v, vt.fin)),
    freinageM: freinF === null ? null : Math.round((vt.debut - freinF) * longueurM),
    pleinGazM: gazF === null ? null : Math.round((gazF - vt.apex) * longueurM),
  };
}

export interface VirageCoaching {
  virage:  VirageTour;
  /** Distances géométriques depuis le départ (m), pour situer le virage. */
  debutM:  number;
  toi:     MesuresVirage;
  ref:     MesuresVirage | null;
  /** toi − ref (ms), > 0 = tu perds du temps dans ce virage. */
  deltaMs: number | null;
  tips:    string[];
}

export interface RapportVirages {
  virages:     VirageCoaching[];
  /** Numéro du virage qui coûte le plus, null sans référence ou si rien ne coûte. */
  pireNumero:  number | null;
  /** Somme des pertes (virages où tu perds), null sans référence. */
  perteTotaleMs: number | null;
}

const kmh = (x: number) => `${Math.abs(x)} km/h`;

/** Conseils d'un virage, en comparant tes mesures à celles de la référence. */
export function conseilsVirage(toi: MesuresVirage, ref: MesuresVirage): string[] {
  const tips: string[] = [];
  const dApex = toi.apexKmh - ref.apexKmh;
  if (toi.freinageM !== null && ref.freinageM !== null && toi.freinageM - ref.freinageM >= SEUIL_METRES) {
    tips.push(`Tu freines ${toi.freinageM - ref.freinageM} m plus tôt.`);
  } else if (toi.freinageM !== null && ref.freinageM === null) {
    tips.push('Tu freines alors que la référence passe sans freiner.');
  }
  if (dApex <= -SEUIL_KMH) {
    tips.push(`Tu passes ${kmh(dApex)} moins vite à la corde (${toi.apexKmh} contre ${ref.apexKmh} km/h).`);
  }
  if (toi.pleinGazM !== null && ref.pleinGazM !== null && toi.pleinGazM - ref.pleinGazM >= SEUIL_METRES) {
    tips.push(`Tu remets plein gaz ${toi.pleinGazM - ref.pleinGazM} m plus tard après la corde.`);
  } else if (toi.pleinGazM === null && ref.pleinGazM !== null) {
    tips.push('Tu ne remets pas plein gaz avant la sortie, la référence oui.');
  }
  const dSortie = toi.sortieKmh - ref.sortieKmh;
  if (tips.length === 0 && dSortie <= -SEUIL_KMH) {
    tips.push(`Tu sors ${kmh(dSortie)} moins vite : soigne la réaccélération.`);
  }
  const dEntree = toi.entreeKmh - ref.entreeKmh;
  if (tips.length === 0 && dEntree <= -SEUIL_KMH) {
    tips.push(`Tu arrives ${kmh(dEntree)} moins vite : la perte se fait avant, en sortie du virage précédent ou dans la ligne droite.`);
  }
  if (tips.length === 0 && dApex >= SEUIL_KMH) {
    tips.push(`Tu passes ${kmh(dApex)} plus vite à la corde mais perds du temps : entrée trop rapide, tu élargis ?`);
  }
  if (tips.length === 0) tips.push('Vitesses proches de la référence : regarde la trajectoire.');
  return tips.slice(0, 2);
}

/**
 * Analyse un tour virage par virage. `ref` = trace de référence (null : mesures
 * seules, sans écart ni conseil).
 */
export function analyserVirages(
  trace: TraceSamples,
  ref: TraceSamples | null,
  virages: VirageTour[],
  longueurM: number,
): RapportVirages {
  const vide: RapportVirages = { virages: [], pireNumero: null, perteTotaleMs: null };
  const toiN = normaliser(trace);
  if (!toiN || virages.length === 0 || !(longueurM > 0)) return vide;
  const refN = ref ? normaliser(ref) : null;

  const liste: VirageCoaching[] = virages.map(vt => {
    const toi = mesurer(toiN, vt, longueurM);
    const r = refN ? mesurer(refN, vt, longueurM) : null;
    const deltaMs = r ? toi.tempsMs - r.tempsMs : null;
    const tips = r && deltaMs !== null && deltaMs > SEUIL_PERTE_VIRAGE_MS ? conseilsVirage(toi, r) : [];
    return { virage: vt, debutM: Math.round(vt.debut * longueurM), toi, ref: r, deltaMs, tips };
  });

  let pireNumero: number | null = null;
  let pire = SEUIL_PERTE_VIRAGE_MS;
  let perteTotaleMs: number | null = null;
  for (const v of liste) {
    if (v.deltaMs === null) continue;
    perteTotaleMs = (perteTotaleMs ?? 0) + Math.max(0, v.deltaMs);
    if (v.deltaMs > pire) { pire = v.deltaMs; pireNumero = v.virage.numero; }
  }
  return { virages: liste, pireNumero, perteTotaleMs };
}
