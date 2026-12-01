import { describe, expect, it } from 'vitest';
import { keyPos } from '../input/layout.ts';
import { CHORDS, CHORD_WORDS, Conductor, GRACE_MS, JOIN_MS, LEAVE_MS, MIN_GAP_MS, type Beat, type BandKey, type PlayerId } from './band.ts';

const TEXT = 'the quick brown fox jumps over the lazy dog and then makes a fine world for us all ';
const USUAL = 5; // keys a second

interface Step {
  key: BandKey;
  beat: Beat;
}

/** Types TEXT over and over, one key every `gapMs`, for `ms` milliseconds. `wrong(i)` marks a key as a mistake. */
function type(c: Conductor, gapMs: number, ms: number, from = 0, wrong: (i: number) => boolean = () => false): Step[] {
  const steps: Step[] = [];
  let i = 0;
  let pos = 0;
  for (let t = from; t < from + ms; t += gapMs, i++) {
    const char = TEXT[pos % TEXT.length]!;
    const correct = !wrong(i);
    const key: BandKey = { t, char, correct, wordStart: char !== ' ' && (pos === 0 || TEXT[(pos - 1) % TEXT.length] === ' ') };
    steps.push({ key, beat: c.next(key) });
    if (correct) pos++;
  }
  return steps;
}

const fresh = (): Conductor => new Conductor({ usualKeysPerSec: USUAL, seed: 1 });
/** Gap between keys that gives this share of the usual tempo. */
const gapFor = (share: number): number => 1000 / (USUAL * share);
const players = (steps: Step[]): Set<PlayerId> => new Set(steps.flatMap((s) => s.beat.plays.map((p) => p.player)));
const last = (steps: Step[]): Step => steps[steps.length - 1]!;
const pc = (note: number): number => ((note % 12) + 12) % 12;

describe('the band: every key is heard, and no player rushes', () => {
  it('answers every key with at least one sound', () => {
    for (const s of type(fresh(), 150, 45000)) expect(s.beat.plays.length).toBeGreaterThan(0);
  });

  it('never makes an instrument play faster than its own limit, however fast you type', () => {
    const steps = type(fresh(), 80, 48000);
    for (const p of ['piano', 'guitar', 'bass', 'chime'] as const) {
      const times = steps.filter((s) => s.beat.plays.some((x) => x.player === p)).map((s) => s.key.t);
      expect(times.length, p).toBeGreaterThan(10);
      for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!, p).toBeGreaterThanOrEqual(MIN_GAP_MS[p]);
    }
  });

  it('plays a fast second key softly, like a grace note', () => {
    const c = fresh();
    const warm = type(c, gapFor(0.9), 12000);
    const t = last(warm).key.t + 400;
    const first = c.next({ t, char: 't', correct: true, wordStart: false });
    const second = c.next({ t: t + GRACE_MS - 20, char: 'h', correct: true, wordStart: false });
    expect(Math.max(...first.plays.map((p) => p.level))).toBe(1);
    expect(Math.max(...second.plays.map((p) => p.level))).toBeLessThan(0.6);
  });

  it('gives the same music for the same typing', () => {
    expect(type(fresh(), 148, 20000).map((s) => s.beat)).toEqual(type(fresh(), 148, 20000).map((s) => s.beat));
  });
});

describe('the band grows with tempo', () => {
  it('stays one soft voice when you type slowly', () => {
    const steps = type(fresh(), gapFor(0.4), 30000);
    expect(last(steps).beat.tier).toBe(0);
    expect([...players(steps)].sort()).toEqual(['piano', 'tick']);
  });

  it('adds a bass on the first letter of words at about 60% of your usual tempo, after you hold it a while', () => {
    const steps = type(fresh(), gapFor(0.7), 20000);
    expect(last(steps).beat.tier).toBe(1);
    const bass = steps.filter((s) => s.beat.plays.some((p) => p.player === 'bass'));
    expect(bass.length).toBeGreaterThan(5);
    for (const s of bass) expect(s.key.wordStart).toBe(true);
    expect(bass[0]!.key.t).toBeGreaterThanOrEqual(JOIN_MS);
    expect(players(steps).has('guitar')).toBe(false);
  });

  it('splits the two hands between two instruments at about 80%', () => {
    const steps = type(fresh(), gapFor(0.9), 20000);
    expect(last(steps).beat.tier).toBe(2);
    const settled = steps.filter((s) => s.key.t > 12000 && s.key.char !== ' ' && !s.key.wordStart);
    expect(settled.length).toBeGreaterThanOrEqual(15);
    for (const s of settled) {
      const want = keyPos(s.key.char)!.hand === 'R' ? 'guitar' : 'piano';
      expect(s.beat.plays.map((p) => p.player), s.key.char).toContain(want);
    }
  });

  it('brings in one player at a time, in order, up to the full band at 130%', () => {
    const steps = type(fresh(), gapFor(1.35), 25000);
    expect(steps.flatMap((s) => s.beat.joined)).toEqual(['bass', 'guitar', 'brush', 'pad', 'chime']);
    const full = steps.find((s) => s.beat.tier === 5)!;
    expect(full.key.t).toBeGreaterThanOrEqual(5 * JOIN_MS);
    expect(full.beat.bloom).toBe(true);
    expect(steps[0]!.beat.bloom).toBe(false);
  });

  it('marks spaces with a tick at first and a brush once the brush has joined', () => {
    const steps = type(fresh(), gapFor(1.35), 25000);
    const spaces = steps.filter((s) => s.key.char === ' ');
    for (const s of spaces) expect(s.beat.plays.map((p) => p.player)).toEqual([s.beat.tier >= 3 ? 'brush' : 'tick']);
  });
});

