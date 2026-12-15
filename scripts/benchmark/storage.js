import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertManifest } from './plan.js';

export const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function syncDir(dir) {
  if (process.platform === 'win32') return;
  const fd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

export function atomicJson(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
    syncDir(path.dirname(file));
  } finally { fs.rmSync(temporary, { force: true }); }
}

export function runDirectory(root, id) {
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(id ?? '') || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id)) throw new Error('Invalid run ID. Use 1–48 lowercase letters, digits, underscores or hyphens.');
  return path.join(root, id);
}

export function acquireLock(root, now = Date.now) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const lock = path.join(root, '.live-lock');
  try { fs.mkdirSync(lock, { mode: 0o700 }); } catch (error) {
    if (error.code === 'EEXIST') throw new Error('A live benchmark may be active. See README before removing a stale lock.');
    throw error;
  }
  try { atomicJson(path.join(lock, 'owner.json'), { pid: process.pid, at: now() }); } catch (err) {
    fs.rmSync(lock, { recursive: true, force: true });
    throw err;
  }
  return () => fs.rmSync(lock, { recursive: true, force: true });
}

export function createRun(root, id, manifest, now) {
  const dir = runDirectory(root, id);
  if (fs.existsSync(dir)) throw new Error('Run ID already exists. Use resume or choose a new ID.');
  if (!manifest.comparable) throw new Error('Infeasible cohort. Run a common workload with matching per-task budgets.');
  const stage = fs.mkdtempSync(path.join(root, '.new-'));
  try {
    atomicJson(path.join(stage, 'manifest.json'), manifest);
    atomicJson(path.join(stage, 'state.json'), {
      version: 1, manifestHash: manifest.manifestHash, startedAt: now(), finishedAt: null, verification: null, halt: null, entries: [],
    });
    fs.renameSync(stage, dir);
    syncDir(root);
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  return readRun(root, id);
}

export function readRun(root, id) {
  const dir = runDirectory(root, id);
  const manifest = readJson(path.join(dir, 'manifest.json'));
  assertManifest(manifest);
  const state = readJson(path.join(dir, 'state.json'));
  const known = new Set(manifest.requests.map(r => r.id));
  if (state.version !== 1 || state.manifestHash !== manifest.manifestHash || !Array.isArray(state.entries) ||
      state.entries.some(e => !known.has(e.id) || typeof e.result?.kind !== 'string') ||
      new Set(state.entries.map(e => e.id)).size !== state.entries.length) throw new Error('Checkpoint does not match this run.');
  return { manifest, state, save: () => atomicJson(path.join(dir, 'state.json'), state) };
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const LEDGER_VERSION = 1;

export function admit(root, policy, job, now) {
  const file = path.join(root, '.reservations.json');
  const ledger = fs.existsSync(file) ? readJson(file) : { version: LEDGER_VERSION, events: [] };
  if (ledger.version !== LEDGER_VERSION || !Array.isArray(ledger.events) || ledger.events.some(e =>
    ![e.at, e.requests, e.tokens, e.output].every(n => Number.isSafeInteger(n) && n >= 0) || e.at > now)) {
    throw new Error('Quota ledger is invalid or the wall clock moved backwards. Not sending a request.');
  }
  ledger.events = ledger.events.filter(e => e.at + DAY > now).sort((a, b) => a.at - b.at);
  const rules = [
    ['requests', MINUTE, policy.requestsPerMinute],
    ['requests', DAY, policy.requestsPerDay],
    ['tokens', MINUTE, policy.tokensPerMinute],
    ['tokens', DAY, policy.tokensPerDay],
    ['output', MINUTE, policy.outputTokensPerMinute],
    ['output', MINUTE, job.outputLimit, e => e.model === job.model],
  ];
  let nextAt = now;
  for (const [metric, window, limit, filter = () => true] of rules) {
    if (!limit) continue; // Catalog probes consume one request, with no model or generation budget.
    if (job.reserve[metric] > limit) throw new Error('Request would exceed a limit even in an empty quota window.');
    const relevant = ledger.events.filter(e => e.at + window > now && filter(e));
    let total = relevant.reduce((sum, e) => sum + e[metric], job.reserve[metric]);
    for (const e of relevant) {
      if (total <= limit) break;
      total -= e[metric];
      nextAt = Math.max(nextAt, e.at + window);
    }
  }
  if (nextAt > now) return { admitted: false, nextAt };
  ledger.events.push({ at: now, model: job.model ?? null, ...job.reserve });
  atomicJson(file, ledger);
  return { admitted: true };
}
