import { describe, expect, it } from 'vitest';
import {
  alerteAncienRecord, analyserClassement, classeDepuisPi, formatTempsJeu,
  incoherencesClasses, memeVoiture, parseTempsJeu, suggererEpreuves, type LigneClassement,
} from './recordsMondiaux';

/** Top 11 relevé en jeu (S1, S-Cargo FE, déc. 2026) : la capture de référence. */
const VRAI_TOP: [string, string, number, boolean, string][] = [
  ['ESV Vini',       '01:20,279', 800, false, 'ME'],
  ['Jaixhs0',        '01:20,552', 800, false, 'ME'],
  ['KIT RoyalBlue',  '01:21,566', 800, false, 'M'],
  ['RED oDuAraujo',  '01:21,625', 800, true,  'ME'],
  ['ICE CRYSTAL8619','01:21,643', 800, true,  'M'],
  ['Glidelator',     '01:21,682', 800, true,  'ME'],
  ['DS LoneStar',    '01:21,721', 800, true,  'ME'],
  ['LiTakumi',       '01:21,735', 800, true,  'M'],
  ['AsleepSage4685', '01:21,788', 800, true,  'A'],
  ['RED kairii',     '01:21,902', 800, false, 'ME'],
  ['NekoBlackTea',   '01:21,969', 800, true,  'ME'],
];

function top(): LigneClassement[] {
  return VRAI_TOP.map(([pilote, t, pi, tcs, boite], i) => ({
    rang: i + 1, pilote, voiture: 'S-Cargo FE', pi, tempsMs: parseTempsJeu(t),
    abs: true, tcs, esp: false, boite: boite as LigneClassement['boite'],
  }));
}

describe('parseTempsJeu / formatTempsJeu', () => {
  it('format du jeu', () => {
    expect(parseTempsJeu('01:20,279')).toBe(80_279);
    expect(formatTempsJeu(80_279)).toBe('01:20,279');
    expect(formatTempsJeu(605_004)).toBe('10:05,004');
  });
  it('variantes de lecture OCR', () => {
    expect(parseTempsJeu('1:20,279')).toBe(80_279);
    expect(parseTempsJeu('01:20.279')).toBe(80_279);
    expect(parseTempsJeu(' 01 : 20 , 279 ')).toBe(80_279);
  });
  it('illisible → null', () => {
    expect(parseTempsJeu('')).toBeNull();
    expect(parseTempsJeu('01:75,000')).toBeNull();
    expect(parseTempsJeu('020218')).toBeNull();
  });
});

describe('classeDepuisPi', () => {
  it('bornes FH6', () => {
    expect(classeDepuisPi(400)).toBe('D');
    expect(classeDepuisPi(401)).toBe('C');
    expect(classeDepuisPi(700)).toBe('A');
    expect(classeDepuisPi(800)).toBe('S1');
    expect(classeDepuisPi(801)).toBe('S2');
    expect(classeDepuisPi(998)).toBe('R');
  });
  it('X et valeurs aberrantes → null', () => {
    expect(classeDepuisPi(999)).toBeNull();
    expect(classeDepuisPi(99)).toBeNull();
    expect(classeDepuisPi(null)).toBeNull();
  });
});

describe('memeVoiture', () => {
  it('tolère une lettre mal lue', () => {
    expect(memeVoiture('S-Cargo FE', 's cargo fe')).toBe(true);
    expect(memeVoiture('S-Cargo FE', 'S-Carg0 FE')).toBe(true);
    expect(memeVoiture('Supra', 'Supro')).toBe(true);
  });
  it('voitures différentes', () => {
    expect(memeVoiture('S-Cargo FE', 'Civic Type R')).toBe(false);
    expect(memeVoiture('', '')).toBe(false);
  });
});

describe('analyserClassement — capture de référence', () => {
  it('retient le 1er, signale le détachement du 2e, écarte la boîte auto du 9e', () => {
    const a = analyserClassement(top());
    expect(a.classe).toBe('S1');
    expect(a.proposition).toBe(0);
    expect(a.alertes).toEqual([]);
    // 0,273 s d'avance pour le 1er : moins que 0,5 % → pas d'alerte.
    expect(a.lignes[0].signalements).toEqual([]);
    expect(a.lignes[1].signalements.map((s) => s.code)).toEqual(['detache']);
    expect(a.lignes[8].signalements.map((s) => s.code)).toEqual(['boite-auto']);
    expect(a.lignes.filter((l) => l.exclue).map((l) => l.rang)).toEqual([9]);
  });
});

