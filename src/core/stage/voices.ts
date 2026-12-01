// The key sounds you can choose from.
//
// Each "voice" is a recipe for one short sound, built from a few tones and,
// for some, a puff of filtered hiss. Three are plain knocks that only vary a
// little from key to key. Four are musical and play notes (see notes.ts).
// Which is nicest is a matter of taste, so the effects panel lets you try each.

import type { PlayerId } from './band.ts';
import { POP_HZ, type Pop } from './pops.ts';

export const VOICE_IDS = ['mechanical', 'poppy', 'clacky', 'melody', 'piano', 'guitar', 'xylophone'] as const;
export type VoiceId = (typeof VOICE_IDS)[number];

/** Everything the "keys" setting can be: one of the seven voices, or the band (see band.ts). */
export const SOUND_IDS = [...VOICE_IDS, 'band'] as const;
export type SoundId = (typeof SOUND_IDS)[number];

/** No part of any voice reaches full loudness faster than this. Faster sounds like a click. */
export const MIN_ATTACK_S = 0.004;

export interface Tone {
  /** Smooth (sine, the default) or buzzy (sawtooth, which a filter then tames). */
  wave?: 'sine' | 'sawtooth';
  /** Pitch at the start and where it glides to, and how long the glide takes. */
  fromHz: number;
  toHz: number;
  glideS: number;
  /** Time to reach full loudness, and total length. */
  attackS: number;
  lengthS: number;
  /** Peak loudness (1 would be the loudest the speakers can go). */
  level: number;
}

export interface Hiss {
  /** lowpass keeps everything below `hz`; bandpass keeps a band around it. */
  kind: 'lowpass' | 'bandpass';
  hz: number;
  q: number;
  attackS: number;
  lengthS: number;
  level: number;
}

/** A filter over the tones that closes quickly: bright at the start, mellow after. How a plucked string behaves. */
export interface Sweep {
  fromHz: number;
  toHz: number;
  sweepS: number;
  q: number;
}

export interface Hit {
  tones: Tone[];
  hiss?: Hiss;
  filter?: Sweep;
}

export interface Voice extends Hit {
  /** How far the pitch may wander from one key to the next: 0 not at all, 1 the whole pop band. */
  spread: number;
  /** Musical voices: where each key's note comes from. Their tones are written at the home note. */
  notes?: 'wander' | 'tune';
}

const D4 = 293.66;
const still = (hz: number, lengthS: number, level: number, attackS = 0.005): Tone => ({ fromHz: hz, toHz: hz, glideS: 0, attackS, lengthS, level });

export const VOICES: Record<VoiceId, Voice> = {
  // A key on a heavy mechanical keyboard: a low thump with a soft puff on top.
  mechanical: {
    spread: 0.5,
    tones: [{ fromHz: 300, toHz: 170, glideS: 0.05, attackS: 0.004, lengthS: 0.09, level: 0.13 }],
    hiss: { kind: 'lowpass', hz: 700, q: 0.7, attackS: 0.004, lengthS: 0.035, level: 0.06 },
  },
  // A bubble giving way: the pitch falls an octave in a blink.
  poppy: { spread: 1, tones: [{ fromHz: 640, toHz: 320, glideS: 0.04, attackS: 0.006, lengthS: 0.11, level: 0.1 }] },
  // Two hard things meeting: a short bright knock.
  clacky: {
    spread: 0.5,
    tones: [{ fromHz: 900, toHz: 620, glideS: 0.02, attackS: 0.004, lengthS: 0.035, level: 0.05 }],
    hiss: { kind: 'bandpass', hz: 1900, q: 1.6, attackS: 0.004, lengthS: 0.03, level: 0.22 },
  },
  // A music box playing one tune, a note per key.
  melody: { spread: 0, notes: 'tune', tones: [still(D4, 0.4, 0.07, 0.008), still(D4 * 2, 0.2, 0.02, 0.008)] },
  // Piano: a note with three quieter overtones, each fading faster than the one below.
  piano: {
    spread: 0,
    notes: 'wander',
    tones: [still(D4, 0.7, 0.07), still(D4 * 2.003, 0.5, 0.035), still(D4 * 3.01, 0.35, 0.018), still(D4 * 4.02, 0.25, 0.009)],
  },
  // Guitar string: a buzzy tone through a filter that closes fast, bright at the pluck and mellow after.
  guitar: {
    spread: 0,
    notes: 'wander',
    tones: [{ wave: 'sawtooth', fromHz: D4, toHz: D4, glideS: 0, attackS: 0.004, lengthS: 0.8, level: 0.09 }],
    filter: { fromHz: D4 * 6, toHz: D4 * 1.6, sweepS: 0.15, q: 1.5 },
  },
  // Xylophone: an octave higher, a short note with a quick high ping at the strike.
  xylophone: { spread: 0, notes: 'wander', tones: [still(D4 * 2, 0.22, 0.09, 0.004), still(D4 * 6, 0.06, 0.03, 0.004)] },
};

