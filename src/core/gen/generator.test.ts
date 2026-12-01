import { describe, expect, it } from 'vitest';
import type { ModelSnapshot } from '../model/model.ts';
import { Generator, NATURAL_AIM, cleanAim, isNatural, type AimConfig } from './generator.ts';
import { WORD_WEIGHTS, WORDS } from './words.ts';

/** A hand-made set of beliefs, so each test plants exactly the weakness it wants. */
function beliefs(
  planted: { pairs?: Record<string, number>; letters?: Record<string, number>; words?: Record<string, number>; missed?: Record<string, number> },
  unsure: Record<string, number> = {},
): ModelSnapshot {
  const SE = 0.03;
  return {
    transition: (a, b, parts, optimism) =>
      (parts.letters ? (planted.letters?.[b] ?? 0) : 0) + (parts.pairs ? (planted.pairs?.[a + b] ?? 0) : 0) + optimism * (unsure[a + b] ?? SE),
    errorExcess: (a, b) => planted.missed?.[a + b] ?? 0,
    word: (word, optimism) => (planted.words?.[word] ?? 0) + optimism * SE,
  };
}

const aim = (slider: number, over: Partial<AimConfig> = {}): AimConfig => ({ ...NATURAL_AIM, slider, ...over });

function take(gen: Generator, n: number): string[] {
  const out: string[] = [];
  let previous: string | null = null;
  for (let i = 0; i < n; i++) {
    previous = gen.next(previous);
    out.push(previous);
  }
  return out;
}

/** Share of all key-to-key moves in the text that are the given pair. */
function pairShare(words: readonly string[], pair: string): number {
  let hit = 0;
  let total = 0;
  for (const w of words) {
    const padded = ` ${w} `;
    for (let i = 1; i < padded.length; i++) {
      if (padded[i - 1]! + padded[i]! === pair) hit++;
      total++;
    }
  }
  return hit / total;
}

const letterShare = (words: readonly string[], ch: string): number => {
  const text = words.join('');
  return [...text].filter((c) => c === ch).length / text.length;
};
const wordShare = (words: readonly string[], word: string): number => words.filter((w) => w === word).length / words.length;

function generate(config: AimConfig, snap: ModelSnapshot | null, n = 6000, seed = 5, calibration = 1): string[] {
  const gen = new Generator(seed);
  gen.aim(config, snap, calibration);
  return take(gen, n);
}

const SLOW_PAIRS = beliefs({ pairs: { st: 0.3, re: 0.26 } });

describe('natural text (slider in the middle)', () => {
  it('gives the same words for the same seed, and different words for another', () => {
    expect(generate(NATURAL_AIM, null, 60, 7)).toEqual(generate(NATURAL_AIM, null, 60, 7));
    expect(generate(NATURAL_AIM, null, 60, 7)).not.toEqual(generate(NATURAL_AIM, null, 60, 8));
  });

  it('uses each word about as often as real text does', () => {
    const words = generate(NATURAL_AIM, null, 30000);
    const total = WORD_WEIGHTS.reduce((p, q) => p + q, 0);
    for (const i of [0, 1, 5, 20]) {
      const expected = WORD_WEIGHTS[i]! / total;
      expect(wordShare(words, WORDS[i]!)).toBeGreaterThan(expected * 0.85);
      expect(wordShare(words, WORDS[i]!)).toBeLessThan(expected * 1.15);
    }
  });

  it('never gives the same word twice in a row', () => {
    const words = generate(NATURAL_AIM, null, 5000);
    for (let i = 1; i < words.length; i++) expect(words[i]).not.toBe(words[i - 1]);
  });

  it('ignores what the model believes: the middle is always plain text', () => {
    expect(generate(aim(0), SLOW_PAIRS, 300)).toEqual(generate(aim(0), null, 300));
  });

  it('is only lower-case words', () => {
    for (const w of generate(NATURAL_AIM, null, 2000)) expect(w).toMatch(/^[a-z]+$/);
  });
});

