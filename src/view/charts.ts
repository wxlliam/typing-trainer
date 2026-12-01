// Small hand-drawn charts, returned as SVG/HTML text.
//
// House rules: one measure per chart (never two y-scales), one hue per
// chart, thin marks, quiet grid, and every mark carries a `data-tip` so the
// shared tooltip can show its exact value on hover.

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export interface LinePoint {
  y: number;
  tip: string;
}

export interface LineOptions {
  width?: number;
  height?: number;
  /** Formats axis and end labels. */
  format: (y: number) => string;
  /** Fix the top of the scale (accuracy stops at 100). */
  max?: number;
  label: string;
}

/** A line over runs, in order. Points are evenly spaced: the x-axis is "run number", not time. */
export function lineChart(points: readonly LinePoint[], opts: LineOptions): string {
  const W = opts.width ?? 520;
  const H = opts.height ?? 180;
  const pad = { l: 44, r: 54, t: 12, b: 22 };
  const ys = points.map((p) => p.y);
  const dataLo = Math.min(...ys);
  const dataHi = opts.max ?? Math.max(...ys);
  // Round the scale to tidy steps (1, 2, 5, 10...) so axis labels are whole numbers.
  const rough = Math.max(dataHi - dataLo, dataHi * 0.04, 1) / 3;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((v) => v >= rough)!;
  // Always keep at least one step of scale, or a flat line has no height to sit in.
  let hi = opts.max ?? Math.ceil(dataHi / step) * step;
  const lo = Math.max(0, Math.min(Math.floor(dataLo / step) * step, hi - step));
  if (hi <= lo) hi = lo + step;
  const x = (i: number): number => pad.l + (points.length === 1 ? (W - pad.l - pad.r) / 2 : (i / (points.length - 1)) * (W - pad.l - pad.r));
  const y = (v: number): number => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);

  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opts.label)}">`;
  for (let v = lo; v <= hi + step / 1000; v += step) {
    svg += `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/>`;
    svg += `<text class="tick" x="${pad.l - 8}" y="${y(v)}" text-anchor="end" dominant-baseline="central">${esc(opts.format(v))}</text>`;
  }
  svg += `<text class="tick" x="${pad.l}" y="${H - 4}">first run</text>`;
  svg += `<text class="tick" x="${W - pad.r}" y="${H - 4}" text-anchor="end">latest</text>`;
  if (points.length > 1) {
    svg += `<polyline class="line" points="${points.map((p, i) => `${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ')}"/>`;
  }
  const showDots = points.length <= 40;
  points.forEach((p, i) => {
    if (showDots || i === points.length - 1) svg += `<circle class="dot" cx="${x(i).toFixed(1)}" cy="${y(p.y).toFixed(1)}" r="4"/>`;
    // The hover target is much bigger than the dot.
    svg += `<circle class="hit" cx="${x(i).toFixed(1)}" cy="${y(p.y).toFixed(1)}" r="12" data-tip="${esc(p.tip)}"/>`;
  });
  const last = points[points.length - 1]!;
  svg += `<text class="end" x="${x(points.length - 1) + 10}" y="${y(last.y)}" dominant-baseline="central">${esc(opts.format(last.y))}</text>`;
  return `${svg}</svg>`;
}

