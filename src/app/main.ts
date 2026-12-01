// The app shell: wires the keyboard to the typing rules, the typing rules to
// the screen, and finished runs to storage and the weakness model. All
// judging and counting happens in src/core; this file only listens and shows.

import { Generator, NATURAL_AIM, cleanAim, isNatural, type AimConfig, type AimTarget } from '../core/gen/generator.ts';
import { referenceBigramFreq } from '../core/gen/words.ts';
import { normalize, type KeyEvent } from '../core/input/normalize.ts';
import { WeaknessModel } from '../core/model/model.ts';
import { BlockCommitter, Observer } from '../core/model/observe.ts';
import { deriveRun } from '../core/session/derive.ts';
import { RunMetrics, type Metrics } from '../core/session/metrics.ts';
import { replay } from '../core/session/recording.ts';
import { PAUSE_MS, Session, type CoreEvent } from '../core/session/reducer.ts';
import { DEFAULT_STAGE, cleanStage, effectiveIntensity, type StageSettings } from '../core/stage/settings.ts';
import { FlowSignals, clonePosition, hueFor } from '../core/stage/signals.ts';
import { exportBackup, importBackup, wipe } from '../store/backup.ts';
import { AppDb, type RunRow } from '../store/db.ts';
import { cacheModel, loadModel, rebuildModel } from '../store/rebuild.ts';
import { listRuns, saveRun } from '../store/runs.ts';
import { computeGeometry, FONT_SIZE, type Geometry } from '../view/geometry.ts';
import { KeyboardView } from '../view/keyboard/keyboard.ts';
import { Sound } from '../view/audio/sound.ts';
import { LineView } from '../view/line.ts';
import type { Stage } from '../view/stage/stage.ts';
import { CALIBRATION_KEYS, keyHeat, overview } from './analytics.ts';
import { StatsView } from './stats.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const hudEl = $('hud');
const bandEl = $('band');
const summaryEl = $('summary');
const hintEl = $('hint');
const statusEl = $('status');
const kbdEl = $('kbd');
const kbdModeEl = $('kbd-mode');
const controlsEl = $('controls');
const aimSliderEl = $<HTMLInputElement>('aim-slider');
const aimValueEl = $('aim-value');
const aimFocusEl = $('aim-focus');
const aimNoteEl = $('aim-note');
const stageBtnEl = $('stage-btn');
const stagePanelEl = $('stage-panel');
const fxSliderEl = $<HTMLInputElement>('fx-slider');
const echoSliderEl = $<HTMLInputElement>('echo-slider');
const statsEl = $('stats');
const tipEl = $('tip');

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// ---------- layout ----------

function measureChar(): number {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `${FONT_SIZE}px ${getComputedStyle(document.body).fontFamily}`;
  return Math.round((ctx.measureText('M'.repeat(40)).width / 40) * 100) / 100;
}

const chW = measureChar();
let geo: Geometry = computeGeometry({ width: innerWidth, height: innerHeight }, chW);

function applyGeometry(): void {
  document.documentElement.style.setProperty('--chw', `${geo.chW}px`);
  bandEl.style.transform = `translate(${geo.bandX}px, ${geo.bandY}px)`;
  bandEl.style.width = `${geo.bandW}px`;
  summaryEl.style.transform = `translate(${geo.bandX}px, ${geo.bandY - 16}px)`;
  summaryEl.style.width = `${geo.bandW}px`;
  kbdEl.style.transform = `translate(${geo.kbX}px, ${geo.kbY}px) scale(${geo.kbScale})`;
  controlsEl.style.transform = `translate(${geo.controlsX}px, ${geo.controlsY}px)`;
  controlsEl.style.width = `${geo.controlsW}px`;
  controlsEl.style.height = `${geo.controlsH}px`;
  controlsEl.classList.toggle('narrow', geo.controlsH > 100);
  hintEl.style.top = `${geo.bandY + 3 * geo.lineH + 18}px`;
}

// ---------- memory: stored runs and the weakness model ----------

