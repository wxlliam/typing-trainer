import { describe, expect, it } from 'vitest';
import { Session, type CoreEvent } from './reducer.ts';
import { MOD, down, script, up } from './testkit.ts';

/** A session whose text is a fixed list of words, repeated. */
function sessionOf(...words: string[]): Session {
  let i = 0;
  return new Session(() => words[i++ % words.length]!);
}

function run(session: Session, text: string, opts?: Parameters<typeof script>[1]): CoreEvent[] {
  return script(text, opts).flatMap((ev) => session.handle(ev));
}

const keys = (events: CoreEvent[]) => events.filter((e) => e.type === 'key');
const commits = (events: CoreEvent[]) => events.filter((e) => e.type === 'wordCommit');

describe('typing rules', () => {
  it('marks each correct letter and commits the word on space', () => {
    const s = sessionOf('the', 'cat');
    const events = run(s, 'the ');
    expect(keys(events).map((e) => e.correct)).toEqual([true, true, true, true]);
    expect(keys(events).map((e) => e.expected)).toEqual(['t', 'h', 'e', ' ']);
    expect(commits(events)).toMatchObject([{ wordIndex: 0, correct: true, input: 'the' }]);
    expect(s.wordIndex).toBe(1);
    expect(s.input).toBe('');
  });

  it('marks a wrong letter and still moves on to the next letter', () => {
    const s = sessionOf('the');
    const events = run(s, 'txe ');
    expect(keys(events).map((e) => e.correct)).toEqual([true, false, true, true]);
    expect(keys(events)[1]).toMatchObject({ expected: 'h', typed: 'x', charIndex: 1 });
    expect(commits(events)[0]).toMatchObject({ correct: false, input: 'txe' });
  });

  it('lets backspace fix a letter inside the current word', () => {
    const s = sessionOf('the');
    const events = run(s, 'tx<he ');
    expect(events.filter((e) => e.type === 'backspace')).toHaveLength(1);
    expect(commits(events)[0]).toMatchObject({ correct: true, input: 'the' });
  });

  it('does not let backspace go back into a finished word', () => {
    const s = sessionOf('the', 'cat');
    run(s, 'thx ');
    const events = run(s, '<', { start: 5000 });
    expect(events).toEqual([]);
    expect(s.wordIndex).toBe(1);
  });

  it('counts a letter typed where the space belongs as an error and does not add it', () => {
    const s = sessionOf('the');
    const events = run(s, 'thex');
    expect(keys(events)[3]).toMatchObject({ expected: ' ', typed: 'x', correct: false, charIndex: 3 });
    expect(s.input).toBe('the');
  });

  it('treats an early space as an error and moves to the next word', () => {
    const s = sessionOf('the', 'cat');
    const events = run(s, 'th ');
    expect(keys(events)[2]).toMatchObject({ expected: 'e', typed: ' ', correct: false });
    expect(commits(events)[0]).toMatchObject({ correct: false, input: 'th' });
    expect(s.wordIndex).toBe(1);
  });

  it('ignores a space before any letter of the word is typed', () => {
    const s = sessionOf('the');
    expect(run(s, ' ')).toEqual([]);
    expect(s.wordIndex).toBe(0);
  });

  it('clears the whole current word with Option+Backspace', () => {
    const s = sessionOf('the');
    run(s, 'tx');
    const events = s.handle(down(3000, 'Backspace', MOD.alt));
    expect(events).toMatchObject([{ type: 'backspace', charIndex: 0 }]);
    expect(s.input).toBe('');
  });

  it('ignores held-key repeats and Command/Control shortcuts', () => {
    const s = sessionOf('the');
    expect(s.handle(down(1000, 't', 0, true))).toEqual([]);
    expect(s.handle(down(1100, 'r', MOD.meta))).toEqual([]);
    expect(s.handle(down(1200, 'r', MOD.ctrl))).toEqual([]);
    expect(s.input).toBe('');
  });

  it('treats a capital letter as wrong when the text is lower case', () => {
    const s = sessionOf('the');
    const events = s.handle(down(1000, 'T', MOD.shift));
    expect(events).toMatchObject([{ type: 'key', correct: false, typed: 'T' }]);
  });
});

