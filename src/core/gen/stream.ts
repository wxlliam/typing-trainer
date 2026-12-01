// Endless supply of words in natural frequency. Phase 3 swaps this for the
// generator that aims text at your weak spots.

import { makeRng, makeSampler } from '../rng.ts';
import { WORD_WEIGHTS, WORDS } from './words.ts';

export function makeWordStream(seed: number): () => string {
  const rng = makeRng(seed);
  const pick = makeSampler(WORD_WEIGHTS);
  let previous = '';
  return () => {
    let word = WORDS[pick(rng)]!;
    while (word === previous) word = WORDS[pick(rng)]!;
    previous = word;
    return word;
  };
}
