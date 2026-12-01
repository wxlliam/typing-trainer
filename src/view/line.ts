// The three lines of text and the caret.
//
// Every character sits in a cell of the same width, so the caret position is
// just column x cell width. Nothing is measured while you type. The current
// line is always the middle row, so your eyes stay in one place.

import type { CoreEvent, Session } from '../core/session/reducer.ts';
import { layoutLine, type Geometry, type LineLayout } from './geometry.ts';

/** Words to keep ready beyond the last line laid out. */
const WORDS_AHEAD = 60;
/** Natural width of the trail element; it is squeezed to the length wanted. */
const TRAIL_W = 280;

/** Thin marks that live in the gaps between the lines of text, never on the letters. */
export interface LineMarks {
  /** A streak under the words just typed. */
  trail: HTMLElement;
  /** A second caret that runs at one of your own paces. */
  clone: HTMLElement;
  /** A hairline joining you to the clone: its length is the gap. */
  tether: HTMLElement;
}

export interface LineFx {
  /** 0-1 each; see src/core/stage/signals.ts. */
  energy: number;
  shock: number;
  /** 0 hides the trail. */
  intensity: number;
  /** How many characters the clone is ahead of you (negative: behind). null hides it. */
  cloneLead: number | null;
}

const NO_FX: LineFx = { energy: 0, shock: 0, intensity: 0, cloneLead: null };

export class LineView {
  private lines: LineLayout[] = [];
  /** Index into `lines` of the line being typed. */
  private cur = 0;
  /** Words where a letter was typed in place of the space. */
  private readonly extraKey = new Set<number>();
  private caretX = 0;
  private caretTarget = 0;
  private caretShown = -1;
  private session: Session;
  private geo: Geometry;
  private readonly rowsEl: HTMLElement;
  private readonly caretEl: HTMLElement;
  private readonly marks: LineMarks | null;
  private cloneX = 0;
  private cloneSnap = true;
  /** What was last written to each mark, so nothing is touched when nothing changed. */
  private readonly drawn = { trail: '', trailOpacity: '', clone: '', cloneOpacity: '', tether: '', tetherOpacity: '' };

  constructor(rowsEl: HTMLElement, caretEl: HTMLElement, session: Session, geo: Geometry, marks: LineMarks | null = null) {
    this.rowsEl = rowsEl;
    this.caretEl = caretEl;
    this.marks = marks;
    this.session = session;
    this.geo = geo;
    this.reset(session);
  }

  /** Start showing a new run. */
  reset(session: Session): void {
    this.session = session;
    this.extraKey.clear();
    this.relayout();
  }

  /** The window changed size: wrap the text again and keep your place. */
  setGeometry(geo: Geometry): void {
    this.geo = geo;
    this.relayout();
  }

  /**
   * The text was re-aimed: throw away the waiting words so they are written
   * again. With `lock`, only the word being typed and the ones after it
   * (`lock` in all) survive, and the rest of the screen is redrawn. Without,
   * everything on screen survives and nothing visibly changes.
   * `afterCut` runs once the old words are gone and before new ones are asked for.
   */
  rewrite(lock: number | undefined, afterCut: () => void): void {
    const s = this.session;
    if (lock === undefined) {
      const last = this.line(this.cur + 1);
      s.truncate(last.start + last.count - s.wordIndex);
      this.lines.length = this.cur + 2;
      afterCut();
      return;
    }
    s.truncate(lock);
    this.lines.length = this.cur; // lines before this one are already typed
    afterCut();
    this.render(false);
    this.moveCaret(false);
  }

  private line(index: number): LineLayout {
    while (this.lines.length <= index) {
      const prev = this.lines[this.lines.length - 1];
      const start = prev ? prev.start + prev.count : 0;
      this.session.ensureWords(start + WORDS_AHEAD);
      this.lines.push(layoutLine(this.session.words, start, this.geo.cols));
    }
    return this.lines[index]!;
  }

  private relayout(): void {
    this.lines = [];
    this.cur = 0;
    while (this.session.wordIndex >= this.line(this.cur).start + this.line(this.cur).count) this.cur++;
    this.render(false);
    this.moveCaret(true);
    this.caretShown = -1; // force the caret to be placed again on the next frame
    this.cloneSnap = true;
  }

  /** Class for each cell of a word: its letters, then the space after it. */
  private cellClasses(w: number): string[] {
    const s = this.session;
    const word = s.words[w]!;
    const done = w < s.wordIndex;
    const input = done ? s.inputs[w]! : w === s.wordIndex ? s.input : '';
    const out: string[] = [];
    for (let i = 0; i < word.length; i++) {
      if (i < input.length) out.push(input[i] === word[i] ? 'c ok' : 'c bad');
      else out.push(done ? 'c missed' : 'c');
    }
    out.push(this.extraKey.has(w) ? 'c bad' : 'c');
    return out;
  }

