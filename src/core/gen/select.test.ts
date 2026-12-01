import { describe, expect, it } from 'vitest';
import { parseCounts, selectWords } from './select.ts';

const dictionary = new Set(['the', 'cat', 'walk', 'carry', 'make', 'stop', 'quick', 'box', 'paris', 'glass', 'bus']);
const pick = (words: string[], over: Partial<Parameters<typeof selectWords>[1]> = {}): string[] =>
  selectWords(
    words.map((w, i): [string, number] => [w, 1000 - i]),
    { size: 100, dictionary, allow: new Set(), deny: new Set(), ...over },
  ).map(([w]) => w);

describe('choosing words for the lexicon', () => {
  it('keeps dictionary words, in the order given, with their counts', () => {
    expect(selectWords([['the', 9], ['zzz', 8], ['cat', 7]], { size: 10, dictionary, allow: new Set(), deny: new Set() })).toEqual([
      ['the', 9],
      ['cat', 7],
    ]);
  });

  it('keeps everyday endings of dictionary words', () => {
    expect(pick(['cats', 'walked', 'walking', 'carries', 'carried', 'making', 'stopped', 'stopping', 'quickly', 'boxes', 'buses'])).toHaveLength(11);
  });

  it('does not invent a base word that is too short or not there', () => {
    expect(pick(['as', 'ising', 'xed', 'bly', 'zzzing'])).toEqual([]);
  });

  it('drops anything that is not plain lower-case letters, or is very long', () => {
    expect(pick(['Cat', "cat's", 'c4t', 'the-cat', 'walkwalkwalkwalk'])).toEqual([]);
  });

  it('keeps one- and two-letter words only when they are on the allow list', () => {
    expect(pick(['a', 'x', 'of', 'zq'], { allow: new Set(['a', 'of']) })).toEqual(['a', 'of']);
  });

  it('lets the allow list add words the dictionary lacks, and the deny list remove ones it has', () => {
    expect(pick(['email', 'paris', 'cat'], { allow: new Set(['email']), deny: new Set(['paris']) })).toEqual(['email', 'cat']);
  });

  it('the deny list removes exactly the words on it, not other words built from them', () => {
    // "min" (an abbreviation) must not take "mining" with it.
    expect(pick(['glass', 'glasses', 'cat'], { deny: new Set(['glass']) })).toEqual(['glasses', 'cat']);
  });

  it('stops at the size asked for', () => {
    expect(pick(['the', 'cat', 'walk', 'make'], { size: 2 })).toEqual(['the', 'cat']);
  });
});

describe('reading a "word<tab>count" file', () => {
  it('reads good lines and skips the rest', () => {
    expect(parseCounts('the\t23135851162\nof\t13151942776\n\nbroken line\nx\tnot-a-number\n')).toEqual([
      ['the', 23135851162],
      ['of', 13151942776],
    ]);
  });
});
