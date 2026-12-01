// THROWAWAY feel spike. Answers one question: do crisp page text, a particle
// field underneath, an arithmetic caret and a lit keyboard feel smooth
// together? Nothing here is meant to survive into the real app.

import { Application, Graphics, Particle, ParticleContainer, Texture } from 'pixi.js';
import { WORD_WEIGHTS, WORDS } from '../../src/core/gen/words.ts';
import { makeRng, makeSampler } from '../../src/core/rng.ts';

const $ = <T extends Element>(id: string): T => document.getElementById(id) as unknown as T;

// ---------- geometry (all arithmetic, no measuring while typing) ----------

const FS = 28;
const LINE = 48;
const U = 46; // one key pitch
const KEY_GAP = 5;
const KB_W = 15 * U - KEY_GAP;
const KB_H = 5 * U - KEY_GAP;

let chW = 17;
let cols = 50;
let bandX = 0;
let bandY = 0;
let bandW = 0;
let kbX = 0;
let kbY = 0;
let kbScale = 1;
let W = innerWidth;
let H = innerHeight;

const bandEl = $<HTMLElement>('band');
const rowsEl = $<HTMLElement>('rows');
const caretEl = $<HTMLElement>('caret');
const ghostEl = $<HTMLElement>('ghost');
const hintEl = $<HTMLElement>('hint');
const kbdEl = $<HTMLElement>('kbd');

function measureChar(): void {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `${FS}px ${getComputedStyle(document.body).fontFamily}`;
  chW = Math.round((ctx.measureText('M'.repeat(40)).width / 40) * 100) / 100;
  document.documentElement.style.setProperty('--chw', `${chW}px`);
}

function layout(): void {
  W = innerWidth;
  H = innerHeight;
  cols = Math.max(24, Math.min(58, Math.floor((W - 120) / chW)));
  bandW = cols * chW;
  kbScale = Math.min(1, (W - 48) / KB_W, (H * 0.36) / KB_H);
  kbX = Math.round((W - KB_W * kbScale) / 2);
  kbY = Math.round(H - KB_H * kbScale - 44);
  bandX = Math.round((W - bandW) / 2);
  // Centre the band in the space between the top bar and the keyboard.
  bandY = Math.round(84 + (kbY - 84 - 3 * LINE) / 2 - 10);
  bandEl.style.transform = `translate(${bandX}px, ${bandY}px)`;
  bandEl.style.width = `${bandW}px`;
  kbdEl.style.transform = `translate(${kbX}px, ${kbY}px) scale(${kbScale})`;
  hintEl.style.top = `${bandY + 3 * LINE + 18}px`;
}

// ---------- keyboard ----------

type KeyDef = [code: string, label: string, width: number];
const letterKeys = (s: string): KeyDef[] => [...s].map((ch): KeyDef => [`Key${ch.toUpperCase()}`, ch, 1]);
const KB_ROWS: KeyDef[][] = [
  [
    ['Backquote', '`', 1],
    ...[...'1234567890'].map((d): KeyDef => [`Digit${d}`, d, 1]),
    ['Minus', '-', 1],
    ['Equal', '=', 1],
    ['Backspace', '', 2],
  ],
  [['Tab', '', 1.5], ...letterKeys('qwertyuiop'), ['BracketLeft', '[', 1], ['BracketRight', ']', 1], ['Backslash', '\\', 1.5]],
  [['CapsLock', '', 1.8], ...letterKeys('asdfghjkl'), ['Semicolon', ';', 1], ['Quote', "'", 1], ['Enter', '', 2.2]],
  [['ShiftLeft', '', 2.4], ...letterKeys('zxcvbnm'), ['Comma', ',', 1], ['Period', '.', 1], ['Slash', '/', 1], ['ShiftRight', '', 2.6]],
  [['_pad', '', 4.25], ['Space', '', 6.5]],
];

const keyEls = new Map<string, SVGGElement>();
const keyCentre = new Map<string, { x: number; y: number }>();

