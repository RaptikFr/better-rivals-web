/**
 * Lecture d'une capture de l'écran « Changer de rival » de FH6 (top 11 d'une
 * épreuve pour une classe) → lignes du classement.
 *
 * Indépendant du navigateur : l'image est un tampon RGBA et l'OCR est injecté
 * (`OcrFn`) — Tesseract.js côté admin, ou Node pour calibrer. Rien n'est envoyé
 * au serveur : seule la page admin lit les captures.
 *
 * Repérage : le tableau est encadré par deux bandes jaunes (en-tête « Pilote …
 * BOÎTE » et pied « Filtre : Monde »). Leurs bords donnent la largeur du
 * tableau ; les colonnes sont des fractions de cette largeur (mesurées sur une
 * capture 3838×2158, valables à toute résolution). Les lignes sont les bandes
 * blanches (ou noire pour la ligne sélectionnée) entre les deux.
 *
 * Les temps et l'IP sont lus par OCR, colonne par colonne : les cellules d'une
 * colonne sont empilées dans une seule image (texte noir sur fond blanc), puis
 * chaque ligne lue est rattachée à sa cellule par sa position verticale. ABS,
 * TCS et ESP sont des ronds pleins ou vides : lus directement aux pixels.
 */

import type { Boite, LigneClassement } from './recordsMondiaux';

export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

export interface LigneOcr { text: string; y0: number; y1: number }

/** OCR d'une image ; `caracteres` = liste blanche (vide = tout). */
export type OcrFn = (img: Rgba, caracteres: string) => Promise<LigneOcr[]>;

export interface Geometrie {
  x0: number;
  x1: number;
  enteteBas: number;
  piedHaut: number;
  lignes: { y0: number; y1: number }[];
}

/** Colonnes en fraction de la largeur du tableau (bords des bandes jaunes). */
export const COLONNES = {
  pilote:  [0.050, 0.262],
  voiture: [0.262, 0.428],
  pi:      [0.4615, 0.4835],
  temps:   [0.672, 0.757],
  boite:   [0.942, 0.996],
} as const;

/** Centres des ronds ABS / TCS / ESP, et leur rayon, en fraction de la largeur. */
export const AIDES = { abs: 0.7794, tcs: 0.8423, esp: 0.9053, rayon: 0.006 } as const;

function lum(img: Rgba, x: number, y: number): number {
  const i = (y * img.width + x) * 4;
  return 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
}

/*
 * Couleurs testées en relatif, pas en absolu : une capture HDR convertie en PNG
 * (Game Bar) ternit tout — le jaune sort vert olive (138,187,0), le blanc des
 * lignes gris (182,182,182).
 */
function jaune(img: Rgba, x: number, y: number): boolean {
  const i = (y * img.width + x) * 4;
  const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
  const m = Math.max(r, g);
  // Jaune à jaune-vert : rouge et vert forts et voisins, peu de bleu. Exclut le
  // fond turquoise (rouge faible), les badges orange (vert faible) et roses.
  return m > 110 && b < m * 0.4 && r > g * 0.55 && g > r * 0.75;
}

/** Gris neutre clair (ligne normale) ou très sombre (ligne sélectionnée). */
function fondLigne(img: Rgba, x: number, y: number): boolean {
  const i = (y * img.width + x) * 4;
  const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
  const neutre = Math.max(r, g, b) - Math.min(r, g, b) < 30;
  return neutre && (Math.min(r, g, b) > 140 || Math.max(r, g, b) < 60);
}

/** Repère le tableau ; null si la capture ne ressemble pas à l'écran attendu. */
export function detecterTableau(img: Rgba): Geometrie | null {
  const { width: W, height: H } = img;
  const pas = Math.max(1, Math.floor(W / 400));

  // Lignes majoritairement jaunes → bandes (en-tête, pied, cadre de sélection).
  const bandes: [number, number][] = [];
  let debut = -1;
  for (let y = 0; y < H; y++) {
    let n = 0, total = 0;
    for (let x = 0; x < W; x += pas) { total++; if (jaune(img, x, y)) n++; }
    const estJaune = n / total > 0.45;
    if (estJaune && debut < 0) debut = y;
    if ((!estJaune || y === H - 1) && debut >= 0) { bandes.push([debut, y - 1]); debut = -1; }
  }
  // En-tête et pied : bandes épaisses (≥ 2,5 % de la hauteur) ; le cadre de la ligne sélectionnée est fin.
  const epaisses = bandes.filter(([a, b]) => b - a + 1 >= H * 0.025);
  if (epaisses.length < 2) return null;
  const entete = epaisses[0], pied = epaisses[epaisses.length - 1];

  const ym = Math.round((entete[0] + entete[1]) / 2);
  let x0 = 0; while (x0 < W && !jaune(img, x0, ym)) x0++;
  let x1 = W - 1; while (x1 > 0 && !jaune(img, x1, ym)) x1--;
  if (x1 - x0 < W * 0.4) return null;

  // Lignes : bandes claires ou sombres (pas turquoise ni jaune) assez hautes, sondées
  // dans une zone vide entre la colonne Classe et la colonne Transmission.
  const xs = Math.round(x0 + 0.535 * (x1 - x0));
  const pasLigne = (pied[0] - entete[1]) / 11;
  const lignes: { y0: number; y1: number }[] = [];
  debut = -1;
  for (let y = entete[1] + 1; y <= pied[0]; y++) {
    const fond = y < pied[0] && !jaune(img, xs, y) && fondLigne(img, xs, y);
    if (fond && debut < 0) debut = y;
    if (!fond && debut >= 0) {
      if (y - debut >= pasLigne * 0.6) lignes.push({ y0: debut, y1: y - 1 });
      debut = -1;
    }
  }
  if (lignes.length === 0) return null;
  return { x0, x1, enteteBas: entete[1], piedHaut: pied[0], lignes };
}