const REF_FREQ = referenceBigramFreq();
// "?db=sandbox" in the address keeps a separate set of data, for trying things out.
const sandbox = new URLSearchParams(location.search).get('db');
const db = new AppDb(sandbox ? `typing-practice-${sandbox.replace(/[^a-z0-9-]/gi, '')}` : undefined);
let model = new WeaknessModel({ refFreq: REF_FREQ });
let runs: RunRow[] = [];
/** Storage work happens one step at a time, in order. */
let queue: Promise<void> = Promise.resolve();
const enqueue = (work: () => Promise<void>): Promise<void> => {
  queue = queue.then(work).catch((err: unknown) => {
    console.error(err);
    statusEl.textContent = 'could not save: see console';
  });
  return queue;
};

void enqueue(async () => {
  model = await loadModel(db, REF_FREQ);
  runs = await listRuns(db);
  aimConfig = cleanAim((await db.kv.get('aim'))?.value);
  stageSettings = cleanStage((await db.kv.get('stage'))?.value);
  applySound();
  readPaces();
  paintStagePanel();
  ensureStage();
  if (phase === 'idle') {
    runFair = isNatural(aimConfig);
    freshText();
  } else {
    // Typing began before the saved data arrived: catch the model up, then re-aim.
    if (!isNatural(aimConfig)) runFair = false;
    startLearning();
    reaim();
  }
  bandEl.classList.remove('wait');
  paintAim();
  paintKeyboardHeat();
});
// Ask the browser not to clear this data when disk space runs low.
void navigator.storage?.persist?.();

// ---------- run state ----------

type Phase = 'idle' | 'running' | 'ended';
type View = 'practice' | 'stats';
/** Runs shorter than this many character keys are not worth keeping. */
const MIN_SAVE_KEYS = 20;

let view: View = 'practice';
let phase: Phase = 'idle';
let seed = newSeed();
/** Where the text is aimed. Saved between visits. */
let aimConfig: AimConfig = NATURAL_AIM;
/** False once the text of this run has been anything but plain natural text. */
let runFair = true;
let generator = new Generator(seed);
let session = makeSession(generator);
let metrics = new RunMetrics();
let recorded: KeyEvent[] = [];
let startedAt = 0;
let lastKeyT = 0;
let capsLock = false;
let restartMs = 0;
let heatMode: 'live' | 'slow' | 'miss' = 'live';
/** How long the latest re-aim took, for checking it fits in one frame. */
let reaimMs = 0;
/** The word being typed and the next four never change under your eyes. */
const LOCKED_WORDS = 5;

function makeSession(source: Generator): Session {
  return new Session((previous) => source.next(previous));
}

const keyboard = new KeyboardView(kbdEl);
const line = new LineView($('rows'), $('caret'), session, geo, { trail: $('trail'), clone: $('clone'), tether: $('tether') });

// ---------- the stage: effects and sound. They only listen; they never change a number. ----------

let stageSettings: StageSettings = DEFAULT_STAGE;
let stage: Stage | null = null;
let stageLoading = false;
const sound = new Sound(stageSettings.sound);
/** Your usual speed on natural text, and the speed the clone runs at. null until there is a run to go on. */
let usualWpm: number | null = null;
let cloneWpm: number | null = null;
let signals = new FlowSignals();
let hue = 205;
let shownHue = 205;
let liveWpm = 0;
/** Characters of the words finished so far in this run, spaces included. */
let doneChars = 0;
/** Cost of the latest key presses in ms, for checks. */
const keyMs: number[] = [];

const intensityNow = (): number => (view === 'practice' ? effectiveIntensity(stageSettings, reducedMotion.matches) : 0);

/** Work out your usual and clone paces from the runs that count (natural text, 30 seconds or more). */
function readPaces(): void {
  const o = overview(runs);
  usualWpm = o.recentWpm;
  sound.setUsual(usualWpm === null ? null : (usualWpm * 5) / 60);
  cloneWpm = stageSettings.clone === 'best' ? o.bestWpm : stageSettings.clone === 'average' ? o.recentWpm : null;
}

