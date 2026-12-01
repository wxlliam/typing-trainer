// Turns stored runs and the weakness model into the plain lists and numbers
// the stats screen draws. No page code here, so it can all be tested.

import type { TransitionClass } from '../core/input/layout.ts';
import { ERROR_TYPES, type ErrorType } from '../core/model/errors.ts';
import type { WeaknessModel, WeaknessScore } from '../core/model/model.ts';
import type { RunRow } from '../store/db.ts';

/** A run counts toward records and trends when it is fair, finished and at least this long. */
export const COUNTED_MS = 30_000;
/** Keystrokes before the model's opinions are worth showing without a warning. */
export const CALIBRATION_KEYS = 3000;

const counted = (r: RunRow): boolean => r.eligible && !r.aborted && r.metrics.activeMs >= COUNTED_MS;
const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((p, q) => p + q, 0) / xs.length : null);

export interface Overview {
  runs: number;
  activeMs: number;
  keys: number;
  bestWpm: number | null;
  recentWpm: number | null;
  recentAccuracy: number | null;
  recentConsistency: number | null;
  recentRollover: number | null;
}

export function overview(runs: readonly RunRow[]): Overview {
  const good = runs.filter(counted);
  const recent = good.slice(-10).map((r) => r.metrics);
  return {
    runs: runs.length,
    activeMs: runs.reduce((p, r) => p + r.metrics.activeMs, 0),
    keys: runs.reduce((p, r) => p + r.metrics.charKeys, 0),
    bestWpm: good.length ? Math.max(...good.map((r) => r.metrics.wpm)) : null,
    recentWpm: mean(recent.map((m) => m.wpm)),
    recentAccuracy: mean(recent.map((m) => m.accuracy)),
    recentConsistency: mean(recent.flatMap((m) => (m.consistency === null ? [] : [m.consistency]))),
    recentRollover: mean(recent.map((m) => m.rollover)),
  };
}

export interface TrendPoint {
  id: string;
  startedAt: number;
  wpm: number;
  accuracy: number;
}

export function trend(runs: readonly RunRow[]): TrendPoint[] {
  return runs.filter(counted).map((r) => ({ id: r.id, startedAt: r.startedAt, wpm: r.metrics.wpm, accuracy: r.metrics.accuracy }));
}

/** Gap histogram summed over the latest runs. */
export function gapHistogram(runs: readonly RunRow[], latest = 20): number[] {
  const out: number[] = [];
  for (const r of runs.slice(-latest)) r.gapHist.forEach((c, i) => (out[i] = (out[i] ?? 0) + c));
  return out;
}

/** Middle value of a histogram, as the centre of the bin it falls in. */
export function histogramMedian(hist: readonly number[], binMs: number): number | null {
  const total = hist.reduce((p, q) => p + q, 0);
  if (total === 0) return null;
  let seen = 0;
  for (let i = 0; i < hist.length; i++) {
    seen += hist[i]!;
    if (seen >= total / 2) return i * binMs + binMs / 2;
  }
  return null;
}

export function errorTotals(runs: readonly RunRow[]): Array<{ type: ErrorType; count: number }> {
  const totals = new Map<ErrorType, number>();
  for (const r of runs) for (const t of ERROR_TYPES) totals.set(t, (totals.get(t) ?? 0) + (r.errorTypes[t] ?? 0));
  return [...totals.entries()]
    .filter(([, count]) => count > 0)
    .map(([type, count]) => ({ type, count }))
    .sort((p, q) => q.count - p.count);
}

export const ERROR_NAMES: Record<ErrorType, string> = {
  neighbour: 'hit the key next door',
  ahead: 'typed the next letter early',
  again: 'typed the previous letter again',
  skipped: 'pressed space too early',
  extra: 'extra letter before the space',
  case: 'wrong capital',
  other: 'something else',
};

const MOVE_NAMES: Record<TransitionClass, string> = {
  wordStart: 'first letter of a word',
  space: 'space after a word',
  repeat: 'same key twice',
  sfb: 'same finger, next key',
  sfbJump: 'same finger, row jump',
  rollIn: 'roll toward the index',
  rollOut: 'roll toward the pinky',
  handSkip: 'same hand, skip a finger',
  handJump: 'same hand, row jump',
  alt: 'one hand then the other',
  other: 'other keys',
};

