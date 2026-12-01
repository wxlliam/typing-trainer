// The weakness model is a cache: it can always be rebuilt by replaying every
// stored run in order. A saved copy is used only while it is current.

import { MODEL_VERSION, WeaknessModel, type ModelJSON } from '../core/model/model.ts';
import { commitRun } from '../core/model/observe.ts';
import { deriveRun } from '../core/session/derive.ts';
import type { AppDb } from './db.ts';
import { listRuns, loadRecording } from './runs.ts';

interface SavedModel {
  modelVersion: number;
  runCount: number;
  lastRunId: string | null;
  json: ModelJSON;
}

/** Replay every stored run, oldest first, into a fresh model. */
export async function rebuildModel(db: AppDb, refFreq: Map<string, number>): Promise<WeaknessModel> {
  const model = new WeaknessModel({ refFreq });
  for (const row of await listRuns(db)) {
    const derived = deriveRun(await loadRecording(db, row.id));
    commitRun(model, derived.obs, derived.words);
  }
  return model;
}

/** Save the model next to the runs it has learned from. */
export async function cacheModel(db: AppDb, model: WeaknessModel): Promise<void> {
  const runs = await listRuns(db);
  const value: SavedModel = {
    modelVersion: MODEL_VERSION,
    runCount: runs.length,
    lastRunId: runs[runs.length - 1]?.id ?? null,
    json: model.toJSON(),
  };
  await db.kv.put({ key: 'model', value });
}

/** The saved model if it matches the stored runs; otherwise rebuild and save. */
export async function loadModel(db: AppDb, refFreq: Map<string, number>): Promise<WeaknessModel> {
  const saved = (await db.kv.get('model'))?.value as SavedModel | undefined;
  const runs = await listRuns(db);
  const current =
    saved !== undefined &&
    saved.modelVersion === MODEL_VERSION &&
    saved.runCount === runs.length &&
    saved.lastRunId === (runs[runs.length - 1]?.id ?? null);
  if (current) return WeaknessModel.fromJSON(saved.json, { refFreq });
  const model = await rebuildModel(db, refFreq);
  await cacheModel(db, model);
  return model;
}
