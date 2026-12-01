// The stage: drifting particles and light behind the page, drawn on one
// WebGL canvas that sits under everything else.
//
// It only listens. It is handed a few numbers each frame (energy, rhythm,
// shock, pulse, colour, intensity) and never touches typing or scoring.
// Nothing is ever drawn inside the reading band: particles fade to nothing
// before they reach it, so the words always sit on a plain background.
//
// This file pulls in PixiJS, so the app loads it after the first paint.

import { Application, Graphics, Particle, ParticleContainer, Texture } from 'pixi.js';
import type { Geometry } from '../geometry.ts';

export interface StageFrame {
  /** 0-1 each; see src/core/stage/signals.ts. */
  energy: number;
  shock: number;
  pulse: number;
  evenness: number;
  /** Colour in degrees; may run past 360. */
  hue: number;
  /** 0 turns everything off; 1 is everything. */
  intensity: number;
}

const FIELD_N = 1600;
const SPARK_N = 360;
/** Particles are fully gone this far above and below the text, so their glow cannot reach it. */
const BAND_MARGIN = 22;
const BAND_FADE = 120;
const MISS = 0xff6b5e;

function hsl(h: number, s: number, l: number): number {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}

/** A soft round dot, drawn once and reused for every particle (no blur filters at run time). */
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

export class Stage {
  /** Time spent on the latest frame, in ms. For checking the cost. */
  workMs = 0;

  private readonly app: Application;
  private geo: Geometry;
  private readonly fx = new Float32Array(FIELD_N);
  private readonly fy = new Float32Array(FIELD_N);
  private readonly fDepth = new Float32Array(FIELD_N);
  private readonly fPhase = new Float32Array(FIELD_N);
  private readonly fParts: Particle[] = [];
  private readonly sx = new Float32Array(SPARK_N);
  private readonly sy = new Float32Array(SPARK_N);
  private readonly svx = new Float32Array(SPARK_N);
  private readonly svy = new Float32Array(SPARK_N);
  private readonly sLife = new Float32Array(SPARK_N);
  private readonly sMax = new Float32Array(SPARK_N);
  private readonly sParts: Particle[] = [];
  private sNext = 0;
  private readonly edges = new Graphics();
  private time = 0;
  private energyS = 0;
  private tintHue = -999;
  private hue = 205;
  private intensity = 0;
  private blank = true;

  static async create(host: HTMLElement, geo: Geometry): Promise<Stage> {
    const app = new Application();
    await app.init({
      resizeTo: window,
      backgroundAlpha: 0,
      antialias: false,
      resolution: Math.min(devicePixelRatio, 2),
      autoDensity: true,
      preference: 'webgl',
      autoStart: false, // the app's own frame loop drives it
      powerPreference: 'high-performance',
    });
    host.appendChild(app.canvas);
    return new Stage(app, geo);
  }

  private constructor(app: Application, geo: Geometry) {
    this.app = app;
    this.geo = geo;
    const tex = glowTexture();
    const W = app.screen.width;
    const H = app.screen.height;

    const field = new ParticleContainer({
      dynamicProperties: { position: true, color: true, vertex: false, rotation: false, uvs: false },
    });
    field.blendMode = 'add';
    for (let i = 0; i < FIELD_N; i++) {
      this.fx[i] = Math.random() * W;
      this.fy[i] = Math.random() * H;
      this.fDepth[i] = 0.35 + Math.random() * 0.65;
      this.fPhase[i] = Math.random() * Math.PI * 2;
      const scale = 0.07 + this.fDepth[i]! * this.fDepth[i]! * 0.3;
      const p = new Particle({ texture: tex, x: this.fx[i]!, y: this.fy[i]!, anchorX: 0.5, anchorY: 0.5, scaleX: scale, scaleY: scale, alpha: 0 });
      this.fParts.push(p);
      field.addParticle(p);
    }

    const sparks = new ParticleContainer({
      dynamicProperties: { position: true, color: true, vertex: true, rotation: false, uvs: false },
    });
    sparks.blendMode = 'add';
    for (let i = 0; i < SPARK_N; i++) {
      const p = new Particle({ texture: tex, x: -99, y: -99, anchorX: 0.5, anchorY: 0.5, scaleX: 0.2, scaleY: 0.2, alpha: 0 });
      this.sParts.push(p);
      sparks.addParticle(p);
    }

    this.edges.blendMode = 'add';
    app.stage.addChild(field, sparks, this.edges);
  }

