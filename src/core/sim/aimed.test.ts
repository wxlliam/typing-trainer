// The whole loop, closed: the generator writes text from what the model
// believes, a pretend typist types it, the model learns, and round again.
//
// Each pretend typist has four slow letter pairs planted, on top of the
// natural quirks every typist has (some letters a little slower than others).
// Text is judged once the model has had time to calibrate.

import { describe, expect, it } from 'vitest';
import { NATURAL_AIM, type AimConfig } from '../gen/generator.ts';
import { COMMON_BIGRAMS, hits, pickFrom, record, runAimed, type AimedRun } from './experiment.ts';

const SEEDS = [3, 4, 5];
const plantedFor = (seed: number): string[] =>
  pickFrom(
    COMMON_BIGRAMS.filter((b) => !b.includes(' ')),
    40,
    4,
    seed + 2,
  );
const slowFor = (seed: number): Record<string, number> => record(plantedFor(seed), 0.35);
const aim = (slider: number, over: Partial<AimConfig> = {}): AimConfig => ({ ...NATURAL_AIM, slider, ...over });
const PAIRS_ONLY = { letters: false, words: false };
const sum = (xs: number[]): number => xs.reduce((p, q) => p + q, 0);
/** Share of the text, after calibration, taken up by the given pairs or letters. */
const settled = (run: AimedRun, units: string[]): number => sum(units.map((u) => run.share(u, 8000, 20000)));

describe('the slider makes the text truly harder or easier for this typist', () => {
  it('step by step from Easy to Worst, with every focus on', () => {
    for (const seed of SEEDS) {
      const strain = [-1, -0.5, 0, 0.5, 1].map((slider) => {
        const run = runAimed({ spec: { seed, slowBigrams: slowFor(seed) }, keystrokes: 20000, aim: aim(slider) });
        return run.typist.strain(run.text(8000, 20000));
      });
      for (let i = 1; i < strain.length; i++) expect(strain[i]!, `seed ${seed} step ${i}`).toBeGreaterThan(strain[i - 1]!);
      // About 2% slower per key at Worst and 2% faster at Easy, at the very least.
      expect(strain[4]! - strain[2]!, `seed ${seed}`).toBeGreaterThan(0.02);
      expect(strain[2]! - strain[0]!, `seed ${seed}`).toBeGreaterThan(0.02);
    }
  });
});

describe('aiming at letter pairs', () => {
  for (const seed of SEEDS) {
    const planted = plantedFor(seed);
    const spec = { seed, slowBigrams: slowFor(seed) };
    const natural = runAimed({ spec, keystrokes: 20000, aim: aim(0) });

    it(`gives every weak pair more practice than natural text does (typist ${seed})`, () => {
      const worst = runAimed({ spec, keystrokes: 20000, aim: aim(1, PAIRS_ONLY) });
      expect(settled(worst, planted)).toBeGreaterThan(2 * settled(natural, planted));
      for (const p of planted) expect(settled(worst, [p]), p).toBeGreaterThan(1.3 * settled(natural, [p]));
    });

    it(`toward Easy, gives them less (typist ${seed})`, () => {
      const easy = runAimed({ spec, keystrokes: 20000, aim: aim(-1, PAIRS_ONLY) });
      expect(settled(easy, planted)).toBeLessThan(0.7 * settled(natural, planted));
    });

    it(`finds the same weak pairs wherever the slider is (typist ${seed})`, () => {
      for (const slider of [-1, 1]) {
        const run = runAimed({ spec, keystrokes: 20000, aim: aim(slider) });
        expect(hits(run.model.rankBigrams(), planted, 10), `slider ${slider}`).toBeGreaterThanOrEqual(3);
      }
    });
  }
});

describe('aiming at letters', () => {
  it('gives slow letters more practice', () => {
    for (const seed of SEEDS) {
      const planted = pickFrom([...'dlucmfwypgbvk'], 13, 2, seed * 17);
      // No natural letter quirks here, so a planted letter cannot land on one
      // that happens to be fast and cancel out.
      const spec = { seed, letterSd: 0, slowLetters: record(planted, 0.2) };
      const natural = runAimed({ spec, keystrokes: 20000, aim: aim(0) });
      const worst = runAimed({ spec, keystrokes: 20000, aim: aim(1, { pairs: false, words: false }) });
      for (const ch of planted) expect(settled(worst, [ch]), `seed ${seed} ${ch}`).toBeGreaterThan(1.3 * settled(natural, [ch]));
    }
  });
});

describe('weak spots fade and are let go', () => {
  it('fade faster under aimed practice, for typists who improve with practice', () => {
    const left = (slider: number): number =>
      sum(
        SEEDS.map((seed) => {
          const run = runAimed({ spec: { seed, slowBigrams: slowFor(seed), learnRate: 0.004 }, keystrokes: 40000, aim: aim(slider, PAIRS_ONLY) });
          return sum(plantedFor(seed).map((p) => run.typist.left(p)));
        }),
      );
    expect(left(1)).toBeLessThan(0.7 * left(0));
  });

  it('once a weak spot is fixed, the text stops drilling it and the screen stops naming it', () => {
    for (const seed of SEEDS) {
      const planted = plantedFor(seed);
      const spec = { seed, slowBigrams: slowFor(seed) };
      const natural = runAimed({ spec, keystrokes: 20000, aim: aim(0) });
      // The weak pairs vanish at keystroke 14000, as if practised away.
      const run = runAimed({ spec, keystrokes: 30000, aim: aim(1, PAIRS_ONLY), cureAt: 14000 });
      const plain = settled(natural, planted);
      const before = sum(planted.map((p) => run.share(p, 8000, 14000)));
      const after = sum(planted.map((p) => run.share(p, 24000, 30000)));
      expect(before, `seed ${seed}`).toBeGreaterThan(2 * plain);
      expect(after, `seed ${seed}`).toBeLessThan(1.3 * plain);
      const ranked = run.model.rankBigrams();
      for (const p of planted) expect(ranked.find((r) => r.unit === p)!.speedLcb, `seed ${seed} ${p}`).toBeLessThan(0.05);
      const named = run.targets.map((t) => t.unit);
      for (const p of planted) expect(named, `seed ${seed}`).not.toContain(p);
    }
  });
});

describe('aimed text does not fool the model', () => {
  it('a healthy typist does not start to look weak', () => {
    for (const seed of SEEDS) {
      const ranked = runAimed({ spec: { seed }, keystrokes: 50000, aim: aim(1) }).model.rankBigrams();
      const flagged = ranked.filter((r) => r.speedLcb > 0.05).length;
      expect(flagged / ranked.length, `seed ${seed}`).toBeLessThan(0.05);
    }
  });
});
