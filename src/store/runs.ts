// Saving and loading runs.

import { CORE_VERSION, deriveRun, type Derived } from '../core/session/derive.ts';
import { pack, unpack, type PackedEvents, type Recording } from '../core/session/recording.ts';
import type { AppDb, RunConfig, RunRow } from './db.ts';

export interface FinishedRun {
  recording: Recording;
  startedAt: number;
  config: RunConfig;
  aborted: boolean;
  mode?: string;
  /** Given when restoring from a backup; otherwise a new id is made. */
  id?: string;
}

/** Build the stored row for a run from its raw log. Pass `derived` if it was already worked out. */
export function buildRow(run: FinishedRun, derived: Derived = deriveRun(run.recording)): RunRow {
  return {
    id: run.id ?? crypto.randomUUID(),
    startedAt: run.startedAt,
    mode: run.mode ?? 'endless',
    words: run.recording.words,
    config: run.config,
    eligible: run.config.slider === 0 && !run.config.adaptive,
    aborted: run.aborted,
    metrics: derived.metrics,
    gapHist: derived.gapHist,
    errorTypes: derived.errorTypes,
    coreVersion: CORE_VERSION,
  };
}

export async function putRun(db: AppDb, row: RunRow, packed: PackedEvents): Promise<void> {
  await db.transaction('rw', db.runs, db.events, async () => {
    await db.runs.put(row);
    await db.events.put({ runId: row.id, packed });
  });
}

export async function saveRun(db: AppDb, run: FinishedRun, derived?: Derived): Promise<RunRow> {
  const row = buildRow(run, derived);
  await putRun(db, row, pack(run.recording.events));
  return row;
}

export async function loadRecording(db: AppDb, id: string): Promise<Recording> {
  const [row, events] = await Promise.all([db.runs.get(id), db.events.get(id)]);
  if (!row || !events) throw new Error(`Run ${id} is not in the database`);
  return { words: row.words, events: unpack(events.packed) };
}

/** All runs, oldest first. */
export function listRuns(db: AppDb): Promise<RunRow[]> {
  return db.runs.orderBy('startedAt').toArray();
}
