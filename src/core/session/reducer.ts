// The typing rules. Feed it keystrokes, it says what happened.
//
// Rules:
//  - Type freely: a wrong letter is marked wrong and you move on.
//  - Backspace works inside the current word only.
//  - Space finishes the word, right or wrong. A finished word cannot be reopened.
//  - A letter typed where the space belongs is an error and is not added.
//  - A gap of more than 3 seconds is a pause and is never counted as typing time.
//
// It has no clock and no browser: time comes from the keystrokes themselves,
// so the same keystrokes always give the same result.

import { MOD, type KeyEvent } from '../input/normalize.ts';

/** A gap longer than this between keys is a pause, not typing. */
export const PAUSE_MS = 3000;

export type CoreEvent =
  | {
      type: 'key';
      t: number;
      wordIndex: number;
      /** Position in the word; equals the word length when the space was expected. */
      charIndex: number;
      expected: string;
      typed: string;
      correct: boolean;
      /** Ms since the previous key, or null for the first key and after a pause. */
      gap: number | null;
      /** True when the previous key was still held down. */
      rollover: boolean;
      code: string;
    }
  | {
      type: 'backspace';
      t: number;
      wordIndex: number;
      /** Length of the typed word after deleting. */
      charIndex: number;
      gap: number | null;
    }
  | {
      type: 'wordCommit';
      t: number;
      wordIndex: number;
      correct: boolean;
      /** What was actually typed for the word. */
      input: string;
      /** Typing time for the word, from the previous space to this one, pauses left out. */
      ms: number;
    }
  | { type: 'resume'; t: number; idleMs: number };

export class Session {
  /** Target words handed out so far. */
  readonly words: string[] = [];
  /** What was typed for each finished word. */
  readonly inputs: string[] = [];
  wordIndex = 0;
  /** What has been typed of the current word. */
  input = '';

  private readonly held = new Set<string>();
  private lastCharCode: string | null = null;
  private lastKeyT: number | null = null;
  private wordMs = 0;
  private readonly nextWord: (previous: string | null) => string;

  /** `nextWord` is given the word before the one it should return (null at the very start). */
  constructor(nextWord: (previous: string | null) => string) {
    this.nextWord = nextWord;
    this.ensureWords(1);
  }

  /** Make sure at least `count` target words exist (the view asks ahead to fill lines). */
  ensureWords(count: number): void {
    while (this.words.length < count) this.words.push(this.nextWord(this.words[this.words.length - 1] ?? null));
  }

  /**
   * Throw away the words that are waiting, so they get written again (the
   * text was re-aimed). The word being typed and the ones after it, `lock`
   * words in all, are kept: text you are about to read never changes.
   */
  truncate(lock: number): void {
    const keep = this.wordIndex + Math.max(1, lock);
    if (this.words.length > keep) this.words.length = keep;
  }

  get currentWord(): string {
    return this.words[this.wordIndex]!;
  }

  /** The character the next keystroke should be. */
  get expected(): string {
    return this.currentWord[this.input.length] ?? ' ';
  }

  /** Call when the window loses focus: key releases may never arrive. */
  releaseAll(): void {
    this.held.clear();
    this.lastCharCode = null;
  }

  handle(ev: KeyEvent): CoreEvent[] {
    if (!ev.down) {
      this.held.delete(ev.code);
      return [];
    }
    if (ev.repeat) return [];

    const command = (ev.mods & (MOD.ctrl | MOD.meta)) !== 0;
    if (ev.key === 'Backspace') {
      const wholeWord = command || (ev.mods & MOD.alt) !== 0;
      return this.backspace(ev, wholeWord);
    }
    if (command || ev.key.length !== 1) return [];
    return this.character(ev);
  }

  /** Works out the gap for a counted keystroke and notes pauses. */
  private tick(t: number, out: CoreEvent[]): number | null {
    let gap: number | null = null;
    if (this.lastKeyT !== null) {
      const since = t - this.lastKeyT;
      if (since > PAUSE_MS) out.push({ type: 'resume', t, idleMs: since });
      else gap = since;
    }
    this.lastKeyT = t;
    if (gap !== null) this.wordMs += gap;
    return gap;
  }

  private backspace(ev: KeyEvent, wholeWord: boolean): CoreEvent[] {
    if (this.input.length === 0) return [];
    const out: CoreEvent[] = [];
    const gap = this.tick(ev.t, out);
    this.input = wholeWord ? '' : this.input.slice(0, -1);
    this.lastCharCode = null;
    out.push({ type: 'backspace', t: ev.t, wordIndex: this.wordIndex, charIndex: this.input.length, gap });
    return out;
  }

  private character(ev: KeyEvent): CoreEvent[] {
    const word = this.currentWord;
    const i = this.input.length;
    if (ev.key === ' ' && i === 0) return []; // stray space between words

    const out: CoreEvent[] = [];
    const gap = this.tick(ev.t, out);
    const rollover = this.lastCharCode !== null && this.lastCharCode !== ev.code && this.held.has(this.lastCharCode);
    this.held.add(ev.code);
    this.lastCharCode = ev.code;

    const expected = word[i] ?? ' ';
    out.push({
      type: 'key',
      t: ev.t,
      wordIndex: this.wordIndex,
      charIndex: i,
      expected,
      typed: ev.key,
      correct: ev.key === expected,
      gap,
      rollover,
      code: ev.code,
    });

    if (ev.key === ' ') {
      out.push({
        type: 'wordCommit',
        t: ev.t,
        wordIndex: this.wordIndex,
        correct: this.input === word,
        input: this.input,
        ms: this.wordMs,
      });
      this.inputs.push(this.input);
      this.wordIndex++;
      this.input = '';
      this.wordMs = 0;
      this.ensureWords(this.wordIndex + 1);
    } else if (i < word.length) {
      this.input += ev.key;
    }
    return out;
  }
}
