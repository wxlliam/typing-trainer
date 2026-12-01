// Sound, made on the spot with Web Audio (no audio files).
//
// Two kinds:
//  - Key sounds fire the instant a key goes down. They are never delayed or
//    lined up to a beat, so what you hear is exactly what you did. Which sound
//    plays is your choice of "voice" (see core/stage/voices.ts), heard with as
//    much room echo as you set. One choice is the band (core/stage/band.ts),
//    where a conductor deals each key to one of several instruments.
//  - Three soft sustained layers fade in one after another as flow builds,
//    and fade out when it drops.
//
// Like the stage, this only listens: it cannot affect typing or scoring.

import { Conductor, type BandKey, type Beat, type PlayerId } from '../../core/stage/band.ts';
import { NoteWalk, Tune } from '../../core/stage/notes.ts';
import { PopVariety } from '../../core/stage/pops.ts';
import { reverbTail } from '../../core/stage/reverb.ts';
import { BAND_VOICES, VOICES, shaped, type Hit, type SoundId } from '../../core/stage/voices.ts';

const ROOT_HZ = 293.66; // D4, the note the sustained layers are built on

/** How long the room rings, and how loud its echo is with the echo setting all the way up. */
const REVERB_S = 1.8;
const ECHO_FULL = 1.2;

/** A plain voice plays the space bar and a wrong key lower and softer. */
const SPACE = { pitch: 0.65, loudness: 0.8 };
const MISS = { pitch: 0.7, loudness: 0.7 };
/** A musical voice stays in key instead: softer, and for a wrong key the home note with no overtones. */
const NOTE_SPACE_LOUDNESS = 0.7;
const NOTE_MISS_LOUDNESS = 0.6;

/** Where the band's two hands sit, left (-1) to right (1), so they answer each other across the room. */
const PAN: Partial<Record<PlayerId, number>> = { piano: -0.3, guitar: 0.3, chime: 0.12 };
/** A wrong key in the band: everything dips to this share of its loudness, and is back after this long. */
const DUCK_TO = 0.55;
const DUCK_S = 0.5;
/** Overall loudness of the band, set so the full band is about as loud as a single piano voice. */
const BAND_LEVEL = 1.3;
/** With the full band in, the room echo grows by this much. */
const BLOOM = 1.6;

/** What "try it" plays for the band: a sentence typed fast, with players joining quickly. */
const DEMO_TEXT = 'the quick brown fox jumps over the lazy dog and then makes a fine world for us all ';
const DEMO_KEYS = 64;
const DEMO_GAP_MS = 105;

const semitones = (n: number): number => 2 ** (n / 12);

const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

interface Layer {
  gain: GainNode;
  /** Loudness when fully in. */
  max: number;
  /** Flow at which it starts to fade in, and at which it is fully in. */
  from: number;
  to: number;
  target: number;
}

export class Sound {
  private ctx: BaseAudioContext | null;
  /** Every key sound goes in here: straight to the output, and through the room. */
  private keys: GainNode | null = null;
  private wet: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private readonly variety = new PopVariety(1);
  private readonly walk = new NoteWalk(1);
  private readonly tune = new Tune();
  private readonly conductor = new Conductor();
  /** One output per band player that sits to one side. */
  private buses: Partial<Record<PlayerId, AudioNode>> = {};
  private layers: Layer[] = [];
  private enabled: boolean;
  private voice: SoundId = 'poppy';
  private echo = 0.2;
  private bloom = false;
  private tier = 0;
  /** Changes whenever a demo should stop. */
  private demoRun = 0;

  /** Pass a context only for tests; normally one is made on the first key press. */
  constructor(enabled: boolean, ctx: BaseAudioContext | null = null) {
    this.enabled = enabled;
    this.ctx = ctx;
    if (ctx) this.build(ctx);
  }

