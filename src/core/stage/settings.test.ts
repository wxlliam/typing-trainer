import { describe, expect, it } from 'vitest';
import { DEFAULT_STAGE, cleanStage, effectiveIntensity } from './settings.ts';

describe('stage settings', () => {
  it('start with effects on, sound on, the poppy sound with a little echo, and the clone at your average', () => {
    expect(DEFAULT_STAGE).toEqual({ intensity: 0.7, sound: true, clone: 'average', voice: 'poppy', echo: 0.2 });
  });

  it('are repaired when read back from storage', () => {
    expect(cleanStage(undefined)).toEqual(DEFAULT_STAGE);
    expect(cleanStage({ intensity: 3, sound: 'yes', clone: 'fastest', voice: 'gong', echo: 7 })).toEqual({ ...DEFAULT_STAGE, intensity: 1, echo: 1 });
    expect(cleanStage({ intensity: Number.NaN, sound: false, clone: 'best', voice: 'piano', echo: 0 })).toEqual({ intensity: 0.7, sound: false, clone: 'best', voice: 'piano', echo: 0 });
    expect(cleanStage({ intensity: -1, clone: 'off', echo: -2 })).toEqual({ ...DEFAULT_STAGE, intensity: 0, clone: 'off', echo: 0 });
  });

  it('can hold the band as the key sound', () => {
    expect(cleanStage({ voice: 'band' }).voice).toBe('band');
  });

  it('gain the new sound choices when saved before those existed', () => {
    expect(cleanStage({ intensity: 0.5, sound: true, clone: 'best' })).toEqual({ intensity: 0.5, sound: true, clone: 'best', voice: 'poppy', echo: 0.2 });
  });
});

describe('the one dial every effect reads', () => {
  it('is the saved level normally', () => {
    expect(effectiveIntensity({ ...DEFAULT_STAGE, intensity: 0.4 }, false)).toBe(0.4);
  });

  it('is zero when the system asks for reduced motion, whatever was saved', () => {
    expect(effectiveIntensity({ ...DEFAULT_STAGE, intensity: 1 }, true)).toBe(0);
  });
});
