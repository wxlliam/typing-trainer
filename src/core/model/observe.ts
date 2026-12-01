// Turns what the typing rules reported into what the weakness model learns
// from: one observation per position in the text.
//
// Only the FIRST attempt at each position counts. Retyping a letter after a
// backspace adds nothing, so a fixed mistake still shows up as a mistake and
// a drilled pair cannot drown in its own corrections.

import type { CoreEvent } from '../session/reducer.ts';
import { classifyError, type ErrorType } from './errors.ts';
import type { Obs, WeaknessModel, WordObs } from './model.ts';

/** Gaps longer than this are hesitations, not finger speed. */
export const MAX_GAP_MS = 2500;

/** A finished word, with where in the run it ended. */
export interface PlacedWord extends WordObs {
  /** How many observations the run had produced when the word was finished. */
  at: number;
}

export interface Observed {
  obs: Obs[];
  words: PlacedWord[];
  /** How many first-attempt mistakes of each kind. */
  errorTypes: Partial<Record<ErrorType, number>>;
}

/**
 * Watches a run one event at a time, so the model can learn while you are
 * still typing. Feeding it a finished run gives exactly the same output.
 */
export class Observer {
  readonly errorTypes: Partial<Record<ErrorType, number>> = {};
  /** Observations produced so far. */
  count = 0;

  private attempted = 0; // positions of the current word already tried
  private prevClean = false; // was the previous key press a correct character?
  private wordClean = true; // no mistake or correction in the current word
  private wordTimed = true; // every gap in the current word is real typing time
  private readonly words: readonly string[];

  /** `words` is the session's own list; it may keep growing. */
  constructor(words: readonly string[]) {
    this.words = words;
  }

  push(e: CoreEvent): { obs: Obs | null; word: PlacedWord | null } {
    if (e.type === 'backspace') {
      this.prevClean = false;
      this.wordClean = false;
      return { obs: null, word: null };
    }
    if (e.type === 'wordCommit') {
      const target = this.words[e.wordIndex]!;
      const clean = this.wordClean && e.correct;
      const word: PlacedWord = {
        word: target,
        y: clean && this.wordTimed && e.ms > 0 ? Math.log(e.ms / (target.length + 1)) : null,
        err: !clean,
        at: this.count,
      };
      this.attempted = 0;
      this.wordClean = true;
      this.wordTimed = true;
      return { obs: null, word };
    }
    if (e.type !== 'key') return { obs: null, word: null };

    if (!e.correct) this.wordClean = false;
    if (e.gap === null || e.gap > MAX_GAP_MS) this.wordTimed = false;
    let obs: Obs | null = null;
    if (e.charIndex >= this.attempted) {
      this.attempted = e.charIndex + 1;
      const target = this.words[e.wordIndex]!;
      const usable = e.correct && this.prevClean && e.gap !== null && e.gap <= MAX_GAP_MS;
      obs = {
        a: e.charIndex === 0 ? ' ' : target[e.charIndex - 1]!,
        b: e.expected,
        y: usable ? Math.log(e.gap!) : null,
        err: !e.correct,
      };
      this.count++;
      if (!e.correct) {
        const kind = classifyError(e, target, e.charIndex);
        this.errorTypes[kind] = (this.errorTypes[kind] ?? 0) + 1;
      }
    }
    this.prevClean = e.correct;
    return { obs, word: null };
  }
}

export function observeRun(events: readonly CoreEvent[], words: readonly string[]): Observed {
  const observer = new Observer(words);
  const obs: Obs[] = [];
  const placed: PlacedWord[] = [];
  for (const e of events) {
    const out = observer.push(e);
    if (out.obs) obs.push(out.obs);
    if (out.word) placed.push(out.word);
  }
  return { obs, words: placed, errorTypes: observer.errorTypes };
}

export function observe(events: readonly CoreEvent[], words: readonly string[]): Obs[] {
  return observeRun(events, words).obs;
}

/** About a minute of typing. Each block is compared with its own pace. */
export const BLOCK = 300;
/** A leftover shorter than this cannot judge its own pace. */
export const MIN_BLOCK = 60;

/**
 * Feeds the model in blocks while a run is under way.
 *
 * A block is committed when the observation after it arrives, so a word that
 * ends on the block's last key still belongs to it. At the end of the run a
 * leftover of 60 or more is its own block; a shorter one borrows the pace of
 * the block before it; with no block before it, it is dropped.
 */
export class BlockCommitter {
  private obs: Obs[] = [];
  private words: WordObs[] = [];
  private lastPace: number | null = null;
  private readonly model: WeaknessModel;
  private readonly onCommit: (() => void) | undefined;

  constructor(model: WeaknessModel, onCommit?: () => void) {
    this.model = model;
    this.onCommit = onCommit;
  }

  push(ob: Obs, word?: WordObs): void {
    if (this.obs.length >= BLOCK) this.flush();
    this.obs.push(ob);
    if (word) this.words.push(word);
  }

  /** A word that finished after the latest observation. */
  addWord(word: WordObs): void {
    this.words.push(word);
  }

  /** Call when the run ends. */
  finish(): void {
    if (this.obs.length >= MIN_BLOCK) this.flush();
    else if (this.lastPace !== null && this.obs.length > 0) this.model.commit(this.obs, this.words, this.lastPace);
    this.obs = [];
    this.words = [];
  }

  private flush(): void {
    const pace = this.model.commit(this.obs, this.words);
    this.obs = [];
    this.words = [];
    if (pace === null) return;
    this.lastPace = pace;
    this.onCommit?.();
  }
}

/** Teach the model one finished run. Gives the same model as feeding it live. */
export function commitRun(model: WeaknessModel, obs: readonly Obs[], words: readonly PlacedWord[] = []): void {
  const committer = new BlockCommitter(model);
  let w = 0;
  obs.forEach((ob, i) => {
    committer.push(ob);
    while (w < words.length && words[w]!.at <= i + 1) committer.addWord(words[w++]!);
  });
  committer.finish();
}
