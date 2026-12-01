// A pretend typist with known, planted weaknesses. Because we know the
// truth, we can check whether the weakness model finds it. This is the
// answer key for testing the brain without any real typing data.

import { classOf, type TransitionClass } from '../input/layout.ts';
import type { Obs } from '../model/model.ts';
import { makeRng, type Rng } from '../rng.ts';

export interface TypistSpec {
  seed: number;
  /** Typical gap between keys in ms. 180 ms is about 67 words per minute. */
  baseMs?: number;
  /** Natural spread between letters (some keys are just a bit slower). */
  letterSd?: number;
  /** Natural quirks of individual pairs. */
  bigramSd?: number;
  /** Random wobble on every single keystroke. */
  noiseSd?: number;
  /** Chance of a hesitation on any keystroke, and its typical size (log units). */
  tailP?: number;
  tailMean?: number;
  /** How much pace drifts from one session to the next. */
  sessionSd?: number;
  /** Normal chance of hitting the wrong key. */
  baseErr?: number;
  /** Keyboards report presses in steps of about this many ms. */
  quantMs?: number;
  /** Planted weaknesses: extra log slowness per pair / per letter, and error rate per pair. */
  slowBigrams?: Record<string, number>;
  slowLetters?: Record<string, number>;
  errBigrams?: Record<string, number>;
  /**
   * Practice makes better: each clean press of a planted slow pair or letter
   * removes this share of its extra slowness. 0 means the typist never improves.
   */
  learnRate?: number;
}

/** Kinds of move that are naturally faster or slower for everyone (log units). */
const CLASS_EFFECT: Record<TransitionClass, number> = {
  wordStart: 0.2,
  space: -0.05,
  repeat: -0.08,
  sfb: 0.3,
  sfbJump: 0.4,
  rollIn: -0.1,
  rollOut: -0.03,
  handSkip: 0.03,
  handJump: 0.15,
  alt: -0.05,
  other: 0.1,
};

export interface Typist {
  /** "Type" a text and return what the model would observe. Each call is one session. */
  type(text: string): Obs[];
  /** Extra slowness still left on a planted pair or letter. */
  left(unit: string): number;
  /** The planted weaknesses vanish, as if fully practised away. */
  cure(): void;
  /**
   * How slow this text truly is for this typist, per key, from personal
   * traits alone (slow letters and pairs, natural or planted), in log units.
   * Leaves out noise, pace, and the kinds of finger move that are slow for everyone.
   */
  strain(text: string): number;
}

export function makeTypist(spec: TypistSpec): Typist {
  const s = {
    baseMs: 180,
    letterSd: 0.08,
    bigramSd: 0.04,
    noiseSd: 0.3,
    tailP: 0.03,
    tailMean: 0.8,
    sessionSd: 0.08,
    baseErr: 0.03,
    quantMs: 8,
    slowBigrams: {},
    slowLetters: {},
    errBigrams: {},
    learnRate: 0,
    ...spec,
  };
  // Own copies, because practice wears them down.
  const slowBigrams = { ...s.slowBigrams };
  const slowLetters = { ...s.slowLetters };
  const traitRng = makeRng(s.seed);
  const noiseRng = makeRng(s.seed ^ 0x9e3779b9);
  const letterEff = new Map<string, number>();
  const bigramEff = new Map<string, number>();
  const lazy = (map: Map<string, number>, key: string, sd: number, rng: Rng): number => {
    let v = map.get(key);
    if (v === undefined) {
      v = rng.normal() * sd;
      map.set(key, v);
    }
    return v;
  };
  // Fix letter traits up front so they do not depend on the order of the text.
  for (const ch of 'abcdefghijklmnopqrstuvwxyz ') lazy(letterEff, ch, s.letterSd, traitRng);
  for (const a of 'abcdefghijklmnopqrstuvwxyz ')
    for (const b of 'abcdefghijklmnopqrstuvwxyz ') lazy(bigramEff, a + b, s.bigramSd, traitRng);

  return {
    type(text) {
      const session = noiseRng.normal() * s.sessionSd;
      const out: Obs[] = [];
      let clock = noiseRng.next() * s.quantMs;
      let lastStamp = Math.floor(clock / s.quantMs) * s.quantMs;
      let afterError = false;
      for (let i = 1; i < text.length; i++) {
        const a = text[i - 1]!;
        const b = text[i]!;
        const key = a + b;
        const mu =
          Math.log(s.baseMs) +
          session +
          (letterEff.get(b) ?? 0) +
          CLASS_EFFECT[classOf(a, b)] +
          (bigramEff.get(key) ?? 0) +
          (slowBigrams[key] ?? 0) +
          (slowLetters[b] ?? 0);
        let y = mu + noiseRng.normal() * s.noiseSd;
        if (noiseRng.next() < s.tailP) y += noiseRng.exp(s.tailMean);
        clock += Math.exp(y);
        const stamp = Math.floor(clock / s.quantMs) * s.quantMs;
        const gap = Math.max(stamp - lastStamp, 1);
        lastStamp = stamp;
        const err = noiseRng.next() < (s.errBigrams[key] ?? s.baseErr);
        // Timing is unusable on the wrong key, on the key right after a
        // mistake, and after a long pause.
        const usable = !err && !afterError && gap <= 2500;
        out.push({ a, b, y: usable ? Math.log(gap) : null, err });
        afterError = err;
        if (!err && s.learnRate > 0) {
          if (key in slowBigrams) slowBigrams[key]! *= 1 - s.learnRate;
          if (b in slowLetters) slowLetters[b]! *= 1 - s.learnRate;
        }
      }
      return out;
    },
    left: (unit) => slowBigrams[unit] ?? slowLetters[unit] ?? 0,
    cure() {
      for (const key of Object.keys(slowBigrams)) slowBigrams[key] = 0;
      for (const key of Object.keys(slowLetters)) slowLetters[key] = 0;
    },
    strain(text) {
      let total = 0;
      for (let i = 1; i < text.length; i++) {
        const key = text[i - 1]! + text[i]!;
        total += (letterEff.get(text[i]!) ?? 0) + (bigramEff.get(key) ?? 0) + (slowBigrams[key] ?? 0) + (slowLetters[text[i]!] ?? 0);
      }
      return total / Math.max(1, text.length - 1);
    },
  };
}
