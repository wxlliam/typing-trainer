// The weakness model: turns a stream of keystroke observations into a ranked
// list of what is slow or error-prone.
//
// Idea: the time for a keystroke is explained as
//     your pace right now + letter effect + kind-of-move effect + pair effect
// A pair is only called weak for what is left over after its letter and
// its kind of move are accounted for, and only when there is enough
// evidence (lower confidence bound), so one bad press never raises an alarm.
//
// Everything is stored per letter pair as a few running sums. Letter and
// move effects are worked out from those sums when asked, so learning from
// one keystroke is cheap.

import { classOf, type TransitionClass } from '../input/layout.ts';

/** One keystroke as the model sees it. */
export interface Obs {
  /** Character typed just before. */
  a: string;
  /** Character this keystroke was meant to be. */
  b: string;
  /** Natural log of the gap in ms since the previous key, or null when the gap is unusable. */
  y: number | null;
  /** True when the wrong key was pressed. */
  err: boolean;
}

/** One finished word as the model sees it. */
export interface WordObs {
  word: string;
  /** Natural log of ms per key for the word (space included), or null when it was not typed cleanly. */
  y: number | null;
  /** True when the word had any mistake, fixed or not. */
  err: boolean;
}

/** A frozen view of what the model believes, for scoring candidate words. */
export interface ModelSnapshot {
  /**
   * How slow typing b after a is for you, in log time. `parts` picks what
   * counts: the letter b itself, and/or what is unusual about this exact
   * pair beyond its letter and kind of finger move. `optimism` adds that many
   * standard errors, so pairs the model has barely seen are assumed possibly
   * weak and get explored.
   */
  transition(a: string, b: string, parts: { letters: boolean; pairs: boolean }, optimism: number): number;
  /** How much more often than your average this pair is missed (0.05 = five points more). */
  errorExcess(a: string, b: string): number;
  /** Extra log time for the word as a whole, beyond what its letters explain. */
  word(word: string, optimism: number): number;
}

export interface ModelOptions {
  /** Share of natural text for each letter pair; anchors "normal pace". */
  refFreq: Map<string, number>;
  /** Forgetting per observation for speed. 0.985 remembers about the last 67. */
  rho?: number;
  /** Forgetting per observation for errors (errors are rarer, so remember more). */
  rhoErr?: number;
  /** Shrinkage strengths: how many "imaginary average observations" each level starts with. */
  kLetter?: number;
  kClass?: number;
  kBigram?: number;
  kErr?: number;
  /** Gaps this many log-units from pace are clamped (hesitations, not finger speed). */
  clamp?: number;
}

interface Stat {
  a: string;
  b: string;
  cls: TransitionClass;
  /** Decayed count, sum and sum of squares of pace-adjusted log gaps. */
  w: number;
  wd: number;
  wdd: number;
  /** Decayed attempts and errors. */
  en: number;
  ee: number;
}

interface WordStat {
  /** Decayed count and sum of the word's leftover slowness. */
  w: number;
  wd: number;
  en: number;
  ee: number;
}

/** Words come round rarely, so remember only about the last ten. */
const RHO_WORD = 0.9;
const K_WORD = 3;
const K_WORD_ERR = 5;
/** Typical spread of a word's per-key time around what its letters predict. */
const SIGMA_WORD = 0.15;

export interface WeaknessScore {
  unit: string;
  kind: 'bigram' | 'letter' | 'class' | 'word';
  /** Best guess of how much slower than expected, in log units (0.1 is about 10%). */
  speed: number;
  /** Cautious version of `speed`: what we are fairly sure of. Used for flagging. */
  speedLcb: number;
  /** Cautious extra error rate above the typist's own average. */
  errLcb: number;
  /** Estimated error rate. */
  errRate: number;
  /** Effective number of observations behind the estimate. */
  nEff: number;
  /** Cautious slowness weighted by how common the unit is: where time is really lost. */
  priority: number;
}

