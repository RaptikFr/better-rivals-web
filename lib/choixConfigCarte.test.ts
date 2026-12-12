import { describe, expect, it } from 'vitest';
import { configParDefaut, filtrerConfigs, libelleConfig } from './choixConfigCarte';

const cfg = (key: string, carLabel: string, carClass = 'S1', drivetrain = 'AWD') => ({ key, carLabel, carClass, drivetrain });
const porscheS1 = cfg('S1|AWD|1', '2021 Porsche 911 Turbo S');
const porscheA  = cfg('A|RWD|1', '2021 Porsche 911 Turbo S', 'A', 'RWD');
const lancer    = cfg('S1|AWD|2', '2008 Mitsubishi Lancer Évolution X');
const dispo = [lancer, porscheS1, porscheA];
const aucune = () => false;

describe('configParDefaut', () => {
  it('garde le choix fait dans la carte', () => {
    expect(configParDefaut(dispo, { choix: 'A|RWD|1', voiture: '2008 Mitsubishi Lancer Évolution X', mienne: aucune })).toBe(porscheA);
  });

  it('prend la voiture des filtres, de préférence une config à moi', () => {
    expect(configParDefaut(dispo, { choix: null, voiture: '2021 Porsche 911 Turbo S', mienne: aucune })).toBe(porscheS1);
    expect(configParDefaut(dispo, { choix: null, voiture: '2021 Porsche 911 Turbo S', mienne: c => c === porscheA })).toBe(porscheA);
  });

  it('choix périmé ou voiture absente : config à moi, sinon la première', () => {
    expect(configParDefaut(dispo, { choix: 'disparue', voiture: 'Inconnue', mienne: c => c === porscheS1 })).toBe(porscheS1);
    expect(configParDefaut(dispo, { choix: null, voiture: null, mienne: aucune })).toBe(lancer);
    expect(configParDefaut([], { choix: null, voiture: null, mienne: aucune })).toBeNull();
  });
});

describe('filtrerConfigs', () => {
  it('cherche sans accents ni casse, mot par mot', () => {
    expect(filtrerConfigs(dispo, 'evolution')).toEqual([lancer]);
    expect(filtrerConfigs(dispo, 'porsche rwd')).toEqual([porscheA]);
    expect(filtrerConfigs(dispo, '  ')).toEqual(dispo);
  });

  it('libellé du sélecteur', () => {
    expect(libelleConfig(porscheA)).toBe('2021 Porsche 911 Turbo S · A/RWD');
  });
});
