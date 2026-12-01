// Backup: everything to one file and back.
//
// The file carries only the truth (keystrokes, words, when, how the text was
// chosen). On import every number is worked out again from the keystrokes,
// so a backup made by an older version still gives numbers that match the
// current rules.

import { fromBase64, toBase64, unpack, type PackedEvents } from '../core/session/recording.ts';
import type { AppDb, RunConfig } from './db.ts';
import { buildRow, putRun } from './runs.ts';

const FORMAT = 'typing-practice-backup';

interface PackedText {
  n: number;
  t0: number;
  dt: string;
  code: string;
  key: string;
  flags: string;
  codes: string[];
  keys: string[];
}

interface BackupRun {
  id: string;
  startedAt: number;
  mode: string;
  words: string[];
  config: RunConfig;
  aborted: boolean;
  events: PackedText;
}

export interface BackupFile {
  format: typeof FORMAT;
  v: 1;
  exportedAt: number;
  runs: BackupRun[];
}

const packedToText = (p: PackedEvents): PackedText => ({
  n: p.n,
  t0: p.t0,
  dt: toBase64(p.dt),
  code: toBase64(p.code),
  key: toBase64(p.key),
  flags: toBase64(p.flags),
  codes: p.codes,
  keys: p.keys,
});

function textToPacked(t: PackedText): PackedEvents {
  // Copy into fresh buffers so the multi-byte arrays are correctly aligned.
  const bytes = (s: string): ArrayBuffer => fromBase64(s).slice().buffer as ArrayBuffer;
  return {
    v: 1,
    n: t.n,
    t0: t.t0,
    dt: new Uint32Array(bytes(t.dt)),
    code: new Uint8Array(bytes(t.code)),
    key: new Uint16Array(bytes(t.key)),
    flags: new Uint8Array(bytes(t.flags)),
    codes: t.codes,
    keys: t.keys,
  };
}

export async function exportBackup(db: AppDb): Promise<BackupFile> {
  const rows = await db.runs.orderBy('startedAt').toArray();
  const runs: BackupRun[] = [];
  for (const row of rows) {
    const events = await db.events.get(row.id);
    if (!events) continue;
    runs.push({
      id: row.id,
      startedAt: row.startedAt,
      mode: row.mode,
      words: row.words,
      config: row.config,
      aborted: row.aborted,
      events: packedToText(events.packed),
    });
  }
  return { format: FORMAT, v: 1, exportedAt: Date.now(), runs };
}

function isBackup(file: unknown): file is BackupFile {
  if (typeof file !== 'object' || file === null) return false;
  const f = file as Partial<BackupFile>;
  return f.format === FORMAT && f.v === 1 && Array.isArray(f.runs);
}

/** Adds the runs in a backup file. Runs already present (same id) are left alone. */
export async function importBackup(db: AppDb, file: unknown): Promise<{ added: number; skipped: number }> {
  if (!isBackup(file)) throw new Error('This file is not a typing practice backup.');
  let added = 0;
  let skipped = 0;
  for (const run of file.runs) {
    if (await db.runs.get(run.id)) {
      skipped++;
      continue;
    }
    const packed = textToPacked(run.events);
    const row = buildRow({
      id: run.id,
      startedAt: run.startedAt,
      mode: run.mode,
      config: run.config,
      aborted: run.aborted,
      recording: { words: run.words, events: unpack(packed) },
    });
    await putRun(db, row, packed);
    added++;
  }
  return { added, skipped };
}

/** Deletes every run and every saved setting. Cannot be undone. */
export async function wipe(db: AppDb): Promise<void> {
  await db.transaction('rw', db.runs, db.events, db.kv, async () => {
    await Promise.all([db.runs.clear(), db.events.clear(), db.kv.clear()]);
  });
}
