import { describe, expect, it } from 'vitest';
import { POP_HZ, PopVariety } from './pops.ts';

describe('pops for key presses', () => {
  const pops = (seed: number, n: number) => {
    const variety = new PopVariety(seed);
    return Array.from({ length: n }, () => variety.next());
  };

  it('keeps every pop inside a narrow band of pitch and loudness', () => {
    for (const p of pops(1, 500)) {
      expect(p.hz).toBeGreaterThanOrEqual(POP_HZ.low);
      expect(p.hz).toBeLessThanOrEqual(POP_HZ.high);
      expect(p.level).toBeGreaterThanOrEqual(0.75);
      expect(p.level).toBeLessThanOrEqual(1);
    }
  });

  it('makes each pop a little different, using the whole band', () => {
    const hz = pops(2, 500).map((p) => p.hz);
    expect(Math.min(...hz)).toBeLessThan(POP_HZ.low * 1.05);
    expect(Math.max(...hz)).toBeGreaterThan(POP_HZ.high * 0.95);
    for (let i = 1; i < hz.length; i++) expect(hz[i]).not.toBe(hz[i - 1]);
  });

  it('has no drift: the second half is pitched like the first', () => {
    const hz = pops(3, 2000).map((p) => Math.log(p.hz));
    const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(Math.abs(mean(hz.slice(0, 1000)) - mean(hz.slice(1000)))).toBeLessThan(0.02);
  });

  it('plays the same pops again for the same seed', () => {
    expect(pops(5, 40)).toEqual(pops(5, 40));
  });
});