  private render(slide: boolean): void {
    let html = '';
    for (let r = 0; r < 3; r++) {
      const index = this.cur - 1 + r;
      html += `<div class="row" data-r="${r}">`;
      if (index >= 0) {
        const line = this.line(index);
        for (let k = 0; k < line.count; k++) {
          const w = line.start + k;
          const word = this.session.words[w]!;
          const classes = this.cellClasses(w);
          for (let i = 0; i <= word.length; i++) html += `<span class="${classes[i]}">${word[i] ?? ' '}</span>`;
        }
      }
      html += '</div>';
    }
    this.rowsEl.innerHTML = html;
    if (slide) {
      this.rowsEl.animate([{ transform: `translateY(${this.geo.lineH}px)` }, { transform: 'none' }], {
        duration: 180,
        easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
      });
    }
  }

  /** Repaint one word on the current line from the session's state. */
  private syncWord(w: number): void {
    const line = this.lines[this.cur]!;
    if (w < line.start || w >= line.start + line.count) return;
    const cells = this.rowsEl.children[1]!.children;
    const base = line.cols[w - line.start]!;
    const classes = this.cellClasses(w);
    for (let i = 0; i < classes.length; i++) {
      const cell = cells[base + i]!;
      if (cell.className !== classes[i]) cell.className = classes[i]!;
    }
  }

  private moveCaret(snap: boolean): void {
    const line = this.lines[this.cur]!;
    const col = line.cols[this.session.wordIndex - line.start]! + this.session.input.length;
    this.caretTarget = col * this.geo.chW;
    if (snap) this.caretX = this.caretTarget;
  }

  /** Update the screen for what the typing rules just reported. */
  onEvents(events: readonly CoreEvent[], reducedMotion: boolean): void {
    const touched = new Set<number>();
    for (const e of events) {
      if (e.type === 'resume') continue;
      if (e.type === 'key' && e.typed !== ' ' && e.charIndex === this.session.words[e.wordIndex]!.length) {
        this.extraKey.add(e.wordIndex);
      }
      touched.add(e.wordIndex);
    }
    for (const w of touched) this.syncWord(w);

    const line = this.lines[this.cur]!;
    if (this.session.wordIndex >= line.start + line.count) {
      this.cur++;
      this.render(!reducedMotion);
      this.moveCaret(true); // snap: a caret sweeping back across the text would distract
      this.cloneSnap = true;
    } else {
      this.moveCaret(reducedMotion);
    }
  }

  /** Glide the caret toward where it should be, and place the marks around it. Call once per frame. */
  frame(dt: number, fx: LineFx = NO_FX): void {
    this.caretX += (this.caretTarget - this.caretX) * (1 - Math.exp(-dt / 0.035));
    if (Math.abs(this.caretTarget - this.caretX) < 0.05) this.caretX = this.caretTarget;
    const { lineH, fontSize, chW } = this.geo;
    if (this.caretX !== this.caretShown) {
      this.caretShown = this.caretX;
      const y = lineH + (lineH - fontSize * 1.25) / 2;
      this.caretEl.style.transform = `translate3d(${this.caretX}px, ${y}px, 0)`;
    }
    const marks = this.marks;
    if (!marks) return;
    const d = this.drawn;
    const set = (el: HTMLElement, key: 'trail' | 'clone' | 'tether', transform: string, opacity: number): void => {
      const shown = opacity.toFixed(2);
      const opacityKey = `${key}Opacity` as const;
      if (d[opacityKey] !== shown) el.style.opacity = d[opacityKey] = shown;
      if (opacity > 0 && d[key] !== transform) el.style.transform = d[key] = transform;
    };

    // Trail: under the words just typed, longer and brighter with speed. Never past the start of the line.
    const length = fx.intensity > 0 ? Math.min((30 + 240 * fx.energy) * fx.intensity, this.caretX) : 0;
    set(
      marks.trail,
      'trail',
      `translate3d(${(this.caretX - TRAIL_W).toFixed(1)}px, ${2 * lineH - 5}px, 0) scaleX(${(length / TRAIL_W).toFixed(3)})`,
      length > 1 ? (0.25 + 0.75 * fx.energy) * Math.min(1, fx.intensity * 1.4) : 0,
    );
    marks.trail.classList.toggle('miss', fx.shock > 0.3);

    // Clone and tether. If the clone is on another line it waits, faded, at the end of this one.
    if (fx.cloneLead === null) {
      set(marks.clone, 'clone', '', 0);
      set(marks.tether, 'tether', '', 0);
      this.cloneSnap = true;
      return;
    }
    const line = this.lines[this.cur]!;
    const col = this.caretTarget / chW + fx.cloneLead;
    const onLine = col >= 0 && col <= line.length;
    const targetX = Math.max(0, Math.min(line.length, col)) * chW;
    if (this.cloneSnap) this.cloneX = targetX;
    else this.cloneX += (targetX - this.cloneX) * (1 - Math.exp(-dt / 0.08));
    this.cloneSnap = false;
    const top = lineH + (lineH - fontSize * 1.25) / 2;
    set(marks.clone, 'clone', `translate3d(${this.cloneX.toFixed(1)}px, ${top}px, 0)`, onLine ? 1 : 0.35);
    const from = Math.min(this.caretX, this.cloneX);
    const span = Math.abs(this.caretX - this.cloneX);
    set(marks.tether, 'tether', `translate3d(${from.toFixed(1)}px, ${lineH + 3}px, 0) scaleX(${span.toFixed(1)})`, span > 2 ? 0.5 : 0);
    marks.tether.classList.toggle('ahead', this.cloneX < this.caretX);
  }
}
