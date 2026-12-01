// Writes the endless text, aimed at your weak spots.
//
// Every word starts with its natural odds (how common it is). The slider
// then tilts those odds: toward Worst, words full of your slow or missed
// letters and pairs become more likely; toward Easy, less likely. In the
// middle nothing is tilted, so the text is plain natural text.
//
// Rules that keep it honest:
//  - A difference smaller than its own uncertainty counts as zero, so the
//    text never chases noise. If nothing is weak, Worst is close to Natural.
//  - Pairs the model has barely seen get a small bonus, so they get tested.
//  - Words do not come straight back, so one weak word cannot take over.
//  - Made-up words appear only when almost no real word has the target,
//    and never for more than about a quarter of the text.

import type { ModelSnapshot } from '../model/model.ts';
import { makeRng, makeSampler, type Rng } from '../rng.ts';
import { WORD_WEIGHTS, WORDS } from './words.ts';

export interface AimConfig {
  /** -1 easiest, 0 natural, 1 worst. */
  slider: number;
  /** What the slider may aim at. */
  letters: boolean;
  pairs: boolean;
  words: boolean;
  /** Extra kinds of typing mixed into the text. */
  punctuation: boolean;
  numbers: boolean;
  capitals: boolean;
}

export const NATURAL_AIM: AimConfig = {
  slider: 0,
  letters: true,
  pairs: true,
  words: true,
  punctuation: false,
  numbers: false,
  capitals: false,
};

/** Natural text is the only kind that counts toward records. */
export function isNatural(aim: AimConfig): boolean {
  return aim.slider === 0 && !aim.punctuation && !aim.numbers && !aim.capitals;
}

/** Turn anything read back from storage into valid settings. */
export function cleanAim(value: unknown): AimConfig {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const flag = (key: keyof AimConfig): boolean => (typeof v[key] === 'boolean' ? (v[key] as boolean) : (NATURAL_AIM[key] as boolean));
  const slider = typeof v.slider === 'number' && Number.isFinite(v.slider) ? Math.max(-1, Math.min(1, v.slider)) : 0;
  return {
    slider,
    letters: flag('letters'),
    pairs: flag('pairs'),
    words: flag('words'),
    punctuation: flag('punctuation'),
    numbers: flag('numbers'),
    capitals: flag('capitals'),
  };
}

export interface Lexicon {
  words: readonly string[];
  /** Natural odds of each word. */
  weights: readonly number[];
}

export interface AimTarget {
  /** "st", "k" or "that". A space in a pair means the gap between words. */
  unit: string;
  kind: 'letter' | 'pair' | 'word';
  /** How many times more often than in natural text it now appears (below 1: less often). */
  lift: number;
}

/** A word that is this much slower per key (log units, about 4%) moves one step along the tilt. */
const STEP = 0.04;
/** No word is tilted by more than this many steps, so nothing can take over. */
const MAX_STEPS = 1.6;
/** Tilt per step with the slider at an end and the model fully calibrated. */
const FULL_TILT = 2.5;
/** Differences smaller than this many standard errors count as zero. */
const NOISE_BAR = 1;
/** A missed key costs about this many keystrokes of time (wrong key, delete, retype). */
const MISS_COST = 3;
/** Miss-rate differences below this could be chance. */
const MISS_BAR = 0.02;
/** At full tilt a word cannot return until this many others have gone by. */
const MAX_GAP_WORDS = 7;
/** Below this many real words, a target also gets made-up words. */
const FEW_REAL_WORDS = 6;
/** Words are invented only for a target this weak even after doubting it twice as hard. */
const INVENT_BAR = 0.1;
const INVENT_DOUBT = 2;
const MAX_INVENTED_SHARE = 0.25;
/** Invented words get a share of the text in line with their target's weight among this many top targets. */
const TOP_TARGETS = 6;

