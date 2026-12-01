// Everything that is worked out from a run's raw log in one pass: the
// numbers, what the model should learn, the kinds of mistakes, and the
// spread of gaps between keys.

import type { ErrorType } from '../model/errors.ts';
import type { Obs } from '../model/model.ts';
import { observeRun, type PlacedWord } from '../model/observe.ts';
import type { Metrics } from './metrics.ts';
import { replay, type Recording } from './recording.ts';

/** Bump when the typing rules or the definitions of the numbers change. */
export const CORE_VERSION = 1;

/** Width of one bar in the gap histogram, and where the last "and longer" bar starts. */
export const GAP_BIN_MS = 20;
export const GAP_MAX_MS = 1000;

export interface Derived {
  metrics: Metrics;
  obs: Obs[];
  /** Finished words, for spotting words slower than their letters explain. */
  words: PlacedWord[];
  errorTypes: Partial<Record<ErrorType, number>>;
  /** Count of gaps in each 20 ms bin; the last bin holds everything of 1 s or more. */
  gapHist: number[];
}

export function deriveRun(rec: Recording): Derived {
  const { metrics, coreEvents, session } = replay(rec);
  const { obs, words, errorTypes } = observeRun(coreEvents, session.words);
  const gapHist = new Array<number>(GAP_MAX_MS / GAP_BIN_MS + 1).fill(0);
  for (const e of coreEvents) {
    if (e.type !== 'key' || e.gap === null) continue;
    const bin = Math.min(Math.floor(e.gap / GAP_BIN_MS), gapHist.length - 1);
    gapHist[bin] = gapHist[bin]! + 1;
  }
  return { metrics, obs, words, errorTypes, gapHist };
}