interface Effects {
  letter: Map<string, { eff: number; n: number }>;
  cls: Map<TransitionClass, { eff: number; n: number }>;
  bigram: Map<string, { eff: number; n: number }>;
  /** Subtracted so that natural text averages to zero effect. */
  level: number;
  /** Typical spread of a single keystroke around its expected time. */
  sigma: number;
}

const Z = 1.64; // one-sided 95%

/** Bump when the model's maths changes, so saved copies are rebuilt from the keystroke log. */
export const MODEL_VERSION = 4;

/** The model's memory as plain data, for saving. */
export interface ModelJSON {
  v: number;
  stats: Array<[a: string, b: string, w: number, wd: number, wdd: number, en: number, ee: number]>;
  words: Array<[word: string, w: number, wd: number, en: number, ee: number]>;
  paceHistory: number[];
}

export class WeaknessModel {
  private readonly stats = new Map<string, Stat>();
  private readonly wordStats = new Map<string, WordStat>();
  private readonly o: Required<ModelOptions>;
  private cache: Effects | null = null;
  /** Pace (log ms on natural text) of each committed block, oldest first. */
  readonly paceHistory: number[] = [];

  constructor(options: ModelOptions) {
    this.o = { rho: 0.985, rhoErr: 0.99, kLetter: 5, kClass: 5, kBigram: 8, kErr: 20, clamp: 1.2, ...options };
  }

  /**
   * Learn from a block of keystrokes (a wave, or a short session).
   * The block's own pace is removed first, so a tired day or a text full of
   * hard pairs does not make everything look weak.
   */
  commit(block: readonly Obs[], words: readonly WordObs[] = [], fixedPace?: number): number | null {
    const fx = this.effects();
    let pace = fixedPace;
    if (pace === undefined) {
      const residuals: number[] = [];
      for (const ob of block) {
        if (ob.y !== null && !ob.err) residuals.push(ob.y - this.expected(fx, ob.a, ob.b));
      }
      if (residuals.length === 0) return null;
      residuals.sort((p, q) => p - q);
      pace = residuals[residuals.length >> 1]!; // median: pauses cannot drag it
      this.paceHistory.push(pace);
    }

    const { rho, rhoErr, clamp } = this.o;
    for (const ob of block) {
      const key = ob.a + ob.b;
      let st = this.stats.get(key);
      if (!st) {
        st = { a: ob.a, b: ob.b, cls: classOf(ob.a, ob.b), w: 0, wd: 0, wdd: 0, en: 0, ee: 0 };
        this.stats.set(key, st);
      }
      st.en = rhoErr * st.en + 1;
      st.ee = rhoErr * st.ee + (ob.err ? 1 : 0);
      if (ob.y === null || ob.err) continue;
      const d = Math.max(-clamp, Math.min(clamp, ob.y - pace));
      st.w = rho * st.w + 1;
      st.wd = rho * st.wd + d;
      st.wdd = rho * st.wdd + d * d;
    }

    for (const wo of words) {
      let st = this.wordStats.get(wo.word);
      if (!st) {
        st = { w: 0, wd: 0, en: 0, ee: 0 };
        this.wordStats.set(wo.word, st);
      }
      st.en = RHO_WORD * st.en + 1;
      st.ee = RHO_WORD * st.ee + (wo.err ? 1 : 0);
      if (wo.y === null || wo.err) continue;
      // What is left once pace and the word's own letters are accounted for.
      const d = Math.max(-clamp, Math.min(clamp, wo.y - pace - this.wordExpected(fx, wo.word)));
      st.w = RHO_WORD * st.w + 1;
      st.wd = RHO_WORD * st.wd + d;
    }
    this.cache = null;
    return pace;
  }

