// Turns a browser keyboard event into the small record the rest of the core
// understands. Keeping this the only place that knows about browser events
// lets everything else be tested without a browser.

export const MOD = { shift: 1, ctrl: 2, alt: 4, meta: 8 } as const;

export interface KeyEvent {
  /** Milliseconds, from the browser's own event clock. */
  t: number;
  /** Physical key ("KeyA"): the same key whatever the layout. Used for fingers and the on-screen keyboard. */
  code: string;
  /** Character produced ("a"): used to judge right or wrong. */
  key: string;
  down: boolean;
  /** True for the automatic repeats of a held key. */
  repeat: boolean;
  /** Bit set of MOD values. */
  mods: number;
}

/** The parts of a browser KeyboardEvent we read. */
export interface DomKeyLike {
  type: string;
  timeStamp: number;
  code: string;
  key: string;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

/**
 * Round a time to a tenth of a millisecond. Done once, on entry, so the
 * stored keystroke log and the live run use exactly the same numbers and a
 * replay gives exactly the same result.
 */
export function quantize(ms: number): number {
  return Math.round(ms * 10) / 10;
}

/** Returns null for keys that are part of composing an accent or an input-method character. */
export function normalize(e: DomKeyLike): KeyEvent | null {
  if (e.isComposing || e.keyCode === 229 || e.key === 'Dead' || e.key === 'Process') return null;
  return {
    t: quantize(e.timeStamp),
    code: e.code,
    key: e.key,
    down: e.type === 'keydown',
    repeat: e.repeat === true,
    mods: (e.shiftKey ? MOD.shift : 0) | (e.ctrlKey ? MOD.ctrl : 0) | (e.altKey ? MOD.alt : 0) | (e.metaKey ? MOD.meta : 0),
  };
}
