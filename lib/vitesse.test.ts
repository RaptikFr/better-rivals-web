import { describe, expect, it } from 'vitest';
import { formatVitesse, vitesseMaxValide, vitesseMoyenneKmh, vmaxDepuisTrace } from './vitesse';

describe('vitesseMoyenneKmh', () => {
  it('longueur / temps', () => {
    // 4 km en 1:20.000 → 180 km/h
    expect(vitesseMoyenneKmh(4, 80_000)).toBeCloseTo(180, 6);
  });
  it('null sans longueur ou sans temps', () => {
    expect(vitesseMoyenneKmh(null, 80_000)).toBeNull();
    expect(vitesseMoyenneKmh(0, 80_000)).toBeNull();
    expect(vitesseMoyenneKmh(4, 0)).toBeNull();
  });
});

describe('vitesseMaxValide', () => {
  it('arrondit au dixième', () => {
    expect(vitesseMaxValide(287.4567, 4, 80_000)).toBe(287.5);
    expect(vitesseMaxValide('250', 4, 80_000)).toBe(250);
  });
  it('absente → null', () => {
    expect(vitesseMaxValide(undefined, 4, 80_000)).toBeNull();
    expect(vitesseMaxValide(null, 4, 80_000)).toBeNull();
    expect(vitesseMaxValide('', 4, 80_000)).toBeNull();
  });
  it('aberrante → null', () => {
    expect(vitesseMaxValide('abc', 4, 80_000)).toBeNull();
    expect(vitesseMaxValide(-5, 4, 80_000)).toBeNull();
    expect(vitesseMaxValide(0, 4, 80_000)).toBeNull();
    expect(vitesseMaxValide(601, 4, 80_000)).toBeNull();
    expect(vitesseMaxValide(Infinity, 4, 80_000)).toBeNull();
  });
  it('pic sous la moyenne du tour → null (marge 5 %)', () => {
    // moyenne 180 km/h
    expect(vitesseMaxValide(150, 4, 80_000)).toBeNull();
    expect(vitesseMaxValide(172, 4, 80_000)).toBe(172);
  });
  it('longueur inconnue → seules les bornes absolues', () => {
    expect(vitesseMaxValide(40, null, 80_000)).toBe(40);
  });
});

describe('vmaxDepuisTrace', () => {
  it('max du tableau', () => {
    expect(vmaxDepuisTrace([120, 250.04, 180])).toBe(250);
  });
  it('vide ou absurde → null', () => {
    expect(vmaxDepuisTrace([])).toBeNull();
    expect(vmaxDepuisTrace([0, 0])).toBeNull();
    expect(vmaxDepuisTrace([700])).toBeNull();
  });
});

describe('formatVitesse', () => {
  it('entier par défaut, décimales à la demande', () => {
    expect(formatVitesse(287.4)).toBe('287 km/h');
    expect(formatVitesse(172.36, 1)).toBe('172,4 km/h');
  });
  it('tiret si inconnue', () => {
    expect(formatVitesse(null)).toBe('—');
    expect(formatVitesse(undefined, 1)).toBe('—');
  });
});
