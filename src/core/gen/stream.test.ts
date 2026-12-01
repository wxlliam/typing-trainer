import { describe, expect, it } from 'vitest';
import { makeWordStream } from './stream.ts';

const take = (next: () => string, n: number): string[] => Array.from({ length: n }, next);

describe('word stream', () => {
  it('gives the same words for the same seed and different words for another', () => {
    expect(take(makeWordStream(7), 50)).toEqual(take(makeWordStream(7), 50));
    expect(take(makeWordStream(7), 50)).not.toEqual(take(makeWordStream(8), 50));
  });

  it('never gives the same word twice in a row', () => {
    const words = take(makeWordStream(3), 5000);
    for (let i = 1; i < words.length; i++) expect(words[i]).not.toBe(words[i - 1]);
  });

  it('follows natural frequency: "the" is the most common word', () => {
    const counts = new Map<string, number>();
    for (const w of take(makeWordStream(11), 20000)) counts.set(w, (counts.get(w) ?? 0) + 1);
    const top = [...counts.entries()].sort((p, q) => q[1] - p[1])[0]![0];
    expect(top).toBe('the');
  });
});
