// What each key press sounds like: a pop, as from bubble wrap.
//
// No two bubbles are quite alike, so each pop gets a slightly different pitch
// and loudness. There is no tune and nothing that climbs: only variety.

import { makeRng, type Rng } from '../rng.ts';

/** Where a pop's pitch lands, in Hz. A narrow band: variety without a melody. */
export const POP_HZ = { low: 300, high: 460 };
const QUIETEST = 0.75;

export interface Pop {
  /** Pitch the pop settles on. It starts about three times higher and drops in a blink. */
  hz: number;
  /** Loudness, as a share of full (0.75-1). */
  level: number;
}

export class PopVariety {
  private readonly rng: Rng;

  constructor(seed = 1) {
    this.rng = makeRng(seed);
  }

  next(): Pop {
    // Even on a musical (log) scale, so low and high pops are equally likely.
    const hz = POP_HZ.low * (POP_HZ.high / POP_HZ.low) ** this.rng.next();
    return { hz, level: QUIETEST + (1 - QUIETEST) * this.rng.next() };
  }
}