  setGeometry(geo: Geometry): void {
    this.geo = geo;
  }

  /** 0 inside the reading band (and a margin around it), rising to 1 well away from it. */
  private bandFade(y: number): number {
    const g = this.geo;
    const d = Math.max(g.bandY - BAND_MARGIN - y, y - (g.bandY + 3 * g.lineH + BAND_MARGIN));
    return d <= 0 ? 0 : smooth(0, BAND_FADE, d);
  }

  /** A little burst rising from a point (a pressed key). */
  spark(x: number, y: number, miss: boolean): void {
    if (this.intensity <= 0) return;
    const count = Math.round((miss ? 14 : 7) * this.intensity);
    const tint = miss ? MISS : hsl(this.hue % 360, 0.92, 0.7);
    for (let n = 0; n < count; n++) {
      const i = this.sNext;
      this.sNext = (this.sNext + 1) % SPARK_N;
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * (miss ? 2.6 : 1.1);
      const speed = (miss ? 120 : 170) + Math.random() * 200;
      this.sx[i] = x + (Math.random() - 0.5) * 16;
      this.sy[i] = y;
      this.svx[i] = Math.cos(angle) * speed;
      this.svy[i] = Math.sin(angle) * speed;
      this.sMax[i] = this.sLife[i] = 0.45 + Math.random() * 0.5;
      this.sParts[i]!.tint = tint;
    }
  }

