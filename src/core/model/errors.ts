// Names the kind of mistake behind a wrong key press, so the stats can show
// habits ("you often hit the key next door") and not only counts.

import { areNeighbours } from '../input/layout.ts';

export const ERROR_TYPES = ['neighbour', 'ahead', 'again', 'skipped', 'extra', 'case', 'other'] as const;
export type ErrorType = (typeof ERROR_TYPES)[number];

/**
 * @param key what was expected and what was typed
 * @param word the word being typed
 * @param charIndex position in the word (word length when the space was expected)
 */
export function classifyError(key: { expected: string; typed: string }, word: string, charIndex: number): ErrorType {
  const { expected, typed } = key;
  if (typed === ' ') return 'skipped'; // space pressed before the word was finished
  if (expected === ' ') return 'extra'; // a letter where the space belongs
  if (typed !== expected && typed.toLowerCase() === expected.toLowerCase()) return 'case';
  if (typed === word[charIndex + 1]) return 'ahead'; // typed the next letter early (often a swap)
  if (charIndex > 0 && typed === word[charIndex - 1]) return 'again'; // typed the previous letter again
  if (areNeighbours(expected, typed.toLowerCase())) return 'neighbour'; // slipped to a key next door
  return 'other';
}