describe('the slider', () => {
  const natural = pairShare(generate(aim(0), SLOW_PAIRS), 'st');

  it('toward Worst, gives much more of a slow pair', () => {
    expect(pairShare(generate(aim(1), SLOW_PAIRS), 'st')).toBeGreaterThan(natural * 3);
  });

  it('toward Easy, gives much less of it', () => {
    expect(pairShare(generate(aim(-1), SLOW_PAIRS), 'st')).toBeLessThan(natural * 0.5);
  });

  it('changes the amount smoothly along the way', () => {
    const shares = [-1, -0.5, 0, 0.5, 1].map((s) => pairShare(generate(aim(s), SLOW_PAIRS, 12000), 'st'));
    for (let i = 1; i < shares.length; i++) expect(shares[i]!).toBeGreaterThan(shares[i - 1]!);
  });

  it('also aims at pairs that are missed often, not only slow ones', () => {
    const missed = beliefs({ missed: { ou: 0.08 } });
    expect(pairShare(generate(aim(1), missed), 'ou')).toBeGreaterThan(pairShare(generate(aim(0), missed), 'ou') * 2);
  });

  it('tries out pairs the model knows little about', () => {
    const unsure = beliefs({}, { wh: 0.12 });
    expect(pairShare(generate(aim(1), unsure), 'wh')).toBeGreaterThan(pairShare(generate(aim(0), unsure), 'wh') * 1.5);
  });

  it('does not chase tiny differences that could be chance', () => {
    const noise = beliefs({ pairs: { st: 0.02 } });
    expect(generate(aim(1), noise, 300)).toEqual(generate(aim(0), null, 300));
  });

  it('holds back while the model is still calibrating', () => {
    expect(generate(aim(1), SLOW_PAIRS, 300, 5, 0)).toEqual(generate(aim(0), null, 300));
    const half = pairShare(generate(aim(1), SLOW_PAIRS, 6000, 5, 0.5), 'st');
    expect(half).toBeGreaterThan(natural * 1.3);
    expect(half).toBeLessThan(pairShare(generate(aim(1), SLOW_PAIRS), 'st'));
  });

  it('keeps the text varied: no word comes back within eight words', () => {
    const words = generate(aim(1), beliefs({ words: { that: 0.4 }, pairs: { st: 0.3 } }), 3000);
    for (let i = 0; i < words.length; i++) expect(words.slice(Math.max(0, i - 7), i)).not.toContain(words[i]);
  });
});

describe('focus toggles', () => {
  const both = beliefs({ pairs: { st: 0.3 }, letters: { k: 0.25 }, words: { that: 0.3 } });
  const only = (focus: 'letters' | 'pairs' | 'words'): AimConfig => aim(1, { letters: false, pairs: false, words: false, [focus]: true });
  const base = generate(aim(0), both);

  it('letters: aims at a slow letter and leaves pairs alone', () => {
    const words = generate(only('letters'), both);
    expect(letterShare(words, 'k')).toBeGreaterThan(letterShare(base, 'k') * 2);
    expect(pairShare(words, 'st')).toBeLessThan(pairShare(base, 'st') * 1.5);
  });

  it('pairs: aims at a slow pair and leaves letters alone', () => {
    const words = generate(only('pairs'), both);
    expect(pairShare(words, 'st')).toBeGreaterThan(pairShare(base, 'st') * 3);
    expect(letterShare(words, 'k')).toBeLessThan(letterShare(base, 'k') * 1.5);
  });

  it('words: brings back a word that is slow as a whole', () => {
    const words = generate(only('words'), both);
    expect(wordShare(words, 'that')).toBeGreaterThan(wordShare(base, 'that') * 3);
    expect(pairShare(words, 'st')).toBeLessThan(pairShare(base, 'st') * 1.5);
  });

  it('with every focus off, the slider has nothing to aim at', () => {
    expect(generate(aim(1, { letters: false, pairs: false, words: false }), both, 300)).toEqual(generate(aim(0), null, 300));
  });
});

describe('made-up words', () => {
  const count = (pair: string): number => WORDS.filter((w) => w.includes(pair)).length;
  const pairsIn = new Set(WORDS.flatMap((w) => [...w].slice(1).map((_, i) => w.slice(i, i + 2))));
  const rare = [...pairsIn].sort().find((p) => count(p) <= 2)!;
  const lexicon = new Set(WORDS);

  it('fills in when almost no real word has the target, and every one contains it', () => {
    const words = generate(aim(1), beliefs({ pairs: { [rare]: 0.35 } }));
    const made = words.filter((w) => !lexicon.has(w));
    expect(made.length / words.length).toBeGreaterThan(0.05);
    expect(made.length / words.length).toBeLessThan(0.3); // capped at about a quarter
    for (const w of made) {
      expect(w).toContain(rare);
      expect(w).toMatch(/^[a-z]{3,8}$/);
    }
  });

  it('are never used when plenty of real words have the target', () => {
    for (const w of generate(aim(1), SLOW_PAIRS, 3000)) expect(lexicon.has(w)).toBe(true);
  });

  it('are never used at Natural or toward Easy', () => {
    for (const s of [0, -1]) for (const w of generate(aim(s), beliefs({ pairs: { [rare]: 0.35 } }), 2000)) expect(lexicon.has(w)).toBe(true);
  });
});