describe('analyserClassement — critères objectifs', () => {
  it('ABS + TCS + ESP → exclu, record = suivant', () => {
    const l = top();
    l[0] = { ...l[0], tcs: true, esp: true };
    const a = analyserClassement(l);
    expect(a.lignes[0].exclue).toBe(true);
    expect(a.lignes[0].signalements[0].code).toBe('trois-aides');
    expect(a.proposition).toBe(1);
  });

  it('IP jusqu’à 5 sous le maximum → accepté', () => {
    const l = top();
    l[0] = { ...l[0], pi: 795 };
    const a = analyserClassement(l);
    expect(a.lignes[0].signalements.filter((s) => s.code === 'pi-pas-max')).toEqual([]);
    expect(a.proposition).toBe(0);
  });

  it('IP plus de 5 sous le maximum → exclu', () => {
    const l = top();
    l[0] = { ...l[0], pi: 784 };
    const a = analyserClassement(l);
    expect(a.lignes[0].signalements[0].code).toBe('pi-pas-max');
    expect(a.proposition).toBe(1);
  });

  it('drag (piLibre) : IP sous le maximum accepté, hors classe toujours exclu', () => {
    const l = top();
    l[0] = { ...l[0], pi: 760 };
    l[1] = { ...l[1], pi: 690 };
    const a = analyserClassement(l, { piLibre: true });
    expect(a.lignes[0].signalements.filter((s) => s.code === 'pi-pas-max')).toEqual([]);
    expect(a.lignes[1].signalements[0].code).toBe('hors-classe');
    expect(a.proposition).toBe(0);
  });

  it('IP hors classe → exclu', () => {
    const l = top();
    l[0] = { ...l[0], pi: 900 };
    const a = analyserClassement(l);
    expect(a.classe).toBe('S1');
    expect(a.lignes[0].signalements[0].code).toBe('hors-classe');
  });

  it('IP illisible → simple alerte, le temps reste retenu', () => {
    const l = top();
    l[0] = { ...l[0], pi: null };
    const a = analyserClassement(l);
    expect(a.lignes[0].exclue).toBe(false);
    expect(a.proposition).toBe(0);
  });

  it('classe imposée', () => {
    const a = analyserClassement(top(), { classe: 'S2' });
    expect(a.classe).toBe('S2');
    expect(a.lignes.every((l) => l.signalements.some((s) => s.code === 'hors-classe'))).toBe(true);
    expect(a.proposition).toBeNull();
  });

  it('temps illisible → exclu', () => {
    const l = top();
    l[0] = { ...l[0], tempsMs: null };
    expect(analyserClassement(l).proposition).toBe(1);
  });
});

describe('analyserClassement — temps détaché', () => {
  it('tricheur loin devant avec la même voiture → alerte, mais reste proposé', () => {
    const l = top();
    l[0] = { ...l[0], tempsMs: 76_000 };
    const a = analyserClassement(l);
    expect(a.lignes[0].signalements.map((s) => s.code)).toEqual(['detache']);
    expect(a.lignes[0].exclue).toBe(false);
    expect(a.proposition).toBe(0);
  });

  it('voiture unique dans le top : pas de comparaison, mais alerte', () => {
    const l = top();
    l[0] = { ...l[0], voiture: 'Porsche 911 Turbo 1982', tempsMs: 76_000 };
    const a = analyserClassement(l);
    expect(a.lignes[0].signalements.map((s) => s.code)).toEqual(['voiture-unique']);
    expect(a.lignes[0].exclue).toBe(false);
    expect(a.lignes[1].signalements.map((s) => s.code)).not.toContain('voiture-unique');
  });

  it('boîte automatique → exclue, record = suivant', () => {
    const l = top();
    l[0] = { ...l[0], boite: 'A' };
    const a = analyserClassement(l);
    expect(a.lignes[0].exclue).toBe(true);
    expect(a.proposition).toBe(1);
  });

  it('temps dans le désordre → alerte de lecture', () => {
    const l = top();
    l[3] = { ...l[3], tempsMs: 70_000 };
    expect(analyserClassement(l).alertes).toHaveLength(1);
  });
});

describe('alerteAncienRecord', () => {
  it('plus lent que l’ancien', () => {
    expect(alerteAncienRecord(80_500, 80_279)).toMatch(/Plus lent/);
  });
  it('beaucoup plus rapide', () => {
    expect(alerteAncienRecord(77_000, 80_279)).toMatch(/3 %/);
  });
  it('amélioration normale ou pas d’ancien', () => {
    expect(alerteAncienRecord(80_000, 80_279)).toBeNull();
    expect(alerteAncienRecord(80_000, null)).toBeNull();
  });
});

describe('incoherencesClasses', () => {
  it('B plus rapide que A', () => {
    expect(incoherencesClasses({ C: 90_000, B: 84_000, A: 85_000, S1: 80_000 })).toEqual(['B', 'A']);
  });
  it('ordre normal', () => {
    expect(incoherencesClasses({ D: 95_000, C: 90_000, R: 70_000 })).toEqual([]);
  });
});

describe('suggererEpreuves', () => {
  const records = [
    { track_id: 1, car_class: 'D', time_ms: 100000 }, { track_id: 1, car_class: 'S1', time_ms: 80000 },
    { track_id: 2, car_class: 'D', time_ms: 103000 }, { track_id: 2, car_class: 'S1', time_ms: 83000 },
    { track_id: 3, car_class: 'D', time_ms: 200000 }, { track_id: 3, car_class: 'S1', time_ms: 160000 },
  ];

  it('reconnaît l’épreuve dont les records sont les plus proches', () => {
    const s = suggererEpreuves({ D: 99500, S1: 79800 }, records);
    expect(s[0]).toMatchObject({ trackId: 1, classes: 2, sure: true });
    expect(s.map((x) => x.trackId)).toEqual([1, 2]);
  });

  it('pas sûre quand deux épreuves sont aussi proches', () => {
    const s = suggererEpreuves({ D: 101500, S1: 81500 }, records);
    expect(s[0].sure).toBe(false);
  });

  it('rien quand aucune épreuve ne colle (épreuve sans record)', () => {
    expect(suggererEpreuves({ D: 150000, S1: 120000 }, records)).toEqual([]);
    expect(suggererEpreuves({}, records)).toEqual([]);
  });

  it('une seule classe relevée suffit', () => {
    expect(suggererEpreuves({ S1: 160500 }, records)[0]).toMatchObject({ trackId: 3, sure: true });
  });
});