describe('the band shrinks slowly and forgives pauses', () => {
  const grown = (): { c: Conductor; end: number } => {
    const c = fresh();
    const steps = type(c, gapFor(1.35), 25000);
    expect(last(steps).beat.tier).toBe(5);
    return { c, end: last(steps).key.t };
  };

  it('lets players go one at a time, each only after you have been slow for a while', () => {
    const { c, end } = grown();
    const slow = type(c, gapFor(0.4), 40000, end + gapFor(0.4));
    expect(slow.find((s) => s.key.t < end + 3000 && s.beat.tier < 5)).toBeUndefined();
    const drops = slow.filter((s, i) => i > 0 && s.beat.tier < slow[i - 1]!.beat.tier).map((s) => s.key.t);
    expect(drops.length).toBe(5);
    for (let i = 1; i < drops.length; i++) expect(drops[i]! - drops[i - 1]!).toBeGreaterThanOrEqual(LEAVE_MS);
    expect(last(slow).beat.tier).toBe(0);
  });

  it('keeps the whole band through a pause', () => {
    const { c, end } = grown();
    const back = type(c, gapFor(1.35), 15000, end + 10000);
    for (const s of back) expect(s.beat.tier).toBe(5);
  });

  it('starts from one voice again on a new run', () => {
    const { c, end } = grown();
    c.reset();
    expect(c.next({ t: end + 500, char: 't', correct: true, wordStart: true }).tier).toBe(0);
  });
});

describe('the band and mistakes', () => {
  it('does not grow from fast wrong keys: only correct keys count as tempo', () => {
    const steps = type(fresh(), 60, 30000, 0, (i) => i % 10 !== 0);
    expect(last(steps).beat.tier).toBe(0);
  });

  it('answers a wrong key with one dull soft tick and a duck, never a note', () => {
    const c = fresh();
    type(c, gapFor(1.35), 25000);
    const beat = c.next({ t: 26000, char: 'x', correct: false, wordStart: false });
    expect(beat.duck).toBe(true);
    expect(beat.plays).toEqual([{ player: 'tick', note: 0, level: 0.6, dull: true }]);
  });

  it('makes a new player wait again after each mistake', () => {
    // Fast enough to earn a bass even with a fifth of the keys wrong, were it not for the mistakes.
    const perSecond = Math.round(1000 / gapFor(1.2));
    const steps = type(fresh(), gapFor(1.2), 30000, 0, (i) => i % perSecond === perSecond - 1);
    expect(Math.max(...steps.map((s) => s.beat.tier))).toBe(0);
  });
});

describe('the band stays in tune', () => {
  const steps = type(fresh(), gapFor(1.35), 60000);

  it('has every instrument play notes of the chord of the moment, the bass its root', () => {
    for (const s of steps) {
      const chord = CHORDS[s.beat.chord]!;
      for (const p of s.beat.plays) {
        if (p.player === 'bass') expect(pc(p.note)).toBe(chord.root);
        else if (p.player === 'piano' || p.player === 'guitar' || p.player === 'chime') expect(chord.tones, p.player).toContain(pc(p.note));
      }
    }
  });

  it('keeps the bass low and the chime high', () => {
    const notes = (p: PlayerId): number[] => steps.flatMap((s) => s.beat.plays.filter((x) => x.player === p).map((x) => x.note));
    expect(Math.max(...notes('bass'))).toBeLessThanOrEqual(-4);
    expect(Math.min(...notes('chime'))).toBeGreaterThanOrEqual(12);
  });

  it('changes chord only on the first letter of a word, every few words', () => {
    let wordsOnChord = 1; // the run opens on a word
    const seen = new Set<number>();
    for (let i = 1; i < steps.length; i++) {
      const changed = steps[i]!.beat.chord !== steps[i - 1]!.beat.chord;
      if (changed) {
        expect(steps[i]!.key.wordStart).toBe(true);
        expect(wordsOnChord).toBe(CHORD_WORDS);
        wordsOnChord = 0;
      }
      if (steps[i]!.key.wordStart) wordsOnChord++;
      seen.add(steps[i]!.beat.chord);
    }
    expect(seen.size).toBe(CHORDS.length);
  });

  it('starts a soft held chord at each chord change once the pad has joined', () => {
    for (let i = 1; i < steps.length; i++) {
      const s = steps[i]!;
      const changed = s.beat.chord !== steps[i - 1]!.beat.chord;
      if (s.beat.tier >= 3 && changed) {
        expect(s.beat.pad?.length).toBe(3);
        for (const n of s.beat.pad!) expect(CHORDS[s.beat.chord]!.tones).toContain(pc(n));
      }
      if (s.beat.tier < 3) expect(s.beat.pad).toBeUndefined();
    }
    expect(steps.filter((s) => s.beat.pad).length).toBeGreaterThan(5);
  });
});