describe('punctuation, numbers and capitals', () => {
  const share = (words: readonly string[], re: RegExp): number => words.filter((w) => re.test(w)).length / words.length;

  it('punctuation: some words carry a mark, most do not', () => {
    const words = generate(aim(0, { punctuation: true }), null, 4000);
    const marked = share(words, /[^a-z]/);
    expect(marked).toBeGreaterThan(0.1);
    expect(marked).toBeLessThan(0.35);
    for (const w of words) expect(w).toMatch(/^["(]?[a-z]+[,.;:?!")]?$/);
  });

  it('capitals: some words start with a capital', () => {
    const words = generate(aim(0, { capitals: true }), null, 4000);
    expect(share(words, /^[A-Z][a-z]*$/)).toBeGreaterThan(0.1);
    expect(share(words, /^[A-Z][a-z]*$/)).toBeLessThan(0.35);
    for (const w of words) expect(w).toMatch(/^[A-Za-z][a-z]*$/);
  });

  it('with both on, a new sentence starts with a capital', () => {
    const words = generate(aim(0, { punctuation: true, capitals: true }), null, 4000);
    for (let i = 1; i < words.length; i++) {
      if (/[.?!]$/.test(words[i - 1]!) && /^[a-zA-Z]/.test(words[i]!)) expect(words[i]![0]).toMatch(/[A-Z]/);
    }
  });

  it('numbers: some items are numbers', () => {
    const words = generate(aim(0, { numbers: true }), null, 4000);
    expect(share(words, /^\d{1,4}$/)).toBeGreaterThan(0.05);
    expect(share(words, /^\d{1,4}$/)).toBeLessThan(0.2);
  });

  it('do not change which words are chosen', () => {
    const plain = generate(aim(0), null, 400);
    const dressed = generate(aim(0, { punctuation: true, capitals: true }), null, 400);
    expect(dressed.map((w) => w.toLowerCase().replace(/[^a-z]/g, ''))).toEqual(plain);
  });
});

describe('what it says it is aiming at', () => {
  it('names the weak spots the text now has more of', () => {
    const gen = new Generator(1);
    gen.aim(aim(1), beliefs({ pairs: { st: 0.3, re: 0.26 }, letters: { k: 0.25 }, words: { that: 0.3 } }), 1);
    const targets = gen.targets(6);
    expect(targets.map((t) => `${t.kind}:${t.unit}`)).toEqual(expect.arrayContaining(['pair:st', 'pair:re', 'letter:k', 'word:that']));
    for (const t of targets) expect(t.lift).toBeGreaterThan(1.3);
  });

  it('names nothing when the text is natural or nothing stands out', () => {
    const gen = new Generator(1);
    gen.aim(aim(0), SLOW_PAIRS, 1);
    expect(gen.targets()).toEqual([]);
    gen.aim(aim(1), beliefs({}), 1);
    expect(gen.targets()).toEqual([]);
  });

  it('toward Easy, names what it is steering away from', () => {
    const gen = new Generator(1);
    gen.aim(aim(-1), SLOW_PAIRS, 1);
    const targets = gen.targets();
    expect(targets.map((t) => t.unit)).toContain('st');
    for (const t of targets) expect(t.lift).toBeLessThan(0.8);
  });
});

describe('picking up after the upcoming text is rewritten', () => {
  it('does not repeat the word the kept text ends with', () => {
    for (let seed = 0; seed < 200; seed++) {
      const gen = new Generator(seed);
      gen.aim(NATURAL_AIM, null, 1);
      gen.resync(['of', 'the']);
      expect(gen.next('the')).not.toBe('the');
    }
  });
});

describe('aim settings', () => {
  it('counts as natural only with the slider centred and no extras', () => {
    expect(isNatural(NATURAL_AIM)).toBe(true);
    expect(isNatural(aim(0, { letters: false }))).toBe(true); // focus does nothing at the centre
    expect(isNatural(aim(0.2))).toBe(false);
    expect(isNatural(aim(0, { capitals: true }))).toBe(false);
  });

  it('repairs settings read back from storage', () => {
    expect(cleanAim(undefined)).toEqual(NATURAL_AIM);
    expect(cleanAim({ slider: 7, pairs: 'yes', numbers: true })).toEqual({ ...NATURAL_AIM, slider: 1, numbers: true });
    expect(cleanAim({ slider: Number.NaN })).toEqual(NATURAL_AIM);
  });
});
