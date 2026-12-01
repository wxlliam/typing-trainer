import { describe, expect, it } from 'vitest';
import { lineChart } from './charts.ts';

describe('lineChart', () => {
  const draw = (ys: number[], max?: number): string =>
    lineChart(
      ys.map((y) => ({ y, tip: String(y) })),
      { format: (v) => v.toFixed(0), label: 'test', max },
    );

  it('still draws when every point sits on the top of the scale', () => {
    // Three runs, all 100% accurate, on a scale that stops at 100.
    expect(draw([100, 100, 100], 100)).not.toContain('NaN');
  });

  it('still draws when every point is the same value', () => {
    expect(draw([70, 70])).not.toContain('NaN');
    expect(draw([0])).not.toContain('NaN');
  });
});
