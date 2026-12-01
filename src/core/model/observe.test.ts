import { describe, expect, it } from 'vitest';
import { REF_FREQ } from '../sim/experiment.ts';
import { Session } from '../session/reducer.ts';
import { script } from '../session/testkit.ts';
import { classifyError } from './errors.ts';
import { areNeighbours } from '../input/layout.ts';
import { WeaknessModel } from './model.ts';
import { commitRun, observe } from './observe.ts';

function obsFor(words: string[], text: string, opts?: Parameters<typeof script>[1]) {
  let i = 0;
  const session = new Session(() => words[i++ % words.length]!);
  const core = script(text, opts).flatMap((ev) => session.handle(ev));
  return observe(core, session.words);
}

const LN200 = Math.log(200);
const brief = (o: { a: string; b: string; y: number | null; err: boolean }) =>
  `${o.a}${o.b}:${o.y === null ? '-' : o.y.toFixed(2)}${o.err ? '!' : ''}`;

describe('turning keystrokes into observations', () => {
  it('pairs each key with the character before it, and times it', () => {
    const obs = obsFor(['the', 'cat'], 'the c');
    const t = LN200.toFixed(2);
    expect(obs.map(brief)).toEqual([' t:-', `th:${t}`, `he:${t}`, `e :${t}`, ` c:${t}`]);
  });

  it('records a wrong key as an error and distrusts the timing of the next key', () => {
    const obs = obsFor(['the'], 'txe ');
    const t = LN200.toFixed(2);
    expect(obs.map(brief)).toEqual([' t:-', 'th:-!', 'he:-', `e :${t}`]);
  });

  it('counts only the first attempt at each position: a retyped letter adds nothing', () => {
    const obs = obsFor(['the'], 'tx<he ');
    const t = LN200.toFixed(2);
    // t, the failed h, (backspace and retyped h add nothing), e, space.
    expect(obs.map(brief)).toEqual([' t:-', 'th:-!', `he:${t}`, `e :${t}`]);
  });

  it('records an early space as a miss on the skipped letter', () => {
    const obs = obsFor(['the', 'cat'], 'th c');
    expect(obs.map(brief)).toEqual([' t:-', `th:${LN200.toFixed(2)}`, 'he:-!', ' c:-']);
  });

  it('records a letter typed where the space belongs as a miss on the space', () => {
    const obs = obsFor(['the', 'cat'], 'thex c');
    const t = LN200.toFixed(2);
    expect(obs.map(brief)).toEqual([' t:-', `th:${t}`, `he:${t}`, 'e :-!', ` c:${t}`]);
  });

  it('ignores the timing of hesitations longer than 2.5 seconds', () => {
    const obs = obsFor(['the'], 'the', { gap: 2700 });
    expect(obs.map((o) => o.y)).toEqual([null, null, null]);
  });
});

describe('error types', () => {
  const key = (expected: string, typed: string) => ({ expected, typed });
  it('names the common kinds of slip', () => {
    expect(classifyError(key('e', ' '), 'the', 2)).toBe('skipped');
    expect(classifyError(key(' ', 'x'), 'the', 3)).toBe('extra');
    expect(classifyError(key('t', 'T'), 'the', 0)).toBe('case');
    expect(classifyError(key('h', 'e'), 'the', 1)).toBe('ahead'); // typed the next letter early
    expect(classifyError(key('e', 'h'), 'the', 2)).toBe('again'); // typed the previous letter again
    expect(classifyError(key('f', 'g'), 'of', 1)).toBe('neighbour');
    expect(classifyError(key('f', 'p'), 'of', 1)).toBe('other');
  });

  it('knows which keys sit next to each other', () => {
    expect(areNeighbours('f', 'g')).toBe(true);
    expect(areNeighbours('f', 'r')).toBe(true);
    expect(areNeighbours('f', 'v')).toBe(true);
    expect(areNeighbours('a', 'q')).toBe(true);
    expect(areNeighbours('f', 'j')).toBe(false);
    expect(areNeighbours('a', 'p')).toBe(false);
    expect(areNeighbours('f', 'f')).toBe(false);
  });
});

describe('saving and restoring the model', () => {
  it('gives identical rankings after a round trip through plain data', () => {
    const model = new WeaknessModel({ refFreq: REF_FREQ });
    const words = ['the', 'cat', 'sat', 'on', 'that', 'mat'];
    commitRun(model, obsFor(words, 'the cat sxt on that mat the cat sat on that mat ', { gap: 180 }));
    const copy = WeaknessModel.fromJSON(JSON.parse(JSON.stringify(model.toJSON())), { refFreq: REF_FREQ });
    expect(copy.rankBigrams()).toEqual(model.rankBigrams());
    expect(copy.paceHistory).toEqual(model.paceHistory);
  });

  it('feeds a long run to the model in blocks so each stretch gets its own pace', () => {
    const model = new WeaknessModel({ refFreq: REF_FREQ });
    const text = 'the cat sat on that mat '.repeat(40); // 960 keystrokes
    commitRun(model, obsFor(['the', 'cat', 'sat', 'on', 'that', 'mat'], text, { gap: 180 }));
    // Blocks of 300 observations; the 60 left over are just enough for a block of their own.
    expect(model.paceHistory.length).toBe(4);
  });
});
