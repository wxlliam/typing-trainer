import { describe, expect, it } from 'vitest';
import { GAP_BIN_MS, deriveRun } from './derive.ts';
import { Session } from './reducer.ts';
import { script } from './testkit.ts';

function record(words: string[], text: string, opts?: Parameters<typeof script>[1]) {
  let i = 0;
  const session = new Session(() => words[i++ % words.length]!);
  const events = script(text, opts);
  for (const ev of events) session.handle(ev);
  return { words: session.words.slice(0, session.wordIndex + 1), events };
}

describe('deriveRun', () => {
  it('works out everything a run row needs from the raw log', () => {
    const d = deriveRun(record(['the', 'cat'], 'the cxt '));
    expect(d.metrics.words).toBe(2);
    expect(d.metrics.correctWords).toBe(1);
    expect(d.obs).toHaveLength(8);
    expect(d.errorTypes).toEqual({ other: 1 });
  });

  it('counts the gaps between keys into 20 ms bins', () => {
    const d = deriveRun(record(['the', 'cat'], 'the cat ', { gap: 200 }));
    // 8 keys -> 7 gaps of exactly 200 ms.
    expect(d.gapHist[200 / GAP_BIN_MS]).toBe(7);
    expect(d.gapHist.reduce((p, q) => p + q, 0)).toBe(7);
  });

  it('puts very long gaps in the last bin', () => {
    const d = deriveRun(record(['the'], 'the', { gap: 1700 }));
    expect(d.gapHist[d.gapHist.length - 1]).toBe(2);
  });
});
