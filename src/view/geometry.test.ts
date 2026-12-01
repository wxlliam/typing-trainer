import { describe, expect, it } from 'vitest';
import { HINT_H, computeGeometry, layoutLine } from './geometry.ts';

describe('layoutLine', () => {
  it('fits whole words, each followed by a space, into the column limit', () => {
    // "the cat " is exactly 8 columns; "sat" does not fit.
    expect(layoutLine(['the', 'cat', 'sat', 'on'], 0, 8)).toEqual({ start: 0, count: 2, cols: [0, 4], length: 8 });
  });

  it('starts from the given word', () => {
    expect(layoutLine(['the', 'cat', 'sat', 'on'], 2, 8)).toEqual({ start: 2, count: 2, cols: [0, 4], length: 7 });
  });

  it('always takes at least one word, even one too long for the line', () => {
    expect(layoutLine(['extraordinarily'], 0, 8).count).toBe(1);
  });

  it('stops when it runs out of words', () => {
    expect(layoutLine(['the'], 0, 80)).toEqual({ start: 0, count: 1, cols: [0], length: 4 });
  });
});

describe('computeGeometry', () => {
  it('centres the text band and keeps it between the top bar and the keyboard', () => {
    const g = computeGeometry({ width: 1440, height: 900 }, 17);
    expect(g.bandX).toBeCloseTo((1440 - g.cols * 17) / 2, 0);
    expect(g.bandY).toBeGreaterThan(84);
    expect(g.bandY + 3 * g.lineH).toBeLessThan(g.kbY);
    expect(g.kbScale).toBe(1);
  });

  it('limits the line length on very wide screens and shrinks it on narrow ones', () => {
    expect(computeGeometry({ width: 3000, height: 1200 }, 17).cols).toBe(58);
    expect(computeGeometry({ width: 700, height: 900 }, 17).cols).toBe(Math.floor((700 - 120) / 17));
  });

  it('shrinks the keyboard to fit a small window', () => {
    const g = computeGeometry({ width: 500, height: 500 }, 17);
    expect(g.kbScale).toBeLessThan(1);
    expect(g.kbX).toBeGreaterThanOrEqual(0);
    expect(g.kbY + g.kbH * g.kbScale).toBeLessThanOrEqual(500);
  });

  it('leaves room for the hint line and the control rows between the text and the keyboard', () => {
    for (const width of [560, 1440]) {
      for (const height of [600, 700, 900, 1300]) {
        const g = computeGeometry({ width, height }, 17);
        const at = `${width}x${height}`;
        expect(g.controlsY, at).toBe(g.kbY - g.controlsH);
        expect(g.bandY, at).toBeGreaterThanOrEqual(84);
        expect(g.bandY + 3 * g.lineH + HINT_H, at).toBeLessThanOrEqual(g.controlsY);
        expect(g.kbY + g.kbH * g.kbScale, at).toBeLessThanOrEqual(height);
      }
    }
  });

  it('gives the controls a third row when the window is too narrow for two', () => {
    const wide = computeGeometry({ width: 1440, height: 900 }, 17);
    const narrow = computeGeometry({ width: 560, height: 900 }, 17);
    expect(narrow.controlsH).toBeGreaterThan(wide.controlsH);
    expect(narrow.controlsW).toBe(560 - 48);
    expect(wide.controlsW).toBe(wide.kbW);
    expect(wide.controlsX).toBe(wide.kbX);
  });
});
