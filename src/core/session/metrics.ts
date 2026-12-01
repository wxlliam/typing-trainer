// The honest numbers for a run. Fed by the typing rules' events only, so a
// game mode can never change them.
//
// Definitions:
//  - Time: from the first key to the latest key, pauses left out.
//  - Speed (wpm): characters in correctly finished words, spaces included,
//    divided by 5, per minute. An unfinished word counts if right so far.
//  - Raw wpm: every character key pressed, right or wrong, divided by 5, per minute.
//  - Accuracy: correct character keys out of all character keys. A mistake
//    still counts after it is fixed.
//  - Consistency: how even the raw speed is from one second to the next.

import type { CoreEvent, Session } from './reducer.ts';

export interface Metrics {
  wpm: number;
  rawWpm: number;
  /** Percent, 0-100. */
  accuracy: number;
  /** 0-100, or null before two full seconds of typing. */
  consistency: number | null;
  /** Share (0-1) of keys pressed while the previous key was still down. */
  rollover: number;
  /** Key presses needed per character produced; 1 means no corrections. */
  keysPerChar: number;
  activeMs: number;
  words: number;
  correctWords: number;
  bestBurstWpm: number;
  charKeys: number;
  correctKeys: number;
}

/** Monkeytype's published curve: turns unevenness (spread / mean) into a 0-100 score. */
export function kogasa(cv: number): number {
  return 100 * (1 - Math.tanh(cv + cv ** 3 / 3 + cv ** 5 / 5));
}

/** Consistency from raw wpm per second. Needs at least two seconds. */
export function consistencyOf(perSecond: readonly number[]): number | null {
  if (perSecond.length < 2) return null;
  const mean = perSecond.reduce((p, q) => p + q, 0) / perSecond.length;
  if (mean === 0) return null;
  const variance = perSecond.reduce((p, q) => p + (q - mean) ** 2, 0) / perSecond.length;
  return kogasa(Math.sqrt(variance) / mean);
}

const WINDOW_KEEP_MS = 30000;

export class RunMetrics {
  private activeMs = 0;
  private charKeys = 0;
  private correctKeys = 0;
  private backspaces = 0;
  private rolloverKeys = 0;
  private rolloverEligible = 0;
  private committedChars = 0;
  private correctWordChars = 0;
  private words = 0;
  private correctWords = 0;
  private bestBurst = 0;
  /** Character keys pressed in each second of active time. */
  private readonly perSecond: number[] = [];
  /** Active-time stamps of recent correct keys, for the live speed. */
  private readonly recentCorrect: number[] = [];

  /** Typing time so far in ms, pauses left out. Cheap enough to read every frame. */
  get typingMs(): number {
    return this.activeMs;
  }

  apply(e: CoreEvent): void {
    if (e.type === 'key') {
      if (e.gap !== null) {
        this.activeMs += e.gap;
        this.rolloverEligible++;
        if (e.rollover) this.rolloverKeys++;
      }
      this.charKeys++;
      const second = Math.floor(this.activeMs / 1000);
      this.perSecond[second] = (this.perSecond[second] ?? 0) + 1;
      if (e.correct) {
        this.correctKeys++;
        this.recentCorrect.push(this.activeMs);
        while (this.recentCorrect.length && this.activeMs - this.recentCorrect[0]! > WINDOW_KEEP_MS) this.recentCorrect.shift();
      }
    } else if (e.type === 'backspace') {
      if (e.gap !== null) this.activeMs += e.gap;
      this.backspaces++;
    } else if (e.type === 'wordCommit') {
      this.words++;
      this.committedChars += e.input.length + 1;
      if (e.correct) {
        this.correctWords++;
        this.correctWordChars += e.input.length + 1;
        if (e.ms > 0) this.bestBurst = Math.max(this.bestBurst, (e.input.length + 1) / 5 / (e.ms / 60000));
      }
    }
  }

  /**
   * Speed over the last `windowMs` of typing. `idleMs` is time since the
   * last key, so the number falls while you hesitate.
   */
  rollingWpm(windowMs: number, idleMs = 0): number {
    const now = this.activeMs + idleMs;
    let count = 0;
    for (let i = this.recentCorrect.length - 1; i >= 0 && this.recentCorrect[i]! > now - windowMs; i--) count++;
    const span = Math.max(Math.min(windowMs, now), 1000);
    return count / 5 / (span / 60000);
  }

  /** Pass the session to include the word being typed right now. */
  snapshot(session?: Pick<Session, 'input' | 'currentWord'>): Metrics {
    const pending = session?.input ?? '';
    const pendingOk = pending.length > 0 && session!.currentWord.startsWith(pending);
    const minutes = this.activeMs / 60000;
    const fullSeconds = Math.floor(this.activeMs / 1000);
    const perSecondWpm: number[] = [];
    for (let s = 0; s < fullSeconds; s++) perSecondWpm.push((this.perSecond[s] ?? 0) * 12);
    const produced = this.committedChars + pending.length;
    return {
      wpm: minutes > 0 ? (this.correctWordChars + (pendingOk ? pending.length : 0)) / 5 / minutes : 0,
      rawWpm: minutes > 0 ? this.charKeys / 5 / minutes : 0,
      accuracy: this.charKeys > 0 ? (this.correctKeys / this.charKeys) * 100 : 100,
      consistency: consistencyOf(perSecondWpm),
      rollover: this.rolloverEligible > 0 ? this.rolloverKeys / this.rolloverEligible : 0,
      keysPerChar: produced > 0 ? (this.charKeys + this.backspaces) / produced : 1,
      activeMs: this.activeMs,
      words: this.words,
      correctWords: this.correctWords,
      bestBurstWpm: this.bestBurst,
      charKeys: this.charKeys,
      correctKeys: this.correctKeys,
    };
  }
}
