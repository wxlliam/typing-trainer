// Where everything sits on screen, worked out with arithmetic from the
// window size. Nothing here touches the page, so the caret and (later) the
// particle stage can share the same numbers without measuring anything
// while you type.

export const FONT_SIZE = 28;
export const LINE_H = 48;
/** One key plus its gap, and the gap itself, in px. */
export const KEY_PITCH = 46;
export const KEY_GAP = 5;
export const KB_W = 15 * KEY_PITCH - KEY_GAP;
export const KB_H = 5 * KEY_PITCH - KEY_GAP;
const TOP_BAR = 84;
/** Height kept free above the keyboard for the rows of controls: two, or three when narrow. */
const CONTROL_ROW = 40;
const CONTROLS_PAD = 4;
/** Below this width the controls no longer fit in two rows. */
const TWO_ROWS_MIN_W = 660;
/** Height kept free under the text for the one-line hint. */
export const HINT_H = 44;
const BOTTOM = 44;
const MAX_COLS = 58;
const MIN_COLS = 20;

export interface Viewport {
  width: number;
  height: number;
}

export interface Geometry {
  /** Width of one character cell. */
  chW: number;
  /** Characters per line. */
  cols: number;
  lineH: number;
  fontSize: number;
  /** Top-left of the three-line text band, and its width. */
  bandX: number;
  bandY: number;
  bandW: number;
  /** Top-left of the keyboard, its natural size, and how much it is scaled. */
  kbX: number;
  kbY: number;
  kbW: number;
  kbH: number;
  kbScale: number;
  /** The control rows that sit just above the keyboard: top-left, width and height. */
  controlsX: number;
  controlsY: number;
  controlsW: number;
  controlsH: number;
}

export function computeGeometry(vp: Viewport, chW: number): Geometry {
  const cols = Math.max(MIN_COLS, Math.min(MAX_COLS, Math.floor((vp.width - 120) / chW)));
  const bandW = cols * chW;
  // The keyboard gives way first when the window is short: the text, the hint
  // and the controls keep their full height.
  const controlsW = Math.min(KB_W, vp.width - 48);
  const controlsH = (controlsW < TWO_ROWS_MIN_W ? 3 : 2) * CONTROL_ROW + CONTROLS_PAD;
  const spare = vp.height - TOP_BAR - 3 * LINE_H - HINT_H - controlsH - BOTTOM;
  const kbScale = Math.max(0.4, Math.min(1, (vp.width - 48) / KB_W, (vp.height * 0.36) / KB_H, spare / KB_H));
  const kbX = Math.round((vp.width - KB_W * kbScale) / 2);
  const kbY = Math.round(vp.height - KB_H * kbScale - BOTTOM);
  const controlsY = kbY - controlsH;
  // Centre the text and its hint in the space between the top bar and the controls.
  const bandY = Math.max(TOP_BAR, Math.round(TOP_BAR + (controlsY - TOP_BAR - 3 * LINE_H - HINT_H) / 2));
  return {
    chW,
    cols,
    lineH: LINE_H,
    fontSize: FONT_SIZE,
    bandX: Math.round((vp.width - bandW) / 2),
    bandY,
    bandW,
    kbX,
    kbY,
    kbW: KB_W,
    kbH: KB_H,
    kbScale,
    controlsX: Math.round((vp.width - controlsW) / 2),
    controlsY,
    controlsW,
    controlsH,
  };
}

export interface LineLayout {
  /** Index of the first word on the line. */
  start: number;
  /** How many words are on the line. */
  count: number;
  /** Starting column of each word. */
  cols: number[];
  /** Columns used, counting the space after every word. */
  length: number;
}

/** Fit as many whole words as possible on one line, starting at word `start`. */
export function layoutLine(words: readonly string[], start: number, maxCols: number): LineLayout {
  const cols: number[] = [];
  let length = 0;
  for (let i = start; i < words.length; i++) {
    const need = words[i]!.length + 1;
    if (cols.length > 0 && length + need > maxCols) break;
    cols.push(length);
    length += need;
  }
  return { start, count: cols.length, cols, length };
}
