// The band: a key sound where typing faster brings in more players instead of
// making one player busier.
//
// The Conductor here is the whole idea. It is handed each key as it is typed
// and says, at once, who plays it. It never schedules anything for later and
// has no clock of its own: no key, no sound.
//
//  - Each instrument has a speed limit. A key its instrument is too busy for
//    goes to another player, or becomes a quiet tick.
//  - Keys are dealt by what they are: a word's first letter to the bass, a
//    space to the brush, left-hand letters to the piano, right-hand letters to
//    the guitar.
//  - Players join as your tempo rises against your own usual pace, one at a
//    time, and leave slowly. Only correct keys count as tempo.
//  - Everyone plays notes of one shared chord, which moves on every few words.

import { keyPos } from '../input/layout.ts';
import { makeRng, type Rng } from '../rng.ts';

export type PlayerId = 'piano' | 'guitar' | 'bass' | 'brush' | 'chime' | 'pad' | 'tick';

export interface BandKey {
  /** When the key went down, in ms. */
  t: number;
  /** The character that was expected. */
  char: string;
  correct: boolean;
  /** True for the first letter of a word. */
  wordStart: boolean;
}

export interface Play {
  player: PlayerId;
  /** Semitones above D4. Ignored by the brush and the tick, which have no pitch. */
  note: number;
  /** 1 is a normal note; less is softer. */
  level: number;
  dull?: boolean;
}

export interface Beat {
  plays: Play[];
  /** Notes of a soft held chord to start now. */
  pad?: number[];
  /** A wrong key: the band dips in loudness for a moment. */
  duck: boolean;
  /** How many steps of the band are in, 0-5. */
  tier: number;
  /** The full band: the room opens up. */
  bloom: boolean;
  /** Which chord is sounding (an index into CHORDS). */
  chord: number;
  /** Players who came in on this key. */
  joined: PlayerId[];
}

/** Tempo, as a share of your usual, at which each step comes in, and who it brings. */
export const TIERS: { at: number; adds: PlayerId[] }[] = [
  { at: 0, adds: ['piano'] },
  { at: 0.6, adds: ['bass'] },
  { at: 0.8, adds: ['guitar'] },
  { at: 1.0, adds: ['brush', 'pad'] },
  { at: 1.15, adds: ['chime'] },
  { at: 1.3, adds: [] },
];

/** Hold a tempo this long before the next player joins; stay below it this long before one leaves. */
export const JOIN_MS = 1500;
export const LEAVE_MS = 4000;
/** Tempo is the number of correct keys in this much time. */
const WINDOW_MS = 2500;
/** A gap this long is a pause, not slow typing: nobody joins or leaves because of it. */
const PAUSE_MS = 2000;

/** The least time between two notes of one instrument. This is what keeps any one of them from rushing. */
export const MIN_GAP_MS: Record<'piano' | 'guitar' | 'bass' | 'chime', number> = { piano: 200, guitar: 200, bass: 350, chime: 300 };
/** Two keys closer than this are one gesture: the second is played softly. */
export const GRACE_MS = 70;
const GRACE_LEVEL = 0.45;
const GHOST_LEVEL = 0.35;
const ACCENT_LEVEL = 0.5;

/** I, vi, IV, V in D major. `root` and `tones` are notes of the scale, 0-11, with D as 0. */
export const CHORDS: { root: number; tones: number[] }[] = [
  { root: 0, tones: [0, 4, 7] },
  { root: 9, tones: [9, 0, 4] },
  { root: 5, tones: [5, 9, 0] },
  { root: 7, tones: [7, 11, 2] },
];
/** The chord moves on after this many words. */
export const CHORD_WORDS = 4;

type Melodic = 'piano' | 'guitar' | 'chime';
/** Lowest and highest note each instrument may play, in semitones above D4. */
const RANGE: Record<Melodic | 'bass' | 'pad', [number, number]> = { piano: [-7, 9], guitar: [-5, 12], chime: [12, 24], bass: [-15, -4], pad: [-5, 6] };

const pitchClass = (n: number): number => ((n % 12) + 12) % 12;
/** Every note of a chord inside a range, low to high. */
function ladder(tones: number[], [lo, hi]: [number, number]): number[] {
  const out: number[] = [];
  for (let n = lo; n <= hi; n++) if (tones.includes(pitchClass(n))) out.push(n);
  return out;
}

export interface ConductorOptions {
  /** Your usual tempo in keys a second. Players join relative to this. */
  usualKeysPerSec?: number;
  seed?: number;
  joinMs?: number;
}

export class Conductor {
  private usual: number;
  private readonly seed: number;
  private readonly joinMs: number;
  private rng: Rng;
  private tier = 0;
  private recent: number[] = [];
  private aboveSince: number | null = null;
  private belowSince: number | null = null;
  private lastKey: number | null = null;
  private lastPlayed: Partial<Record<PlayerId, number>> = {};
  private place: Record<Melodic, number> = { piano: 2, guitar: 2, chime: 2 };
  private chord = 0;
  private wordsOnChord = 0;
  /** The chord the pad last sounded, so it is started once per chord. */
  private padChord = -1;

  constructor(options: ConductorOptions = {}) {
    this.usual = options.usualKeysPerSec ?? 5;
    this.seed = options.seed ?? 1;
    this.joinMs = options.joinMs ?? JOIN_MS;
    this.rng = makeRng(this.seed);
  }

