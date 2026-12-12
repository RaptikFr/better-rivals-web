import { describe, expect, it } from 'vitest';
import { filtrerEpreuves, normaliserRecherche } from './rechercheEpreuve';

const E = [
  { id: 1, name: 'Circuit de l’autoroute', type: 'Course sur route', is_official: true },
  { id: 2, name: 'Circuit de Narai-Juku', type: 'Course sur route', is_official: true },
  { id: 3, name: 'Charge de Shuto', type: 'Course de rue', is_official: true },
  { id: 4, name: 'Sprint de Shirakawa', type: 'Course de rue', is_official: true },
];

describe('recherche d’épreuve', () => {
  it('ignore accents, casse, apostrophes et tirets', () => {
    expect(normaliserRecherche('Circuit de l’Autoroute')).toBe('circuit de l autoroute');
    expect(normaliserRecherche('Narai-Juku')).toBe('narai juku');
  });

  it('tous les mots, dans n’importe quel ordre', () => {
    expect(filtrerEpreuves(E, 'narai').map((e) => e.id)).toEqual([2]);
    expect(filtrerEpreuves(E, "l'autoroute").map((e) => e.id)).toEqual([1]);
    expect(filtrerEpreuves(E, 'juku narai').map((e) => e.id)).toEqual([2]);
    expect(filtrerEpreuves(E, 'shi').map((e) => e.id)).toEqual([4]);
    expect(filtrerEpreuves(E, 'rue').map((e) => e.id)).toEqual([3, 4]);
    expect(filtrerEpreuves(E, '')).toHaveLength(4);
  });
});
