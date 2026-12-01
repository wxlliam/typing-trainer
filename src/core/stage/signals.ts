// The handful of numbers the stage (particles, light, sound) listens to.
//
// They are worked out from the same events the typing rules report, and
// they only ever flow one way: typing -> signals -> effects. Nothing here
// can change a speed or accuracy figure.

import { PAUSE_MS, type CoreEvent } from '../session/reducer.ts';

/** Gaps longer than this say nothing about rhythm. */
const RHYTHM_MAX_GAP_MS = 2000;
const RHYTHM_GAPS = 16;
const RHYTHM_MIN_GAPS = 6;
/** Typing at your usual pace gives this much energy; a quarter faster fills it. */
const ENERGY_AT_USUAL = 0.8;
/** Seconds without a key before energy starts to fall, and how fast it falls. */
const ENERGY_HOLD_S = 0.5;
const ENERGY_FADE_S = 1.4;
const SHOCK_FADE_S = 0.45;
const PULSE_FADE_S = 0.35;
/** Seconds of steady, clean typing to fill the flow, and what a slip leaves of it. */
const FLOW_FILL_S = 18;
const FLOW_AFTER_SLIP = 0.5;
/** Flow stops building this long after the last key, then drains. */
const FLOW_HOLD_S = 1;
const FLOW_DRAIN_S = 4;

export class FlowSignals {
  /** 0-1: how fast you are going, against your usual pace. */
  energy = 0;
  /** Jumps to 1 on a wrong key, then fades. */
  shock = 0;
  /** Jumps to 1 when a word is finished without a slip, then fades. */
  pulse = 0;
  /** 0-1: how steady the rhythm is. 1 is a metronome. */
  evenness = 1;
  /** 0-1: builds slowly while typing is steady and clean; a slip knocks it back. */
  flow = 0;

  private readonly usualKeysPerSec: number;
  private readonly gaps: number[] = [];
  private sinceKey = Infinity;
  private wordClean = true;

  /** `usualKeysPerSec` is your own normal pace (5 is 60 wpm). */
  constructor(usualKeysPerSec = 5) {
    this.usualKeysPerSec = Math.max(1, usualKeysPerSec);
  }

  apply(e: CoreEvent): void {
    if (e.type === 'backspace') {
      this.wordClean = false;
      this.sinceKey = 0;
      return;
    }
    if (e.type === 'wordCommit') {
      if (e.correct && this.wordClean) this.pulse = 1;
      this.wordClean = true;
      return;
    }
    if (e.type !== 'key') return;
    this.sinceKey = 0;
    if (!e.correct) {
      this.shock = 1;
      this.flow *= FLOW_AFTER_SLIP;
      this.wordClean = false;
      return;
    }
    if (e.gap === null || e.gap <= 0) return;
    const target = Math.min(1, (1000 / e.gap / this.usualKeysPerSec) * ENERGY_AT_USUAL);
    this.energy += (target - this.energy) * 0.25;
    if (e.gap <= RHYTHM_MAX_GAP_MS) {
      this.gaps.push(e.gap);
      if (this.gaps.length > RHYTHM_GAPS) this.gaps.shift();
      if (this.gaps.length >= RHYTHM_MIN_GAPS) {
        const mean = this.gaps.reduce((p, q) => p + q, 0) / this.gaps.length;
        const sd = Math.sqrt(this.gaps.reduce((p, q) => p + (q - mean) ** 2, 0) / this.gaps.length);
        this.evenness = Math.max(0, Math.min(1, 1 - sd / mean));
      }
    }
  }

  /** Move time on by `dt` seconds. Call once per frame. */
  tick(dt: number): void {
    this.sinceKey += dt;
    this.shock *= Math.exp(-dt / SHOCK_FADE_S);
    this.pulse *= Math.exp(-dt / PULSE_FADE_S);
    if (this.sinceKey > ENERGY_HOLD_S) this.energy *= Math.exp(-dt / ENERGY_FADE_S);
    if (this.sinceKey < FLOW_HOLD_S) this.flow = Math.min(1, this.flow + (dt * (0.25 + 0.75 * this.evenness)) / FLOW_FILL_S);
    else this.flow *= Math.exp(-dt / FLOW_DRAIN_S);
  }
}

/**
 * Where the clone is, in characters from the start of the text. It moves at
 * a fixed pace, keeps moving between your key presses, and waits once you
 * have paused (the same 3 seconds after which your own clock stops).
 */
export function clonePosition(paceWpm: number, activeMs: number, idleMs: number): number {
  return (paceWpm * 5 * (activeMs + Math.min(Math.max(idleMs, 0), PAUSE_MS))) / 60_000;
}

/**
 * Colour of the stage, as a hue in degrees: blue (205) when slow for you,
 * through violet and red, to gold (405, which is 45) when fast for you.
 * With no history yet, 20 wpm is blue and 120 wpm is gold.
 */
export function hueFor(wpm: number, usualWpm: number | null): number {
  const t = usualWpm && usualWpm > 0 ? (wpm / usualWpm - 0.6) / 0.8 : (wpm - 20) / 100;
  return 205 + 200 * Math.max(0, Math.min(1, t));
}
