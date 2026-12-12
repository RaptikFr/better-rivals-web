import { describe, expect, it } from 'vitest';
import { crc32, creerXlsx, nomColonne, zipStocke } from './xlsx';
import { feuillesRecords } from './recordsMondiaux';

const texte = (s: string) => new TextEncoder().encode(s);

/** Relit les entrées d'un zip stocké via son répertoire central. */
function lireZip(zip: Uint8Array): Map<string, string> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const fin = zip.length - 22;
  expect(v.getUint32(fin, true)).toBe(0x06054b50);
  const n = v.getUint16(fin + 10, true);
  let p = v.getUint32(fin + 16, true);
  const sortie = new Map<string, string>();
  for (let i = 0; i < n; i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50);
    const crc = v.getUint32(p + 16, true);
    const taille = v.getUint32(p + 20, true);
    const lNom = v.getUint16(p + 28, true);
    const local = v.getUint32(p + 42, true);
    const nom = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + lNom));
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    const debut = local + 30 + v.getUint16(local + 26, true);
    const data = zip.subarray(debut, debut + taille);
    expect(crc32(data)).toBe(crc);
    sortie.set(nom, new TextDecoder().decode(data));
    p += 46 + lNom;
  }
  return sortie;
}

describe('xlsx', () => {
  it('crc32 de référence', () => {
    expect(crc32(texte('123456789'))).toBe(0xcbf43926);
  });

  it('noms de colonnes', () => {
    expect([0, 25, 26, 27, 701, 702].map(nomColonne)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });

  it('zip relisible', () => {
    const z = lireZip(zipStocke([{ nom: 'a.txt', data: texte('bonjour') }, { nom: 'b/c.xml', data: texte('<x/>') }]));
    expect([...z.entries()]).toEqual([['a.txt', 'bonjour'], ['b/c.xml', '<x/>']]);
  });

  it('classeur : parties requises, texte échappé, nombres', () => {
    const z = lireZip(creerXlsx([{ nom: 'Tri/age', lignes: [['Nom', 'Temps'], ['Circuit d\'Edo <& "x"', 80279]] }]));
    expect([...z.keys()]).toEqual(expect.arrayContaining([
      '[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml',
    ]));
    expect(z.get('xl/workbook.xml')).toContain('name="Tri age"');
    const f = z.get('xl/worksheets/sheet1.xml')!;
    expect(f).toContain('Circuit d\'Edo &lt;&amp; &quot;x&quot;');
    expect(f).toContain('<c r="B2"><v>80279</v></c>');
    expect(f).toContain('<c r="A1" s="1" t="inlineStr">');
  });
});

describe('feuillesRecords', () => {
  const epreuves = [
    { id: 97, name: 'Circuit de Yukimi', type: 'Course sur route', is_official: true },
    { id: 1, name: 'Circuit d\'autoroute', type: 'Course sur route', is_official: true },
    { id: 50, name: 'Communautaire', type: 'Course sur route', is_official: false },
  ];
  const records = [
    { track_id: 1, car_class: 'S1', time_ms: 80279, updated_at: '2026-12-10T10:00:00Z' },
    { track_id: 1, car_class: 'D', time_ms: 95000, updated_at: '2026-06-01T10:00:00Z' },
    { track_id: 12345, car_class: 'A', time_ms: 61000, updated_at: null },
  ];

  it('tableau : officielles même vides, épreuves inconnues conservées', () => {
    const [tableau, detail] = feuillesRecords(epreuves, records);
    expect(tableau.lignes[0]).toEqual(['Épreuve', 'Type', 'Officielle', 'D', 'C', 'B', 'A', 'S1', 'S2', 'R', 'Dernière mise à jour']);
    const noms = tableau.lignes.slice(1).map((l) => l[0]);
    expect(noms).toEqual(['Épreuve #12345', 'Circuit d\'autoroute', 'Circuit de Yukimi']);
    const autoroute = tableau.lignes.find((l) => l[0] === 'Circuit d\'autoroute')!;
    expect(autoroute.slice(3, 10)).toEqual(['01:35,000', '', '', '', '01:20,279', '', '']);
    expect(autoroute[10]).toBe('10/12/2026');
    expect(detail.lignes).toHaveLength(4);
    expect(detail.lignes[1]).toEqual([1, 'Circuit d\'autoroute', 'D', '01:35,000', 95000, '2026-06-01T10:00:00Z']);
  });

  it('historique : évolution signée, plus récent d’abord, suppression', () => {
    const feuilles = feuillesRecords(epreuves, records, [
      { track_id: 1, car_class: 'S1', time_ms: 81619, valid_from: '2026-06-01T10:00:00Z', replaced_at: '2026-12-10T10:00:00Z', new_time_ms: 80279 },
      { track_id: 1, car_class: 'D', time_ms: 94000, valid_from: null, replaced_at: '2026-12-11T10:00:00Z', new_time_ms: 95000 },
      { track_id: 97, car_class: 'A', time_ms: 61000, valid_from: null, replaced_at: '2026-12-01T10:00:00Z', new_time_ms: null },
    ]);
    const h = feuilles[2];
    expect(h.nom).toBe('Historique');
    expect(h.lignes.slice(1).map((l) => [l[0], l[2], l[6], l[7]])).toEqual([
      ['11/12/2026', 'D', '+1,000 s', '+1,06 %'],
      ['10/12/2026', 'S1', '−1,340 s', '−1,64 %'],
      ['01/12/2026', 'A', 'supprimé', ''],
    ]);
  });
});
