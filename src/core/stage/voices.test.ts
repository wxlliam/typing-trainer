import { describe, expect, it } from 'vitest';
import { BAND_VOICES, MIN_ATTACK_S, SOUND_IDS, VOICES, VOICE_IDS, shaped, type Voice } from './voices.ts';

const parts = (v: Voice) => [...v.tones, ...(v.hiss ? [v.hiss] : [])];
const MID = { hz: Math.sqrt(300 * 460), level: 1 };

describe('key sounds to choose from', () => {
  it('offers the seven asked for', () => {
    expect([...VOICE_IDS]).toEqual(['mechanical', 'poppy', 'clacky', 'melody', 'piano', 'guitar', 'xylophone']);
    for (const id of VOICE_IDS) expect(parts(VOICES[id]).length, id).toBeGreaterThan(0);
  });

  it('the four musical ones play notes; the other three only vary a little', () => {
    expect(VOICE_IDS.filter((id) => VOICES[id].notes)).toEqual(['melody', 'piano', 'guitar', 'xylophone']);
    expect(VOICES.melody.notes).toBe('tune');
    for (const id of VOICE_IDS) if (VOICES[id].notes) expect(VOICES[id].spread, id).toBe(0);
  });

  it('none starts with a click: every part takes at least 4 ms to reach full loudness', () => {
    expect(MIN_ATTACK_S).toBeGreaterThanOrEqual(0.004);
    for (const id of VOICE_IDS) for (const p of parts(VOICES[id])) expect(p.attackS, id).toBeGreaterThanOrEqual(MIN_ATTACK_S);
  });

  it('none is shrill, even on its highest note: nothing above 5 kHz, and anything above 2 kHz is faint', () => {
    for (const id of VOICE_IDS) {
      const v = VOICES[id];
      const hit = shaped(v, { hz: 460, level: 1 }, v.notes ? 2 : 1, 1, false);
      const loudest = Math.max(...parts(v).map((p) => p.level));
      for (const t of hit.tones) {
        const top = Math.max(t.fromHz, t.toHz);
        expect(top, id).toBeLessThanOrEqual(5000);
        if (top > 2000) expect(t.level, id).toBeLessThanOrEqual(loudest * 0.35);
      }
      if (hit.hiss) expect(hit.hiss.hz, id).toBeLessThanOrEqual(2500);
    }
  });

  it('none rings for more than a second', () => {
    for (const id of VOICE_IDS) for (const p of parts(VOICES[id])) expect(p.lengthS, id).toBeLessThanOrEqual(1);
  });
});

describe('one hit of a voice', () => {
  const pop = VOICES.poppy;

  it('at the middle pitch and full loudness is the voice as written', () => {
    expect(shaped(pop, MID, 1, 1, false).tones[0]!.fromHz).toBeCloseTo(pop.tones[0]!.fromHz, 6);
  });

  it('moves in pitch with each key, but only as far as the voice allows', () => {
    const at = (v: Voice, hz: number): number => shaped(v, { hz, level: 1 }, 1, 1, false).tones[0]!.fromHz;
    expect(at(pop, 460) / at(pop, 300)).toBeCloseTo((460 / 300) ** pop.spread, 6);
    expect(at(VOICES.piano, 460)).toBe(at(VOICES.piano, 300)); // its pitch comes from notes instead
  });

  it('can be played at another pitch and loudness (a note, or the space bar)', () => {
    const hit = shaped(VOICES.piano, MID, 1.5, 0.8, false);
    expect(hit.tones[0]!.fromHz).toBeCloseTo(VOICES.piano.tones[0]!.fromHz * 1.5, 6);
    expect(hit.tones[0]!.level).toBeCloseTo(VOICES.piano.tones[0]!.level * 0.8, 6);
  });

  it('keeps a filter sweep in step with the pitch (guitar)', () => {
    const f = VOICES.guitar.filter!;
    expect(shaped(VOICES.guitar, MID, 2, 1, false).filter!.fromHz).toBeCloseTo(f.fromHz * 2, 6);
  });

  it('played dull (a wrong key) keeps only its lowest part, so it still sounds but has no edge', () => {
    for (const id of VOICE_IDS) {
      const hit = shaped(VOICES[id], MID, 1, 0.7, true);
      expect(hit.tones.length + (hit.hiss ? 1 : 0), id).toBe(1);
    }
  });
});

describe('the band as a choice', () => {
  it('is offered after the seven single sounds', () => {
    expect([...SOUND_IDS]).toEqual([...VOICE_IDS, 'band']);
  });

  it('has an instrument for every player, none starting with a click', () => {
    for (const player of ['piano', 'guitar', 'bass', 'brush', 'chime', 'pad', 'tick'] as const) {
      expect(parts(BAND_VOICES[player]).length, player).toBeGreaterThan(0);
      for (const p of parts(BAND_VOICES[player])) expect(p.attackS, player).toBeGreaterThanOrEqual(MIN_ATTACK_S);
    }
  });

  it('is not shrill on the highest note each instrument can be given', () => {
    const top = { piano: 9, guitar: 12, bass: -4, chime: 24, pad: 6 } as const;
    for (const [player, note] of Object.entries(top) as [keyof typeof top, number][]) {
      const v = BAND_VOICES[player];
      const loudest = Math.max(...v.tones.map((t) => t.level));
      for (const t of shaped(v, MID, 2 ** (note / 12), 1, false).tones) {
        expect(t.fromHz, player).toBeLessThanOrEqual(5000);
        if (t.fromHz > 2000) expect(t.level, player).toBeLessThanOrEqual(loudest * 0.35);
      }
    }
  });

  it('keeps the wrong-key tick: played dull it still has its one part', () => {
    const hit = shaped(BAND_VOICES.tick, MID, 0.7, 0.6, true);
    expect(hit.tones.length + (hit.hiss ? 1 : 0)).toBe(1);
  });
});
