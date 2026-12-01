import { describe, expect, it } from 'vitest';
import { classOf } from '../input/layout.ts';
import { makeRng } from '../rng.ts';
import { COMMON_BIGRAMS, hits, pickFrom, record, runTypist } from '../sim/experiment.ts';

const SEEDS = [1, 2, 3, 4, 5];
const sum = (xs: number[]): number => xs.reduce((p, q) => p + q, 0);

describe('building blocks', () => {
  it('names the kind of finger move between two keys', () => {
    expect(classOf(' ', 't')).toBe('wordStart');
    expect(classOf('e', ' ')).toBe('space');
    expect(classOf('l', 'l')).toBe('repeat');
    expect(classOf('e', 'd')).toBe('sfb');
    expect(classOf('c', 'e')).toBe('sfbJump');
    expect(classOf('a', 's')).toBe('rollIn');
    expect(classOf('s', 'a')).toBe('rollOut');
    expect(classOf('l', 'k')).toBe('rollIn');
    expect(classOf('a', 'r')).toBe('handSkip');
    expect(classOf('c', 'r')).toBe('handJump');
    expect(classOf('t', 'h')).toBe('alt');
  });

  it('gives the same random numbers for the same seed', () => {
    const a = makeRng(42);
    const b = makeRng(42);
    expect([a.next(), a.normal(), a.int(10)]).toEqual([b.next(), b.normal(), b.int(10)]);
  });
});

describe('weakness model against pretend typists', () => {
  it('finds strongly slow pairs (35%) within about 40 minutes of typing', () => {
    for (const seed of SEEDS) {
      const planted = pickFrom(COMMON_BIGRAMS, 60, 10, seed * 31);
      const model = runTypist({ spec: { seed, slowBigrams: record(planted, 0.3) }, keystrokes: 12000 });
      expect(hits(model.rankBigrams(), planted, 15), `seed ${seed}`).toBeGreaterThanOrEqual(8);
    }
  });

  it('finds most mildly slow pairs (16%) given a few hours', () => {
    const found = SEEDS.map((seed) => {
      const planted = pickFrom(COMMON_BIGRAMS, 60, 10, seed * 31);
      const model = runTypist({ spec: { seed, slowBigrams: record(planted, 0.15) }, keystrokes: 50000 });
      return hits(model.rankBigrams(), planted, 15);
    });
    expect(sum(found) / SEEDS.length).toBeGreaterThanOrEqual(6.5);
  });

  it('raises almost no false alarms for a typist with nothing planted', () => {
    for (const seed of SEEDS) {
      const ranked = runTypist({ spec: { seed }, keystrokes: 50000 }).rankBigrams();
      const flagged = ranked.filter((r) => r.speedLcb > 0.05).length;
      expect(flagged / ranked.length, `seed ${seed}`).toBeLessThan(0.05);
    }
  });

  it('finds slow letters', () => {
    const found = SEEDS.map((seed) => {
      const planted = pickFrom([...'etaoinshrdlucmfwypgbvk'], 22, 2, seed * 17);
      const model = runTypist({ spec: { seed, slowLetters: record(planted, 0.2) }, keystrokes: 12000 });
      return hits(model.rankLetters(), planted, 3);
    });
    expect(sum(found)).toBeGreaterThanOrEqual(8); // out of 10
  });

  it('finds error-prone pairs separately from slow ones', () => {
    for (const seed of SEEDS) {
      const planted = pickFrom(COMMON_BIGRAMS, 60, 5, seed * 13);
      const model = runTypist({ spec: { seed, errBigrams: record(planted, 0.12) }, keystrokes: 25000 });
      expect(hits(model.rankErrorBigrams(), planted, 10), `seed ${seed}`).toBeGreaterThanOrEqual(4);
      // Error-prone pairs are not slow, so they must not be flagged as slow.
      const slowTop = model.rankBigrams().filter((r) => r.speedLcb > 0.05).map((r) => r.unit);
      expect(planted.filter((p) => slowTop.includes(p)).length, `seed ${seed}`).toBeLessThanOrEqual(1);
    }
  });

  it('is not fooled by big swings in pace between sessions', () => {
    for (const seed of SEEDS) {
      const planted = pickFrom(COMMON_BIGRAMS, 60, 10, seed * 31);
      const model = runTypist({
        spec: { seed, sessionSd: 0.3, slowBigrams: record(planted, 0.3) },
        keystrokes: 12000,
      });
      expect(hits(model.rankBigrams(), planted, 15), `seed ${seed}`).toBeGreaterThanOrEqual(8);
    }
  });

  it('gives the same answer when the text is aimed at the weak pairs', () => {
    for (const seed of SEEDS) {
      const planted = pickFrom(COMMON_BIGRAMS, 60, 10, seed * 31);
      const spec = { seed, slowBigrams: record(planted, 0.3) };
      const boost = (word: string): number => (planted.some((p) => ` ${word} `.includes(p)) ? 5 : 1);
      const aimed = runTypist({ spec, keystrokes: 12000, boost });
      expect(hits(aimed.rankBigrams(), planted, 15), `seed ${seed}`).toBeGreaterThanOrEqual(8);
    }
  });

  it('ranks a common slow pair above an equally slow rare pair for practice priority', () => {
    const common = COMMON_BIGRAMS[5]!;
    const rare = COMMON_BIGRAMS[140]!;
    const model = runTypist({
      spec: { seed: 9, slowBigrams: { [common]: 0.3, [rare]: 0.3 } },
      keystrokes: 50000,
    });
    const ranked = model.rankBigrams();
    const pCommon = ranked.find((r) => r.unit === common)!.priority;
    const pRare = ranked.find((r) => r.unit === rare)!.priority;
    expect(pCommon).toBeGreaterThan(pRare);
    expect(pRare).toBeGreaterThan(0);
  });
});
