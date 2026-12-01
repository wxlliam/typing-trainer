// The stats screen: draws what src/app/analytics.ts worked out.

import type { WeaknessModel } from '../core/model/model.ts';
import { GAP_BIN_MS } from '../core/session/derive.ts';
import type { RunRow } from '../store/db.ts';
import { barList, gapChart, lineChart, pairGridChart, type BarRow } from '../view/charts.ts';
import { KeyboardView } from '../view/keyboard/keyboard.ts';
import {
  CALIBRATION_KEYS,
  ERROR_NAMES,
  errorTotals,
  gapHistogram,
  histogramMedian,
  keyHeat,
  overview,
  pairGrid,
  trend,
  weakSpots,
  type SpotRow,
} from './analytics.ts';

const duration = (ms: number): string => {
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};
const whole = (v: number | null, unit = ''): string => (v === null ? '--' : `${Math.round(v)}${unit}`);
const day = (t: number): string => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

const tile = (value: string, label: string): string => `<div class="tile"><span class="num">${value}</span><span class="lbl">${label}</span></div>`;

function spotBars(rows: SpotRow[], unit: string): BarRow[] {
  const top = Math.max(...rows.map((r) => Math.abs(r.pct)), 1);
  return rows.map((r) => ({
    label: r.label,
    value: Math.abs(r.pct) < 0.5 ? 'about the same' : `${Math.abs(r.pct).toFixed(0)}% ${r.pct < 0 ? 'faster' : unit}`,
    size: r.pct / top,
    guess: !r.confident,
    tip: `${r.label}: about ${Math.abs(r.pct).toFixed(0)}% ${r.pct < 0 && unit === 'slower' ? 'faster' : unit}, from ${r.n} recent presses${r.confident ? '' : ' (not enough yet to be sure)'}`,
  }));
}

export interface StatsHandlers {
  onExport(): void;
  onImport(file: File): void;
  onErase(): void;
}

export class StatsView {
  private keyboard: KeyboardView | null = null;
  private heatKind: 'slow' | 'miss' = 'slow';
  private model: WeaknessModel | null = null;
  private readonly root: HTMLElement;
  private readonly handlers: StatsHandlers;

  constructor(root: HTMLElement, handlers: StatsHandlers) {
    this.root = root;
    this.handlers = handlers;
  }

