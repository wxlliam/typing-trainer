// Prints how much typing the model needs before it finds planted weaknesses.
// Run with: npm run sim:report

import { COMMON_BIGRAMS, hits, pickFrom, record, runTypist } from '../src/core/sim/experiment.ts';

const SEEDS = 10;
const SIZES = [3000, 6000, 12000, 25000, 50000, 100000];
const POOLS = [
  { label: 'common pairs (top 60)', pool: 60 },
  { label: 'less common pairs (top 150)', pool: 150 },
];
const EFFECTS = [
  { label: '35% slower', log: 0.3 },
  { label: '16% slower', log: 0.15 },
];

const mean = (xs: number[]): number => xs.reduce((p, q) => p + q, 0) / xs.length;
const minutes = (keys: number): string => `${Math.round(keys / 300)} min`; // ~60 wpm

console.log('Each cell: planted slow pairs found in the top 15, out of 10 (average of 10 pretend typists).\n');
for (const { label: poolLabel, pool } of POOLS) {
  for (const { label, log } of EFFECTS) {
    console.log(`${poolLabel}, ${label}`);
    for (const n of SIZES) {
      const found: number[] = [];
      for (let seed = 1; seed <= SEEDS; seed++) {
        const planted = pickFrom(COMMON_BIGRAMS, pool, 10, seed * 31);
        const model = runTypist({ spec: { seed, slowBigrams: record(planted, log) }, keystrokes: n });
        found.push(hits(model.rankBigrams(), planted, 15));
      }
      console.log(`  ${String(n).padStart(6)} keys (${minutes(n).padStart(7)}): ${mean(found).toFixed(1)} / 10`);
    }
    console.log();
  }
}

console.log('False alarms: pairs flagged as more than 5% slow for a typist with NO planted weakness.');
for (const n of [12000, 50000, 100000]) {
  const rates: number[] = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const ranked = runTypist({ spec: { seed }, keystrokes: n }).rankBigrams();
    rates.push(ranked.filter((r) => r.speedLcb > 0.05).length / ranked.length);
  }
  console.log(`  ${String(n).padStart(6)} keys: ${(mean(rates) * 100).toFixed(1)}% of pairs`);
}

console.log('\nSlow letters: 2 planted (22% slower), found in the top 3.');
for (const n of [3000, 6000, 12000]) {
  const found: number[] = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const planted = pickFrom([...'etaoinshrdlucmfwypgbvk'], 22, 2, seed * 17);
    const model = runTypist({ spec: { seed, slowLetters: record(planted, 0.2) }, keystrokes: n });
    found.push(hits(model.rankLetters(), planted, 3));
  }
  console.log(`  ${String(n).padStart(6)} keys (${minutes(n).padStart(7)}): ${mean(found).toFixed(1)} / 2`);
}

console.log('\nError-prone pairs: 5 planted (12% miss rate vs 3% normal), found in the top 10.');
for (const n of [12000, 25000, 50000, 100000]) {
  const found: number[] = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const planted = pickFrom(COMMON_BIGRAMS, 60, 5, seed * 13);
    const model = runTypist({ spec: { seed, errBigrams: record(planted, 0.12) }, keystrokes: n });
    found.push(hits(model.rankErrorBigrams(), planted, 10));
  }
  console.log(`  ${String(n).padStart(6)} keys (${minutes(n).padStart(7)}): ${mean(found).toFixed(1)} / 5`);
}
