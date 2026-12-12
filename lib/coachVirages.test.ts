import { describe, expect, it } from 'vitest';
import type { TraceSamples } from './lap-validation';
import type { Virage } from './circuitGeometry';
import { analyserVirages, conseilsVirage, viragesDuTour, type MesuresVirage } from './coachVirages';

const L = 1000; // longueur géométrique du tracé (m)

function virage(numero: number, debut: number, apex: number, fin: number): Virage {
  return {
    numero, direction: 'droite', distDebutM: debut, distApexM: apex, distFinM: fin,
    angleDeg: 90, rayonMinM: 25, apex: { x: 0, z: 0 }, normale: { x: 0, z: 1 },
  };
}

/**
 * Tour synthétique : 200 km/h, freinage à `freinM` jusqu'à `apexKmh` à 450 m,
 * plein gaz dès `gazM`, retour à 200 km/h. Le compteur `d` sous-compte de 15 %
 * comme la vraie télémétrie (les fractions restent justes).
 */
function tour(freinM: number, apexKmh: number, gazM: number): TraceSamples {
  const d: number[] = [], t: number[] = [], v: number[] = [], thr: number[] = [], brk: number[] = [], str: number[] = [];
  let temps = 0;
  for (let x = 0; x <= L; x += 5) {
    let vit = 200, gaz = 100, frein = 0;
    if (x >= freinM && x < 450) {
      vit = 200 - (200 - apexKmh) * (x - freinM) / (450 - freinM); gaz = 0; frein = 80;
    } else if (x >= 450 && x < gazM) {
      vit = apexKmh; gaz = 40;
    } else if (x >= gazM) {
      vit = Math.min(200, apexKmh + (x - gazM) * 0.5);
    }
    if (x > 0) temps += 5 / (vit / 3.6);
    d.push(x * 0.85); t.push(temps); v.push(vit); thr.push(gaz); brk.push(frein); str.push(0);
  }
  return { d, t, v, thr, brk, str };
}

describe('viragesDuTour', () => {
  it('place les virages en fractions, zones sans chevauchement', () => {
    const vt = viragesDuTour([virage(1, 400, 450, 500), virage(2, 560, 580, 600)], L);
    expect(vt[0]).toMatchObject({ numero: 1, type: 'épingle', debut: 0.4, apex: 0.45, fin: 0.5, zoneDebut: 0.2 });
    // Ligne droite de 60 m : un tiers (20 m) à la sortie du virage 1.
    expect(vt[0].zoneFin).toBe(0.52);
    expect(vt[1].zoneDebut).toBe(0.52);
    expect(vt[1].zoneFin).toBe(0.7);
  });

  it('laisse hors zone le milieu d\'une longue ligne droite', () => {
    const vt = viragesDuTour([virage(1, 100, 120, 150), virage(2, 800, 820, 850)], L);
    expect(vt[0].zoneFin).toBe(0.25);   // 150 + 100
    expect(vt[1].zoneDebut).toBe(0.6);  // 800 − 200
  });

  it('borne les zones au tracé', () => {
    const vt = viragesDuTour([virage(1, 50, 80, 120), virage(2, 950, 970, 990)], L);
    expect(vt[0].zoneDebut).toBe(0);
    expect(vt[1].zoneFin).toBe(1);
  });

  it('vide sans longueur ou sans virage', () => {
    expect(viragesDuTour([], L)).toEqual([]);
    expect(viragesDuTour([virage(1, 1, 2, 3)], 0)).toEqual([]);
  });
});

describe('analyserVirages', () => {
  const vt = viragesDuTour([virage(1, 400, 450, 500)], L);

  it('mesure le freinage, la corde et le plein gaz en mètres réels', () => {
    const r = analyserVirages(tour(320, 90, 470), null, vt, L);
    const m = r.virages[0].toi;
    expect(m.apexKmh).toBe(90);
    expect(m.freinageM).toBe(80);   // 400 − 320
    expect(m.pleinGazM).toBe(20);   // 470 − 450
    expect(r.virages[0].deltaMs).toBeNull();
    expect(r.pireNumero).toBeNull();
  });

  it('compare à la référence et explique la perte', () => {
    const r = analyserVirages(tour(300, 80, 500), tour(330, 95, 465), vt, L);
    const v = r.virages[0];
    expect(v.deltaMs).toBeGreaterThan(50);
    expect(r.pireNumero).toBe(1);
    expect(r.perteTotaleMs).toBe(v.deltaMs);
    expect(v.tips[0]).toBe('Tu freines 30 m plus tôt.');
    expect(v.tips[1]).toContain('15 km/h moins vite à la corde');
  });

  it('pas de conseil quand on va plus vite que la référence', () => {
    const r = analyserVirages(tour(330, 95, 465), tour(300, 80, 500), vt, L);
    expect(r.virages[0].deltaMs).toBeLessThan(0);
    expect(r.virages[0].tips).toEqual([]);
    expect(r.pireNumero).toBeNull();
  });
});

describe('conseilsVirage', () => {
  const base: MesuresVirage = { tempsMs: 5000, entreeKmh: 180, apexKmh: 90, sortieKmh: 140, freinageM: 80, pleinGazM: 20 };

  it('plein gaz tardif', () => {
    expect(conseilsVirage({ ...base, pleinGazM: 50 }, base)).toEqual(['Tu remets plein gaz 30 m plus tard après la corde.']);
  });

  it('perte héritée du virage précédent', () => {
    expect(conseilsVirage({ ...base, entreeKmh: 170 }, base)[0]).toContain('virage précédent');
  });

  it('freinage là où la référence ne freine pas', () => {
    expect(conseilsVirage(base, { ...base, freinageM: null })[0]).toContain('sans freiner');
  });
});
