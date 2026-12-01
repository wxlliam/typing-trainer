import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { MODEL_VERSION, WeaknessModel } from '../core/model/model.ts';
import { commitRun } from '../core/model/observe.ts';
import { deriveRun } from '../core/session/derive.ts';
import { replay } from '../core/session/recording.ts';
import { REF_FREQ } from '../core/sim/experiment.ts';
import { exportBackup, importBackup, wipe } from './backup.ts';
import { AppDb } from './db.ts';
import { loadModel, rebuildModel } from './rebuild.ts';
import { listRuns, loadRecording, saveRun } from './runs.ts';
import { fakeRecording } from './testkit.ts';

let dbCount = 0;
const freshDb = (): AppDb => new AppDb(`test-${Date.now()}-${dbCount++}`);
const config = (seed: number) => ({ seed, slider: 0, adaptive: false });

async function seedRuns(db: AppDb, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await saveRun(db, { recording: fakeRecording(100 + i), startedAt: 1_700_000_000_000 + i * 60_000, config: config(100 + i), aborted: false });
  }
}

describe('saving runs', () => {
  it('replaying a stored run gives exactly the stored numbers', async () => {
    const db = freshDb();
    const row = await saveRun(db, { recording: fakeRecording(1), startedAt: 1, config: config(1), aborted: false });
    const stored = await loadRecording(db, row.id);
    expect(replay(stored).metrics).toEqual(row.metrics);
    expect(row.metrics.words).toBe(60);
    expect(row.metrics.accuracy).toBeLessThan(100);
  });

  it('lists runs oldest first', async () => {
    const db = freshDb();
    await saveRun(db, { recording: fakeRecording(2, 5), startedAt: 2000, config: config(2), aborted: false });
    await saveRun(db, { recording: fakeRecording(3, 5), startedAt: 1000, config: config(3), aborted: true });
    const runs = await listRuns(db);
    expect(runs.map((r) => r.startedAt)).toEqual([1000, 2000]);
    expect(runs[0]!.aborted).toBe(true);
  });

  it('marks natural, un-aimed text as a fair run', async () => {
    const db = freshDb();
    const fair = await saveRun(db, { recording: fakeRecording(4, 5), startedAt: 1, config: config(4), aborted: false });
    const aimed = await saveRun(db, { recording: fakeRecording(5, 5), startedAt: 2, config: { seed: 5, slider: 0.6, adaptive: true }, aborted: false });
    expect(fair.eligible).toBe(true);
    expect(aimed.eligible).toBe(false);
  });
});

describe('backup', () => {
  it('export, wipe, import brings everything back exactly', async () => {
    const db = freshDb();
    await seedRuns(db, 3);
    const before = await listRuns(db);
    const modelBefore = (await rebuildModel(db, REF_FREQ)).toJSON();

    // Through text and back, as a real file would go.
    const file: unknown = JSON.parse(JSON.stringify(await exportBackup(db)));
    await wipe(db);
    expect(await listRuns(db)).toEqual([]);

    const result = await importBackup(db, file);
    expect(result).toEqual({ added: 3, skipped: 0 });
    expect(await listRuns(db)).toEqual(before);
    for (const row of before) expect(replay(await loadRecording(db, row.id)).metrics).toEqual(row.metrics);
    expect((await rebuildModel(db, REF_FREQ)).toJSON()).toEqual(modelBefore);
  });

  it('importing the same backup twice adds nothing the second time', async () => {
    const db = freshDb();
    await seedRuns(db, 2);
    const file = await exportBackup(db);
    expect(await importBackup(db, file)).toEqual({ added: 0, skipped: 2 });
    expect(await listRuns(db)).toHaveLength(2);
  });

  it('refuses a file that is not a backup', async () => {
    const db = freshDb();
    await expect(importBackup(db, { hello: 'world' })).rejects.toThrow(/not a typing practice backup/i);
    await expect(importBackup(db, null)).rejects.toThrow(/not a typing practice backup/i);
  });
});

describe('the model and storage', () => {
  it('rebuilding from stored keystrokes equals the model that learned live', async () => {
    const db = freshDb();
    const live = new WeaknessModel({ refFreq: REF_FREQ });
    for (let i = 0; i < 3; i++) {
      const recording = fakeRecording(200 + i);
      const derived = deriveRun(recording);
      commitRun(live, derived.obs, derived.words);
      await saveRun(db, { recording, startedAt: 1000 + i, config: config(200 + i), aborted: false });
    }
    expect((await rebuildModel(db, REF_FREQ)).toJSON()).toEqual(live.toJSON());
  });

  it('uses the saved copy when it is current and rebuilds when a run was added', async () => {
    const db = freshDb();
    await seedRuns(db, 2);
    const first = await loadModel(db, REF_FREQ);
    expect(first.toJSON()).toEqual((await rebuildModel(db, REF_FREQ)).toJSON());

    // Tamper with the saved copy: a current copy must be trusted as-is...
    const saved = (await db.kv.get('model'))!.value as { json: { paceHistory: number[] } };
    saved.json.paceHistory = [42];
    await db.kv.put({ key: 'model', value: saved });
    expect((await loadModel(db, REF_FREQ)).paceHistory).toEqual([42]);

    // ...but after a new run it is out of date and must be rebuilt.
    await saveRun(db, { recording: fakeRecording(300), startedAt: 9_999_999_999_999, config: config(300), aborted: false });
    const rebuilt = await loadModel(db, REF_FREQ);
    expect(rebuilt.paceHistory).not.toEqual([42]);
    expect(rebuilt.toJSON()).toEqual((await rebuildModel(db, REF_FREQ)).toJSON());
  });

  it('rebuilds when the saved copy is from an older model version', async () => {
    const db = freshDb();
    await seedRuns(db, 1);
    await loadModel(db, REF_FREQ);
    const saved = (await db.kv.get('model'))!.value as { modelVersion: number; json: { paceHistory: number[] } };
    saved.modelVersion = MODEL_VERSION - 1;
    saved.json.paceHistory = [42];
    await db.kv.put({ key: 'model', value: saved });
    expect((await loadModel(db, REF_FREQ)).paceHistory).not.toEqual([42]);
  });
});
