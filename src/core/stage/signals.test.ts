import { describe, expect, it } from 'vitest';
import type { CoreEvent } from '../session/reducer.ts';
import { FlowSignals, clonePosition, hueFor } from './signals.ts';

const key = (gap: number | null, correct = true): CoreEvent => ({
  type: 'key',
  t: 0,
  wordIndex: 0,
  charIndex: 0,
  expected: 'a',
  typed: correct ? 'a' : 'b',
  correct,
  gap,
  rollover: false,
  code: 'KeyA',
});
const commit = (correct = true): CoreEvent => ({ type: 'wordCommit', t: 0, wordIndex: 0, correct, input: 'a', ms: 100 });

/** Type `count` keys with the given gaps (cycled), ticking the clock in between like frames would. */
function type(s: FlowSignals, count: number, gaps: number[], correct = true): void {
  for (let i = 0; i < count; i++) {
    const gap = gaps[i % gaps.length]!;
    s.tick(gap / 1000);
    s.apply(key(gap, correct));
  }
}
const wait = (s: FlowSignals, seconds: number): void => {
  for (let i = 0; i < seconds * 60; i++) s.tick(1 / 60);
};

describe('energy: how fast you are going, against your usual pace', () => {
  it('starts at rest', () => {
    const s = new FlowSignals(5);
    expect([s.energy, s.shock, s.pulse, s.flow]).toEqual([0, 0, 0, 0]);
    expect(s.evenness).toBe(1);
  });

  it('settles high but not full at your usual pace, and full when well above it', () => {
    const usual = new FlowSignals(5);
    type(usual, 60, [200]); // 5 keys a second
    expect(usual.energy).toBeGreaterThan(0.65);
    expect(usual.energy).toBeLessThan(0.9);
    const fast = new FlowSignals(5);
    type(fast, 60, [100]);
    expect(fast.energy).toBeGreaterThan(0.95);
  });

  it('is low when you type well below your usual pace', () => {
    const s = new FlowSignals(5);
    type(s, 30, [600]);
    expect(s.energy).toBeLessThan(0.4);
  });

  it('dies away when you stop', () => {
    const s = new FlowSignals(5);
    type(s, 60, [200]);
    wait(s, 5);
    expect(s.energy).toBeLessThan(0.05);
  });
});

describe('shock and pulse: the two instant reactions', () => {
  it('a wrong key gives a shock that fades within about a second', () => {
    const s = new FlowSignals(5);
    type(s, 5, [200]);
    expect(s.shock).toBe(0);
    s.apply(key(200, false));
    expect(s.shock).toBe(1);
    wait(s, 1);
    expect(s.shock).toBeLessThan(0.15);
  });

  it('a word finished without a single slip gives a pulse', () => {
    const s = new FlowSignals(5);
    type(s, 3, [200]);
    s.apply(commit());
    expect(s.pulse).toBe(1);
    wait(s, 1);
    expect(s.pulse).toBeLessThan(0.1);
  });

  it('a word with a slip gives none, even if it was fixed', () => {
    const s = new FlowSignals(5);
    s.apply(key(200, false));
    s.apply({ type: 'backspace', t: 0, wordIndex: 0, charIndex: 0, gap: 150 });
    s.apply(key(200));
    s.apply(commit());
    expect(s.pulse).toBe(0);
    // The next word starts clean.
    s.apply(key(200));
    s.apply(commit());
    expect(s.pulse).toBe(1);
  });
});

describe('evenness: how steady the rhythm is', () => {
  it('is close to 1 for a metronome and much lower for a stutter', () => {
    const steady = new FlowSignals(5);
    type(steady, 20, [200]);
    expect(steady.evenness).toBeGreaterThan(0.95);
    const ragged = new FlowSignals(5);
    type(ragged, 20, [80, 400]);
    expect(ragged.evenness).toBeLessThan(0.5);
  });

  it('waits for a few gaps before judging, and ignores the first key and pauses', () => {
    const s = new FlowSignals(5);
    s.apply(key(null));
    type(s, 3, [80, 400]);
    expect(s.evenness).toBe(1);
    const paused = new FlowSignals(5);
    type(paused, 10, [200]);
    paused.apply(key(null)); // back from a long pause
    type(paused, 10, [200]);
    expect(paused.evenness).toBeGreaterThan(0.95);
  });
});

describe('flow: builds slowly while typing is steady and clean', () => {
  it('fills over roughly twenty seconds of steady typing', () => {
    const s = new FlowSignals(5);
    type(s, 25, [200]); // 5 s
    expect(s.flow).toBeGreaterThan(0.15);
    expect(s.flow).toBeLessThan(0.6);
    type(s, 100, [200]); // 25 s in all
    expect(s.flow).toBeGreaterThan(0.85);
  });

  it('builds more slowly on a ragged rhythm', () => {
    const steady = new FlowSignals(5);
    const ragged = new FlowSignals(5);
    type(steady, 50, [240]);
    type(ragged, 50, [80, 400]); // same time, uneven
    expect(ragged.flow).toBeLessThan(steady.flow * 0.8);
  });

  it('a wrong key knocks a good part of it away', () => {
    const s = new FlowSignals(5);
    type(s, 100, [200]);
    const before = s.flow;
    s.apply(key(200, false));
    expect(s.flow).toBeLessThan(before * 0.65);
    expect(s.flow).toBeGreaterThan(before * 0.3);
  });

  it('drains away when you stop', () => {
    const s = new FlowSignals(5);
    type(s, 100, [200]);
    wait(s, 12);
    expect(s.flow).toBeLessThan(0.15);
  });

  it('never leaves 0 to 1', () => {
    const s = new FlowSignals(5);
    type(s, 2000, [100]);
    expect(s.flow).toBeLessThanOrEqual(1);
    expect(s.energy).toBeLessThanOrEqual(1);
  });
});

describe('the clone', () => {
  it('moves at a fixed pace: 60 wpm is five characters a second', () => {
    expect(clonePosition(60, 60_000, 0)).toBeCloseTo(300, 6);
    expect(clonePosition(90, 10_000, 0)).toBeCloseTo(75, 6);
  });

  it('keeps moving between your key presses, but waits once you have paused', () => {
    expect(clonePosition(60, 0, 1000)).toBeCloseTo(5, 6);
    expect(clonePosition(60, 0, 3000)).toBeCloseTo(15, 6);
    expect(clonePosition(60, 0, 60_000)).toBeCloseTo(15, 6);
  });
});

describe('stage colour', () => {
  it('runs from blue when slow for you to gold when fast for you', () => {
    expect(hueFor(30, 60)).toBe(205);
    expect(hueFor(60, 60)).toBeGreaterThan(260);
    expect(hueFor(60, 60)).toBeLessThan(350);
    expect(hueFor(120, 60)).toBe(405); // 45 degrees, gold, reached the long way round through violet and red
  });

  it('with no history yet, uses plain speed', () => {
    expect(hueFor(20, null)).toBe(205);
    expect(hueFor(120, null)).toBe(405);
    expect(hueFor(70, null)).toBeCloseTo(305, 6);
  });
});
