import { describe, expect, it } from 'vitest';
import { PRE_DELAY_S, reverbTail } from './reverb.ts';

const energy = (x: Float32Array, from: number, to: number): number => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i]! * x[i]!;
  return sum;
};

describe('reverb tail', () => {
  const rate = 8000;
  const tail = reverbTail(rate, 2, 1);

  it('lasts as long as asked', () => {
    expect(tail.length).toBe(rate * 2);
  });

  it('has a total energy of one, so the echo is about as loud as the sound that made it', () => {
    expect(energy(tail, 0, tail.length)).toBeCloseTo(1, 4);
  });

  it('is silent for a moment first, so the echo does not blur the start of a note', () => {
    expect(energy(tail, 0, Math.floor(rate * PRE_DELAY_S))).toBe(0);
  });

  it('dies away: the last quarter holds under a hundredth of the first quarter', () => {
    const q = tail.length / 4;
    expect(energy(tail, 3 * q, 4 * q)).toBeLessThan(energy(tail, 0, q) * 0.01);
  });

  it('ends at silence, so the echo does not stop with a click', () => {
    expect(Math.abs(tail[tail.length - 1]!)).toBeLessThan(1e-4);
  });

  it('is the same for the same seed and different for another (one per ear)', () => {
    expect(reverbTail(rate, 2, 1)).toEqual(tail);
    expect(reverbTail(rate, 2, 2)).not.toEqual(tail);
  });
});