const P_NUMBER = 0.1;
const P_CAPITAL = 0.2;
const P_MARK = 0.22;
/** Marks that follow a word, most common first, and pairs that wrap one. */
const MARKS: ReadonlyArray<[mark: string, weight: number]> = [
  [',', 30],
  ['.', 30],
  ['?', 8],
  ['!', 6],
  [';', 6],
  [':', 6],
  ['""', 7],
  ['()', 7],
];

const soft = (value: number, bar: number): number => Math.sign(value) * Math.max(Math.abs(value) - bar, 0);
const lettersOnly = (token: string): string => token.toLowerCase().replace(/[^a-z]/g, '');
const START = '^';
const END = '$';

/** Everything about a word list that never changes, worked out once and shared by every generator. */
interface Prepared {
  known: Set<string>;
  /** For each word, the pair for every key press: " the " -> " t", "th", "he", "e ". */
  moves: string[][];
  allPairs: string[];
  naturalPick: (rng: Rng) => number;
  /**
   * Which letter tends to follow, and come before, each run of one or two
   * letters in real words. "^" and "$" stand for a word's start and end.
   */
  after: Map<string, Map<string, number>>;
  before: Map<string, Map<string, number>>;
  /** How many words contain a letter or pair; filled in as asked. */
  containing: Map<string, number>;
}

const PREPARED = new WeakMap<Lexicon, Prepared>();
const DEFAULT_LEXICON: Lexicon = { words: WORDS, weights: WORD_WEIGHTS };

function prepare(lexicon: Lexicon): Prepared {
  const ready = PREPARED.get(lexicon);
  if (ready) return ready;
  const after = new Map<string, Map<string, number>>();
  const before = new Map<string, Map<string, number>>();
  const pairs = new Set<string>();
  const bump = (map: Map<string, Map<string, number>>, from: string, to: string): void => {
    let row = map.get(from);
    if (!row) map.set(from, (row = new Map()));
    row.set(to, (row.get(to) ?? 0) + 1);
  };
  const moves = lexicon.words.map((word) => {
    const padded = ` ${word} `;
    const out: string[] = [];
    for (let i = 1; i < padded.length; i++) {
      out.push(padded[i - 1]! + padded[i]!);
      pairs.add(out[out.length - 1]!);
    }
    const marked = START + word + END;
    for (let i = 1; i < marked.length; i++) {
      bump(after, marked[i - 1]!, marked[i]!);
      bump(before, marked[i]!, marked[i - 1]!);
      if (i >= 2) {
        bump(after, marked.slice(i - 2, i), marked[i]!);
        bump(before, marked.slice(i - 1, i + 1), marked[i - 2]!);
      }
    }
    return out;
  });
  const made: Prepared = {
    known: new Set(lexicon.words),
    moves,
    allPairs: [...pairs],
    naturalPick: makeSampler(lexicon.weights),
    after,
    before,
    containing: new Map(),
  };
  PREPARED.set(lexicon, made);
  return made;
}

export class Generator {
  private readonly lexicon: Lexicon;
  private readonly known: Set<string>;
  private readonly moves: string[][];
  private readonly allPairs: string[];
  private readonly containing: Map<string, number>;
  private readonly rng: Rng;
  private readonly extraRng: Rng;
  private readonly inventRng: Rng;
  private readonly naturalPick: (rng: Rng) => number;

  private config: AimConfig = NATURAL_AIM;
  private pick: (rng: Rng) => number;
  private weights: readonly number[];
  /** 0 when the text is natural, 1 at full tilt. */
  private strength = 0;
  private direction = 0;
  private recent: string[] = [];
  private letterScore = new Map<string, number>();
  private pairScore = new Map<string, number>();
  private wordScore = new Map<string, number>();
  /** Units weak beyond doubt: only these may get made-up words. */
  private sureScore = new Map<string, number>();
  private inventFor: string[] = [];
  private inventPick: ((rng: Rng) => number) | null = null;
  private inventShare = 0;

  private readonly after: Map<string, Map<string, number>>;
  private readonly before: Map<string, Map<string, number>>;

