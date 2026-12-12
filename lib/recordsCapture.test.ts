import { describe, expect, it } from 'vitest';
import {
  AIDES, detecterTableau, empilerColonne, lireAide, lireCapture, nettoyerPilote,
  repartirLignes, type LigneOcr, type Rgba,
} from './recordsCapture';
import { parseTempsJeu } from './recordsMondiaux';

const W = 1600, H = 900;
const X0 = 156, X1 = 1468;
const ENTETE: [number, number] = [184, 223];
const PIED: [number, number] = [725, 766];

type Couleur = [number, number, number];
const TURQUOISE: Couleur = [40, 200, 180], JAUNE: Couleur = [255, 255, 0];
const BLANC: Couleur = [255, 255, 255], NOIR: Couleur = [0, 0, 0];
/** Couleurs d'une capture HDR convertie en PNG par la Game Bar (relevées sur une vraie). */
const HDR = { turquoise: [10, 114, 86] as Couleur, jaune: [138, 187, 0] as Couleur, blanc: [182, 182, 182] as Couleur };

/**
 * Écran « Changer de rival » simplifié : fond turquoise, bandes jaunes, 11
 * lignes (la 1re noire = sélectionnée), ronds ABS/TCS/ESP pleins selon `aides`.
 */
function ecran(
  aides: [boolean, boolean, boolean][],
  { turquoise = TURQUOISE, jaune = JAUNE, blanc = BLANC }: { turquoise?: Couleur; jaune?: Couleur; blanc?: Couleur } = {},
): { img: Rgba; lignes: [number, number][] } {
  const data = new Uint8ClampedArray(W * H * 4);
  const peindre = (x: number, y: number, c: Couleur) => {
    const i = (y * W + x) * 4;
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  };
  const rect = (xa: number, ya: number, xb: number, yb: number, c: Couleur) => {
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) peindre(x, y, c);
  };
  rect(0, 0, W - 1, H - 1, turquoise);
  rect(X0, ENTETE[0], X1, ENTETE[1], jaune);
  rect(X0, PIED[0], X1, PIED[1], jaune);

  const pas = (PIED[0] - ENTETE[1]) / 11;
  const lignes: [number, number][] = [];
  for (let k = 0; k < 11; k++) {
    const y0 = Math.round(ENTETE[1] + 4 + k * pas), y1 = Math.round(y0 + pas - 6);
    const fond = k === 0 ? NOIR : blanc, trait = k === 0 ? blanc : NOIR;
    rect(X0, y0, X1, y1, fond);
    lignes.push([y0, y1]);
    const cy = Math.round((y0 + y1) / 2);
    [AIDES.abs, AIDES.tcs, AIDES.esp].forEach((f, j) => {
      const cx = Math.round(X0 + f * (X1 - X0));
      for (let dy = -9; dy <= 9; dy++) for (let dx = -9; dx <= 9; dx++) {
        const d = Math.sqrt(dx * dx + dy * dy);
        if ((d >= 6 && d <= 8) || (aides[k][j] && d <= 3)) peindre(cx + dx, cy + dy, trait);
      }
    });
  }
  return { img: { width: W, height: H, data }, lignes };
}

const AIDES_TEST: [boolean, boolean, boolean][] = Array.from({ length: 11 }, (_, k) =>
  [true, k % 2 === 1, k === 10]);

describe('detecterTableau', () => {
  it('trouve le tableau et ses 11 lignes', () => {
    const { img, lignes } = ecran(AIDES_TEST);
    const geo = detecterTableau(img);
    expect(geo).not.toBeNull();
    expect(geo!.x0).toBe(X0);
    expect(geo!.x1).toBe(X1);
    expect(geo!.lignes.map((l) => [l.y0, l.y1])).toEqual(lignes);
  });

  it('capture HDR ternie (Game Bar) : jaune olive, lignes grises', () => {
    const { img, lignes } = ecran(AIDES_TEST, HDR);
    const geo = detecterTableau(img);
    expect(geo?.x0).toBe(X0);
    expect(geo!.lignes.map((l) => [l.y0, l.y1])).toEqual(lignes);
    expect(geo!.lignes.map((l) => [AIDES.abs, AIDES.tcs, AIDES.esp].map((f) => lireAide(img, geo!, l, f)))).toEqual(AIDES_TEST);
  });

  it('autre écran → null', () => {
    const data = new Uint8ClampedArray(400 * 300 * 4).fill(128);
    expect(detecterTableau({ width: 400, height: 300, data })).toBeNull();
  });
});

