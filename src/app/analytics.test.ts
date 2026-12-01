import { describe, expect, it } from 'vitest';
import { referenceBigramFreq } from '../core/gen/words.ts';
import { WeaknessModel } from '../core/model/model.ts';
import { COMMON_BIGRAMS, pickFrom, record, runTypist } from '../core/sim/experiment.ts';
import type { Metrics } from '../core/session/metrics.ts';
import type { RunRow } from '../store/db.ts';
import { errorTotals, gapHistogram, histogramMedian, keyHeat, overview, trend, weakSpots } from './analytics.ts';

const metrics = (over: Partial<Metrics>): Metrics => ({
  wpm: 60,
  rawWpm: 62,
  accuracy: 96,
  consistency: 80,
  rollover: 0.3,
  keysPerChar: 1.05,
  activeMs: 60_000,
  words: 60,
  correctWords: 58,
  bestBurstWpm: 110,
  charKeys: 300,
  correctKeys: 288,
  ...over,
});

let n = 0;
const run = (over: Partial<RunRow> & { m?: Partial<Metrics> }): RunRow => ({
  id: `r${n++}`,
  startedAt: 1000 * n,
  mode: 'endless',
  words: [],
  config: { seed: 1, slider: 0, adaptive: false },
  eligible: true,
  aborted: false,
  metrics: metrics(over.m ?? {}),
  gapHist: [],
  errorTypes: {},
  coreVersion: 1,
  ...over,
});

describe('overview', () => {
  it('adds up runs, time and keys', () => {
    const o = overview([run({}), run({ m: { activeMs: 30_000, charKeys: 100 } })]);
    expect(o.runs).toBe(2);
    expect(o.activeMs).toBe(90_000);
    expect(o.keys).toBe(400);
  });

  it('takes the best speed only from fair, finished runs of at least 30 seconds', () => {
    const o = overview([
      run({ m: { wpm: 70 } }),
      run({ m: { wpm: 150, activeMs: 5_000 } }), // too short
      run({ m: { wpm: 140 }, aborted: true }), // restarted
      run({ m: { wpm: 130 }, eligible: false }), // aimed text
    ]);
    expect(o.bestWpm).toBe(70);
  });

  it('has no best speed or averages before any counted run', () => {
    const o = overview([]);
    expect(o.bestWpm).toBeNull();
    expect(o.recentAccuracy).toBeNull();
  });

  it('averages accuracy over the latest ten counted runs', () => {
    const old = Array.from({ length: 5 }, () => run({ m: { accuracy: 50 } }));
    const recent = Array.from({ length: 10 }, () => run({ m: { accuracy: 90 } }));
    expect(overview([...old, ...recent]).recentAccuracy).toBe(90);
  });
});

describe('trend', () => {
  it('lists counted runs in order with speed and accuracy', () => {
    const points = trend([run({ m: { wpm: 55 } }), run({ m: { wpm: 99 }, aborted: true }), run({ m: { wpm: 61 } })]);
    expect(points.map((p) => p.wpm)).toEqual([55, 61]);
  });
});

describe('gaps and mistakes', () => {
  it('sums the gap histograms of the latest runs', () => {
    const hist = gapHistogram([run({ gapHist: [1, 2, 0] }), run({ gapHist: [0, 5, 1] })]);
    expect(hist).toEqual([1, 7, 1]);
  });

  it('finds the middle gap from a histogram', () => {
    // 10 gaps: 2 in the 0-20 ms bin, 6 in 20-40, 2 in 40-60. The middle falls in the second bin.
    expect(histogramMedian([2, 6, 2], 20)).toBe(30);
    expect(histogramMedian([], 20)).toBeNull();
  });

  it('totals mistake kinds, most common first', () => {
    const totals = errorTotals([run({ errorTypes: { neighbour: 2, other: 1 } }), run({ errorTypes: { neighbour: 1, ahead: 5 } })]);
    expect(totals).toEqual([
      { type: 'ahead', count: 5 },
      { type: 'neighbour', count: 3 },
      { type: 'other', count: 1 },
    ]);
  });
});

describe('weak spots from the model', () => {
  const planted = pickFrom(COMMON_BIGRAMS, 40, 5, 77);
  const model = runTypist({ spec: { seed: 5, slowBigrams: record(planted, 0.35), slowLetters: { k: 0.3 } }, keystrokes: 30000 });
  const spots = weakSpots(model, 30000);

  it('lists the planted slow pairs, most certain first, with how much slower', () => {
    const labels = spots.slowPairs.map((r) => r.unit);
    expect(planted.filter((p) => labels.includes(p)).length).toBeGreaterThanOrEqual(4);
    expect(spots.slowPairs.length).toBeLessThanOrEqual(8);
    const first = spots.slowPairs[0]!;
    expect(first.pct).toBeGreaterThan(15);
    expect(first.confident).toBe(true);
  });

  it('lists the planted slow letter', () => {
    expect(spots.slowLetters.map((r) => r.unit)).toContain('k');
  });

  it('names every kind of finger move in plain words', () => {
    expect(spots.moves.length).toBeGreaterThanOrEqual(8);
    expect(spots.moves.every((r) => !/[A-Z]/.test(r.label[0]!) || r.label.includes(' '))).toBe(true);
    expect(spots.moves.find((r) => r.unit === 'sfb')!.pct).toBeGreaterThan(10);
  });

  it('reports calibration as a share of 3000 keystrokes', () => {
    expect(weakSpots(model, 1500).calibration).toBe(0.5);
    expect(spots.calibration).toBe(1);
  });

  it('gives each key a 0-1 heat for the keyboard, hottest for the slow letter', () => {
    const heat = keyHeat(model, 'slow');
    const hottest = [...heat.entries()].sort((p, q) => q[1].v - p[1].v)[0]!;
    expect(hottest[0]).toBe('k');
    for (const { v } of heat.values()) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe('slow words', () => {
  it('lists a word that is slower than its letters explain', () => {
    const model = new WeaknessModel({ refFreq: referenceBigramFreq() });
    const text = ['the', 'cat', 'that', 'sat', 'mat', 'on'];
    for (let block = 0; block < 4; block++) {
      const obs = [];
      const words = [];
      for (let rep = 0; rep < 12; rep++) {
        for (const w of text) {
          const padded = ` ${w} `;
          for (let i = 1; i < padded.length; i++) obs.push({ a: padded[i - 1]!, b: padded[i]!, y: Math.log(200), err: false });
          words.push({ word: w, y: Math.log(w === 'that' ? 300 : 200), err: false });
        }
      }
      model.commit(obs, words);
    }
    const spots = weakSpots(model, 5000);
    expect(spots.slowWords.map((r) => r.unit)).toEqual(['that']);
    expect(spots.slowWords[0]!.pct).toBeGreaterThan(20);
    expect(spots.slowWords[0]!.confident).toBe(true);
  });
});