  constructor(seed: number, lexicon: Lexicon = DEFAULT_LEXICON) {
    const ready = prepare(lexicon);
    this.lexicon = lexicon;
    this.known = ready.known;
    this.moves = ready.moves;
    this.allPairs = ready.allPairs;
    this.containing = ready.containing;
    this.after = ready.after;
    this.before = ready.before;
    this.rng = makeRng(seed);
    this.extraRng = makeRng(seed ^ 0x5bd1e995);
    this.inventRng = makeRng(seed ^ 0x27d4eb2f);
    this.naturalPick = ready.naturalPick;
    this.pick = this.naturalPick;
    this.weights = lexicon.weights;
  }

  /**
   * Set where the text is aimed. `calibration` runs from 0 (the model has
   * seen nothing yet) to 1; the tilt is held back until it has enough to go on.
   */
  aim(config: AimConfig, beliefs: ModelSnapshot | null, calibration: number): void {
    this.config = config;
    const slider = Math.max(-1, Math.min(1, config.slider));
    const tilt = FULL_TILT * slider * Math.max(0, Math.min(1, calibration));
    this.letterScore = new Map();
    this.pairScore = new Map();
    this.wordScore = new Map();
    this.sureScore = new Map();
    this.inventFor = [];
    this.inventPick = null;
    this.inventShare = 0;
    this.strength = 0;
    this.direction = Math.sign(tilt);
    this.pick = this.naturalPick;
    this.weights = this.lexicon.weights;
    if (!beliefs || tilt === 0 || !(config.letters || config.pairs || config.words)) return;

    // Score every key-to-key move once.
    const moveScore = new Map<string, number>();
    const letterOf = { letters: true, pairs: false };
    const pairOf = { letters: false, pairs: true };
    const seen: Array<{ pair: string; letterSe: number; pairSe: number }> = [];
    let leastLetterSe = Infinity;
    let leastPairSe = Infinity;
    for (const pair of this.allPairs) {
      const a = pair[0]!;
      const b = pair[1]!;
      let letterSe = 0;
      let pairSe = 0;
      if (config.letters) {
        const value = beliefs.transition(a, b, letterOf, 0);
        letterSe = beliefs.transition(a, b, letterOf, 1) - value;
        const score = soft(value, NOISE_BAR * letterSe);
        // A letter's score is the same whatever came before it; keep the largest seen.
        if (Math.abs(score) > Math.abs(this.letterScore.get(b) ?? 0)) this.letterScore.set(b, score);
        const sure = soft(value, INVENT_DOUBT * letterSe);
        if (sure >= INVENT_BAR) this.sureScore.set(b, sure);
        leastLetterSe = Math.min(leastLetterSe, letterSe);
      }
      if (config.pairs) {
        const value = beliefs.transition(a, b, pairOf, 0);
        pairSe = beliefs.transition(a, b, pairOf, 1) - value;
        const score = soft(value, NOISE_BAR * pairSe) + MISS_COST * soft(beliefs.errorExcess(a, b), MISS_BAR);
        if (score !== 0) this.pairScore.set(pair, score);
        const sure = soft(value, INVENT_DOUBT * pairSe);
        if (sure >= INVENT_BAR) this.sureScore.set(pair, sure);
        leastPairSe = Math.min(leastPairSe, pairSe);
      }
      seen.push({ pair, letterSe, pairSe });
    }
    for (const { pair, letterSe, pairSe } of seen) {
      let score = 0;
      // Whatever the model is less sure of than its best-known move gets a bonus.
      if (config.letters) score += (this.letterScore.get(pair[1]!) ?? 0) + (letterSe - leastLetterSe);
      if (config.pairs) score += (this.pairScore.get(pair) ?? 0) + (pairSe - leastPairSe);
      moveScore.set(pair, score);
    }

    let anyTilt = false;
    const weights = this.lexicon.words.map((word, i) => {
      const moves = this.moves[i]!;
      let score = 0;
      for (const m of moves) score += moveScore.get(m)!;
      score /= moves.length;
      if (config.words) {
        const value = beliefs.word(word, 0);
        const own = soft(value, NOISE_BAR * (beliefs.word(word, 1) - value));
        if (own !== 0) this.wordScore.set(word, own);
        score += own;
      }
      if (Math.abs(score) > 1e-9) anyTilt = true;
      const steps = Math.max(-MAX_STEPS, Math.min(MAX_STEPS, score / STEP));
      return this.lexicon.weights[i]! * Math.exp(tilt * steps);
    });
    for (const [ch, score] of this.letterScore) if (score === 0) this.letterScore.delete(ch);
    if (!anyTilt) return;

    this.strength = Math.abs(tilt) / FULL_TILT;
    this.weights = weights;
    this.pick = makeSampler(weights);
    if (tilt > 0) this.planInvented();
  }