/**
 * Empile les cellules d'une colonne dans une image « texte noir sur blanc »
 * (cellules sombres inversées), mise à l'échelle pour ~75 px de hauteur de
 * cellule. Renvoie l'image et la position verticale de chaque cellule.
 */
export function empilerColonne(img: Rgba, geo: Geometrie, frac: readonly [number, number], rognage = 0.08): { image: Rgba; cellules: { y0: number; y1: number }[] } {
  const largeurTab = geo.x1 - geo.x0;
  const cx0 = Math.round(geo.x0 + frac[0] * largeurTab);
  const cx1 = Math.round(geo.x0 + frac[1] * largeurTab);
  // Cellules rognées en haut et en bas (8 % par défaut) : les liserés du cadre de la
  // ligne sélectionnée s'y collaient au texte de la ligne voisine. Plus pour l'IP,
  // dont le badge a un cadre qui gêne l'OCR.
  const rognees = geo.lignes.map((l) => {
    const t = Math.round((l.y1 - l.y0 + 1) * rognage);
    return { y0: l.y0 + t, y1: l.y1 - t };
  });
  const hautMoy = rognees.reduce((s, l) => s + l.y1 - l.y0 + 1, 0) / rognees.length;
  const echelle = Math.max(1, 75 / hautMoy);
  const marge = 24;
  const largeur = Math.round((cx1 - cx0) * echelle) + marge * 2;
  const hCell = rognees.map((l) => Math.round((l.y1 - l.y0 + 1) * echelle));
  const hauteur = hCell.reduce((s, h) => s + h + marge, marge);
  const data = new Uint8ClampedArray(largeur * hauteur * 4).fill(255);
  const cellules: { y0: number; y1: number }[] = [];

  let oy = marge;
  rognees.forEach((l, k) => {
    // Fond = luminance médiane du pourtour de la cellule : le texte est au centre
    // (fond de ligne blanc ou noir, ou badge noir de l'IP quand on cadre serré).
    const echant: number[] = [];
    for (let x = cx0; x < cx1; x++) echant.push(lum(img, x, l.y0), lum(img, x, l.y1));
    for (let y = l.y0; y <= l.y1; y++) echant.push(lum(img, cx0, y), lum(img, cx1 - 1, y));
    echant.sort((a, b) => a - b);
    const mediane = echant[Math.floor(echant.length / 2)];
    const sombre = mediane < 128;
    // Étirement du contraste : fond → blanc pur, encre → noir. Une capture HDR
    // convertie (Game Bar) a un fond gris (182) et un texte blanc terne (182 sur noir).
    const inv = (v: number) => (sombre ? 255 - v : v);
    const fondNiv = inv(mediane);
    let encre = 255;
    for (let y = l.y0; y <= l.y1; y += 2) for (let x = cx0; x < cx1; x += 2) encre = Math.min(encre, inv(lum(img, x, y)));
    const etendue = fondNiv - encre;
    const etirer = (v: number) => (etendue < 40 ? v : Math.max(0, Math.min(255, ((v - encre) / etendue) * 255)));

    for (let y = 0; y < hCell[k]; y++) {
      // Agrandissement bilinéaire : les chiffres restent lisses en 1080p.
      const fy = Math.min(l.y1 - l.y0, y / echelle);
      const y0 = l.y0 + Math.floor(fy), y1 = Math.min(l.y1, y0 + 1), ty = fy - Math.floor(fy);
      for (let x = 0; x < largeur - marge * 2; x++) {
        const fx = Math.min(cx1 - 1 - cx0, x / echelle);
        const x0 = cx0 + Math.floor(fx), x1 = Math.min(cx1 - 1, x0 + 1), tx = fx - Math.floor(fx);
        let v = (lum(img, x0, y0) * (1 - tx) + lum(img, x1, y0) * tx) * (1 - ty)
              + (lum(img, x0, y1) * (1 - tx) + lum(img, x1, y1) * tx) * ty;
        v = etirer(inv(v));
        const o = ((oy + y) * largeur + marge + x) * 4;
        data[o] = data[o + 1] = data[o + 2] = v;
      }
    }
    cellules.push({ y0: oy, y1: oy + hCell[k] - 1 });
    oy += hCell[k] + marge;
  });

  return { image: { width: largeur, height: hauteur, data }, cellules };
}

