// Test helper: a made-up but realistic recorded run.

import { makeWordStream } from '../core/gen/stream.ts';
import type { KeyEvent } from '../core/input/normalize.ts';
import { makeRng } from '../core/rng.ts';
import type { Recording } from '../core/session/recording.ts';
import { Session } from '../core/session/reducer.ts';
import { down, up } from '../core/session/testkit.ts';

/** Types `wordCount` words from the seeded stream with uneven timing and the odd mistake. */
export function fakeRecording(seed: number, wordCount = 60): Recording {
  const rng = makeRng(seed);
  const session = new Session(makeWordStream(seed));
  const events: KeyEvent[] = [];
  let t = 1000 + rng.next() * 500;
  const press = (key: string): void => {
    t += 90 + rng.next() * 140;
    const evs = [down(t, key), up(t + 40 + rng.next() * 120, key)];
    events.push(...evs);
  };
  for (let w = 0; w < wordCount; w++) {
    const word = session.words[w] ?? (session.ensureWords(w + 1), session.words[w]!);
    for (const ch of word) {
      if (rng.next() < 0.04) {
        press(ch === 'x' ? 'z' : 'x'); // a mistake...
        if (rng.next() < 0.6) {
          press('Backspace'); // ...usually fixed
          press(ch);
        }
      } else {
        press(ch);
      }
    }
    press(' ');
    session.ensureWords(w + 2);
  }
  // Key releases can land after the next press, so put everything in time order.
  events.sort((p, q) => p.t - q.t);
  const live = new Session(makeWordStream(seed));
  for (const ev of events) live.handle(ev);
  return { words: live.words.slice(0, live.wordIndex + 1), events };
}
