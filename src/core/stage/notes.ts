// Which note a musical key sound plays.
//
// Two ways, both on a five-note scale (no two of its notes clash):
//  - NoteWalk: each key moves to a neighbouring note or stays, like a wind
//    chime. It goes up as often as down and returns home when a word ends.
//    An earlier version climbed higher through every word, which felt tense.
//  - Tune: each key plays the next note of one short looping melody.
//
// Notes are in semitones above the voice's home note.

import { makeRng, type Rng } from '../rng.ts';

export const NOTES = [-5, -3, 0, 2, 4, 7];
export const HOME_NOTE = 0;
const HOME = NOTES.indexOf(HOME_NOTE);

export class NoteWalk {
  private at = HOME;
  private readonly rng: Rng;

  constructor(seed = 1) {
    this.rng = makeRng(seed);
  }

  next(): number {
    const r = this.rng.next();
    let move = r < 0.4 ? -1 : r < 0.8 ? 1 : 0;
    if (this.at + move < 0 || this.at + move >= NOTES.length) move = -move;
    this.at += move;
    return NOTES[this.at]!;
  }

  /** A word has ended: go back to the home note, and say which note that is. */
  home(): number {
    this.at = HOME;
    return HOME_NOTE;
  }
}

/** A calm phrase that rises, falls back and ends where it began, so it can loop for ever. */
export const TUNE = [0, 4, 7, 4, 9, 7, 4, 2, 0, 2, 4, 7, 12, 9, 7, 4, 2, 4, 7, 9, 7, 4, 2, 0];

export class Tune {
  private at = 0;

  next(): number {
    const note = TUNE[this.at]!;
    this.at = (this.at + 1) % TUNE.length;
    return note;
  }
}
