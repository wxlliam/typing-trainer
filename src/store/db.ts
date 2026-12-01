// The browser database (IndexedDB, through Dexie).
//
// Two things are truth: each run's raw keystrokes and the words that were on
// screen. Everything else in a run row (numbers, histograms) is worked out
// from those and can be worked out again.

import Dexie, { type Table } from 'dexie';
import type { AimConfig } from '../core/gen/generator.ts';
import type { ErrorType } from '../core/model/errors.ts';
import type { Metrics } from '../core/session/metrics.ts';
import type { PackedEvents } from '../core/session/recording.ts';

/** How the text of a run was chosen. Stored with every run so runs can be compared fairly. */
export interface RunConfig {
  seed: number;
  /** -1 easiest .. 0 natural .. +1 worst, as the run ended. */
  slider: number;
  /** True when the text was anything but plain natural text at any point in the run. */
  adaptive: boolean;
  /** The full aim settings as the run ended. Runs from before aimed text have none. */
  aim?: AimConfig;
}

export interface RunRow {
  id: string;
  /** Wall-clock time of the first key, ms since 1970. */
  startedAt: number;
  mode: string;
  words: string[];
  config: RunConfig;
  /** A "fair" run: natural, un-aimed text. Only these count toward records and trends. */
  eligible: boolean;
  /** Ended by restarting rather than finishing. */
  aborted: boolean;
  metrics: Metrics;
  gapHist: number[];
  errorTypes: Partial<Record<ErrorType, number>>;
  coreVersion: number;
}

export interface EventsRow {
  runId: string;
  packed: PackedEvents;
}

export interface KvRow {
  key: string;
  value: unknown;
}

export class AppDb extends Dexie {
  runs!: Table<RunRow, string>;
  events!: Table<EventsRow, string>;
  kv!: Table<KvRow, string>;

  constructor(name = 'typing-practice') {
    super(name);
    this.version(1).stores({ runs: 'id, startedAt', events: 'runId', kv: 'key' });
  }
}