function buildKeyboard(): void {
  let svg = `<svg width="${KB_W}" height="${KB_H}" viewBox="0 0 ${KB_W} ${KB_H}" role="img" aria-label="Keyboard">`;
  KB_ROWS.forEach((row, r) => {
    let x = 0;
    for (const [code, label, width] of row) {
      const w = width * U - KEY_GAP;
      const h = U - KEY_GAP;
      if (code !== '_pad') {
        const safe = label === '\\' ? '\\' : label.replace('&', '&amp;').replace('<', '&lt;');
        svg += `<g class="key" data-code="${code}"><rect x="${x}" y="${r * U}" width="${w}" height="${h}" rx="8"/>`;
        if (label) svg += `<text x="${x + w / 2}" y="${r * U + h / 2}">${safe}</text>`;
        // Home-row bumps, like a real keyboard.
        if (code === 'KeyF' || code === 'KeyJ')
          svg += `<rect class="bump" x="${x + w / 2 - 5}" y="${r * U + h - 8}" width="10" height="1.5" rx="1"/>`;
        svg += '</g>';
        keyCentre.set(code, { x: x + w / 2, y: r * U + h / 2 });
      }
      x += width * U;
    }
  });
  kbdEl.innerHTML = `${svg}</svg>`;
  for (const g of kbdEl.querySelectorAll<SVGGElement>('.key')) keyEls.set(g.dataset.code!, g);
}

