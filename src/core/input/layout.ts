// Where each character lives on a QWERTY keyboard, and what kind of finger
// move it takes to get from one character to the next ("transition class").
// Classes let a rare letter pair borrow evidence from other pairs that use
// the same kind of move.

export type Hand = 'L' | 'R' | 'T';

export interface KeyPos {
  hand: Hand;
  /** 0-3 left pinky..index, 4 thumb, 5-8 right index..pinky. */
  finger: number;
  /** 0 number row, 1 top row, 2 home row, 3 bottom row, 4 space bar. */
  row: number;
}

const ROWS: Array<[row: number, keys: string, fingers: number[]]> = [
  [0, '1234567890-=', [0, 1, 2, 3, 3, 5, 5, 6, 7, 8, 8, 8]],
  [1, 'qwertyuiop', [0, 1, 2, 3, 3, 5, 5, 6, 7, 8]],
  [2, "asdfghjkl;'", [0, 1, 2, 3, 3, 5, 5, 6, 7, 8, 8]],
  [3, 'zxcvbnm,./', [0, 1, 2, 3, 3, 5, 5, 6, 7, 8]],
];

const POS = new Map<string, KeyPos>();
/** Sideways position of each key, in key widths, allowing for the stagger between rows. */
const X = new Map<string, number>();
const STAGGER: Record<number, number> = { 0: -0.5, 1: 0, 2: 0.25, 3: 0.75 };
for (const [row, keys, fingers] of ROWS) {
  for (let i = 0; i < keys.length; i++) {
    const finger = fingers[i]!;
    POS.set(keys[i]!, { hand: finger < 4 ? 'L' : 'R', finger, row });
    X.set(keys[i]!, i + STAGGER[row]!);
  }
}
POS.set(' ', { hand: 'T', finger: 4, row: 4 });

/** Characters that need Shift, and the key they live on. */
const SHIFTED = new Map<string, string>();
[...'!@#$%^&*()_+'].forEach((ch, i) => SHIFTED.set(ch, '1234567890-='[i]!));
[...':"<>?'].forEach((ch, i) => SHIFTED.set(ch, ";',./"[i]!));

/** The unshifted character on the same key: "T" -> "t", "?" -> "/". */
export function baseChar(ch: string): string {
  return SHIFTED.get(ch) ?? ch.toLowerCase();
}

/** True when typing the character needs Shift held. */
export function needsShift(ch: string): boolean {
  return SHIFTED.has(ch) || (ch !== ch.toLowerCase() && ch === ch.toUpperCase());
}

export function keyPos(ch: string): KeyPos | undefined {
  return POS.get(ch) ?? POS.get(baseChar(ch));
}

/** True when two different keys touch on the keyboard (a finger could slip from one to the other). */
export function areNeighbours(a: string, b: string): boolean {
  const pa = POS.get(a);
  const pb = POS.get(b);
  const xa = X.get(a);
  const xb = X.get(b);
  if (!pa || !pb || xa === undefined || xb === undefined || a === b) return false;
  const rowDist = Math.abs(pa.row - pb.row);
  const dx = Math.abs(xa - xb);
  return rowDist === 0 ? dx <= 1 : rowDist === 1 && dx <= 0.75;
}

export const CLASSES = [
  'wordStart', // first letter after a space (includes thinking time)
  'space', // letter -> space
  'repeat', // same key twice: "ll"
  'sfb', // same finger, different key: "ed"
  'sfbJump', // same finger across two rows: "ce"
  'rollIn', // same hand, neighbouring fingers, toward the index: "as"
  'rollOut', // same hand, neighbouring fingers, toward the pinky: "sa"
  'handSkip', // same hand, fingers not neighbours: "ar"
  'handJump', // same hand, top row <-> bottom row: "cr"
  'alt', // one hand then the other: "th"
  'other', // anything not on the map
] as const;

export type TransitionClass = (typeof CLASSES)[number];

export function classOf(a: string, b: string): TransitionClass {
  if (a === ' ') return 'wordStart';
  if (b === ' ') return 'space';
  if (a === b) return 'repeat';
  const pa = keyPos(a);
  const pb = keyPos(b);
  if (!pa || !pb) return 'other';
  if (pa.hand !== pb.hand) return 'alt';
  const rowDist = Math.abs(pa.row - pb.row);
  if (pa.finger === pb.finger) return rowDist >= 2 ? 'sfbJump' : 'sfb';
  if (rowDist >= 2) return 'handJump';
  if (Math.abs(pa.finger - pb.finger) === 1) {
    // "Inward" means moving toward the index finger of that hand.
    const inward = pa.hand === 'L' ? pb.finger > pa.finger : pb.finger < pa.finger;
    return inward ? 'rollIn' : 'rollOut';
  }
  return 'handSkip';
}
