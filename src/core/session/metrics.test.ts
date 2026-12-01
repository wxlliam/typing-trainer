import { describe, expect, it } from 'vitest';
import { RunMetrics, consistencyOf, kogasa } from './metrics.ts';
import { Session } from './reducer.ts';
import { down, script, up } from './testkit.ts';
import type { KeyEvent } from '../input/normalize.ts';

function play(words: string[], events: KeyEvent[]) {
  let i = 0;
  const session = new Session(() => words[i++ % words.length]!);
  const metrics = new RunMetrics();
  for (const ev of events) for (const e of session.handle(ev)) metrics.apply(e);
  return metrics.snapshot(session);
}

describe('hand-worked sessions', () => {
  it('"the cat sat " at one key every 200 ms', () => {
    // 12 keys. Clock starts on the first key, so 11 gaps x 200 ms = 2.2 s.
    // 12 chars / 5 = 2.4 words in 2.2 s -> 2.4 / (2.2 / 60) = 65.45 wpm.
    const m = play(['the', 'cat', 'sat'], script('the cat sat '));
    expect(m.activeMs).toBe(2200);
    expect(m.wpm).toBeCloseTo(65.45, 2);
    expect(m.rawWpm).toBeCloseTo(65.45, 2);
    expect(m.accuracy).toBe(100);
    expect(m.keysPerChar).toBe(1);
    expect(m.words).toBe(3);
    expect(m.correctWords).toBe(3);
    // Full seconds only: 5 keys in second one, 5 in second two -> perfectly even.
    expect(m.consistency).toBe(100);
  });

  it('a fixed mistake still costs accuracy but the word counts', () => {
    // t x <backspace> h e space: 5 character keys, 4 correct -> 80%.
    // 6 key presses produced 4 characters -> 1.5 keys per character.
    // 5 gaps x 200 ms = 1 s. Speed: 4 chars / 5 / (1/60) = 48. Raw: 5 / 5 * 60 = 60.
    const m = play(['the'], script('tx<he '));
    expect(m.accuracy).toBe(80);
    expect(m.keysPerChar).toBe(1.5);
    expect(m.activeMs).toBe(1000);
    expect(m.wpm).toBeCloseTo(48, 5);
    expect(m.rawWpm).toBeCloseTo(60, 5);
    expect(m.correctWords).toBe(1);
  });

  it('a word left wrong adds nothing to speed but still counts as raw typing', () => {
    // "thx " then "cat ": 8 keys, 7 gaps x 200 ms = 1.4 s.
    // Only "cat " counts: 4 chars / 5 / (1.4/60) = 34.29. Raw: 8 / 5 / (1.4/60) = 68.57.
    const m = play(['the', 'cat'], script('thx cat '));
    expect(m.wpm).toBeCloseTo(34.29, 2);
    expect(m.rawWpm).toBeCloseTo(68.57, 2);
    expect(m.accuracy).toBe(87.5); // 7 of 8
    expect(m.words).toBe(2);
    expect(m.correctWords).toBe(1);
  });

  it('counts the letters of an unfinished word when they are right so far', () => {
    // "the ca": 6 keys, 5 gaps x 200 ms = 1 s -> 6 / 5 * 60 = 72.
    expect(play(['the', 'cat'], script('the ca')).wpm).toBeCloseTo(72, 5);
    // "the cx": the unfinished word is wrong, so only "the " counts -> 4 / 5 * 60 = 48.
    expect(play(['the', 'cat'], script('the cx')).wpm).toBeCloseTo(48, 5);
  });

  it('leaves a pause out of the clock', () => {
    // "the " (3 gaps of 200 ms), a 10 s break, then "cat " (3 gaps of 200 ms).
    // Active time 1.2 s. 8 chars / 5 / (1.2/60) = 80.
    const events = [...script('the ', { start: 1000 }), ...script('cat ', { start: 11600 })];
    const m = play(['the', 'cat'], events);
    expect(m.activeMs).toBe(1200);
    expect(m.wpm).toBeCloseTo(80, 5);
  });

  it('measures rollover as the share of keys pressed before the last was released', () => {
    // t, h and e overlap; the space does not. 3 keys could overlap, 2 did.
    const events = [
      down(1000, 't'),
      down(1050, 'h'),
      up(1060, 't'),
      down(1100, 'e'),
      up(1110, 'h'),
      up(1150, 'e'),
      down(1300, ' '),
      up(1350, ' '),
    ];
    expect(play(['the'], events).rollover).toBeCloseTo(2 / 3, 5);
  });

  it('reports the speed of the fastest word', () => {
    // "the " at 100 ms per key: 4 chars in 300 ms -> 4/5 / (0.3/60) = 160.
    // "cat " at 200 ms per key: 4 chars in 800 ms (space-to-space) -> 60.
    const events = [...script('the ', { start: 1000, gap: 100 }), ...script('cat ', { start: 1500, gap: 200 })];
    expect(play(['the', 'cat'], events).bestBurstWpm).toBeCloseTo(160, 5);
  });
});