  /**
   * Call from a key press or click. Browsers only allow sound to start from a
   * user's own action, so the first call is what switches the sound engine on.
   */
  unlock(): void {
    if (!this.enabled) return;
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.build(this.ctx);
    }
    if (this.ctx instanceof AudioContext && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!(this.ctx instanceof AudioContext)) return;
    if (on) void this.ctx.resume();
    else void this.ctx.suspend();
  }

  setVoice(voice: SoundId): void {
    if (voice === this.voice) return;
    this.voice = voice;
    this.demoRun++;
    this.conductor.reset();
    this.setBloom(false);
    this.tier = 0;
  }

  /** 0 (dry) to 1 (a lot of room). */
  setEcho(amount: number): void {
    this.echo = amount;
    this.aimEcho(0.02);
  }

  /** Your usual tempo in keys a second, or null if not known yet. The band grows relative to it. */
  setUsual(keysPerSec: number | null): void {
    this.conductor.setUsual(keysPerSec ?? 5);
  }

  /** A new run: the band starts from one voice again. */
  newRun(): void {
    this.demoRun++;
    this.conductor.reset();
    this.walk.home();
    this.setBloom(false);
    this.tier = 0;
  }

  /** How many steps of the band are in (0-5). Always 0 for the single voices. */
  get bandTier(): number {
    return this.tier;
  }

  private setBloom(on: boolean): void {
    if (on === this.bloom) return;
    this.bloom = on;
    this.aimEcho(0.4);
  }

  private aimEcho(seconds: number): void {
    if (this.wet && this.ctx) this.wet.gain.setTargetAtTime(ECHO_FULL * this.echo * (this.bloom ? BLOOM : 1), this.ctx.currentTime, seconds);
  }

  private build(ctx: BaseAudioContext): void {
    const master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);

    // Key sounds: heard directly, and again as the echo of a room.
    const keys = ctx.createGain();
    keys.connect(master);
    const room = ctx.createConvolver();
    room.normalize = false; // the tail is already scaled; see reverbTail
    const tail = ctx.createBuffer(2, Math.round(ctx.sampleRate * REVERB_S), ctx.sampleRate);
    tail.copyToChannel(reverbTail(ctx.sampleRate, REVERB_S, 1), 0);
    tail.copyToChannel(reverbTail(ctx.sampleRate, REVERB_S, 2), 1); // a different tail per ear sounds wide
    room.buffer = tail;
    const wet = ctx.createGain();
    wet.gain.value = ECHO_FULL * this.echo;
    keys.connect(room).connect(wet).connect(master);
    this.keys = keys;
    this.wet = wet;
    for (const [player, pan] of Object.entries(PAN) as [PlayerId, number][]) {
      const side = ctx.createStereoPanner();
      side.pan.value = pan;
      side.connect(keys);
      this.buses[player] = side;
    }

    const noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.25), ctx.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    this.noise = noise;

    const layer = (max: number, from: number, to: number): Layer => {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(master);
      const made = { gain, max, from, to, target: 0 };
      this.layers.push(made);
      return made;
    };
    const voice = (type: OscillatorType, hz: number, level: number, into: AudioNode): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = hz;
      gain.gain.value = level;
      osc.connect(gain).connect(into);
      osc.start();
    };

    // 1: a low hum. 2: a soft chord above it. 3: a high shimmer that slowly swells.
    // The hum sits at 147 and 220 Hz, not lower: small laptop speakers cannot play much below that.
    const low = layer(0.05, 0.1, 0.35);
    voice('sine', ROOT_HZ / 2, 0.6, low.gain);
    voice('sine', (ROOT_HZ / 2) * 1.5, 0.4, low.gain);

    const mid = layer(0.03, 0.4, 0.65);
    const soften = ctx.createBiquadFilter();
    soften.type = 'lowpass';
    soften.frequency.value = 900;
    soften.connect(mid.gain);
    voice('triangle', ROOT_HZ, 0.4, soften);
    voice('triangle', ROOT_HZ * 1.25, 0.3, soften); // exactly 5:4, so the chord does not waver
    voice('triangle', ROOT_HZ * 1.5, 0.3, soften);

    const high = layer(0.012, 0.7, 0.95);
    const swell = ctx.createGain();
    swell.gain.value = 0.6;
    swell.connect(high.gain);
    const wobble = ctx.createOscillator();
    const depth = ctx.createGain();
    wobble.frequency.value = 0.3;
    depth.gain.value = 0.4;
    wobble.connect(depth).connect(swell.gain);
    wobble.start();
    voice('sine', ROOT_HZ * 2, 0.6, swell);
    voice('sine', ROOT_HZ * 3, 0.4, swell);
  }

  /** Tell the layers how much flow there is (0-1). Cheap; call a few times a second. */
  setFlow(flow: number): void {
    if (!this.ctx) return;
    for (const l of this.layers) {
      // The band has its own held chord, so the hum layers stay out of its way.
      const target = this.enabled && this.voice !== 'band' ? l.max * smooth(l.from, l.to, flow) : 0;
      if (Math.abs(target - l.target) < 0.0005) continue;
      l.target = target;
      l.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.5);
    }
  }

  /** Loudness over time for one part: a gentle rise, then a fade to silence. */
  private envelope(ctx: BaseAudioContext, t: number, level: number, attackS: number, lengthS: number): GainNode {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + attackS);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + lengthS);
    return gain;
  }

  private play(hit: Hit, out: AudioNode | null = this.keys): void {
    const ctx = this.ctx;
    if (!this.enabled || !ctx || !out || !this.noise) return;
    const t = ctx.currentTime;

    // Tones go through the hit's own closing filter if it has one (the pluck of a string).
    let into: AudioNode = out;
    if (hit.filter) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = hit.filter.q;
      filter.frequency.setValueAtTime(hit.filter.fromHz, t);
      filter.frequency.exponentialRampToValueAtTime(hit.filter.toHz, t + hit.filter.sweepS);
      filter.connect(out);
      into = filter;
    }
    for (const tone of hit.tones) {
      const osc = ctx.createOscillator();
      osc.type = tone.wave ?? 'sine';
      osc.frequency.setValueAtTime(tone.fromHz, t);
      if (tone.glideS > 0) osc.frequency.exponentialRampToValueAtTime(tone.toHz, t + tone.glideS);
      osc.connect(this.envelope(ctx, t, tone.level, tone.attackS, tone.lengthS)).connect(into);
      osc.start(t);
      osc.stop(t + tone.lengthS + 0.02);
    }

    const hiss = hit.hiss;
    if (!hiss) return;
    const source = ctx.createBufferSource();
    const band = ctx.createBiquadFilter();
    source.buffer = this.noise;
    band.type = hiss.kind;
    band.frequency.value = hiss.hz;
    band.Q.value = hiss.q;
    source.connect(band).connect(this.envelope(ctx, t, hiss.level, hiss.attackS, hiss.lengthS)).connect(out);
    // Start somewhere different in the hiss each time, so no two knocks are identical.
    source.start(t, Math.random() * 0.15);
    source.stop(t + hiss.lengthS + 0.02);
  }

  /**
   * A key was typed. This is the one entry point for key sounds: a single
   * voice plays it directly, the band asks its conductor who should.
   */
  typed(key: BandKey): void {
    this.demoRun++; // real typing ends any demo
    if (this.voice === 'band') return this.perform(this.conductor.next(key));
    if (!key.correct) this.miss();
    else if (key.char === ' ') this.space();
    else this.key();
  }

  /** Play the chosen sound as if a few words were typed, so a choice can be judged at once. */
  demo(): void {
    const run = ++this.demoRun;
    if (this.voice !== 'band') {
      for (let i = 0; i < 4; i++) setTimeout(() => run === this.demoRun && this.key(), i * 110);
      setTimeout(() => run === this.demoRun && this.space(), 440);
      return;
    }
    // Its own conductor, with players joining three times faster, so the whole band is heard in a few seconds.
    const conductor = new Conductor({ usualKeysPerSec: 5, joinMs: 500 });
    let i = 0;
    const step = (): void => {
      if (run !== this.demoRun) return;
      if (i >= DEMO_KEYS) return this.setBloom(false);
      const char = DEMO_TEXT[i % DEMO_TEXT.length]!;
      const wordStart = char !== ' ' && (i === 0 || DEMO_TEXT[(i - 1) % DEMO_TEXT.length] === ' ');
      this.perform(conductor.next({ t: i * DEMO_GAP_MS, char, correct: true, wordStart }));
      i++;
      setTimeout(step, DEMO_GAP_MS);
    };
    step();
  }

  /** Play what the conductor decided for one key. */
  private perform(beat: Beat): void {
    this.tier = beat.tier;
    for (const p of beat.plays) {
      const pitch = p.player === 'tick' || p.player === 'brush' ? (p.dull ? MISS.pitch : 1) : semitones(p.note);
      this.play(shaped(BAND_VOICES[p.player], this.variety.next(), pitch, p.level * BAND_LEVEL, p.dull ?? false), this.buses[p.player] ?? this.keys);
    }
    for (const note of beat.pad ?? []) this.play(shaped(BAND_VOICES.pad, this.variety.next(), semitones(note), BAND_LEVEL, false));
    this.setBloom(beat.bloom);
    if (beat.duck && this.keys && this.ctx) {
      const t = this.ctx.currentTime;
      this.keys.gain.cancelScheduledValues(t);
      this.keys.gain.setValueAtTime(DUCK_TO, t);
      this.keys.gain.linearRampToValueAtTime(1, t + DUCK_S);
    }
  }

  /** A correct letter: one hit of the chosen voice. Musical voices play their next note. */
  private key(): void {
    if (this.voice === 'band') return;
    const voice = VOICES[this.voice];
    const pitch = voice.notes === 'tune' ? semitones(this.tune.next()) : voice.notes === 'wander' ? semitones(this.walk.next()) : 1;
    this.play(shaped(voice, this.variety.next(), pitch, 1, false));
  }

  /** The space that ends a word: the same voice, softer. Plain voices drop in pitch; wandering notes come home. */
  private space(): void {
    if (this.voice === 'band') return;
    const voice = VOICES[this.voice];
    if (!voice.notes) return this.play(shaped(voice, this.variety.next(), SPACE.pitch, SPACE.loudness, false));
    const note = voice.notes === 'tune' ? this.tune.next() : this.walk.home();
    this.play(shaped(voice, this.variety.next(), semitones(note), NOTE_SPACE_LOUDNESS, false));
  }

  /** A wrong key: the same voice, softer and dull. Never louder than a right key, and never out of key. */
  private miss(): void {
    if (this.voice === 'band') return;
    const voice = VOICES[this.voice];
    if (!voice.notes) return this.play(shaped(voice, this.variety.next(), MISS.pitch, MISS.loudness, true));
    this.play(shaped(voice, this.variety.next(), 1, NOTE_MISS_LOUDNESS, true));
  }
}