const codeFor = (ch: string): string => (ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}`);

// ---------- text ----------

const textRng = makeRng((Date.now() ^ 0x5f3759df) >>> 0);
const pickWord = makeSampler(WORD_WEIGHTS);
let lines: string[] = [];
let marks: Uint8Array[] = []; // 0 untyped, 1 correct, 2 wrong
let carry: string | null = null;

function ensureLine(index: number): void {
  while (lines.length <= index) {
    let line = '';
    for (;;) {
      const word = carry ?? WORDS[pickWord(textRng)]!;
      carry = null;
      if (line.length + word.length + 1 > cols) {
        carry = word;
        break;
      }
      line += `${word} `;
    }
    lines.push(line);
    marks.push(new Uint8Array(line.length));
  }
}

let li = 0; // current line
let col = 0; // caret column in the current line
let spans: HTMLCollectionOf<Element> | null = null;

const CLASS = ['c', 'c ok', 'c bad'];

function renderRows(animate: boolean): void {
  ensureLine(li + 1);
  let html = '';
  for (let r = 0; r < 3; r++) {
    const index = li - 1 + r;
    html += `<div class="row" data-r="${r}">`;
    const line = lines[index];
    if (line) {
      const m = marks[index]!;
      for (let i = 0; i < line.length; i++) html += `<span class="${CLASS[m[i]!]}">${line[i]}</span>`;
    }
    html += '</div>';
  }
  rowsEl.innerHTML = html;
  spans = rowsEl.children[1]!.children;
  if (animate && intensity > 0) {
    rowsEl.animate([{ transform: `translateY(${LINE}px)` }, { transform: 'none' }], {
      duration: 180,
      easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
    });
  }
}

// ---------- run state ----------

let intensity = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.8;
let soundOn = true;
let started = false;
let typed = 0;
let correct = 0;
let streakInWord = 0;
let wordClean = true;
let lastKeyT = 0;
let globalIdx = 0; // characters advanced this run
let ghostIdx = 0;
const hitTimes: number[] = []; // timestamps of correct keys, for rolling speed
const gaps: number[] = []; // recent gaps between keys, for rhythm
let nextKeyEl: SVGGElement | null = null;

// Things the stage reads every frame.
let energy = 0; // rises with typing speed
let shock = 0; // jumps on an error
let pulse = 0; // jumps when a word is finished cleanly
let caretX = 0;
let caretTX = 0;
let hue = 205;
let wpmNow = 0;
let evenness = 1;

const pendingSparks: Array<{ code: string; miss: boolean }> = [];

function setNextKey(): void {
  nextKeyEl?.classList.remove('next');
  const ch = lines[li]?.[col];
  nextKeyEl = ch ? (keyEls.get(codeFor(ch)) ?? null) : null;
  nextKeyEl?.classList.add('next');
}

function restart(): void {
  const t0 = performance.now();
  lines = [];
  marks = [];
  carry = null;
  li = 0;
  col = 0;
  typed = 0;
  correct = 0;
  streakInWord = 0;
  wordClean = true;
  globalIdx = 0;
  ghostIdx = 0;
  hitTimes.length = 0;
  gaps.length = 0;
  started = false;
  energy = 0;
  shock = 0;
  caretX = caretTX = 0;
  renderRows(false);
  setNextKey();
  hintEl.style.opacity = '1';
  restartMs = performance.now() - t0;
}

// ---------- sound (tiny synth; key sounds fire straight from the key handler) ----------

let ac: AudioContext | null = null;
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];

function blip(kind: 'ok' | 'miss' | 'space', step: number): void {
  if (!soundOn) return;
  ac ??= new AudioContext({ latencyHint: 'interactive' });
  const t = ac.currentTime;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  let freq = 294 * 2 ** (SCALE[step % SCALE.length]! / 12);
  let peak = 0.05;
  let length = 0.09;
  osc.type = 'triangle';
  if (kind === 'miss') {
    freq = 98;
    peak = 0.11;
    length = 0.2;
    osc.type = 'sine';
  } else if (kind === 'space') {
    freq = 147;
    peak = 0.04;
    length = 0.07;
  }
  osc.frequency.setValueAtTime(freq, t);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(ac.destination);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

// ---------- typing ----------

const keyCost: number[] = [];
let restartMs = 0;

function onKeyDown(e: KeyboardEvent): void {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t0 = performance.now();
  const keyEl = keyEls.get(e.code);

  if (e.key === 'Tab') {
    e.preventDefault();
    keyEl?.classList.add('down');
    restart();
    return;
  }
  if (e.repeat) {
    e.preventDefault();
    return;
  }
  if (e.key === 'Backspace') {
    e.preventDefault();
    keyEl?.classList.add('down');
    const line = lines[li]!;
    if (col > 0 && line[col - 1] !== ' ') {
      col--;
      globalIdx--;
      marks[li]![col] = 0;
      spans![col]!.className = 'c';
      caretTX = col * chW;
      setNextKey();
    }
    return;
  }
  if (e.key.length !== 1) {
    keyEl?.classList.add('down');
    return;
  }
  e.preventDefault(); // stops Space scrolling and ' / opening quick-find

  const line = lines[li]!;
  const expected = line[col]!;
  const ok = e.key === expected;
  const t = e.timeStamp;

  if (!started) {
    started = true;
    hintEl.style.opacity = '0';
  } else {
    const gap = t - lastKeyT;
    if (gap < 2000) {
      gaps.push(gap);
      if (gaps.length > 16) gaps.shift();
    }
  }
  lastKeyT = t;

  typed++;
  marks[li]![col] = ok ? 1 : 2;
  spans![col]!.className = ok ? 'c ok' : 'c bad';
  keyEl?.classList.toggle('miss', !ok);
  keyEl?.classList.add('down');
  pendingSparks.push({ code: e.code, miss: !ok });

  if (ok) {
    correct++;
    hitTimes.push(t);
    energy = Math.min(1, energy + 0.075);
    if (expected === ' ') {
      blip('space', 0);
      if (wordClean) pulse = 1;
      streakInWord = 0;
      wordClean = true;
    } else {
      blip('ok', streakInWord++);
    }
  } else {
    shock = 1;
    wordClean = false;
    blip('miss', 0);
    if (expected === ' ') {
      streakInWord = 0;
      wordClean = true;
    }
  }

  col++;
  globalIdx++;
  if (col >= line.length) {
    li++;
    col = 0;
    renderRows(true);
    caretX = 0; // snap: a caret sweeping back across the text would distract
  }
  caretTX = col * chW;
  setNextKey();

  keyCost.push(performance.now() - t0);
  if (keyCost.length > 200) keyCost.shift();
}

function onKeyUp(e: KeyboardEvent): void {
  keyEls.get(e.code)?.classList.remove('down');
}

// ---------- stage (particles and light) ----------

const FIELD_N = 1600;
const SPARK_N = 360;

function hsl(h: number, s: number, l: number): number {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}

/** Colour temperature of the stage: blue when slow, through violet and red, to gold when fast. */
const hueFor = (wpm: number): number => 205 + Math.max(0, Math.min(1, (wpm - 20) / 100)) * 200;

function glowTexture(): Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return Texture.from(canvas);
}

const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** 0 inside the reading band, rising to 1 well away from it. Keeps effects off the words. */
function bandFade(y: number): number {
  const d = Math.max(bandY - 22 - y, y - (bandY + 3 * LINE + 22));
  return d <= 0 ? 0 : smooth(0, 120, d);
}

interface Perf {
  fps: number;
  frameP95: number;
  frameMax: number;
  workAvg: number;
  keyAvg: number;
  keyMax: number;
  restartMs: number;
  frames: number;
}

async function main(): Promise<void> {
  measureChar();
  buildKeyboard();
  layout();
  restart();

  const app = new Application();
  await app.init({
    resizeTo: window,
    backgroundAlpha: 0,
    antialias: false,
    resolution: Math.min(devicePixelRatio, 2),
    autoDensity: true,
    preference: 'webgl',
    autoStart: false,
    powerPreference: 'high-performance',
  });
  $<HTMLElement>('stage').appendChild(app.canvas);

  const tex = glowTexture();

  const field = new ParticleContainer({
    dynamicProperties: { position: true, color: true, vertex: false, rotation: false, uvs: false },
  });
  field.blendMode = 'add';
  const fx = new Float32Array(FIELD_N);
  const fy = new Float32Array(FIELD_N);
  const fDepth = new Float32Array(FIELD_N);
  const fPhase = new Float32Array(FIELD_N);
  const fParts: Particle[] = [];
  for (let i = 0; i < FIELD_N; i++) {
    fx[i] = Math.random() * W;
    fy[i] = Math.random() * H;
    fDepth[i] = 0.35 + Math.random() * 0.65;
    fPhase[i] = Math.random() * Math.PI * 2;
    const scale = 0.07 + fDepth[i]! * fDepth[i]! * 0.3;
    const p = new Particle({ texture: tex, x: fx[i]!, y: fy[i]!, anchorX: 0.5, anchorY: 0.5, scaleX: scale, scaleY: scale, alpha: 0 });
    fParts.push(p);
    field.addParticle(p);
  }

  const sparks = new ParticleContainer({
    dynamicProperties: { position: true, color: true, vertex: true, rotation: false, uvs: false },
  });
  sparks.blendMode = 'add';
  const sx = new Float32Array(SPARK_N);
  const sy = new Float32Array(SPARK_N);
  const svx = new Float32Array(SPARK_N);
  const svy = new Float32Array(SPARK_N);
  const sLife = new Float32Array(SPARK_N);
  const sMax = new Float32Array(SPARK_N);
  const sParts: Particle[] = [];
  let sNext = 0;
  for (let i = 0; i < SPARK_N; i++) {
    const p = new Particle({ texture: tex, x: -99, y: -99, anchorX: 0.5, anchorY: 0.5, scaleX: 0.2, scaleY: 0.2, alpha: 0 });
    sParts.push(p);
    sparks.addParticle(p);
  }

  const lines2 = new Graphics();
  lines2.blendMode = 'add';
  app.stage.addChild(field, sparks, lines2);

  function emitSparks(code: string, miss: boolean): void {
    const c = keyCentre.get(code);
    if (!c) return;
    const count = Math.round((miss ? 14 : 7) * intensity);
    const x0 = kbX + c.x * kbScale;
    const y0 = kbY + c.y * kbScale;
    const tint = miss ? 0xff6b5e : hsl(hue % 360, 0.92, 0.7);
    for (let n = 0; n < count; n++) {
      const i = sNext;
      sNext = (sNext + 1) % SPARK_N;
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * (miss ? 2.6 : 1.1);
      const speed = (miss ? 120 : 170) + Math.random() * 200;
      sx[i] = x0 + (Math.random() - 0.5) * 16;
      sy[i] = y0;
      svx[i] = Math.cos(angle) * speed;
      svy[i] = Math.sin(angle) * speed;
      sMax[i] = sLife[i] = 0.45 + Math.random() * 0.5;
      sParts[i]!.tint = tint;
    }
  }

  // ---- frame loop: one loop drives caret, clone, particles and readouts ----
  const frameTimes = new Float32Array(600);
  const workTimes = new Float32Array(600);
  let frameCount = 0;
  let last = performance.now();
  let time = 0;
  let energyS = 0;
  let tintHue = -999;
  let hudAt = 0;
  let cssHue = -999;
  let ghostX = 0;

  function perf(): Perf {
    const n = Math.min(frameCount, frameTimes.length);
    const sorted = Array.from(frameTimes.subarray(0, n)).sort((p, q) => p - q);
    const avg = sorted.reduce((p, q) => p + q, 0) / Math.max(n, 1);
    const work = Array.from(workTimes.subarray(0, n));
    return {
      fps: avg > 0 ? 1000 / avg : 0,
      frameP95: sorted[Math.floor(n * 0.95)] ?? 0,
      frameMax: sorted[n - 1] ?? 0,
      workAvg: work.reduce((p, q) => p + q, 0) / Math.max(n, 1),
      keyAvg: keyCost.reduce((p, q) => p + q, 0) / Math.max(keyCost.length, 1),
      keyMax: keyCost.reduce((p, q) => Math.max(p, q), 0),
      restartMs,
      frames: frameCount,
    };
  }
  (window as unknown as { __feel: unknown }).__feel = {
    perf,
    state: () => ({ li, col, typed, correct, wpmNow, evenness, energy, hue, cols, chW, bandX, bandY }),
    resetPerf: () => {
      frameCount = 0;
      keyCost.length = 0;
    },
  };

  function frame(now: number): void {
    const dtMs = now - last;
    last = now;
    const w0 = performance.now();
    const dt = Math.min(dtMs / 1000, 0.05);
    time += dt;

    // -- signals --
    energy *= Math.exp(-dt / 1.4);
    shock *= Math.exp(-dt / 0.45);
    pulse *= Math.exp(-dt / 0.35);
    energyS += (energy - energyS) * (1 - Math.exp(-dt / 0.25));

    const tNow = performance.now();
    while (hitTimes.length && tNow - hitTimes[0]! > 10000) hitTimes.shift();
    const windowS = hitTimes.length > 1 ? Math.max((tNow - hitTimes[0]!) / 1000, 2) : 10;
    wpmNow = (hitTimes.length / 5) * (60 / windowS);
    if (gaps.length >= 6) {
      const mean = gaps.reduce((p, q) => p + q, 0) / gaps.length;
      const sd = Math.sqrt(gaps.reduce((p, q) => p + (q - mean) ** 2, 0) / gaps.length);
      evenness = Math.max(0, 1 - sd / mean);
    }
    hue += (hueFor(wpmNow) - hue) * (1 - Math.exp(-dt / 1.2));

    // -- caret and clone --
    caretX += (caretTX - caretX) * (1 - Math.exp(-dt / 0.035));
    caretEl.style.transform = `translate3d(${caretX}px, ${LINE + (LINE - FS * 1.25) / 2}px, 0)`;

    const idle = tNow - lastKeyT > 1500;
    const pace = (wpmNow * 5) / 60; // characters per second
    if (started && !idle && hitTimes.length > 12) ghostIdx += pace * dt;
    ghostIdx = Math.max(globalIdx - 30, Math.min(globalIdx + 30, ghostIdx));
    const ghostCol = col + (ghostIdx - globalIdx);
    const lineLen = lines[li]?.length ?? 0;
    const ghostVisible = started && hitTimes.length > 12 && ghostCol >= 0 && ghostCol <= lineLen;
    ghostX += (ghostCol * chW - ghostX) * (1 - Math.exp(-dt / 0.08));
    ghostEl.style.opacity = ghostVisible ? '1' : '0';
    ghostEl.style.transform = `translate3d(${ghostX}px, ${LINE + (LINE - FS * 1.25) / 2}px, 0)`;

    // -- field --
    const active = Math.floor(FIELD_N * intensity);
    const speed = 14 + 190 * energyS;
    const turb = (1 - evenness) * 0.9 + shock * 2.4;
    const glow = (0.22 + 0.78 * energyS) * Math.min(1, intensity * 1.4);
    const retint = Math.abs(hue - tintHue) > 1.5;
    if (retint) tintHue = hue;
    for (let i = 0; i < FIELD_N; i++) {
      const p = fParts[i]!;
      if (i >= active) {
        if (p.alpha !== 0) p.alpha = 0;
        continue;
      }
      let x = fx[i]!;
      let y = fy[i]!;
      const s = 0.0017;
      const angle =
        (Math.sin(x * s * 1.3 + time * 0.11) + Math.sin(y * s * 1.7 - time * 0.07) + Math.sin((x + y) * s * 0.9 + time * 0.05)) * 0.55 +
        Math.sin(time * 7 + fPhase[i]!) * turb;
      const v = speed * fDepth[i]!;
      x += Math.cos(angle) * v * dt;
      y += Math.sin(angle) * v * dt * 0.7;
      if (x > W + 20) x = -20;
      else if (x < -20) x = W + 20;
      if (y > H + 20) y = -20;
      else if (y < -20) y = H + 20;
      fx[i] = x;
      fy[i] = y;
      p.x = x;
      p.y = y;
      const twinkle = 0.7 + 0.3 * Math.sin(time * 1.3 + fPhase[i]! * 3);
      p.alpha = glow * fDepth[i]! * bandFade(y) * twinkle * 0.55;
      if (retint) p.tint = hsl((hue + (fPhase[i]! - Math.PI) * 9 + 360) % 360, 0.85, 0.62);
    }

    // -- sparks rising from pressed keys --
    while (pendingSparks.length) {
      const sp = pendingSparks.pop()!;
      if (intensity > 0) emitSparks(sp.code, sp.miss);
    }
    for (let i = 0; i < SPARK_N; i++) {
      if (sLife[i]! <= 0) continue;
      sLife[i] = sLife[i]! - dt;
      const p = sParts[i]!;
      if (sLife[i]! <= 0) {
        p.alpha = 0;
        continue;
      }
      svy[i] = svy[i]! * (1 - 1.6 * dt);
      svx[i] = svx[i]! * (1 - 1.6 * dt);
      sx[i] = sx[i]! + svx[i]! * dt;
      sy[i] = sy[i]! + svy[i]! * dt;
      const k = sLife[i]! / sMax[i]!;
      p.x = sx[i]!;
      p.y = sy[i]!;
      p.alpha = k * bandFade(sy[i]!) * 0.9;
      p.scaleX = p.scaleY = 0.1 + 0.22 * k;
    }

    // -- light lines: band edges, caret streak, tether to the clone --
    lines2.clear();
    if (intensity > 0) {
      const colour = hsl(hue % 360, 0.92, 0.7);
      const edge = (0.05 + 0.3 * energyS + 0.5 * pulse) * intensity;
      const x0 = bandX - 36;
      const x1 = bandX + bandW + 36;
      lines2.moveTo(x0, bandY - 14).lineTo(x1, bandY - 14).stroke({ width: 1, color: colour, alpha: edge });
      lines2.moveTo(x0, bandY + 3 * LINE + 14).lineTo(x1, bandY + 3 * LINE + 14).stroke({ width: 1, color: colour, alpha: edge });

      // Streak under the words just typed: sits below the letters, never on them.
      const cy = bandY + 2 * LINE - 3;
      const cx = bandX + caretX;
      const len = (30 + 240 * energyS) * intensity;
      const SEG = 10;
      for (let k = 0; k < SEG; k++) {
        const a = cx - (len * k) / SEG;
        const b = cx - (len * (k + 1)) / SEG;
        if (a <= bandX) break;
        lines2
          .moveTo(a, cy)
          .lineTo(Math.max(b, bandX), cy)
          .stroke({ width: 2.5, color: shock > 0.3 ? 0xff6b5e : colour, alpha: (1 - k / SEG) ** 2 * (0.25 + 0.75 * energyS) });
      }
      if (ghostVisible) {
        const gx = bandX + ghostX;
        const ty = bandY + LINE + 3;
        lines2.moveTo(cx, ty).lineTo(gx, ty).stroke({ width: 1, color: gx > cx ? 0xaab2cc : colour, alpha: 0.4 });
      }
    }

    app.render();

    // -- readouts, a few times a second --
    if (now - hudAt > 220) {
      hudAt = now;
      $('wpm').textContent = String(Math.round(wpmNow));
      $('acc').textContent = String(typed ? Math.round((correct / typed) * 100) : 100);
      $('even').textContent = gaps.length >= 6 ? String(Math.round(evenness * 100)) : '--';
      const lead = globalIdx - ghostIdx;
      $('gap').textContent = hitTimes.length > 12 ? `${lead >= 0 ? '+' : ''}${lead.toFixed(0)}` : '--';
      if (Math.abs(hue - cssHue) > 2) {
        cssHue = hue;
        document.documentElement.style.setProperty('--hue', String(Math.round(hue % 360)));
      }
      const p = perf();
      $('perf').textContent =
        `${p.fps.toFixed(0)} fps   frame p95 ${p.frameP95.toFixed(1)} ms   worst ${p.frameMax.toFixed(1)} ms\n` +
        `work per frame ${p.workAvg.toFixed(2)} ms   key handler ${p.keyAvg.toFixed(2)} ms (worst ${p.keyMax.toFixed(2)})   restart ${p.restartMs.toFixed(1)} ms`;
    }

    frameTimes[frameCount % frameTimes.length] = dtMs;
    workTimes[frameCount % workTimes.length] = performance.now() - w0;
    frameCount++;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---- wiring ----
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);
  addEventListener('blur', () => {
    for (const el of keyEls.values()) el.classList.remove('down');
  });
  addEventListener('resize', () => {
    layout();
    restart();
  });

  const slider = $<HTMLInputElement>('intensity');
  slider.value = String(intensity);
  slider.addEventListener('input', () => {
    intensity = Number(slider.value);
  });
  slider.addEventListener('change', () => slider.blur());
  const soundBtn = $<HTMLButtonElement>('sound');
  soundBtn.addEventListener('click', () => {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? 'sound on' : 'sound off';
    soundBtn.setAttribute('aria-pressed', String(soundOn));
    soundBtn.blur();
  });
}

void main();