describe('consistency', () => {
  it('is 100 when every second is the same and unknown before two full seconds', () => {
    expect(consistencyOf([60, 60, 60])).toBe(100);
    expect(consistencyOf([60])).toBeNull();
  });

  it('matches the hand-worked value for uneven seconds', () => {
    // Seconds of 48, 72, 60, 60 raw wpm: mean 60, spread 8.485, ratio 0.14142.
    // 100 * (1 - tanh(c + c^3/3 + c^5/5)) = 85.86.
    expect(consistencyOf([48, 72, 60, 60])!).toBeCloseTo(85.86, 2);
  });

  it('follows the published curve', () => {
    expect(kogasa(0)).toBe(100);
    expect(kogasa(0.5)).toBeCloseTo(50.1, 1);
  });

  it('uses whole seconds of the run, counting a second with no keys as zero', () => {
    // 5 keys in second one, none in second two, 5 in second three, 1 key starting second four.
    const times = [0, 200, 400, 600, 800, 2000, 2200, 2400, 2600, 2800, 3000];
    const events = times.flatMap((t, i) => [down(1000 + t, 'abcdefghijk'[i]!), up(1030 + t, 'abcdefghijk'[i]!)]);
    const m = play(['abcdefghijkl'], events);
    // Seconds: 60, 0, 60 raw wpm -> mean 40, spread 28.28, ratio 0.7071.
    expect(m.consistency!).toBeCloseTo(consistencyOf([60, 0, 60])!, 5);
    expect(m.consistency!).toBeLessThan(40);
  });
});

describe('live speed', () => {
  it('reports recent speed over a rolling window', () => {
    // 30 correct keys at 100 ms: last 2 s holds 20 keys -> 20 / 5 * 30 = 120.
    let i = 0;
    const words = ['abcdefghij'];
    const session = new Session(() => words[i++ % words.length]!);
    const metrics = new RunMetrics();
    for (const ev of script('abcdefghij abcdefghij abcdefg', { gap: 100, hold: 30 }))
      for (const e of session.handle(ev)) metrics.apply(e);
    expect(metrics.rollingWpm(2000)).toBeCloseTo(120, 0);
  });
});

describe('typing time so far', () => {
  it('can be read cheaply every frame and matches the full snapshot', () => {
    let i = 0;
    const words = ['the', 'cat'];
    const session = new Session(() => words[i++ % words.length]!);
    const m = new RunMetrics();
    expect(m.typingMs).toBe(0);
    for (const ev of script('the cat ', { gap: 150 })) for (const ce of session.handle(ev)) m.apply(ce);
    expect(m.typingMs).toBe(m.snapshot(session).activeMs);
    expect(m.typingMs).toBe(7 * 150);
  });
});
