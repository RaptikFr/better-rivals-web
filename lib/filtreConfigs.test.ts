import { describe, expect, it } from 'vitest';
import { FILTRE_VIDE, ajusterFiltre, filtrerConfigsCascade, optionsFiltre, rechercherLibelles, type ConfigFiltrable } from './filtreConfigs';

const cfg = (trackId: number, carOrdinal: number, carClass: string, drivetrain: string): ConfigFiltrable => ({
  trackId, trackName: `Circuit ${trackId}`, carOrdinal, carLabel: `Voiture ${carOrdinal}`, carClass, drivetrain,
});

const configs = [
  cfg(1, 10, 'A', 'RWD'),
  cfg(1, 11, 'S1', 'AWD'),
  cfg(1, 10, 'S1', 'AWD'),
  cfg(2, 12, 'B', 'FWD'),
];

describe('filtreConfigs', () => {
  it('propose chaque niveau d’après les niveaux au-dessus', () => {
    const o = optionsFiltre(configs, { ...FILTRE_VIDE, trackId: 1, carClass: 'S1' });
    expect(o.circuits.map(c => c.id)).toEqual([1, 2]);
    expect(o.classes).toEqual(['A', 'S1']);
    expect(o.transmissions).toEqual(['AWD']);
    expect(o.voitures.map(v => v.ordinal)).toEqual([10, 11]);
  });

  it('filtre sur tous les niveaux renseignés', () => {
    expect(filtrerConfigsCascade(configs, { ...FILTRE_VIDE, trackId: 1, carOrdinal: 10 })).toHaveLength(2);
    expect(filtrerConfigsCascade(configs, FILTRE_VIDE)).toHaveLength(4);
  });

  it('remet à « tous » les niveaux devenus impossibles', () => {
    const f = ajusterFiltre(configs, { trackId: 2, carClass: 'S1', drivetrain: 'AWD', carOrdinal: 10 });
    expect(f).toEqual({ trackId: 2, carClass: null, drivetrain: null, carOrdinal: null });
    const g = ajusterFiltre(configs, { trackId: 1, carClass: 'A', drivetrain: null, carOrdinal: 11 });
    expect(g.carOrdinal).toBeNull();
  });

  it('recherche mot par mot sans accents', () => {
    const items = ['Porsche 911 GT3', 'Nissan Skyline GT-R'];
    expect(rechercherLibelles(items, x => x, 'gt skyline')).toEqual(['Nissan Skyline GT-R']);
    expect(rechercherLibelles(items, x => x, '')).toEqual(items);
  });
});
