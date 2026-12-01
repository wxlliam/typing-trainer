import { describe, expect, it } from 'vitest';
import { classOf, keyPos } from '../input/layout.ts';
import { Session } from '../session/reducer.ts';
import { script } from '../session/testkit.ts';
import { COMMON_BIGRAMS, REF_FREQ, pickFrom, record, runTypist } from '../sim/experiment.ts';
import { WeaknessModel, type Obs, type WordObs } from './model.ts';
import { BlockCommitter, commitRun, observeRun, type PlacedWord } from './observe.ts';

const LN200 = Math.log(200);
const ob = (a: string, b: string, y: number | null = LN200, err = false): Obs => ({ a, b, y, err });
const fresh = (): WeaknessModel => new WeaknessModel({ refFreq: REF_FREQ });

describe('keyboard map beyond lower-case letters', () => {
  it('puts capitals, digits and shifted symbols on their keys', () => {
    expect(keyPos('T')).toEqual(keyPos('t'));
    expect(keyPos('?')).toEqual(keyPos('/'));
    expect(keyPos(':')).toEqual(keyPos(';'));
    expect(keyPos('5')).toMatchObject({ hand: 'L', finger: 3, row: 0 });
    expect(keyPos('!')).toEqual(keyPos('1'));
  });

  it('names finger moves for them like any other key', () => {
    expect(classOf('t', 'H')).toBe(classOf('t', 'h'));
    expect(classOf('q', '1')).toBe('sfb');
    expect(classOf('a', '1')).toBe('sfbJump');
    expect(classOf('e', ',')).toBe('alt');
  });
});

describe('whole-word observations', () => {
  function wordsFor(words: string[], text: string, opts?: Parameters<typeof script>[1]): WordObs[] {
    let i = 0;
    const session = new Session(() => words[i++ % words.length]!);
    const core = script(text, opts).flatMap((ev) => session.handle(ev));
    return observeRun(core, session.words).words;
  }

  it('times each cleanly typed word per character, space included', () => {
    const w = wordsFor(['the', 'cat', 'sat'], 'the cat sat ');
    // "cat " is 4 keys at 200 ms each, measured space to space.
    expect(w.map((x) => x.word)).toEqual(['the', 'cat', 'sat']);
    expect(w[1]!.y).toBeCloseTo(LN200, 6);
    expect(w[1]!.err).toBe(false);
  });

  it('does not time the first word of a run (its clock starts late)', () => {
    expect(wordsFor(['the', 'cat'], 'the cat ')[0]!.y).toBeNull();
  });

  it('marks a word with any mistake as an error and does not time it, even if fixed', () => {
    const w = wordsFor(['the', 'cat', 'sat'], 'the cx<at sxt ');
    expect(w[1]).toMatchObject({ word: 'cat', err: true, y: null });
    expect(w[2]).toMatchObject({ word: 'sat', err: true, y: null });
  });
});

describe('learning in blocks', () => {
  const many = (n: number, a = 't', b = 'h'): Obs[] => Array.from({ length: n }, () => ob(a, b));

  it('commits every 300 observations and a leftover of 60 or more as its own block', () => {
    const model = fresh();
    commitRun(model, many(960));
    expect(model.paceHistory.length).toBe(4); // 300 + 300 + 300 + 60
  });

  it('folds a short leftover into the run using the pace of the block before it', () => {
    const model = fresh();
    commitRun(model, [...many(300), ...many(30, 'q', 'z')]);
    expect(model.paceHistory.length).toBe(1);
    expect(model.rankBigrams().some((s) => s.unit === 'qz')).toBe(true);
  });

  it('learns nothing from a run too short to judge its pace', () => {
    const model = fresh();
    commitRun(model, many(40));
    expect(model.blocks).toBe(0);
    expect(model.rankBigrams()).toEqual([]);
  });

  it('gives the same model whether fed key by key during a run or all at once afterwards', () => {
    const typed = [...many(310), ...many(200, 'h', 'e'), ...many(170, 'e', ' ')];
    // One word ends on every 14th key.
    const words: PlacedWord[] = Array.from({ length: 48 }, (_, k) => ({ word: 'the', y: LN200, err: false, at: 14 * (k + 1) }));
    const batch = fresh();
    commitRun(batch, typed, words);
    const live = fresh();
    const committer = new BlockCommitter(live);
    typed.forEach((o, i) => committer.push(o, i % 14 === 13 ? words[Math.floor(i / 14)] : undefined));
    committer.finish();
    expect(live.toJSON()).toEqual(batch.toJSON());
  });

  it('reports each block it commits, so the text can re-aim mid-run', () => {
    let commits = 0;
    const committer = new BlockCommitter(fresh(), () => commits++);
    for (const o of many(650)) committer.push(o);
    expect(commits).toBe(2);
    committer.finish();
    expect(commits).toBe(2); // the 50 left over are folded in, not a block of their own
  });
});