  setUsual(keysPerSec: number): void {
    this.usual = keysPerSec;
  }

  /** A new run: back to one voice and the first chord. */
  reset(): void {
    this.rng = makeRng(this.seed);
    this.tier = 0;
    this.recent = [];
    this.aboveSince = this.belowSince = this.lastKey = null;
    this.lastPlayed = {};
    this.place = { piano: 2, guitar: 2, chime: 2 };
    this.chord = 0;
    this.wordsOnChord = 0;
    this.padChord = -1;
  }

  next(key: BandKey): Beat {
    const gap = this.lastKey === null ? Infinity : key.t - this.lastKey;
    this.lastKey = key.t;
    if (gap > PAUSE_MS) this.aboveSince = this.belowSince = null;
    if (key.correct) this.recent.push(key.t);
    else this.aboveSince = null; // a mistake makes the next player wait again
    while (this.recent.length > 0 && this.recent[0]! <= key.t - WINDOW_MS) this.recent.shift();

    const joined = this.retier(key.t);
    const beat: Beat = { plays: [], duck: false, tier: this.tier, bloom: this.tier === TIERS.length - 1, chord: this.chord, joined };

    if (!key.correct) {
      beat.plays.push({ player: 'tick', note: 0, level: 0.6, dull: true });
      beat.duck = true;
      return beat;
    }

    const soft = gap < GRACE_MS ? GRACE_LEVEL : 1;
    if (key.char === ' ') {
      beat.plays.push({ player: this.tier >= 3 ? 'brush' : 'tick', note: 0, level: 0.7 * soft });
      return beat;
    }

    if (key.wordStart) {
      if (this.wordsOnChord === CHORD_WORDS) {
        this.chord = (this.chord + 1) % CHORDS.length;
        this.wordsOnChord = 0;
      }
      this.wordsOnChord++;
      beat.chord = this.chord;
      if (this.tier >= 3 && this.padChord !== this.chord) {
        this.padChord = this.chord;
        beat.pad = ladder(CHORDS[this.chord]!.tones, RANGE.pad);
      }
    }
    if (this.tier < 3) this.padChord = -1;

    const tones = CHORDS[this.chord]!.tones;
    if (key.wordStart && this.tier >= 1 && this.free('bass', key.t)) {
      const root = ladder([CHORDS[this.chord]!.root], RANGE.bass)[0]!;
      beat.plays.push(this.sound('bass', root, soft, key.t));
    } else {
      // The letter's own instrument first; if that one is busy, someone else who is free.
      const own: Melodic = this.tier >= 2 && keyPos(key.char)?.hand === 'R' ? 'guitar' : 'piano';
      const order: Melodic[] = [own];
      if (this.tier >= 4) order.push('chime');
      if (this.tier >= 2) order.push(own === 'piano' ? 'guitar' : 'piano');
      const player = order.find((p) => this.free(p, key.t));
      if (player) beat.plays.push(this.sound(player, this.step(player, tones), soft, key.t));
      else beat.plays.push({ player: 'tick', note: 0, level: GHOST_LEVEL * soft });
    }

    // A capital or a punctuation mark gets a small bell on top.
    const accent = key.char.toLowerCase() !== key.char || !/[a-z0-9]/i.test(key.char);
    if (accent && this.free('chime', key.t) && !beat.plays.some((p) => p.player === 'chime')) {
      const high = ladder(tones, RANGE.chime);
      beat.plays.push(this.sound('chime', high[high.length - 1]!, ACCENT_LEVEL * soft, key.t));
    }
    return beat;
  }

  /** Move the band up or down a step if the tempo has held long enough. Returns who came in. */
  private retier(t: number): PlayerId[] {
    const share = this.recent.length / (WINDOW_MS / 1000) / this.usual;
    let target = 0;
    for (let i = 0; i < TIERS.length; i++) if (share >= TIERS[i]!.at) target = i;

    if (target > this.tier) {
      this.belowSince = null;
      this.aboveSince ??= t;
      if (t - this.aboveSince >= this.joinMs) {
        this.tier++;
        this.aboveSince = t;
        return [...TIERS[this.tier]!.adds];
      }
    } else if (target < this.tier) {
      this.aboveSince = null;
      this.belowSince ??= t;
      if (t - this.belowSince >= LEAVE_MS) {
        this.tier--;
        this.belowSince = t;
      }
    } else {
      this.aboveSince = this.belowSince = null;
    }
    return [];
  }

  private free(player: keyof typeof MIN_GAP_MS, t: number): boolean {
    const last = this.lastPlayed[player];
    return last === undefined || t - last >= MIN_GAP_MS[player];
  }

  private sound(player: PlayerId, note: number, level: number, t: number): Play {
    this.lastPlayed[player] = t;
    return { player, note, level };
  }

  /** The instrument's next note: a neighbouring note of the chord, or the same one again. */
  private step(player: Melodic, tones: number[]): number {
    const notes = ladder(tones, RANGE[player]);
    const r = this.rng.next();
    let move = r < 0.4 ? -1 : r < 0.8 ? 1 : 0;
    let at = Math.min(this.place[player], notes.length - 1);
    if (at + move < 0 || at + move >= notes.length) move = -move;
    at += move;
    this.place[player] = at;
    return notes[at]!;
  }
}
