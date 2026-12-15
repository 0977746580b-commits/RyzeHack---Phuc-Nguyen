// Render a separate review report; never modify historical artifacts or checkpoints.
import path from 'node:path';
import { RUNS } from './run.js';
import { renderReport, validateReview } from './report.js';
import { readJson, readRun } from './storage.js';

try {
  const [, , id, file, ...extra] = process.argv;
  if (!id || !file || extra.length) throw new Error('Usage: node scripts/benchmark/apply-review.js <run-id> <review.json>');
  const { manifest, state } = readRun(RUNS, id);
  const review = readJson(path.resolve(file));
  console.log(renderReport(manifest, state, validateReview(manifest, state, review), review.method));
} catch (error) {
  console.error(`Benchmark review: ${error.message}`);
  process.exitCode = 1;
}
