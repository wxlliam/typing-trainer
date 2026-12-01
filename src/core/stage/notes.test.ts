import { describe, expect, it } from 'vitest';
import { HOME_NOTE, NOTES, NoteWalk, TUNE, Tune } from './notes.ts';

const place = (semitones: number): number => NOTES.indexOf(semitones);
const inScale = (n: number): boolean => [0, 2, 4, 7, 9].includes(((n % 12) + 12) % 12);

describe('wandering notes (piano, guitar, xylophone)', () => {
  it('use a five-note scale inside one octave, so no two notes clash', () => {
    expect(NOTES[NOTES.length - 1]! - NOTES[0]!).toBeLessThanOrEqual(12);
    for (const n of NOTES) expect(inScale(n)).toBe(true);
  });

  it('move to a neighbouring note or stay, never a leap', () => {
    const walk = new NoteWalk(7);
    let before = place(walk.next());
    for (let i = 0; i < 500; i++) {
      const now = place(walk.next());
      expect(now).toBeGreaterThanOrEqual(0);
      expect(Math.abs(now - before)).toBeLessThanOrEqual(1);
      before = now;
    }
  });

  it('go both up and down instead of climbing', () => {
    const walk = new NoteWalk(3);
    let ups = 0;
    let downs = 0;
    let before = walk.next();
    for (let i = 0; i < 400; i++) {
      const now = walk.next();
      if (now > before) ups++;
      if (now < before) downs++;
      before = now;
    }
    expect(ups).toBeGreaterThan(80);
    expect(downs).toBeGreaterThan(80);
  });

  it('come back to the home note when a word ends, and the next word starts beside it', () => {
    const walk = new NoteWalk(11);
    for (let word = 0; word < 50; word++) {
      for (let i = 0; i < 9; i++) walk.next();
      expect(walk.home()).toBe(HOME_NOTE);
      expect(Math.abs(place(walk.next()) - place(HOME_NOTE))).toBeLessThanOrEqual(1);
    }
  });

  it('are the same again for the same seed', () => {
    const a = new NoteWalk(5);
    const b = new NoteWalk(5);
    expect(Array.from({ length: 40 }, () => a.next())).toEqual(Array.from({ length: 40 }, () => b.next()));
  });
});

describe('the tune (melody voice)', () => {
  it('uses only the five-note scale, within one octave', () => {
    for (const n of TUNE) {
      expect(inScale(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(12);
    }
  });

  it('starts at home and has no big leap, even where it loops', () => {
    expect(TUNE[0]).toBe(HOME_NOTE);
    for (let i = 0; i < TUNE.length; i++) expect(Math.abs(TUNE[(i + 1) % TUNE.length]! - TUNE[i]!)).toBeLessThanOrEqual(5);
  });

  it('plays one note per key and loops', () => {
    const tune = new Tune();
    const once = Array.from({ length: TUNE.length }, () => tune.next());
    expect(once).toEqual([...TUNE]);
    expect(tune.next()).toBe(TUNE[0]);
  });
});
