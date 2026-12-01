import { describe, expect, it } from 'vitest';
import { MOD, normalize } from './normalize.ts';

const base = { type: 'keydown', timeStamp: 1234.5, code: 'KeyA', key: 'a' };

describe('normalize', () => {
  it('keeps the browser timestamp, key and physical code', () => {
    expect(normalize(base)).toEqual({ t: 1234.5, code: 'KeyA', key: 'a', down: true, repeat: false, mods: 0 });
  });

  it('tells key up from key down', () => {
    expect(normalize({ ...base, type: 'keyup' })!.down).toBe(false);
  });

  it('packs modifier keys into bits', () => {
    const ev = normalize({ ...base, shiftKey: true, altKey: true })!;
    expect(ev.mods).toBe(MOD.shift | MOD.alt);
  });

  it('flags held-key repeats', () => {
    expect(normalize({ ...base, repeat: true })!.repeat).toBe(true);
  });

  it('drops keys that belong to an input method or accent composer', () => {
    expect(normalize({ ...base, isComposing: true })).toBeNull();
    expect(normalize({ ...base, keyCode: 229 })).toBeNull();
    expect(normalize({ ...base, key: 'Dead' })).toBeNull();
    expect(normalize({ ...base, key: 'Process' })).toBeNull();
  });
});
