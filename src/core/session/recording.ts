// The keystroke log. Raw keystrokes plus the words that were on screen are
// the only truth the app stores; every number and every chart can be worked
// out again from them ("replay").

import type { KeyEvent } from '../input/normalize.ts';
import { RunMetrics, type Metrics } from './metrics.ts';
import { Session, type CoreEvent } from './reducer.ts';

/** Everything needed to re-live a run. */
export interface Recording {
  /** The target words, up to and including the one being typed when the run ended. */
  words: string[];
  /** Every key press and release, in order. */
  events: KeyEvent[];
}

/** Keystrokes squeezed into 8 bytes each. */
export interface PackedEvents {
  v: 1;
  n: number;
  /** Time of the first event, in tenths of a millisecond. */
  t0: number;
  /** Tenths of a millisecond since t0. */
  dt: Uint32Array;
  /** Index into `codes` (physical key). */
  code: Uint8Array;
  /** Index into `keys` (character produced). */
  key: Uint16Array;
  /** bit 0 down, bit 1 repeat, bits 2-5 modifiers. */
  flags: Uint8Array;
  codes: string[];
  keys: string[];
}

export function pack(events: readonly KeyEvent[]): PackedEvents {
  const n = events.length;
  const t0 = n > 0 ? Math.round(events[0]!.t * 10) : 0;
  const dt = new Uint32Array(n);
  const code = new Uint8Array(n);
  const key = new Uint16Array(n);
  const flags = new Uint8Array(n);
  const codes: string[] = [];
  const keys: string[] = [];
  const codeIndex = new Map<string, number>();
  const keyIndex = new Map<string, number>();
  const intern = (table: string[], index: Map<string, number>, value: string): number => {
    let i = index.get(value);
    if (i === undefined) {
      i = table.length;
      table.push(value);
      index.set(value, i);
    }
    return i;
  };
  events.forEach((ev, i) => {
    dt[i] = Math.max(0, Math.round(ev.t * 10) - t0);
    code[i] = intern(codes, codeIndex, ev.code);
    key[i] = intern(keys, keyIndex, ev.key);
    flags[i] = (ev.down ? 1 : 0) | (ev.repeat ? 2 : 0) | (ev.mods << 2);
  });
  return { v: 1, n, t0, dt, code, key, flags, codes, keys };
}

export function unpack(p: PackedEvents): KeyEvent[] {
  const out: KeyEvent[] = [];
  for (let i = 0; i < p.n; i++) {
    const f = p.flags[i]!;
    out.push({
      t: (p.t0 + p.dt[i]!) / 10,
      code: p.codes[p.code[i]!]!,
      key: p.keys[p.key[i]!]!,
      down: (f & 1) !== 0,
      repeat: (f & 2) !== 0,
      mods: f >> 2,
    });
  }
  return out;
}

/** Binary data as text, for backup files. */
export function toBase64(view: ArrayBufferView): string {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface Replay {
  metrics: Metrics;
  coreEvents: CoreEvent[];
  session: Session;
}

/** Re-live a run from its log. Gives exactly the numbers the live run gave. */
export function replay(rec: Recording): Replay {
  let i = 0;
  const session = new Session(() => rec.words[i++] ?? '?');
  const metrics = new RunMetrics();
  const coreEvents: CoreEvent[] = [];
  for (const ev of rec.events) {
    for (const e of session.handle(ev)) {
      metrics.apply(e);
      coreEvents.push(e);
    }
  }
  return { metrics: metrics.snapshot(session), coreEvents, session };
}