describe('timing', () => {
  it('reports the gap since the previous key, and none for the first key', () => {
    const s = sessionOf('the');
    const events = keys(run(s, 'the', { gap: 150 }));
    expect(events.map((e) => e.gap)).toEqual([null, 150, 150]);
  });

  it('treats a gap over 3 seconds as a pause: no gap, and a resume event', () => {
    const s = sessionOf('the');
    s.handle(down(1000, 't'));
    const events = s.handle(down(6000, 'h'));
    expect(events).toMatchObject([
      { type: 'resume', idleMs: 5000 },
      { type: 'key', gap: null },
    ]);
  });

  it('reports how long each word took, not counting pauses', () => {
    const s = sessionOf('the', 'cat');
    const first = commits(run(s, 'the ', { start: 1000, gap: 100 }))[0]!;
    expect(first.ms).toBe(300); // 3 gaps: the first key starts the clock
    // 10 s pause, then "cat " at 100 ms per key.
    const second = commits(run(s, 'cat ', { start: 11300, gap: 100 }))[0]!;
    expect(second.ms).toBe(300); // the pause before "c" is not counted
  });
});

describe('rollover (next key pressed before the last one is released)', () => {
  it('never drops a key when several are held at once', () => {
    const s = sessionOf('the');
    const events = [down(1000, 't'), down(1040, 'h'), down(1080, 'e'), up(1090, 't'), up(1130, 'h'), up(1170, 'e')].flatMap(
      (ev) => s.handle(ev),
    );
    expect(keys(events).map((e) => e.typed)).toEqual(['t', 'h', 'e']);
    expect(keys(events).map((e) => e.rollover)).toEqual([false, true, true]);
  });

  it('does not report rollover when each key is released first', () => {
    const s = sessionOf('the');
    expect(keys(run(s, 'the', { gap: 200, hold: 60 })).map((e) => e.rollover)).toEqual([false, false, false]);
  });

  it('forgets held keys when the window loses focus', () => {
    const s = sessionOf('the');
    s.handle(down(1000, 't'));
    s.releaseAll();
    expect(keys(s.handle(down(1100, 'h')))[0]!.rollover).toBe(false);
  });
});

describe('determinism', () => {
  it('produces identical output for identical keystrokes', () => {
    const a = run(sessionOf('the', 'cat'), 'thx<e cat ');
    const b = run(sessionOf('the', 'cat'), 'thx<e cat ');
    expect(a).toEqual(b);
  });
});

describe('rewriting the upcoming text', () => {
  /** Words are numbered in the order they were asked for: w0, w1, w2... */
  function numbered(): { session: Session; asked: Array<string | null> } {
    const asked: Array<string | null> = [];
    const session = new Session((previous) => {
      asked.push(previous);
      return `w${asked.length - 1}`;
    });
    return { session, asked };
  }

  it('tells the word source which word came before', () => {
    const { session, asked } = numbered();
    session.ensureWords(3);
    expect(asked).toEqual([null, 'w0', 'w1']);
  });

  it('keeps the current word and the locked ones after it, and asks for new words beyond', () => {
    const { session } = numbered();
    session.ensureWords(20);
    run(session, 'w0 w');
    session.truncate(5); // the word being typed plus the next four
    expect(session.words).toEqual(['w0', 'w1', 'w2', 'w3', 'w4', 'w5']);
    expect(session.input).toBe('w');
    session.ensureWords(8);
    expect(session.words.slice(6)).toEqual(['w20', 'w21']);
  });

  it('never throws away the word being typed', () => {
    const { session } = numbered();
    session.ensureWords(10);
    session.truncate(0);
    expect(session.words).toEqual(['w0']);
    expect(session.currentWord).toBe('w0');
  });

  it('does nothing when less text is waiting than the lock covers', () => {
    const { session } = numbered();
    session.ensureWords(3);
    session.truncate(5);
    expect(session.words).toEqual(['w0', 'w1', 'w2']);
  });
});