  /** Average expected effect over the keystrokes of a word, space included. */
  private wordExpected(fx: Effects, word: string): number {
    const padded = ` ${word} `;
    let sum = 0;
    for (let i = 1; i < padded.length; i++) sum += this.expected(fx, padded[i - 1]!, padded[i]!);
    return sum / (padded.length - 1);
  }

  toJSON(): ModelJSON {
    return {
      v: MODEL_VERSION,
      stats: [...this.stats.values()].map((st) => [st.a, st.b, st.w, st.wd, st.wdd, st.en, st.ee]),
      words: [...this.wordStats.entries()].map(([word, st]) => [word, st.w, st.wd, st.en, st.ee]),
      paceHistory: [...this.paceHistory],
    };
  }

  static fromJSON(json: ModelJSON, options: ModelOptions): WeaknessModel {
    const model = new WeaknessModel(options);
    for (const [a, b, w, wd, wdd, en, ee] of json.stats) {
      model.stats.set(a + b, { a, b, cls: classOf(a, b), w, wd, wdd, en, ee });
    }
    for (const [word, w, wd, en, ee] of json.words ?? []) model.wordStats.set(word, { w, wd, en, ee });
    model.paceHistory.push(...json.paceHistory);
    return model;
  }

  /** How many blocks of typing the model has learned from. */
  get blocks(): number {
    return this.paceHistory.length;
  }

  /** Expected extra log time for typing b after a, relative to pace. */
  expectedEffect(a: string, b: string): number {
    return this.expected(this.effects(), a, b);
  }

  private expected(fx: Effects, a: string, b: string): number {
    return (
      (fx.letter.get(b)?.eff ?? 0) +
      (fx.cls.get(classOf(a, b))?.eff ?? 0) +
      (fx.bigram.get(a + b)?.eff ?? 0) -
      fx.level
    );
  }

  private effects(): Effects {
    if (this.cache) return this.cache;
    const { kLetter, kClass, kBigram, refFreq } = this.o;
    const seen = [...this.stats.values()].filter((st) => st.w > 0);
    const letter = new Map<string, { eff: number; n: number }>();
    const cls = new Map<TransitionClass, { eff: number; n: number }>();

    // Take turns explaining the data with letters, then with kinds of move,
    // until the two stop changing ("backfitting").
    for (let iter = 0; iter < 8; iter++) {
      const num = new Map<string, number>();
      const den = new Map<string, number>();
      for (const st of seen) {
        const mean = st.wd / st.w;
        num.set(st.b, (num.get(st.b) ?? 0) + st.w * (mean - (cls.get(st.cls)?.eff ?? 0)));
        den.set(st.b, (den.get(st.b) ?? 0) + st.w);
      }
      for (const [ch, n] of den) letter.set(ch, { eff: num.get(ch)! / (n + kLetter), n });

      const cNum = new Map<TransitionClass, number>();
      const cDen = new Map<TransitionClass, number>();
      for (const st of seen) {
        const mean = st.wd / st.w;
        cNum.set(st.cls, (cNum.get(st.cls) ?? 0) + st.w * (mean - (letter.get(st.b)?.eff ?? 0)));
        cDen.set(st.cls, (cDen.get(st.cls) ?? 0) + st.w);
      }
      for (const [c, n] of cDen) cls.set(c, { eff: cNum.get(c)! / (n + kClass), n });
    }

    // What is left over belongs to the pair itself, pulled toward zero when
    // there is little evidence.
    const bigram = new Map<string, { eff: number; n: number }>();
    let varNum = 0;
    let varDen = 0;
    for (const st of seen) {
      const mean = st.wd / st.w;
      const rest = mean - (letter.get(st.b)?.eff ?? 0) - (cls.get(st.cls)?.eff ?? 0);
      bigram.set(st.a + st.b, { eff: (st.w * rest) / (st.w + kBigram), n: st.w });
      varNum += st.wdd - st.w * mean * mean;
      varDen += st.w;
    }
    const sigma = varDen > 0 ? Math.sqrt(Math.max(varNum / varDen, 1e-6)) : 0.35;

    // Anchor: on natural text the effects should average to zero.
    let level = 0;
    let fTotal = 0;
    for (const [key, f] of refFreq) {
      const a = key[0]!;
      const b = key[1]!;
      level +=
        f *
        ((letter.get(b)?.eff ?? 0) + (cls.get(classOf(a, b))?.eff ?? 0) + (bigram.get(key)?.eff ?? 0));
      fTotal += f;
    }
    level = fTotal > 0 ? level / fTotal : 0;

    this.cache = { letter, cls, bigram, level, sigma };
    return this.cache;
  }

