import { describe, expect, it } from 'vitest';
import { MOD, normalize, type KeyEvent } from '../input/normalize.ts';
import { RunMetrics } from './metrics.ts';
import { fromBase64, pack, replay, toBase64, unpack, type Recording } from './recording.ts';
import { Session, type CoreEvent } from './reducer.ts';
import { down, script, up } from './testkit.ts';

/** A messy but realistic run: mistakes, fixes, a pause, overlapping keys, a held key, Shift. */
function messyRun(): KeyEvent[] {
  return [
    ...script('thx<e ca ', { start: 1000.3, gap: 143.7, hold: 190 }), // overlapping keys, a fix, an early space
    ...script('sat on ', { start: 9000.1, gap: 97.3, hold: 40 }), // after a long pause
    down(11000, 'm', MOD.shift),
    down(11030, 'm', MOD.shift, true), // auto-repeat of a held key
    up(11100, 'm'),
    ...script('<mat x', { start: 11500.9, gap: 211.1 }),
  ].sort((p, q) => p.t - q.t);
}

function playLive(events: KeyEvent[]): { recording: Recording; metrics: ReturnType<RunMetrics['snapshot']>; core: CoreEvent[] } {
  const source = ['the', 'cat', 'sat', 'on', 'mat', 'dog'];
  let i = 0;
  const session = new Session(() => source[i++ % source.length]!);
  session.ensureWords(40); // the screen asks for words well ahead of the typist
  const metrics = new RunMetrics();
  const core: CoreEvent[] = [];
  for (const ev of events)
    for (const e of session.handle(ev)) {
      metrics.apply(e);
      core.push(e);
    }
  return {
    recording: { words: session.words.slice(0, session.wordIndex + 1), events },
    metrics: metrics.snapshot(session),
    core,
  };
}

describe('timestamps', () => {
  it('are rounded to a tenth of a millisecond when they enter the app', () => {
    const ev = normalize({ type: 'keydown', timeStamp: 1234.56789, code: 'KeyA', key: 'a' })!;
    expect(ev.t).toBe(1234.6);
  });
});

describe('packing keystrokes', () => {
  it('gives back exactly the same keystrokes', () => {
    const events = messyRun();
    expect(unpack(pack(events))).toEqual(events);
  });

  it('uses 8 bytes per keystroke', () => {
    const packed = pack(messyRun());
    const bytes = packed.dt.byteLength + packed.code.byteLength + packed.key.byteLength + packed.flags.byteLength;
    expect(bytes).toBe(packed.n * 8);
  });

  it('survives being turned into text for a backup file', () => {
    const packed = pack(messyRun());
    const copy = new Uint32Array(fromBase64(toBase64(packed.dt)).buffer);
    expect([...copy]).toEqual([...packed.dt]);
  });

  it('handles an empty run', () => {
    expect(unpack(pack([]))).toEqual([]);
  });
});

describe('replay', () => {
  it('reproduces the live numbers exactly from the stored keystrokes and words', () => {
    const live = playLive(messyRun());
    const stored: Recording = { words: live.recording.words, events: unpack(pack(live.recording.events)) };
    const again = replay(stored);
    expect(again.metrics).toEqual(live.metrics);
    expect(again.coreEvents).toEqual(live.core);
  });

  it('exercises the interesting cases (sanity check on the script above)', () => {
    const { core, metrics } = playLive(messyRun());
    expect(core.some((e) => e.type === 'resume')).toBe(true);
    expect(core.some((e) => e.type === 'backspace')).toBe(true);
    expect(core.some((e) => e.type === 'key' && e.rollover)).toBe(true);
    expect(metrics.accuracy).toBeLessThan(100);
    expect(metrics.words).toBeGreaterThanOrEqual(5);
  });
});