/** The stage pulls in the graphics library, so it is fetched only when effects are on. */
function ensureStage(): void {
  if (stage || stageLoading || effectiveIntensity(stageSettings, reducedMotion.matches) <= 0) return;
  stageLoading = true;
  void import('../view/stage/stage.ts')
    .then(({ Stage: StageClass }) => StageClass.create($('stage'), geo))
    .then((made) => {
      stage = made;
      stage.setGeometry(geo);
    })
    .catch((err: unknown) => {
      // No WebGL: everything else works without the stage.
      console.warn('stage not available', err);
    });
}

function applySound(): void {
  sound.setEnabled(stageSettings.sound);
  sound.setVoice(stageSettings.voice);
  sound.setEcho(stageSettings.echo);
}

/** Play the chosen key sound as if a short word were typed, so a choice can be judged at once. */
function demoSound(): void {
  sound.unlock();
  sound.demo();
}

let saveStageTimer = 0;
function setStage(patch: Partial<StageSettings>): void {
  stageSettings = cleanStage({ ...stageSettings, ...patch });
  applySound();
  readPaces();
  ensureStage();
  paintStagePanel();
  clearTimeout(saveStageTimer);
  saveStageTimer = window.setTimeout(() => {
    const value = stageSettings;
    void enqueue(async () => {
      await db.kv.put({ key: 'stage', value });
    });
  }, 300);
}

