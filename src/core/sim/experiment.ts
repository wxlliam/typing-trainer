// Shared set-up for "can the model find planted weaknesses?" experiments.
// Used by the tests and by tools/sim-report.ts.

import { Generator, type AimConfig, type AimTarget } from '../gen/generator.ts';
import { referenceBigramFreq, sampleText } from '../gen/words.ts';
import { WeaknessModel } from '../model/model.ts';
import { BLOCK } from '../model/observe.ts';
import { makeRng } from '../rng.ts';
import { makeTypist, type Typist, type TypistSpec } from './typist.ts';

export const REF_FREQ = referenceBigramFreq();

/** Letter pairs sorted from most to least common in natural text. */
export const COMMON_BIGRAMS: readonly string[] = [...REF_FREQ.entries()]
  .sort((p, q) => q[1] - p[1])
  .map(([key]) => key);

/** Choose `count` different items from the first `pool` entries of a list. */
export function pickFrom(list: readonly string[], pool: number, count: number, seed: number): string[] {
  const rng = makeRng(seed);
  const candidates = list.slice(0, pool);
  const out: string[] = [];
  while (out.length < count && candidates.length > 0) {
    out.push(candidates.splice(rng.int(candidates.length), 1)[0]!);
  }
  return out;
}

export interface RunOptions {
  spec: TypistSpec;
  /** Total keystrokes to simulate. */
  keystrokes: number;
  /** Keystrokes per session (each session has its own pace). */
  sessionSize?: number;
  /** Multiplies the odds of chosen words, to imitate text aimed at weak spots. */
  boost?: (word: string) => number;
}

/** Simulate a typist practising and return the model that watched them. */
export function runTypist({ spec, keystrokes, sessionSize = 1500, boost }: RunOptions): WeaknessModel {
  const typist = makeTypist(spec);
  const textRng = makeRng(spec.seed + 7919);
  const model = new WeaknessModel({ refFreq: REF_FREQ });
  for (let done = 0; done < keystrokes; done += sessionSize) {
    model.commit(typist.type(sampleText(textRng, sessionSize, boost)));
  }
  return model;
}

/** How many of `planted` appear in the first `topN` of `ranked`. */
export function hits(ranked: readonly { unit: string }[], planted: readonly string[], topN: number): number {
  const top = new Set(ranked.slice(0, topN).map((r) => r.unit));
  return planted.filter((p) => top.has(p)).length;
}

export function record(keys: readonly string[], value: number): Record<string, number> {
  return Object.fromEntries(keys.map((k) => [k, value]));
}

/** Keystrokes before the model's beliefs are trusted to steer the text (same as the app). */
export const CALIBRATION_KEYS = 3000;

export interface AimedRun {
  model: WeaknessModel;
  typist: Typist;
  /** How many times a letter pair was typed in the whole run. */
  presses(pair: string): number;
  /** The pair's (or letter's) share of all key presses between two points in the run. */
  share(unit: string, fromKey: number, toKey: number): number;
  /** Everything typed between two points in the run. */
  text(fromKey: number, toKey: number): string;
  /** What the generator says it is aiming at when the run ends. */
  targets: AimTarget[];
}

/**
 * The closed loop: the generator writes a minute of text from what the model
 * believes, the typist types it, the model learns from it, and round again.
 */
export function runAimed({
  spec,
  keystrokes,
  aim,
  cureAt = Infinity,
}: {
  spec: TypistSpec;
  keystrokes: number;
  aim: AimConfig;
  /** At this keystroke the typist's planted weaknesses vanish, as if practised away. */
  cureAt?: number;
}): AimedRun {
  const typist = makeTypist(spec);
  const model = new WeaknessModel({ refFreq: REF_FREQ });
  const generator = new Generator(spec.seed + 104729);
  const blocks: Array<{ start: number; text: string }> = [];
  let done = 0;
  let previous: string | null = null;
  let cured = false;
  while (done < keystrokes) {
    if (!cured && done >= cureAt) {
      typist.cure();
      cured = true;
    }
    generator.aim(aim, model.snapshot(), Math.min(1, done / CALIBRATION_KEYS));
    let text = ' ';
    while (text.length <= BLOCK) {
      previous = generator.next(previous);
      text += `${previous} `;
    }
    model.commit(typist.type(text));
    blocks.push({ start: done, text });
    done += text.length - 1;
  }
  generator.aim(aim, model.snapshot(), 1);

  const text = (fromKey: number, toKey: number): string =>
    blocks
      .filter((b) => b.start >= fromKey && b.start < toKey)
      .map((b) => b.text)
      .join('');
  const count = (unit: string, fromKey: number, toKey: number): [hits: number, keys: number] => {
    let found = 0;
    let keys = 0;
    for (const b of blocks) {
      if (b.start < fromKey || b.start >= toKey) continue;
      for (let i = 1; i < b.text.length; i++) {
        if (unit.length === 2 ? b.text[i - 1]! + b.text[i]! === unit : b.text[i] === unit) found++;
      }
      keys += b.text.length - 1;
    }
    return [found, keys];
  };
  return {
    model,
    typist,
    presses: (unit) => count(unit, 0, Infinity)[0],
    share: (unit, fromKey, toKey) => {
      const [found, keys] = count(unit, fromKey, toKey);
      return keys > 0 ? found / keys : 0;
    },
    text,
    targets: generator.targets(8),
  };
}