  private errorBase(): { p0: number; letterRate: Map<string, number> } {
    let en = 0;
    let ee = 0;
    const lEn = new Map<string, number>();
    const lEe = new Map<string, number>();
    for (const st of this.stats.values()) {
      en += st.en;
      ee += st.ee;
      lEn.set(st.b, (lEn.get(st.b) ?? 0) + st.en);
      lEe.set(st.b, (lEe.get(st.b) ?? 0) + st.ee);
    }
    const p0 = en > 0 ? ee / en : 0;
    const letterRate = new Map<string, number>();
    for (const [ch, n] of lEn) letterRate.set(ch, (lEe.get(ch)! + this.o.kErr * p0) / (n + this.o.kErr));
    return { p0, letterRate };
  }

  /** Letter pairs, most confidently slow first. */
  rankBigrams(): WeaknessScore[] {
    const fx = this.effects();
    const { p0, letterRate } = this.errorBase();
    const { kBigram, kErr, refFreq } = this.o;
    const out: WeaknessScore[] = [];
    for (const st of this.stats.values()) {
      const key = st.a + st.b;
      const eff = fx.bigram.get(key)?.eff ?? 0;
      const speedLcb = eff - (Z * fx.sigma) / Math.sqrt(st.w + kBigram);
      const pPrior = letterRate.get(st.b) ?? p0;
      const errRate = (st.ee + kErr * pPrior) / (st.en + kErr);
      const errLcb = errRate - Z * Math.sqrt((errRate * (1 - errRate)) / (st.en + kErr)) - p0;
      out.push({
        unit: key,
        kind: 'bigram',
        speed: eff,
        speedLcb,
        errLcb,
        errRate,
        nEff: st.w,
        priority: Math.max(speedLcb, 0) * Math.sqrt(refFreq.get(key) ?? 0),
      });
    }
    return out.sort((p, q) => q.speedLcb - p.speedLcb);
  }

  /** Letters, most confidently slow first (relative to the average letter). */
  rankLetters(): WeaknessScore[] {
    const fx = this.effects();
    const { p0, letterRate } = this.errorBase();
    const letterFreq = new Map<string, number>();
    for (const [key, f] of this.o.refFreq) letterFreq.set(key[1]!, (letterFreq.get(key[1]!) ?? 0) + f);
    let mean = 0;
    let total = 0;
    for (const [ch, { eff }] of fx.letter) {
      const f = letterFreq.get(ch) ?? 0;
      mean += f * eff;
      total += f;
    }
    mean = total > 0 ? mean / total : 0;
    const out: WeaknessScore[] = [];
    for (const [ch, { eff, n }] of fx.letter) {
      const speed = eff - mean;
      const speedLcb = speed - (Z * fx.sigma) / Math.sqrt(n + this.o.kLetter);
      const errRate = letterRate.get(ch) ?? p0;
      out.push({
        unit: ch,
        kind: 'letter',
        speed,
        speedLcb,
        errLcb: errRate - p0,
        errRate,
        nEff: n,
        priority: Math.max(speedLcb, 0) * Math.sqrt(letterFreq.get(ch) ?? 0),
      });
    }
    return out.sort((p, q) => q.speedLcb - p.speedLcb);
  }