/**
 * The band's instruments. All are written at D4, so a note is only a pitch
 * ratio. They are quieter than the single voices because several sound at once.
 */
export const BAND_VOICES: Record<PlayerId, Voice> = {
  piano: { spread: 0, tones: [still(D4, 0.7, 0.055), still(D4 * 2.003, 0.5, 0.027), still(D4 * 3.01, 0.35, 0.014), still(D4 * 4.02, 0.25, 0.007)] },
  guitar: {
    spread: 0,
    tones: [{ wave: 'sawtooth', fromHz: D4, toHz: D4, glideS: 0, attackS: 0.004, lengthS: 0.8, level: 0.07 }],
    filter: { fromHz: D4 * 6, toHz: D4 * 1.6, sweepS: 0.15, q: 1.5 },
  },
  // Played an octave or more down. The overtones matter: small speakers cannot play the low note itself.
  bass: { spread: 0, tones: [still(D4, 0.5, 0.09), still(D4 * 2, 0.35, 0.05), still(D4 * 3, 0.2, 0.02)] },
  // Played one to two octaves up: a short bright note.
  chime: { spread: 0, tones: [still(D4, 0.22, 0.06, 0.004), still(D4 * 3, 0.06, 0.02, 0.004)] },
  brush: { spread: 0.5, tones: [], hiss: { kind: 'bandpass', hz: 2200, q: 0.8, attackS: 0.008, lengthS: 0.07, level: 0.05 } },
  // A held chord note: half a second to fade in, then seven to fade away by itself.
  pad: { spread: 0, tones: [still(D4, 7, 0.012, 0.5), still(D4 * 2, 5, 0.004, 0.5)] },
  // A quiet knock for keys no instrument was free to play, and for wrong keys.
  tick: { spread: 0.5, tones: [], hiss: { kind: 'lowpass', hz: 900, q: 0.7, attackS: 0.004, lengthS: 0.03, level: 0.07 } },
};

const MID_HZ = Math.sqrt(POP_HZ.low * POP_HZ.high);

/**
 * One hit of a voice, ready to play. `pop` gives this key's small change of
 * pitch and loudness; `pitch` and `loudness` scale the whole thing (a note,
 * or the space bar playing lower and softer). `dull` keeps only the lowest
 * part, for a wrong key: it still sounds, but has no edge.
 */
export function shaped(voice: Voice, pop: Pop, pitch: number, loudness: number, dull: boolean): Hit {
  const p = pitch * (pop.hz / MID_HZ) ** voice.spread;
  const l = loudness * pop.level;
  let tones = voice.tones.map((t) => ({ ...t, fromHz: t.fromHz * p, toHz: t.toHz * p, level: t.level * l }));
  if (dull && tones.length > 1) {
    const top = (t: Tone): number => Math.max(t.fromHz, t.toHz);
    tones = [tones.reduce((a, b) => (top(b) < top(a) ? b : a))];
  }
  const hit: Hit = { tones };
  if (voice.hiss && !(dull && tones.length > 0)) hit.hiss = { ...voice.hiss, hz: voice.hiss.hz * p, level: voice.hiss.level * l };
  if (voice.filter) hit.filter = { ...voice.filter, fromHz: voice.filter.fromHz * p, toHz: voice.filter.toHz * p };
  return hit;
}
