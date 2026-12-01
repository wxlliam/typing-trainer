// The on-screen keyboard. Lights a key the instant it is pressed, fades it
// when released, and outlines the key to press next. Keys are found by
// physical position (event.code), so it mirrors your hands whatever the
// layout setting.

import { baseChar, keyPos, needsShift } from '../../core/input/layout.ts';
import { KB_H, KB_W, KEY_GAP, KEY_PITCH } from '../geometry.ts';

type KeyDef = [code: string, label: string, width: number];

const letterKeys = (s: string): KeyDef[] => [...s].map((ch): KeyDef => [`Key${ch.toUpperCase()}`, ch, 1]);

const ROWS: KeyDef[][] = [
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

const escapeXml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export class KeyboardView {
  private readonly keys = new Map<string, SVGGElement>();
  private readonly codeForChar = new Map<string, string>([[' ', 'Space']]);
  private readonly centres = new Map<string, { x: number; y: number }>();
  private readonly svg: SVGSVGElement;
  private arcs: SVGGElement | null = null;
  private hinted: SVGGElement | null = null;
  private hintedShift: SVGGElement | null = null;

  constructor(root: HTMLElement) {
    let svg = `<svg width="${KB_W}" height="${KB_H}" viewBox="0 0 ${KB_W} ${KB_H}" role="img" aria-label="Keyboard showing the keys you press">`;
    ROWS.forEach((row, r) => {
      let x = 0;
      for (const [code, label, width] of row) {
        const w = width * KEY_PITCH - KEY_GAP;
        const h = KEY_PITCH - KEY_GAP;
        const y = r * KEY_PITCH;
        if (code !== '_pad') {
          svg += `<g class="key" data-code="${code}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8"/>`;
          if (label) svg += `<text x="${x + w / 2}" y="${y + h / 2}">${escapeXml(label)}</text>`;
          // Home-row bumps, like a real keyboard.
          if (code === 'KeyF' || code === 'KeyJ')
            svg += `<rect class="bump" x="${x + w / 2 - 5}" y="${y + h - 8}" width="10" height="1.5" rx="1"/>`;
          svg += '</g>';
          if (label) this.codeForChar.set(label, code);
          this.centres.set(code, { x: x + w / 2, y: y + h / 2 });
        }
        x += width * KEY_PITCH;
      }
    });
    root.innerHTML = `${svg}</svg>`;
    this.svg = root.querySelector('svg')!;
    for (const g of root.querySelectorAll<SVGGElement>('.key')) this.keys.set(g.dataset.code!, g);
  }

  /**
   * Colour keys by a 0-1 value per character (a heatmap), or pass null to go
   * back to plain keys. One hue, darker to lighter, so strength reads as
   * brightness. Pressed keys still light up on top.
   */
  setHeat(heat: ReadonlyMap<string, { v: number; tip: string }> | null, hue = 205): void {
    for (const el of this.keys.values()) {
      el.classList.remove('heat');
      el.removeAttribute('data-tip');
    }
    if (!heat) return;
    for (const [ch, { v, tip }] of heat) {
      const el = this.keys.get(this.codeForChar.get(ch) ?? '');
      if (!el) continue;
      el.classList.add('heat');
      el.style.setProperty('--heat', `hsl(${hue} 85% ${26 + 42 * v}% / ${0.1 + 0.8 * v})`);
      el.dataset.tip = tip;
    }
  }

  /** Draw curves between keys for letter pairs (weight 0-1 sets thickness), or clear them with []. */
  setArcs(pairs: ReadonlyArray<{ a: string; b: string; weight: number; tip: string }>): void {
    this.arcs?.remove();
    this.arcs = null;
    if (pairs.length === 0) return;
    const NS = 'http://www.w3.org/2000/svg';
    const group = document.createElementNS(NS, 'g');
    group.setAttribute('class', 'arcs');
    for (const { a, b, weight, tip } of pairs) {
      const pa = this.centres.get(this.codeForChar.get(a) ?? '');
      const pb = this.centres.get(this.codeForChar.get(b) ?? '');
      if (!pa || !pb) continue;
      const path = document.createElementNS(NS, 'path');
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) {
        // Same key twice: a small loop above the key.
        path.setAttribute('d', `M ${pa.x - 8} ${pa.y - 10} a 9 9 0 1 1 16 0`);
      } else {
        // Bend the line sideways so "th" and "ht" do not sit on top of each other.
        const bend = Math.max(14, dist * 0.22);
        const cx = (pa.x + pb.x) / 2 - (dy / dist) * bend;
        const cy = (pa.y + pb.y) / 2 + (dx / dist) * bend;
        path.setAttribute('d', `M ${pa.x} ${pa.y} Q ${cx} ${cy} ${pb.x} ${pb.y}`);
      }
      path.setAttribute('class', 'arc');
      path.setAttribute('stroke-width', String(1.5 + 3.5 * weight));
      path.setAttribute('stroke-opacity', String(0.4 + 0.5 * weight));
      path.dataset.tip = tip;
      group.appendChild(path);
    }
    this.svg.appendChild(group);
    this.arcs = group;
  }

  /** Centre of a key in the keyboard's own coordinates (before it is scaled and placed). */
  centreOf(code: string): { x: number; y: number } | undefined {
    return this.centres.get(code);
  }

  press(code: string, miss = false): void {
    const el = this.keys.get(code);
    if (!el) return;
    el.classList.toggle('miss', miss);
    el.classList.add('down');
  }

  release(code: string): void {
    this.keys.get(code)?.classList.remove('down');
  }

  releaseAll(): void {
    for (const el of this.keys.values()) el.classList.remove('down');
  }

  /** Outline the key that types `ch`, or clear the outline with null. */
  hint(ch: string | null): void {
    const code = ch === null ? undefined : (this.codeForChar.get(ch) ?? this.codeForChar.get(baseChar(ch)));
    const el = code ? (this.keys.get(code) ?? null) : null;
    // A capital or a symbol also needs Shift, held with the other hand.
    const shift = ch !== null && el && needsShift(ch) ? (this.keys.get(keyPos(ch)?.hand === 'L' ? 'ShiftRight' : 'ShiftLeft') ?? null) : null;
    if (el !== this.hinted) {
      this.hinted?.classList.remove('next');
      el?.classList.add('next');
      this.hinted = el;
    }
    if (shift !== this.hintedShift) {
      this.hintedShift?.classList.remove('next');
      shift?.classList.add('next');
      this.hintedShift = shift;
    }
  }
}