/** Bars for the gaps between keys. The last bar is "this long or longer". */
export function gapChart(hist: readonly number[], binMs: number, medianMs: number | null): string {
  const SHOW_MS = 600;
  const shown = SHOW_MS / binMs;
  const bars = hist.slice(0, shown);
  while (bars.length < shown) bars.push(0);
  bars.push(hist.slice(shown).reduce((p, q) => p + q, 0));
  const total = bars.reduce((p, q) => p + q, 0) || 1;
  const peak = Math.max(...bars, 1);
  const pitch = 17;
  const pad = { l: 8, t: 12, b: 24 };
  const W = pad.l * 2 + bars.length * pitch;
  const H = 180;
  const base = H - pad.b;

  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="How long the gaps between your key presses are">`;
  svg += `<line class="grid" x1="${pad.l}" x2="${W - pad.l}" y1="${base}" y2="${base}"/>`;
  bars.forEach((count, i) => {
    const h = (count / peak) * (base - pad.t);
    const from = i * binMs;
    const range = i === shown ? `${SHOW_MS} ms or longer` : `${from}–${from + binMs} ms`;
    const tip = `${range}: ${((count / total) * 100).toFixed(1)}% of gaps`;
    if (h > 0.5) svg += `<rect class="bar" x="${pad.l + i * pitch}" y="${base - h}" width="${pitch - 2}" height="${h}" rx="${Math.min(3, h / 2)}"/>`;
    svg += `<rect class="hit" x="${pad.l + i * pitch}" y="${pad.t}" width="${pitch}" height="${base - pad.t}" data-tip="${esc(tip)}"/>`;
  });
  for (let ms = 0; ms <= SHOW_MS; ms += 100) {
    const tx = pad.l + (ms / binMs) * pitch;
    svg += `<text class="tick" x="${tx}" y="${H - 6}" text-anchor="${ms === 0 ? 'start' : 'middle'}">${ms === SHOW_MS ? `${ms}+` : ms}</text>`;
  }
  svg += `<text class="tick" x="${W - pad.l}" y="${pad.t}" text-anchor="end">ms between keys</text>`;
  if (medianMs !== null && medianMs < SHOW_MS) {
    const mx = pad.l + (medianMs / binMs) * pitch;
    svg += `<line class="marker" x1="${mx}" x2="${mx}" y1="${pad.t + 8}" y2="${base}"/>`;
    svg += `<text class="end" x="${mx + 6}" y="${pad.t + 14}">middle ${medianMs.toFixed(0)} ms</text>`;
  }
  return `${svg}</svg>`;
}

export interface GridCell {
  a: string;
  b: string;
  pct: number;
  n: number;
}

/** Letter-pair grid: row is the first letter, column the second. Brighter means slower. */
export function pairGridChart(cells: readonly GridCell[]): string {
  const letters = [...'abcdefghijklmnopqrstuvwxyz', ' '];
  const size = 16;
  const pad = 18;
  const W = pad + letters.length * size;
  const name = (ch: string): string => (ch === ' ' ? '␣' : ch);
  let svg = `<svg class="chart grid-chart" viewBox="0 0 ${W} ${W}" width="${W}" height="${W}" role="img" aria-label="Speed of every letter pair: brighter is slower">`;
  letters.forEach((ch, i) => {
    svg += `<text class="tick" x="${pad + i * size + size / 2}" y="${pad - 6}" text-anchor="middle">${name(ch)}</text>`;
    svg += `<text class="tick" x="${pad - 6}" y="${pad + i * size + size / 2}" text-anchor="end" dominant-baseline="central">${name(ch)}</text>`;
  });
  for (const c of cells) {
    const row = letters.indexOf(c.a);
    const col = letters.indexOf(c.b);
    if (row < 0 || col < 0) continue;
    const v = Math.max(0, Math.min(1, c.pct / 40)); // full brightness at 40% slower
    const sure = c.n / (c.n + 8);
    const tip = `${name(c.a)} then ${name(c.b)}: ${c.pct >= 0 ? `${c.pct.toFixed(0)}% slower` : `${(-c.pct).toFixed(0)}% faster`} than your pace (${c.n} recent presses)`;
    svg += `<rect class="cell" x="${pad + col * size}" y="${pad + row * size}" width="${size - 2}" height="${size - 2}" rx="2" fill="hsl(205 85% ${18 + 52 * v}%)" fill-opacity="${(0.25 + 0.75 * sure).toFixed(2)}" data-tip="${esc(tip)}"/>`;
  }
  return `${svg}</svg>`;
}

export interface BarRow {
  label: string;
  /** Text shown at the end of the bar. */
  value: string;
  /** 0-1 length of the bar. For two-way bars, -1 to 1. */
  size: number;
  /** Shown faded with "(guess)" when the model is not yet sure. */
  guess?: boolean;
  tip: string;
}

/** Horizontal bars. With `twoWay`, bars grow left (faster) or right (slower) from a centre line. */
export function barList(rows: readonly BarRow[], opts: { mono?: boolean; words?: boolean; twoWay?: boolean } = {}): string {
  let html = `<div class="bars${opts.mono ? ' mono' : ''}${opts.words ? ' words' : ''}${opts.twoWay ? ' two-way' : ''}">`;
  for (const r of rows) {
    const size = Math.max(-1, Math.min(1, r.size));
    const bar = opts.twoWay
      ? `<span class="track"><span class="fill ${size < 0 ? 'neg' : 'pos'}" style="width:${(Math.abs(size) * 50).toFixed(1)}%"></span></span>`
      : `<span class="track"><span class="fill pos" style="width:${(Math.max(size, 0.01) * 100).toFixed(1)}%"></span></span>`;
    html += `<div class="bar-row${r.guess ? ' guess' : ''}" data-tip="${esc(r.tip)}"><span class="bar-label">${esc(r.label)}</span>${bar}<span class="bar-value">${esc(r.value)}${r.guess ? ' <span class="note">guess</span>' : ''}</span></div>`;
  }
  return `${html}</div>`;
}