describe('slow words', () => {
  function block(slowWord: string): { obs: Obs[]; words: WordObs[] } {
    const text = ['the', 'cat', 'that', 'sat', 'mat', 'on'];
    const obs: Obs[] = [];
    const words: WordObs[] = [];
    for (let rep = 0; rep < 12; rep++) {
      for (const w of text) {
        const padded = ` ${w} `;
        for (let i = 1; i < padded.length; i++) obs.push(ob(padded[i - 1]!, padded[i]!));
        // Every letter pair is typed at the same speed; only the word as a whole is slow.
        words.push({ word: w, y: w === slowWord ? Math.log(300) : LN200, err: false });
      }
    }
    return { obs, words };
  }

  it('finds a word that is slower than its letters explain', () => {
    const model = fresh();
    for (let i = 0; i < 4; i++) {
      const b = block('that');
      model.commit(b.obs, b.words);
    }
    const top = model.rankWords()[0]!;
    expect(top.unit).toBe('that');
    expect(top.speed).toBeGreaterThan(0.2);
    expect(top.speedLcb).toBeGreaterThan(0);
  });

  it('keeps word knowledge through save and restore', () => {
    const model = fresh();
    const b = block('that');
    model.commit(b.obs, b.words);
    const copy = WeaknessModel.fromJSON(JSON.parse(JSON.stringify(model.toJSON())), { refFreq: REF_FREQ });
    expect(copy.rankWords()).toEqual(model.rankWords());
  });
});

describe('snapshot for the text generator', () => {
  const planted = pickFrom(COMMON_BIGRAMS.filter((b) => !b.includes(' ')), 40, 4, 5);
  const model = runTypist({ spec: { seed: 3, slowBigrams: record(planted, 0.35) }, keystrokes: 30000 });
  const snap = model.snapshot();
  const all = { letters: true, pairs: true };

  it('scores a planted slow pair well above a typical pair', () => {
    // Pairs only: word starts and slow letters are slow for other reasons.
    const pairs = { letters: false, pairs: true };
    const typical = COMMON_BIGRAMS.slice(0, 60)
      .filter((b) => !planted.includes(b))
      .map((b) => snap.transition(b[0]!, b[1]!, pairs, 0))
      .sort((p, q) => p - q);
    const median = typical[typical.length >> 1]!;
    for (const p of planted) expect(snap.transition(p[0]!, p[1]!, pairs, 0)).toBeGreaterThan(median + 0.15);
  });

  it('does not count a word start as a weak pair just because starting a word is slow', () => {
    const starts = COMMON_BIGRAMS.filter((b) => b[0] === ' ').slice(0, 10);
    for (const b of starts) expect(Math.abs(snap.transition(' ', b[1]!, { letters: false, pairs: true }, 0))).toBeLessThan(0.1);
  });

  it('leaves out the pair part when only letters are in focus', () => {
    const p = planted[0]!;
    expect(snap.transition(p[0]!, p[1]!, { letters: true, pairs: false }, 0)).toBeLessThan(snap.transition(p[0]!, p[1]!, all, 0) - 0.1);
  });

  it('is more optimistic about pairs it has barely seen', () => {
    const seen = COMMON_BIGRAMS[0]!;
    const bonus = (a: string, b: string): number => snap.transition(a, b, all, 1) - snap.transition(a, b, all, 0);
    expect(bonus('q', 'j')).toBeGreaterThan(bonus(seen[0]!, seen[1]!) * 1.5);
  });

  it('reports how much more often than average a pair is missed', () => {
    const errModel = runTypist({ spec: { seed: 4, errBigrams: { [planted[0]!]: 0.2 } }, keystrokes: 30000 });
    const s = errModel.snapshot();
    expect(s.errorExcess(planted[0]![0]!, planted[0]![1]!)).toBeGreaterThan(0.05);
    expect(Math.abs(s.errorExcess('q', 'j'))).toBeLessThan(0.02);
  });
});