function paintStagePanel(): void {
  const reduced = reducedMotion.matches;
  const level = effectiveIntensity(stageSettings, reduced);
  fxSliderEl.value = String(level);
  fxSliderEl.disabled = reduced;
  fxSliderEl.style.setProperty('--pos', String(level));
  $('fx-value').textContent = level === 0 ? 'off' : `${Math.round(level * 100)}%`;
  for (const btn of stagePanelEl.querySelectorAll<HTMLButtonElement>('[data-sound]')) {
    btn.setAttribute('aria-pressed', String((btn.dataset.sound === 'on') === stageSettings.sound));
  }
  for (const btn of stagePanelEl.querySelectorAll<HTMLButtonElement>('[data-clone]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.clone === stageSettings.clone));
  }
  for (const btn of stagePanelEl.querySelectorAll<HTMLButtonElement>('[data-voice]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.voice === stageSettings.voice));
  }
  echoSliderEl.value = String(stageSettings.echo);
  echoSliderEl.style.setProperty('--pos', String(stageSettings.echo));
  $('echo-value').textContent = stageSettings.echo === 0 ? 'none' : `${Math.round(stageSettings.echo * 100)}%`;
  document.body.classList.toggle('fx', level > 0);
  const notes: string[] = [];
  if (reduced) notes.push('Effects are off because your system asks for reduced motion.');
  if (stageSettings.clone !== 'off') {
    notes.push(
      cloneWpm === null
        ? 'The clone appears once you have finished a natural run of 30 seconds or more.'
        : `The clone runs at ${Math.round(cloneWpm)} wpm, ${stageSettings.clone === 'best' ? 'your best' : 'your recent average'} on natural text.`,
    );
  }
  $('stage-note').textContent = notes.join(' ');
}

function showStagePanel(open: boolean): void {
  stagePanelEl.hidden = !open;
  // Sit just under the button, wherever the top bar has put it (it wraps to a second row when narrow).
  if (open) stagePanelEl.style.top = `${Math.round(stageBtnEl.getBoundingClientRect().bottom + 8)}px`;
  stageBtnEl.setAttribute('aria-expanded', String(open));
  stageBtnEl.setAttribute('aria-pressed', String(open));
}

function newSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

// ---------- aimed text and learning while you type ----------

let observer = new Observer(session.words);
let committer = new BlockCommitter(model, onLearned);
let learnedTimer = 0;

/** 0-1: how far through the first 3000 keystrokes the model is. Until then the aim is gentle. */
function calibration(): number {
  let keys = phase === 'running' ? metrics.snapshot().charKeys : 0;
  for (const r of runs) keys += r.metrics.charKeys;
  return Math.min(1, keys / CALIBRATION_KEYS);
}

function learn(ce: CoreEvent): void {
  const seen = observer.push(ce);
  if (seen.obs) committer.push(seen.obs);
  if (seen.word) committer.addWord(seen.word);
}

/** Point the model's eyes at the current run. If keys were already typed, show it those first. */
function startLearning(): void {
  observer = new Observer(session.words);
  committer = new BlockCommitter(model, onLearned);
  if (recorded.length === 0) return;
  const soFar = replay({ words: session.words.slice(0, session.wordIndex + 1), events: recorded });
  for (const ce of soFar.coreEvents) learn(ce);
}

/** The model just learned from about a minute of typing: aim the text that is not yet on screen. */
function onLearned(): void {
  clearTimeout(learnedTimer);
  // Wait until the key press that caused it has been drawn.
  learnedTimer = window.setTimeout(() => {
    if (phase === 'running') {
      generator.aim(aimConfig, model.snapshot(), calibration());
      if (aimConfig.slider !== 0) line.rewrite(undefined, () => generator.resync(session.words));
    }
    paintAim();
    paintKeyboardHeat();
  }, 0);
}

/** New text from the first word, aimed as the controls say. Only for before a run starts. */
function freshText(): void {
  generator = new Generator(seed);
  generator.aim(aimConfig, model.snapshot(), calibration());
  session = makeSession(generator);
  startLearning();
  line.reset(session);
  keyboard.hint(session.expected);
}

/** The aim changed: rewrite the text. Mid-run, the locked words stay as they are. */
function reaim(): void {
  const t0 = performance.now();
  if (phase === 'idle') {
    freshText();
  } else if (phase === 'running') {
    generator.aim(aimConfig, model.snapshot(), calibration());
    line.rewrite(LOCKED_WORDS, () => generator.resync(session.words));
  }
  reaimMs = performance.now() - t0;
}

let saveAimTimer = 0;
function setAim(patch: Partial<AimConfig>): void {
  aimConfig = cleanAim({ ...aimConfig, ...patch });
  if (phase === 'idle') runFair = isNatural(aimConfig);
  else if (!isNatural(aimConfig)) runFair = false;
  clearTimeout(saveAimTimer);
  saveAimTimer = window.setTimeout(() => {
    const value = aimConfig;
    void enqueue(async () => {
      await db.kv.put({ key: 'aim', value });
    });
  }, 300);
  reaim();
  paintAim();
}

const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function chip(t: AimTarget, toward: boolean): string {
  const label = t.unit.replace(/ /g, '␣');
  const what = t.kind === 'pair' ? `the pair "${label}"` : t.kind === 'letter' ? `the letter "${label}"` : `the word "${label}"`;
  const amount =
    t.lift >= 99
      ? 'mostly in made-up words, because few real words have it'
      : toward
        ? `about ${t.lift.toFixed(1)} times as often as in natural text`
        : `about ${Math.round((1 - t.lift) * 100)}% less often than in natural text`;
  return `<span class="chip" data-tip="${esc(`${what}: ${amount}`)}">${esc(label)}</span>`;
}

/** Show the aim controls as they are set, and what the text is aimed at right now. */
function paintAim(): void {
  const v = aimConfig.slider;
  aimSliderEl.value = String(v);
  aimSliderEl.style.setProperty('--pos', String((v + 1) / 2)); // the stylesheet colours the track from this
  const percent = Math.round(Math.abs(v) * 100);
  aimValueEl.textContent = v === 0 ? 'natural' : v >= 0.95 ? 'worst' : v <= -0.95 ? 'easiest' : `${v > 0 ? 'harder' : 'easier'} ${percent}%`;
  for (const btn of controlsEl.querySelectorAll<HTMLButtonElement>('[data-aim]')) {
    btn.setAttribute('aria-pressed', String(aimConfig[btn.dataset.aim as keyof AimConfig] === true));
  }
  aimFocusEl.classList.toggle('idle', v === 0);

  let note: string;
  if (v === 0) {
    note = isNatural(aimConfig) ? 'natural text' : 'natural words with extras';
  } else if (!(aimConfig.letters || aimConfig.pairs || aimConfig.words)) {
    note = 'turn on letters, pairs or words to aim';
  } else {
    const cal = calibration();
    const targets = generator.targets(4);
    const learning =
      cal < 1
        ? `<span data-tip="The aim stays gentle until the model has seen ${CALIBRATION_KEYS} key presses.">calibrating ${Math.round(cal * 100)}%</span>`
        : '';
    if (targets.length === 0) note = learning || 'nothing stands out yet';
    else note = `${learning ? `${learning} · ` : ''}${v > 0 ? 'aiming at' : 'steering away from'} ${targets.map((t) => chip(t, v > 0)).join('')}`;
  }
  aimNoteEl.innerHTML = note;
}

/** Store the run that just ended and let the model learn from it. */
function keepRun(aborted: boolean): void {
  if (phase !== 'running' || metrics.snapshot().charKeys < MIN_SAVE_KEYS) return;
  const run = {
    recording: { words: session.words.slice(0, session.wordIndex + 1), events: recorded },
    startedAt,
    config: { seed, slider: aimConfig.slider, adaptive: !runFair, aim: aimConfig },
    aborted,
  };
  // The model has been learning during the run; this hands it the last stretch.
  committer.finish();
  void enqueue(async () => {
    const row = await saveRun(db, run, deriveRun(run.recording));
    runs.push(row);
    readPaces();
    await cacheModel(db, model);
    paintKeyboardHeat();
  });
}

function newRun(fixedSeed?: number): void {
  const t0 = performance.now();
  keepRun(true);
  seed = fixedSeed ?? newSeed();
  metrics = new RunMetrics();
  recorded = [];
  sound.newRun();
  phase = 'idle';
  signals = new FlowSignals(usualWpm === null ? undefined : (usualWpm * 5) / 60);
  doneChars = 0;
  liveWpm = 0;
  runFair = isNatural(aimConfig);
  freshText();
  paintAim();
  summaryEl.hidden = true;
  bandEl.hidden = false;
  hintEl.hidden = false;
  hintEl.textContent = 'Type to start. Tab for new text.';
  paintHud();
  restartMs = performance.now() - t0;
}

function endRun(): void {
  keepRun(false);
  phase = 'ended';
  keyboard.hint(null);
  paintSummary(metrics.snapshot(session));
  $('s-note').textContent = runFair ? '' : 'Aimed text, so this run does not count toward your records.';
  bandEl.hidden = true;
  summaryEl.hidden = false;
  hintEl.hidden = true;
  paintHud();
}

// ---------- readouts ----------

const clock = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function paintHud(): void {
  const idleMs = phase === 'running' ? performance.now() - lastKeyT : 0;
  const paused = phase === 'running' && idleMs > PAUSE_MS;
  const m = metrics.snapshot(session);
  liveWpm = phase === 'running' ? metrics.rollingWpm(10000, Math.min(idleMs, PAUSE_MS)) : 0;
  $('wpm').textContent = String(Math.round(liveWpm));
  $('acc').textContent = String(Math.round(m.accuracy));
  $('con').textContent = m.consistency === null ? '--' : String(Math.round(m.consistency));
  $('time').textContent = clock(m.activeMs);
  hudEl.classList.toggle('paused', paused);
  hudEl.classList.toggle('ended', phase === 'ended' || view === 'stats');
  statusEl.classList.toggle('warn', capsLock);
  statusEl.textContent = capsLock ? 'caps lock is on' : paused ? 'paused' : '';
}

/** Below this much typing, a speed is mostly noise, so it is not shown. */
const MIN_RUN_MS = 2000;

function paintSummary(m: Metrics): void {
  const speed = (wpm: number, unit = ''): string => (m.activeMs < MIN_RUN_MS || wpm <= 0 ? '--' : `${Math.round(wpm)}${unit}`);
  $('s-wpm').textContent = speed(m.wpm);
  $('s-acc').textContent = m.accuracy.toFixed(1);
  $('s-con').textContent = m.consistency === null ? '--' : String(Math.round(m.consistency));
  $('s-raw').textContent = speed(m.rawWpm);
  $('s-burst').textContent = speed(m.bestBurstWpm, ' wpm');
  $('s-roll').textContent = `${Math.round(m.rollover * 100)}%`;
  $('s-kpc').textContent = m.keysPerChar.toFixed(2);
  $('s-words').textContent = `${m.correctWords} of ${m.words}`;
  $('s-time').textContent = clock(m.activeMs);
}

function paintKeyboardHeat(): void {
  if (heatMode === 'live') keyboard.setHeat(null);
  else keyboard.setHeat(keyHeat(model, heatMode), heatMode === 'slow' ? 205 : 6);
}

// ---------- stats screen ----------

const stats = new StatsView(statsEl, {
  onExport: () =>
    void enqueue(async () => {
      const file = await exportBackup(db);
      const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `typing-practice-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      stats.render(runs, model, `Saved a backup of ${file.runs.length} runs to your downloads.`);
    }),
  onImport: (file) =>
    void enqueue(async () => {
      let note: string;
      try {
        const result = await importBackup(db, JSON.parse(await file.text()));
        model = await rebuildModel(db, REF_FREQ);
        await cacheModel(db, model);
        runs = await listRuns(db);
        note = `Added ${result.added} runs. ${result.skipped} were already here.`;
      } catch (err) {
        note = err instanceof Error ? err.message : 'That file could not be read.';
      }
      stats.render(runs, model, note);
      paintKeyboardHeat();
    }),
  onErase: () =>
    void enqueue(async () => {
      await wipe(db);
      model = new WeaknessModel({ refFreq: REF_FREQ });
      runs = [];
      stats.render(runs, model, 'Everything was erased.');
      paintKeyboardHeat();
    }),
});

function setView(next: View): void {
  if (next === view) return;
  showStagePanel(false);
  if (next === 'stats') {
    if (phase === 'running') endRun();
    view = 'stats';
    void enqueue(async () => stats.render(runs, model));
  } else {
    view = 'practice';
    newRun();
  }
  const practice = view === 'practice';
  statsEl.hidden = practice;
  kbdEl.hidden = !practice;
  controlsEl.hidden = !practice;
  if (!practice) {
    bandEl.hidden = true;
    summaryEl.hidden = true;
    hintEl.hidden = true;
  }
  $('nav-practice').setAttribute('aria-pressed', String(practice));
  $('nav-stats').setAttribute('aria-pressed', String(!practice));
  paintHud();
}

// ---------- keys ----------

function onKeyDown(e: KeyboardEvent): void {
  capsLock = e.getModifierState?.('CapsLock') ?? false;
  if (view === 'stats') {
    if (e.key === 'Escape') setView('practice');
    return; // leave every other key to the page: scrolling, Tab between buttons
  }
  if (e.key === 'Escape' && !stagePanelEl.hidden) {
    e.preventDefault();
    showStagePanel(false);
    return;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    keyboard.press(e.code);
    newRun();
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    if (phase === 'running') endRun();
    return;
  }
  const ev = normalize(e);
  if (!ev) return;
  if (phase === 'ended') {
    if (!ev.repeat) keyboard.press(ev.code);
    if (e.key === 'Enter') newRun();
    return;
  }
  // Stop the browser acting on typing keys (Space scrolls, ' and / open
  // quick-find, Backspace goes back) but leave Command/Control shortcuts alone.
  if (!e.metaKey && !e.ctrlKey && (e.key.length === 1 || e.key === 'Backspace')) e.preventDefault();

  const t0 = performance.now();
  sound.unlock(); // browsers only let sound begin from a key press or click
  recorded.push(ev);
  const events = session.handle(ev);
  let miss = false;
  for (const ce of events) {
    metrics.apply(ce);
    learn(ce);
    signals.apply(ce);
    if (ce.type === 'key') {
      // Key sounds fire here, at once, never lined up to a beat.
      if (!ce.correct) miss = true;
      sound.typed({ t: ce.t, char: ce.expected, correct: ce.correct, wordStart: ce.charIndex === 0 && ce.expected !== ' ' });
    } else if (ce.type === 'wordCommit') {
      doneChars += session.words[ce.wordIndex]!.length + 1;
    }
  }
  if (!ev.repeat) {
    keyboard.press(ev.code, miss);
    const at = events.length > 0 ? keyboard.centreOf(ev.code) : undefined;
    if (at && stage) stage.spark(geo.kbX + at.x * geo.kbScale, geo.kbY + at.y * geo.kbScale, miss);
  }
  if (events.length === 0) return;

  if (phase === 'idle') {
    phase = 'running';
    showStagePanel(false);
    bandEl.classList.remove('wait');
    startedAt = Date.now();
    hintEl.textContent = 'Esc ends the run. Tab restarts.';
  }
  lastKeyT = ev.t;
  line.onEvents(events, reducedMotion.matches);
  keyboard.hint(session.expected);
  keyMs.push(performance.now() - t0);
  if (keyMs.length > 300) keyMs.shift();
}

function onKeyUp(e: KeyboardEvent): void {
  capsLock = e.getModifierState?.('CapsLock') ?? false;
  if (view === 'stats') return;
  const ev = normalize(e);
  if (ev && phase !== 'ended') {
    recorded.push(ev);
    session.handle(ev);
  }
  keyboard.release(e.code);
}

// ---------- start ----------

bandEl.classList.add('wait');
applyGeometry();
newRun();

addEventListener('keydown', onKeyDown);
addEventListener('keyup', onKeyUp);
addEventListener('blur', () => {
  session.releaseAll();
  keyboard.releaseAll();
});
addEventListener('resize', () => {
  geo = computeGeometry({ width: innerWidth, height: innerHeight }, chW);
  applyGeometry();
  line.setGeometry(geo);
  stage?.setGeometry(geo);
});
reducedMotion.addEventListener('change', () => {
  paintStagePanel();
  ensureStage();
});

// Buttons give up focus after a click, so typing never lands on a button.
for (const [id, target] of [
  ['nav-practice', 'practice'],
  ['nav-stats', 'stats'],
] as const) {
  $(id).addEventListener('click', (e) => {
    (e.currentTarget as HTMLElement).blur();
    setView(target);
  });
}
for (const btn of kbdModeEl.querySelectorAll<HTMLButtonElement>('button')) {
  btn.addEventListener('click', () => {
    heatMode = btn.dataset.mode as typeof heatMode;
    for (const b of kbdModeEl.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === btn));
    btn.blur();
    paintKeyboardHeat();
  });
}

// Aim controls. They give up focus at once, so typing never lands on them.
aimSliderEl.addEventListener('input', () => {
  const value = Number(aimSliderEl.value);
  setAim({ slider: Math.abs(value) < 0.05 ? 0 : value });
});
aimSliderEl.addEventListener('change', () => aimSliderEl.blur());
aimSliderEl.addEventListener('dblclick', () => setAim({ slider: 0 }));
for (const btn of controlsEl.querySelectorAll<HTMLButtonElement>('[data-aim]')) {
  btn.addEventListener('click', () => {
    const key = btn.dataset.aim as 'letters' | 'pairs' | 'words' | 'punctuation' | 'numbers' | 'capitals';
    btn.blur();
    setAim({ [key]: !aimConfig[key] });
  });
}

// Effects panel. Like the other controls, everything in it gives up focus at once.
stageBtnEl.addEventListener('click', () => {
  stageBtnEl.blur();
  showStagePanel(stagePanelEl.hidden !== false);
});
fxSliderEl.addEventListener('input', () => setStage({ intensity: Number(fxSliderEl.value) }));
fxSliderEl.addEventListener('change', () => fxSliderEl.blur());
for (const btn of stagePanelEl.querySelectorAll<HTMLButtonElement>('[data-sound]')) {
  btn.addEventListener('click', () => {
    btn.blur();
    sound.unlock();
    setStage({ sound: btn.dataset.sound === 'on' });
  });
}
for (const btn of stagePanelEl.querySelectorAll<HTMLButtonElement>('[data-voice]')) {
  btn.addEventListener('click', () => {
    btn.blur();
    setStage({ voice: btn.dataset.voice as StageSettings['voice'] });
    demoSound();
  });
}
echoSliderEl.addEventListener('input', () => setStage({ echo: Number(echoSliderEl.value) }));
echoSliderEl.addEventListener('change', () => {
  echoSliderEl.blur();
  demoSound();
});
for (const btn of stagePanelEl.querySelectorAll<HTMLButtonElement>('[data-clone]')) {
  btn.addEventListener('click', () => {
    btn.blur();
    setStage({ clone: btn.dataset.clone as StageSettings['clone'] });
  });
}
addEventListener('pointerdown', (e) => {
  if (stagePanelEl.hidden) return;
  const target = e.target as Node;
  if (!stagePanelEl.contains(target) && !stageBtnEl.contains(target)) showStagePanel(false);
});

// One tooltip for everything that carries a data-tip.
addEventListener('pointermove', (e) => {
  const target = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | SVGElement | null;
  if (!target) {
    tipEl.hidden = true;
    return;
  }
  tipEl.textContent = target.dataset.tip ?? '';
  tipEl.hidden = false;
  const w = tipEl.offsetWidth;
  tipEl.style.transform = `translate(${Math.max(8, Math.min(innerWidth - w - 8, e.clientX + 14))}px, ${Math.max(8, e.clientY - 34)}px)`;
});

let last = performance.now();
let hudAt = 0;
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  signals.tick(dt);
  const intensity = intensityNow();
  const running = phase === 'running';
  const idleMs = running ? now - lastKeyT : 0;

  // The clone: where a caret at your own pace would be by now, against where you are.
  let cloneLead: number | null = null;
  if (running && cloneWpm !== null && idleMs <= PAUSE_MS) {
    const lead = clonePosition(cloneWpm, metrics.typingMs, idleMs) - (doneChars + session.input.length);
    cloneLead = Math.max(-40, Math.min(40, lead));
  }
  hue += (hueFor(running ? liveWpm : 0, usualWpm) - hue) * (1 - Math.exp(-dt / 1.2));
  line.frame(reducedMotion.matches ? 1 : dt, { energy: signals.energy, shock: signals.shock, intensity, cloneLead });
  stage?.frame(dt, { energy: signals.energy, shock: signals.shock, pulse: signals.pulse, evenness: signals.evenness, hue, intensity });

  if (now - hudAt > 200) {
    hudAt = now;
    if (running) paintHud();
    else liveWpm = 0;
    sound.setFlow(running ? signals.flow : 0);
    // Changing a page-wide colour restyles the page, so do it a few times a second, not every frame.
    if (Math.abs(hue - shownHue) > 2) {
      shownHue = hue;
      document.documentElement.style.setProperty('--stage-hue', String(Math.round(hue % 360)));
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// For automated checks only.
(window as unknown as { __app: unknown }).__app = {
  metrics: () => metrics.snapshot(session),
  state: () => ({
    view,
    phase,
    wordIndex: session.wordIndex,
    input: session.input,
    expected: session.expected,
    upcoming: session.words.slice(session.wordIndex, session.wordIndex + 30),
    restartMs,
    reaimMs,
    runFair,
    geo,
  }),
  aim: () => aimConfig,
  setAim,
  /** Start a new run with a chosen seed, so two runs can be given the same text. */
  restart: (fixedSeed: number) => newRun(fixedSeed),
  stage: () => stage,
  stageSettings: () => stageSettings,
  setStage,
  signals: () => ({ energy: signals.energy, shock: signals.shock, pulse: signals.pulse, evenness: signals.evenness, flow: signals.flow, hue, cloneWpm, usualWpm }),
  perf: () => ({
    keyAvg: keyMs.reduce((p, q) => p + q, 0) / Math.max(1, keyMs.length),
    keyMax: keyMs.reduce((p, q) => Math.max(p, q), 0),
    keys: keyMs.length,
    stageWorkMs: stage?.workMs ?? null,
  }),
  sound,
  targets: () => generator.targets(6),
  calibration,
  /** A model rebuilt from stored runs only, to compare with the live one. */
  rebuild: () => rebuildModel(db, REF_FREQ),
  /** Resolves when all pending storage work is done. */
  settled: () => queue,
  runs: () => runs,
  model: () => model,
  db,
};