  /** Targets that are weak beyond doubt but live in almost no real word. */
  private planInvented(): void {
    const count = (part: string): number => {
      let n = this.containing.get(part);
      if (n === undefined) {
        n = 0;
        for (const w of this.lexicon.words) if (w.includes(part)) n++;
        this.containing.set(part, n);
      }
      return n;
    };
    const units: string[] = [];
    const scores: number[] = [];
    for (const [unit, score] of this.sureScore) {
      if (unit.includes(' ') || count(unit) >= FEW_REAL_WORDS) continue;
      units.push(unit);
      scores.push(score);
    }
    if (units.length === 0) return;
    const top = [...this.pairScore.values(), ...this.letterScore.values()]
      .filter((v) => v > 0)
      .sort((p, q) => q - p)
      .slice(0, TOP_TARGETS)
      .reduce((p, q) => p + q, 0);
    const mine = scores.reduce((p, q) => p + q, 0);
    this.inventFor = units;
    this.inventPick = makeSampler(scores);
    this.inventShare = MAX_INVENTED_SHARE * this.strength * Math.min(1, mine / Math.max(top, mine));
  }

  /** The next item of text. `previous` is the item before it, so a new sentence can start with a capital. */
  next(previous: string | null): string {
    const c = this.config;
    if (c.numbers && this.extraRng.next() < P_NUMBER) {
      const digits = 1 + this.extraRng.int(4);
      let out = String(1 + this.extraRng.int(9));
      while (out.length < digits) out += String(this.extraRng.int(10));
      return out;
    }

    let word = this.chooseWord();
    this.recent.push(word);
    if (this.recent.length > MAX_GAP_WORDS) this.recent.shift();

    if (c.capitals) {
      const newSentence = previous !== null && /[.?!][")]?$/.test(previous);
      if (newSentence || this.extraRng.next() < P_CAPITAL) word = word[0]!.toUpperCase() + word.slice(1);
    }
    if (c.punctuation && this.extraRng.next() < P_MARK) {
      let x = this.extraRng.next() * MARKS.reduce((p, [, w]) => p + w, 0);
      let mark = MARKS[0]![0];
      for (const [m, w] of MARKS) {
        mark = m;
        if ((x -= w) < 0) break;
      }
      word = mark.length === 2 ? mark[0]! + word + mark[1]! : word + mark;
    }
    return word;
  }

  private chooseWord(): string {
    const gap = Math.max(1, Math.round(MAX_GAP_WORDS * this.strength));
    const blocked = this.recent.slice(-gap);
    if (this.inventPick && this.inventRng.next() < this.inventShare) {
      const word = this.invent(this.inventFor[this.inventPick(this.inventRng)]!);
      if (!blocked.includes(word)) return word;
    }
    for (let tries = 0; tries < 40; tries++) {
      const word = this.lexicon.words[this.pick(this.rng)]!;
      if (!blocked.includes(word)) return word;
    }
    // A few tilted words hold nearly all the odds: fall back to plain text.
    for (;;) {
      const word = this.lexicon.words[this.naturalPick(this.rng)]!;
      if (!blocked.includes(word)) return word;
    }
  }

  /**
   * A made-up word that contains `unit`. It grows outward from the unit one
   * letter at a time, each chosen the way real words continue after the last
   * two letters, until it reaches a natural start and a natural end.
   */
  private invent(unit: string): string {
    const rng = this.inventRng;
    const draw = (row: Map<string, number>): string => {
      let total = 0;
      for (const n of row.values()) total += n;
      let x = rng.next() * total;
      for (const [ch, n] of row) if ((x -= n) < 0) return ch;
      return END;
    };
    const follow = (word: string): Map<string, number> | undefined => this.after.get(word.slice(-2)) ?? this.after.get(word.slice(-1));
    const lead = (word: string): Map<string, number> | undefined => this.before.get(word.slice(0, 2)) ?? this.before.get(word[0]!);

    attempts: for (let attempt = 0; attempt < 40; attempt++) {
      let word = unit;
      for (;;) {
        const row = lead(word);
        if (!row) continue attempts;
        const ch = draw(row);
        if (ch === START) break;
        word = ch + word;
        if (word.length > unit.length + 3) continue attempts;
      }
      for (;;) {
        const row = follow(word);
        if (!row) continue attempts;
        const ch = draw(row);
        if (ch === END) break;
        word += ch;
        if (word.length > 8) continue attempts;
      }
      if (word.length >= 3 && !this.known.has(word)) return word;
    }
    return `${unit}en`.slice(0, 8);
  }

  /** After the upcoming text is thrown away and rewritten, say what the kept text ends with. */
  resync(kept: readonly string[]): void {
    this.recent = kept
      .map(lettersOnly)
      .filter((w) => w.length > 0)
      .slice(-MAX_GAP_WORDS);
  }

  /**
   * What the text now has clearly more of (toward Worst) or less of (toward
   * Easy) than natural text, weakest first.
   */
  targets(limit = 4): AimTarget[] {
    if (this.strength === 0) return [];
    const natural = this.lexicon.weights;
    const aimed = this.weights;
    const sum = (xs: readonly number[]): number => xs.reduce((p, q) => p + q, 0);
    const naturalTotal = sum(natural);
    const aimedTotal = sum(aimed);
    const share = new Map<string, [natural: number, aimed: number]>();
    const add = (key: string, n: number, a: number): void => {
      const row = share.get(key);
      if (row) {
        row[0] += n;
        row[1] += a;
      } else share.set(key, [n, a]);
    };
    let naturalKeys = 0;
    let aimedKeys = 0;
    this.lexicon.words.forEach((word, i) => {
      const n = natural[i]! / naturalTotal;
      const a = aimed[i]! / aimedTotal;
      const moves = this.moves[i]!;
      naturalKeys += n * moves.length;
      aimedKeys += a * moves.length;
      if (this.wordScore.has(word)) add(`word:${word}`, n * moves.length, a * moves.length);
      for (const m of moves) {
        if (this.pairScore.has(m)) add(`pair:${m}`, n, a);
        if (this.letterScore.has(m[1]!)) add(`letter:${m[1]!}`, n, a);
      }
    });

    const out: Array<AimTarget & { score: number }> = [];
    const consider = (kind: AimTarget['kind'], unit: string, score: number): void => {
      if (score <= 0) return;
      const row = share.get(`${kind}:${unit}`);
      let lift = 1;
      if (row && row[0] > 0) lift = Math.min(99, row[1] / aimedKeys / (row[0] / naturalKeys));
      if (this.inventFor.includes(unit)) lift = 99; // made-up words carry it; natural text has almost none
      if (this.direction > 0 ? lift > 1.3 : lift < 0.8) out.push({ unit, kind, lift, score });
    };
    for (const [unit, score] of this.pairScore) consider('pair', unit, score);
    for (const [unit, score] of this.letterScore) consider('letter', unit, score);
    for (const [unit, score] of this.wordScore) consider('word', unit, score);
    return out
      .sort((p, q) => q.score - p.score)
      .slice(0, limit)
      .map(({ unit, kind, lift }) => ({ unit, kind, lift }));
  }
}
