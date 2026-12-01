// What you have chosen for the stage. Saved between visits.

import { SOUND_IDS, type SoundId } from './voices.ts';

export type CloneMode = 'off' | 'average' | 'best';

export interface StageSettings {
  /** 0 (no effects) to 1 (everything). The one dial every effect reads. */
  intensity: number;
  sound: boolean;
  /** Which of your own paces the clone caret runs at. */
  clone: CloneMode;
  /** Which key sound plays: one of the seven voices, or the band. */
  voice: SoundId;
  /** How much room echo the key sounds get: 0 (none) to 1 (a lot). */
  echo: number;
}

export const DEFAULT_STAGE: StageSettings = { intensity: 0.7, sound: true, clone: 'average', voice: 'poppy', echo: 0.2 };

/** Turn anything read back from storage into valid settings. */
export function cleanStage(value: unknown): StageSettings {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const share = (x: unknown, fallback: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : fallback);
  return {
    intensity: share(v.intensity, DEFAULT_STAGE.intensity),
    sound: typeof v.sound === 'boolean' ? v.sound : DEFAULT_STAGE.sound,
    clone: v.clone === 'off' || v.clone === 'average' || v.clone === 'best' ? v.clone : DEFAULT_STAGE.clone,
    voice: (SOUND_IDS as readonly unknown[]).includes(v.voice) ? (v.voice as SoundId) : DEFAULT_STAGE.voice,
    echo: share(v.echo, DEFAULT_STAGE.echo),
  };
}

/** Effects are off entirely when the system asks for reduced motion. */
export function effectiveIntensity(settings: StageSettings, reducedMotion: boolean): number {
  return reducedMotion ? 0 : settings.intensity;
}
