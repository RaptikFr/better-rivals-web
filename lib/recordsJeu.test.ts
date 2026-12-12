import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase-admin', () => ({ supabaseAdmin: {} }));
const { estClasseRival, formatEcartRecordJeu } = await import('./recordsJeu');

describe('recordsJeu', () => {
  it('écart signé au record du jeu', () => {
    expect(formatEcartRecordJeu(81_619, 80_279)).toBe('+1,340 s');
    expect(formatEcartRecordJeu(80_159, 80_279)).toBe('−0,120 s');
    expect(formatEcartRecordJeu(80_279, 80_279)).toBe('±0,000 s');
  });
  it('classes avec rivaux en jeu seulement', () => {
    expect(estClasseRival('S1')).toBe(true);
    expect(estClasseRival('X')).toBe(false);
  });
});
