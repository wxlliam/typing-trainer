// Test helper: build keystrokes with exact timestamps so sessions can be
// scripted and the numbers checked by hand.

import { MOD, quantize, type KeyEvent } from '../input/normalize.ts';

export function codeOf(key: string): string {
  if (key === ' ') return 'Space';
  if (key === 'Backspace') return 'Backspace';
  return `Key${key.toUpperCase()}`;
}

export function down(t: number, key: string, mods = 0, repeat = false): KeyEvent {
  return { t: quantize(t), code: codeOf(key), key, down: true, repeat, mods };
}

export function up(t: number, key: string): KeyEvent {
  return { t: quantize(t), code: codeOf(key), key, down: false, repeat: false, mods: 0 };
}

/**
 * Keystrokes for typing `text`, one key every `gap` ms starting at `start`,
 * each key released `hold` ms after it was pressed. "<" means Backspace.
 * With hold > gap the keys overlap (rollover).
 */
export function script(text: string, { start = 1000, gap = 200, hold = 60 } = {}): KeyEvent[] {
  const events: KeyEvent[] = [];
  [...text].forEach((ch, i) => {
    const key = ch === '<' ? 'Backspace' : ch;
    events.push(down(start + i * gap, key), up(start + i * gap + hold, key));
  });
  return events.sort((p, q) => p.t - q.t);
}

export { MOD };
