// The echo of a large soft room, worked out rather than recorded.
//
// A reverb needs a "tail": what the room answers back after one sharp clap.
// Here the tail is hiss that fades away and loses its high sounds first, as in
// a real room with soft walls. The audio engine then plays every key sound
// through it.

import { makeRng } from '../rng.ts';

/** Silence before the echo begins, so the start of each sound stays crisp. */
export const PRE_DELAY_S = 0.018;
/** The tail is 60 dB down (as good as silent) at this share of its length. */
const SILENT_AT = 0.8;
/** The tail starts bright and ends dull. */
const BRIGHT_HZ = 5000;
const DULL_HZ = 900;

export function reverbTail(sampleRate: number, seconds: number, seed: number): Float32Array<ArrayBuffer> {
  const n = Math.round(sampleRate * seconds);
  const out = new Float32Array(n);
  const rng = makeRng(seed);
  const start = Math.round(sampleRate * PRE_DELAY_S);
  const fadeRate = Math.log(1000) / (seconds * SILENT_AT);
  const lastFade = Math.round(sampleRate * 0.05);

  let low = 0;
  let energy = 0;
  for (let i = start; i < n; i++) {
    const t = (i - start) / sampleRate;
    const cutoff = BRIGHT_HZ * (DULL_HZ / BRIGHT_HZ) ** (t / seconds);
    low += (1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate)) * (rng.next() * 2 - 1 - low);
    // The last 50 ms are faded right down to nothing, so the tail cannot end on a click.
    const end = Math.min(1, (n - 1 - i) / lastFade);
    const v = low * Math.exp(-fadeRate * t) * end;
    out[i] = v;
    energy += v * v;
  }
  const scale = 1 / Math.sqrt(energy);
  for (let i = start; i < n; i++) out[i] = out[i]! * scale;
  return out;
}