/** Rattache chaque ligne OCR à la cellule qui contient son centre vertical. */
export function repartirLignes(lignes: LigneOcr[], cellules: { y0: number; y1: number }[]): string[] {
  const textes = cellules.map(() => [] as string[]);
  for (const l of lignes) {
    const c = (l.y0 + l.y1) / 2;
    const k = cellules.findIndex((cell) => c >= cell.y0 - 6 && c <= cell.y1 + 6);
    if (k >= 0 && l.text.trim()) textes[k].push(l.text.trim());
  }
  return textes.map((t) => t.join(' '));
}

/**
 * Rond plein (◉) ou vide (○) : on compare le centre du rond au fond de la
 * cellule, pris juste à gauche du rond. null si le rond n'est pas net.
 */
export function lireAide(img: Rgba, geo: Geometrie, ligne: { y0: number; y1: number }, frac: number): boolean | null {
  const largeurTab = geo.x1 - geo.x0;
  const cx = Math.round(geo.x0 + frac * largeurTab);
  const cy = Math.round((ligne.y0 + ligne.y1) / 2);
  const r = Math.max(3, Math.round(AIDES.rayon * largeurTab));
  const moyenne = (x: number, y: number, rr: number) => {
    let s = 0, n = 0;
    for (let dy = -rr; dy <= rr; dy++) for (let dx = -rr; dx <= rr; dx++) {
      if (dx * dx + dy * dy <= rr * rr) { s += lum(img, x + dx, y + dy); n++; }
    }
    return s / n;
  };
  const centre = moyenne(cx, cy, Math.max(1, Math.round(r * 0.25)));
  const fond = moyenne(cx - Math.round(r * 2.2), cy, Math.max(1, Math.round(r * 0.3)));
  // Anneau : contraste maximal sur une bande radiale (0,6 r à 1,3 r, des deux côtés) —
  // son rayon exact varie un peu selon la capture et la ligne (sélectionnée ou non).
  let contrasteAnneau = 0;
  for (let d = Math.round(r * 0.6); d <= Math.round(r * 1.3); d++) {
    contrasteAnneau = Math.max(contrasteAnneau,
      Math.min(Math.abs(lum(img, cx + d, cy) - fond), Math.abs(lum(img, cx - d, cy) - fond)));
  }
  // Le rond doit être visible (anneau contrasté), sinon lecture douteuse.
  if (contrasteAnneau < 40) return null;
  return Math.abs(centre - fond) > 60;
}

function lireBoite(t: string): Boite | null {
  const s = t.toUpperCase().replace(/[^MEA]/g, '');
  if (s === 'ME' || s === 'MEE') return 'ME';
  if (s === 'M') return 'M';
  if (s === 'A') return 'A';
  return null;
}

/** Pseudo sans les icônes de fin (couronne, émoji) que l'OCR lit en « & « © 4) ». */
export function nettoyerPilote(t: string): string {
  const mots = t.trim().split(/\s+/);
  while (mots.length > 1 && !/^[\p{L}\p{N}_-]{2,}$/u.test(mots[mots.length - 1])) mots.pop();
  return mots.join(' ');
}

function lirePi(t: string): number | null {
  const m = /\d{3}/.exec(t.replace(/\s/g, ''));
  return m ? Number(m[0]) : null;
}

/**
 * Lit toute une capture. `parseTemps` est passé pour garder ce module sans
 * dépendance d'exécution (il est exécuté tel quel par Node pour la calibration).
 */
export async function lireCapture(
  img: Rgba,
  ocr: OcrFn,
  parseTemps: (s: string) => number | null,
): Promise<{ geometrie: Geometrie; lignes: LigneClassement[] } | null> {
  const geo = detecterTableau(img);
  if (!geo) return null;

  const lire = async (col: keyof typeof COLONNES, caracteres: string) => {
    const { image, cellules } = empilerColonne(img, geo, COLONNES[col], col === 'pi' ? 0.24 : 0.08);
    return repartirLignes(await ocr(image, caracteres), cellules);
  };

  const temps   = await lire('temps', '0123456789:,.');
  const pis     = await lire('pi', '0123456789');
  const boites  = await lire('boite', 'MEA');
  const voitures = await lire('voiture', '');
  const pilotes  = await lire('pilote', '');

  const lignes: LigneClassement[] = geo.lignes.map((l, k) => ({
    rang: k + 1,
    pilote: nettoyerPilote(pilotes[k] ?? ''),
    voiture: voitures[k] ?? '',
    pi: lirePi(pis[k] ?? ''),
    tempsMs: parseTemps(temps[k] ?? ''),
    abs: lireAide(img, geo, l, AIDES.abs),
    tcs: lireAide(img, geo, l, AIDES.tcs),
    esp: lireAide(img, geo, l, AIDES.esp),
    boite: lireBoite(boites[k] ?? ''),
  }));
  return { geometrie: geo, lignes };
}