  /** Advance and draw one frame. `dt` is in seconds. */
  frame(dt: number, s: StageFrame): void {
    const t0 = performance.now();
    this.intensity = s.intensity;
    this.hue = s.hue;
    if (s.intensity <= 0) {
      // Effects off: wipe the canvas once, then do nothing at all.
      if (!this.blank) {
        for (const p of this.fParts) p.alpha = 0;
        for (let i = 0; i < SPARK_N; i++) {
          this.sLife[i] = 0;
          this.sParts[i]!.alpha = 0;
        }
        this.edges.clear();
        this.app.render();
        this.blank = true;
      }
      this.workMs = performance.now() - t0;
      return;
    }
    this.blank = false;
    this.time += dt;
    const time = this.time;
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    this.energyS += (s.energy - this.energyS) * (1 - Math.exp(-dt / 0.25));
    const energy = this.energyS;

    // Field: calm drift when idle, faster and brighter with speed, wobbly when the rhythm is uneven or a key was missed.
    const active = Math.floor(FIELD_N * s.intensity);
    const speed = 14 + 190 * energy;
    const turb = (1 - s.evenness) * 0.9 + s.shock * 2.4;
    const glow = (0.22 + 0.78 * energy) * Math.min(1, s.intensity * 1.4);
    const retint = Math.abs(s.hue - this.tintHue) > 1.5;
    if (retint) this.tintHue = s.hue;
    for (let i = 0; i < FIELD_N; i++) {
      const p = this.fParts[i]!;
      if (i >= active) {
        if (p.alpha !== 0) p.alpha = 0;
        continue;
      }
      let x = this.fx[i]!;
      let y = this.fy[i]!;
      const k = 0.0017;
      const phase = this.fPhase[i]!;
      const depth = this.fDepth[i]!;
      const angle =
        (Math.sin(x * k * 1.3 + time * 0.11) + Math.sin(y * k * 1.7 - time * 0.07) + Math.sin((x + y) * k * 0.9 + time * 0.05)) * 0.55 +
        Math.sin(time * 7 + phase) * turb;
      const v = speed * depth;
      x += Math.cos(angle) * v * dt;
      y += Math.sin(angle) * v * dt * 0.7;
      if (x > W + 20) x = -20;
      else if (x < -20) x = W + 20;
      if (y > H + 20) y = -20;
      else if (y < -20) y = H + 20;
      this.fx[i] = x;
      this.fy[i] = y;
      p.x = x;
      p.y = y;
      const twinkle = 0.7 + 0.3 * Math.sin(time * 1.3 + phase * 3);
      p.alpha = glow * depth * this.bandFade(y) * twinkle * 0.55;
      if (retint) p.tint = hsl((s.hue + (phase - Math.PI) * 9 + 360) % 360, 0.85, 0.62);
    }

    // Sparks from pressed keys: rise, slow, fade.
    for (let i = 0; i < SPARK_N; i++) {
      if (this.sLife[i]! <= 0) continue;
      this.sLife[i] = this.sLife[i]! - dt;
      const p = this.sParts[i]!;
      if (this.sLife[i]! <= 0) {
        p.alpha = 0;
        continue;
      }
      this.svx[i] = this.svx[i]! * (1 - 1.6 * dt);
      this.svy[i] = this.svy[i]! * (1 - 1.6 * dt);
      this.sx[i] = this.sx[i]! + this.svx[i]! * dt;
      this.sy[i] = this.sy[i]! + this.svy[i]! * dt;
      const left = this.sLife[i]! / this.sMax[i]!;
      p.x = this.sx[i]!;
      p.y = this.sy[i]!;
      p.alpha = left * this.bandFade(this.sy[i]!) * 0.9;
      p.scaleX = p.scaleY = 0.1 + 0.22 * left;
    }

    // Two hairlines just outside the band: they brighten with speed and flash on a clean word.
    const g = this.geo;
    const edge = (0.05 + 0.3 * energy + 0.5 * s.pulse) * s.intensity;
    const colour = hsl(s.hue % 360, 0.92, 0.7);
    const x0 = g.bandX - 36;
    const x1 = g.bandX + g.bandW + 36;
    const top = g.bandY - 14;
    const bottom = g.bandY + 3 * g.lineH + 14;
    this.edges.clear();
    this.edges.moveTo(x0, top).lineTo(x1, top).stroke({ width: 1, color: colour, alpha: edge });
    this.edges.moveTo(x0, bottom).lineTo(x1, bottom).stroke({ width: 1, color: colour, alpha: edge });

    this.app.render();
    this.workMs = performance.now() - t0;
  }

  /**
   * For checks only: draw the current frame again and count the canvas
   * pixels inside the reading band that are not fully transparent.
   */
  bandPixels(): { lit: number; total: number; litOutside: number } {
    const g = this.geo;
    const canvas = this.app.canvas;
    const gl = (this.app.renderer as unknown as { gl: WebGL2RenderingContext }).gl;
    const scale = canvas.width / this.app.screen.width;
    this.app.render();
    const count = (x: number, y: number, w: number, h: number): [lit: number, total: number] => {
      const px = Math.round(x * scale);
      const pw = Math.max(1, Math.round(w * scale));
      const ph = Math.max(1, Math.round(h * scale));
      const py = canvas.height - Math.round(y * scale) - ph; // WebGL counts rows from the bottom
      const data = new Uint8Array(pw * ph * 4);
      gl.readPixels(px, py, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, data);
      let lit = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i]! | data[i + 1]! | data[i + 2]! | data[i + 3]!) lit++;
      return [lit, pw * ph];
    };
    const [lit, total] = count(0, g.bandY, this.app.screen.width, 3 * g.lineH);
    // The same count for an equal strip well clear of the band, to prove the check can see pixels at all.
    const [litOutside] = count(0, Math.max(0, g.bandY - BAND_MARGIN - BAND_FADE - 3 * g.lineH), this.app.screen.width, 3 * g.lineH);
    return { lit, total, litOutside };
  }
}