export interface SpotRow {
  /** The model's own name for the unit: "th", "k", "sfb". */
  unit: string;
  /** What to show. */
  label: string;
  /** Percent slower than expected (can be negative for moves), or percent missed. */
  pct: number;
  /** True when the model is fairly sure, not just guessing. */
  confident: boolean;
  /** How many recent presses the estimate rests on. */
  n: number;
}

export interface WeakSpots {
  slowPairs: SpotRow[];
  slowLetters: SpotRow[];
  missedPairs: SpotRow[];
  /** Words slower than their letters and pairs explain. */
  slowWords: SpotRow[];
  moves: SpotRow[];
  /** 0-1: how far through the first 3000 keystrokes. */
  calibration: number;
}

const show = (unit: string): string => unit.replace(/ /g, '␣'); // visible space
const slower = (log: number): number => (Math.exp(log) - 1) * 100;

const speedRow = (s: WeaknessScore, label: string): SpotRow => ({
  unit: s.unit,
  label,
  pct: slower(s.speed),
  confident: s.speedLcb > 0,
  n: Math.round(s.nEff),
});

export function weakSpots(model: WeaknessModel, keystrokes: number): WeakSpots {
  return {
    slowPairs: model
      .rankBigrams()
      .filter((s) => s.speed > 0.03 && s.nEff >= 5)
      .slice(0, 8)
      .map((s) => speedRow(s, show(s.unit)))
      .sort((p, q) => q.pct - p.pct),
    slowLetters: model
      .rankLetters()
      .filter((s) => s.speed > 0.03 && s.nEff >= 5)
      .slice(0, 6)
      .map((s) => speedRow(s, s.unit === ' ' ? 'space' : s.unit))
      .sort((p, q) => q.pct - p.pct),
    missedPairs: model
      .rankErrorBigrams()
      .filter((s) => s.errLcb > -0.02 && s.errRate > 0.04)
      .slice(0, 8)
      .map((s) => ({ unit: s.unit, label: show(s.unit), pct: s.errRate * 100, confident: s.errLcb > 0, n: Math.round(s.nEff) }))
      .sort((p, q) => q.pct - p.pct),
    slowWords: model
      .rankWords()
      .filter((s) => s.speed > 0.05 && s.nEff >= 3)
      .slice(0, 6)
      .map((s) => speedRow(s, s.unit))
      .sort((p, q) => q.pct - p.pct),
    moves: model
      .rankClasses()
      .filter((s) => s.unit !== 'other')
      .map((s) => ({ ...speedRow(s, MOVE_NAMES[s.unit as TransitionClass]), confident: Math.abs(s.speed) > s.speed - s.speedLcb })),
    calibration: Math.min(1, keystrokes / CALIBRATION_KEYS),
  };
}

export interface KeyHeat {
  /** 0 (cool) to 1 (hot). */
  v: number;
  tip: string;
}

/** Colour strength for each key: how slow it is, or how often it is missed. */
export function keyHeat(model: WeaknessModel, kind: 'slow' | 'miss'): Map<string, KeyHeat> {
  const out = new Map<string, KeyHeat>();
  for (const s of model.rankLetters()) {
    const name = s.unit === ' ' ? 'space' : s.unit.toUpperCase();
    const sure = s.nEff / (s.nEff + 10); // fade keys we have barely seen
    const pct = slower(s.speed);
    const missPct = s.errRate * 100;
    const v = kind === 'slow' ? Math.max(0, s.speed) / 0.35 : Math.max(0, s.errLcb) / 0.08;
    out.set(s.unit, {
      v: Math.max(0, Math.min(1, v * sure)),
      tip: `${name}: ${pct >= 0 ? `${pct.toFixed(0)}% slower` : `${(-pct).toFixed(0)}% faster`} than your average key, missed ${missPct.toFixed(1)}% of the time`,
    });
  }
  return out;
}

export interface PairCell {
  a: string;
  b: string;
  /** Percent slower than your pace for this pair, all causes together. */
  pct: number;
  n: number;
}

/** Every letter pair the model has seen, for the pair grid. */
export function pairGrid(model: WeaknessModel): PairCell[] {
  return model.rankBigrams().map((s) => ({
    a: s.unit[0]!,
    b: s.unit[1]!,
    pct: slower(model.expectedEffect(s.unit[0]!, s.unit[1]!)),
    n: Math.round(s.nEff),
  }));
}