  render(runs: readonly RunRow[], model: WeaknessModel, note = ''): void {
    this.model = model;
    const o = overview(runs);
    const points = trend(runs);
    const spots = weakSpots(model, o.keys);
    const hist = gapHistogram(runs);
    const errors = errorTotals(runs);
    const errorSum = errors.reduce((p, e) => p + e.count, 0);

    let html = '<div class="stats-inner">';

    html += '<section class="tiles">';
    html += tile(whole(o.bestWpm), 'best wpm');
    html += tile(whole(o.recentWpm), 'recent wpm');
    html += tile(whole(o.recentAccuracy, '%'), 'recent accuracy');
    html += tile(whole(o.recentConsistency, '%'), 'recent consistency');
    html += tile(o.recentRollover === null ? '--' : `${Math.round(o.recentRollover * 100)}%`, 'key overlap');
    html += tile(String(o.runs), 'runs');
    html += tile(duration(o.activeMs), 'typing time');
    html += '</section>';
    html += '<p class="fine">Best and recent figures count finished runs of 30 seconds or more on natural text. Recent means the latest ten.</p>';

    html += '<section class="pair"><div><h2>Speed, run by run</h2>';
    if (points.length === 0) html += '<p class="empty">Finish a run of 30 seconds or more (press Esc to finish) and it appears here.</p>';
    else
      html += lineChart(
        points.map((p) => ({ y: p.wpm, tip: `${day(p.startedAt)}: ${p.wpm.toFixed(0)} wpm` })),
        { format: (v) => v.toFixed(0), label: 'Speed in words per minute for each run' },
      );
    html += '</div><div><h2>Accuracy, run by run</h2>';
    if (points.length === 0) html += '<p class="empty">Nothing yet.</p>';
    else
      html += lineChart(
        points.map((p) => ({ y: p.accuracy, tip: `${day(p.startedAt)}: ${p.accuracy.toFixed(1)}% accurate` })),
        { format: (v) => `${v.toFixed(0)}%`, max: 100, label: 'Accuracy for each run' },
      );
    html += '</div></section>';

    html += '<h2>Weak spots</h2>';
    if (spots.calibration < 1) {
      html += `<p class="fine">Still learning how you type: ${o.keys} of ${CALIBRATION_KEYS} keystrokes. Anything marked "guess" may change.</p>`;
    }
    const nothing = '<p class="empty">Nothing stands out yet.</p>';
    html += '<section class="quad">';
    html += `<div><h3>Slow letter pairs</h3>${spots.slowPairs.length ? barList(spotBars(spots.slowPairs, 'slower'), { mono: true }) : nothing}</div>`;
    html += `<div><h3>Slow letters</h3>${spots.slowLetters.length ? barList(spotBars(spots.slowLetters, 'slower'), { mono: true }) : nothing}</div>`;
    html += `<div><h3>Often-missed pairs</h3>${spots.missedPairs.length ? barList(spotBars(spots.missedPairs, 'missed'), { mono: true }) : nothing}</div>`;
    html += '</section>';
    html += `<section class="quad"><div><h3>Slow words</h3>${spots.slowWords.length ? `${barList(spotBars(spots.slowWords, 'slower'), { words: true })}` : nothing}</div></section>`;
    html += '<p class="fine">A slow word is one that takes longer than its letters and pairs explain. The aim slider on the practice screen can bring any of these back more often.</p>';

    html += '<section class="pair"><div><h2>Kinds of finger move</h2>';
    html += spots.moves.length
      ? `${barList(spotBars(spots.moves, 'slower'), { twoWay: true })}<p class="fine">Left of the line is faster than your overall pace, right is slower.</p>`
      : nothing;
    html += '</div><div><h2>Mistake habits</h2>';
    html += errors.length
      ? barList(
          errors.map((e) => ({
            label: ERROR_NAMES[e.type],
            value: `${Math.round((e.count / errorSum) * 100)}%`,
            size: e.count / errors[0]!.count,
            tip: `${ERROR_NAMES[e.type]}: ${e.count} of ${errorSum} mistakes`,
          })),
        )
      : '<p class="empty">No mistakes logged yet.</p>';
    html += '</div></section>';

    html += '<h2>Keyboard</h2>';
    html +=
      '<div class="seg" role="group" aria-label="What the keyboard colours show">' +
      `<button type="button" data-heat="slow" aria-pressed="${this.heatKind === 'slow'}">slow keys</button>` +
      `<button type="button" data-heat="miss" aria-pressed="${this.heatKind === 'miss'}">missed keys</button></div>`;
    html += '<div id="stats-kbd" class="stats-kbd"></div>';
    html += '<p class="fine">Brighter keys are slower (or missed more). Lines join your slowest letter pairs; thicker is slower.</p>';

    html += '<section class="pair"><div><h2>Every letter pair</h2>';
    html += model.blocks > 0 ? `${pairGridChart(pairGrid(model))}<p class="fine">Row is the first letter, column the second. Brighter is slower; faint squares have little data.</p>` : nothing;
    html += '</div><div><h2>Gaps between keys</h2>';
    html += hist.length ? `${gapChart(hist, GAP_BIN_MS, histogramMedian(hist, GAP_BIN_MS))}<p class="fine">From your latest 20 runs. A tall, narrow hill means an even rhythm.</p>` : nothing;
    html += '</div></section>';

    html += '<h2>Your data</h2>';
    html += `<p class="fine">${o.keys.toLocaleString()} keystrokes in ${o.runs} runs, kept only in this browser. A backup file holds everything.</p>`;
    html +=
      '<div class="actions"><button type="button" id="data-export">Export backup</button>' +
      '<button type="button" id="data-import">Import backup</button>' +
      '<button type="button" id="data-erase" class="danger">Erase everything</button>' +
      '<input id="data-file" type="file" accept="application/json,.json" hidden /></div>';
    html += `<p id="data-note" class="fine" role="status">${note}</p>`;
    html += '</div>';

    this.root.innerHTML = html;
    this.keyboard = new KeyboardView(this.root.querySelector<HTMLElement>('#stats-kbd')!);
    this.paintKeyboard();
    this.wire();
  }

  private paintKeyboard(): void {
    if (!this.keyboard || !this.model) return;
    this.keyboard.setHeat(keyHeat(this.model, this.heatKind), this.heatKind === 'slow' ? 205 : 6);
    // Only clear weak spots between two letters get a line; more would be clutter.
    const pairs = weakSpots(this.model, CALIBRATION_KEYS)
      .slowPairs.filter((p) => p.pct >= 10 && !p.unit.includes(' '))
      .slice(0, 5);
    const top = Math.max(...pairs.map((p) => p.pct), 1);
    this.keyboard.setArcs(
      this.heatKind === 'slow'
        ? pairs.map((p) => ({ a: p.unit[0]!, b: p.unit[1]!, weight: p.pct / top, tip: `${p.label}: about ${p.pct.toFixed(0)}% slower` }))
        : [],
    );
  }

  private wire(): void {
    for (const btn of this.root.querySelectorAll<HTMLButtonElement>('[data-heat]')) {
      btn.addEventListener('click', () => {
        this.heatKind = btn.dataset.heat as 'slow' | 'miss';
        for (const b of this.root.querySelectorAll<HTMLButtonElement>('[data-heat]')) b.setAttribute('aria-pressed', String(b === btn));
        this.paintKeyboard();
      });
    }
    const file = this.root.querySelector<HTMLInputElement>('#data-file')!;
    this.root.querySelector('#data-export')!.addEventListener('click', () => this.handlers.onExport());
    this.root.querySelector('#data-import')!.addEventListener('click', () => file.click());
    file.addEventListener('change', () => {
      const chosen = file.files?.[0];
      if (chosen) this.handlers.onImport(chosen);
    });
    // Erasing takes two clicks, so one stray click cannot destroy anything.
    const erase = this.root.querySelector<HTMLButtonElement>('#data-erase')!;
    let armed = false;
    erase.addEventListener('click', () => {
      if (armed) {
        this.handlers.onErase();
        return;
      }
      armed = true;
      erase.textContent = 'Click again to erase every run';
      setTimeout(() => {
        armed = false;
        erase.textContent = 'Erase everything';
      }, 4000);
    });
  }
}