  /** Kinds of finger move, slowest first. */
  rankClasses(): WeaknessScore[] {
    const fx = this.effects();
    const out: WeaknessScore[] = [];
    for (const [c, { eff, n }] of fx.cls) {
      out.push({
        unit: c,
        kind: 'class',
        speed: eff,
        speedLcb: eff - (Z * fx.sigma) / Math.sqrt(n + this.o.kClass),
        errLcb: 0,
        errRate: 0,
        nEff: n,
        priority: 0,
      });
    }
    return out.sort((p, q) => q.speed - p.speed);
  }

  /** Leftover slowness of each word, and the average to compare against. */
  private wordEffects(): { eff: Map<string, number>; mean: number } {
    const eff = new Map<string, number>();
    let sum = 0;
    let weight = 0;
    for (const [word, st] of this.wordStats) {
      if (st.w <= 0) continue;
      const e = st.wd / (st.w + K_WORD);
      eff.set(word, e);
      sum += st.w * e;
      weight += st.w;
    }
    return { eff, mean: weight > 0 ? sum / weight : 0 };
  }

  /** Words, most confidently slow first: slower than their letters explain. */
  rankWords(): WeaknessScore[] {
    const { eff, mean } = this.wordEffects();
    let en = 0;
    let ee = 0;
    for (const st of this.wordStats.values()) {
      en += st.en;
      ee += st.ee;
    }
    const p0 = en > 0 ? ee / en : 0;
    const out: WeaknessScore[] = [];
    for (const [word, st] of this.wordStats) {
      const speed = (eff.get(word) ?? mean) - mean;
      const errRate = (st.ee + K_WORD_ERR * p0) / (st.en + K_WORD_ERR);
      out.push({
        unit: word,
        kind: 'word',
        speed,
        speedLcb: speed - (Z * SIGMA_WORD) / Math.sqrt(st.w + K_WORD),
        errRate,
        errLcb: errRate - Z * Math.sqrt((errRate * (1 - errRate)) / (st.en + K_WORD_ERR)) - p0,
        nEff: st.w,
        priority: 0,
      });
    }
    return out.sort((p, q) => q.speedLcb - p.speedLcb);
  }

  /** Freeze the current beliefs for scoring candidate words. */
  snapshot(): ModelSnapshot {
    const fx = this.effects();
    const { p0, letterRate } = this.errorBase();
    const { kLetter, kBigram, kErr } = this.o;
    const words = this.wordEffects();
    const stats = this.stats;
    const wordStats = this.wordStats;
    return {
      transition(a, b, parts, optimism) {
        let value = 0;
        let se = 0;
        if (parts.letters) {
          const l = fx.letter.get(b);
          value += l?.eff ?? 0;
          se = fx.sigma / Math.sqrt((l?.n ?? 0) + kLetter);
        }
        if (parts.pairs) {
          // Only what is unusual for you on this pair. The kind of finger move
          // is left out: a word start is slow for everyone, and drilling
          // "words that start with t" would teach nothing.
          const bg = fx.bigram.get(a + b);
          value += bg?.eff ?? 0;
          se = fx.sigma / Math.sqrt((bg?.n ?? 0) + kBigram);
        }
        return value + optimism * se;
      },
      errorExcess(a, b) {
        const st = stats.get(a + b);
        const prior = letterRate.get(b) ?? p0;
        return ((st?.ee ?? 0) + kErr * prior) / ((st?.en ?? 0) + kErr) - p0;
      },
      word(word, optimism) {
        const st = wordStats.get(word);
        return (words.eff.get(word) ?? words.mean) - words.mean + (optimism * SIGMA_WORD) / Math.sqrt((st?.w ?? 0) + K_WORD);
      },
    };
  }

  /** Letter pairs, most confidently error-prone first. */
  rankErrorBigrams(): WeaknessScore[] {
    return this.rankBigrams().sort((p, q) => q.errLcb - p.errLcb);
  }
}