describe('lireAide', () => {
  it('ronds pleins / vides, y compris sur la ligne sélectionnée (noire)', () => {
    const { img } = ecran(AIDES_TEST);
    const geo = detecterTableau(img)!;
    const lu = geo.lignes.map((l) => [AIDES.abs, AIDES.tcs, AIDES.esp].map((f) => lireAide(img, geo, l, f)));
    expect(lu).toEqual(AIDES_TEST);
  });
});

describe('empilerColonne / repartirLignes', () => {
  it('une cellule par ligne, texte rattaché par position verticale', () => {
    const { img } = ecran(AIDES_TEST);
    const geo = detecterTableau(img)!;
    const { image, cellules } = empilerColonne(img, geo, [0.672, 0.757]);
    expect(cellules).toHaveLength(11);
    expect(image.height).toBeGreaterThan(cellules[10].y1);
    // Cellule noire (ligne sélectionnée) inversée : fond blanc dans l'image empilée.
    const c = cellules[0];
    const i = ((Math.round((c.y0 + c.y1) / 2)) * image.width + 30) * 4;
    expect(image.data[i]).toBeGreaterThan(200);

    const lignes: LigneOcr[] = [
      { text: '01:20,279', y0: c.y0 + 2, y1: c.y1 - 2 },
      { text: '01:20,552', y0: cellules[1].y0, y1: cellules[1].y1 },
    ];
    expect(repartirLignes(lignes, cellules).slice(0, 3)).toEqual(['01:20,279', '01:20,552', '']);
  });
});

describe('lireCapture', () => {
  it('assemble temps, IP, boîte, voiture, pilote et assistances', async () => {
    const { img } = ecran(AIDES_TEST);
    // OCR factice : répond une ligne par cellule selon la colonne demandée.
    const ocr = async (im: Rgba, caracteres: string): Promise<LigneOcr[]> => {
      const geo = detecterTableau(img)!;
      const { cellules } = empilerColonne(img, geo, [0.672, 0.757]);
      expect(im.height).toBe(cellules[10].y1 + 25);
      return cellules.map((c, k) => ({
        y0: c.y0, y1: c.y1,
        text: caracteres.startsWith('0123456789:') ? `01:2${k},${100 + k}`
            : caracteres === '0123456789' ? '800'
            : caracteres === 'MEA' ? (k === 3 ? 'A' : 'ME')
            : `Joueur${k} & ©`,
      }));
    };
    const res = await lireCapture(img, ocr, parseTempsJeu);
    expect(res).not.toBeNull();
    const l = res!.lignes;
    expect(l).toHaveLength(11);
    expect(l[0]).toMatchObject({ rang: 1, pilote: 'Joueur0', pi: 800, tempsMs: 80_100, boite: 'ME', abs: true, tcs: false, esp: false });
    expect(l[3].boite).toBe('A');
    expect(l[10]).toMatchObject({ tcs: false, esp: true });
  });
});

describe('nettoyerPilote', () => {
  it('retire les icônes lues en fin de pseudo', () => {
    expect(nettoyerPilote('KIT RoyalBlue & ©')).toBe('KIT RoyalBlue');
    expect(nettoyerPilote('ICE CRYSTAL8619 w 4)')).toBe('ICE CRYSTAL8619');
    expect(nettoyerPilote('Glidelator')).toBe('Glidelator');
    expect(nettoyerPilote('&')).toBe('&');
  });
});
