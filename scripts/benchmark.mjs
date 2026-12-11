// The public benchmark (fetchx.ai/benchmark): reads the pages in
// scripts/benchmark/pages.mjs through the public API, as a customer would,
// for a few rounds, and sums up how many came back as the real page, how long
// they took and what they cost (scripts/benchmark/summary.mjs). It spends
// credits, so run it on purpose, with a capped key, and only on Karthik's OK.
//
//   node scripts/benchmark.mjs [--rounds 3] [--budget 2500] [--only id,id]
//     [--api https://app.fetchx.ai] [--key-file <file>] [--out benchmark-out]
//     [--pack 150000] [--dry-run]
//   node scripts/benchmark.mjs --publish <out>/<run>/summary.json
//
// The key is read from --key-file (or FX_API_KEY_FILE) and never printed.
// Each request has its own idempotency key, so a lost answer is sent again
// under the same key and never runs or charges twice. --dry-run prints the
// requests and calls nothing. A run writes <out>/<run>/results.jsonl (one row
// per request, with its fetch id, never the page) and summary.json; --publish
// copies a summary to website/src/data/benchmark.json, which the page shows.
import {mkdir, readFile, writeFile, appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PAGES} from './benchmark/pages.mjs';
import {score, summarize} from './benchmark/summary.mjs';
import {PACKS} from '../src/billing/ledger.mjs';

const args = process.argv.slice(2);
const flag = name => {
  const at = args.indexOf(`--${name}`);
  if (at === -1) return false;
  args.splice(at, 1);
  return true;
};
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  if (at === -1) return fallback;
  const [, value] = args.splice(at, 2);
  if (value === undefined) throw new Error(`--${name} needs a value`);
  return value;
};
const publish = option('publish', null);
const rounds = Number(option('rounds', '3'));
const budget = Number(option('budget', '2500'));
const only = option('only', null)?.split(',').map(id => id.trim()).filter(Boolean) ?? null;
const api = option('api', process.env.FX_API_URL ?? 'https://app.fetchx.ai').replace(/\/$/, '');
const keyFile = option('key-file', process.env.FX_API_KEY_FILE ?? null);
const out = option('out', 'benchmark-out');
const packCredits = Number(option('pack', '150000'));
const dryRun = flag('dry-run');
// The most one page may cost; the run stops before a page that could pass the budget.
const PAGE_CEILING = 200;
const TIMEOUT_MS = 150_000;

if (args.length || !Number.isInteger(rounds) || rounds < 1 || rounds > 10 || !(budget > 0)) {
  console.error(`usage: see the top of scripts/benchmark.mjs${args.length ? ` (unknown: ${args.join(' ')})` : ''}`);
  process.exit(2);
}

if (publish) {
  const summary = JSON.parse(await readFile(publish, 'utf8'));
  if (!summary.run || !Array.isArray(summary.categories)) throw new Error(`${publish} is not a benchmark summary`);
  const target = new URL('../website/src/data/benchmark.json', import.meta.url);
  await writeFile(target, `${JSON.stringify({published: true, ...summary}, null, 2)}\n`);
  console.log(`website/src/data/benchmark.json now shows the run of ${summary.run.started_at}`);
  process.exit(0);
}

const unknown = (only ?? []).filter(id => !PAGES.some(page => page.id === id));
if (unknown.length) {
  console.error(`no page ${unknown.join(', ')}`);
  process.exit(2);
}
const pages = PAGES.filter(page => !only || only.includes(page.id));
const pack = PACKS.find(entry => entry.credits === packCredits);
if (!pack) {
  console.error(`--pack must be one of ${PACKS.map(entry => entry.credits).join(', ')}`);
  process.exit(2);
}
const run = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const request = (page, round) => ({url: page.url, formats: ['markdown'], timeout_ms: TIMEOUT_MS, max_credits: PAGE_CEILING,
  idempotency_key: `bench-${run}-${page.id}-r${round}`, tags: ['benchmark']});
// Each round visits the pages in another order, so no site always goes first.
const order = round => pages.map((page, n) => ({page, n})).sort((a, b) => ((a.n * 7 + round * 13) % pages.length) - ((b.n * 7 + round * 13) % pages.length))
  .map(entry => entry.page);

if (dryRun) {
  for (let round = 1; round <= rounds; round++) for (const page of order(round)) console.log(JSON.stringify(request(page, round)));
  console.log(`${pages.length * rounds} requests, at most ${pages.length * rounds * PAGE_CEILING} credits (budget ${budget})`);
  process.exit(0);
}
if (!keyFile) {
  console.error('--key-file (or FX_API_KEY_FILE) is required');
  process.exit(2);
}
const key = (await readFile(keyFile, 'utf8')).trim();
const headers = {authorization: `Bearer ${key}`, 'content-type': 'application/json', 'user-agent': 'fetchx-benchmark/1'};
const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });

async function call(method, path, body) {
  const response = await fetch(`${api}${path}`, {method, headers, ...(body ? {body: JSON.stringify(body)} : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS + 60_000)});
  let json = null;
  try { json = await response.json(); } catch { /* not JSON */ }
  return {status: response.status, json, retryAfter: Number(response.headers.get('retry-after')) || null};
}

// Sends one page and waits for its result. A lost answer, a 5xx without one,
// and a 429 (which starts nothing) are sent again under the same key.
async function fetchPage(body) {
  const started = Date.now();
  let answer = null;
  for (let tries = 0; tries < 6; tries++) {
    try {
      answer = await call('POST', '/v1/fetch', body);
    } catch {
      await sleep(5_000);
      continue;
    }
    if (answer.status === 429) {
      await sleep(1000 * (answer.json?.error?.retry_after_seconds ?? answer.retryAfter ?? 10));
      continue;
    }
    if (answer.status >= 500 && !answer.json?.id) {
      await sleep(5_000);
      continue;
    }
    break;
  }
  if (!answer) return {answer: null, http: 0, latencyS: (Date.now() - started) / 1000, unresolved: true};
  let {json} = answer;
  // Still running: read it until it is done.
  while (json?.status === 'pending' && Date.now() - started < 6 * 60_000) {
    await sleep(5_000);
    try {
      const polled = await call('GET', `/v1/fetch/${json.id}`);
      if (polled.json?.id) json = polled.json;
    } catch { /* try again */ }
  }
  // No job we could read to its end (every answer lost, or still pending):
  // it may still have run and been charged.
  const unresolved = !json?.id ? answer.status >= 500 || answer.status === 429 : json.status === 'pending';
  return {answer: json, http: answer.status, latencyS: (Date.now() - started) / 1000, unresolved};
}

const health = await fetch(`${api}/healthz`).then(response => response.json()).catch(() => ({}));
const dir = join(out, run);
await mkdir(dir, {recursive: true});
const startedAt = new Date().toISOString();
const rows = [];
let spent = 0;
let stopped = false;
for (let round = 1; round <= rounds && !stopped; round++) {
  for (const page of order(round)) {
    if (spent + PAGE_CEILING > budget) {
      console.log(`stopped: ${spent} credits spent, the next page could pass the budget of ${budget}`);
      stopped = true;
      break;
    }
    const {answer, http, latencyS, unresolved} = await fetchPage(request(page, round));
    const row = {round, ...score(page, answer, {latencyS, http}), ...(unresolved ? {unresolved: true} : {})};
    rows.push(row);
    spent += row.credits;
    await appendFile(join(dir, 'results.jsonl'), `${JSON.stringify(row)}\n`);
    // Its outcome is unknown, so it may have cost its whole ceiling: count
    // that against the budget and stop, rather than send more on a guess.
    if (unresolved) {
      spent += PAGE_CEILING - row.credits;
      console.log(`stopped: ${page.id} round ${round} has no final answer (idempotency key ${request(page, round).idempotency_key}); `
        + 'read it with GET /v1/fetch before running again. Its ceiling counts as spent.');
      stopped = true;
      break;
    }
    console.log(`r${round} ${page.id.padEnd(14)} ${row.read ? 'read' : 'MISS'} ${String(row.latency_s).padStart(6)} s ${String(row.credits).padStart(4)} cr ${row.step ?? ''} ${row.why ?? ''}`);
  }
}
const summary = summarize(rows, {pages, startedAt, finishedAt: new Date().toISOString(), api, release: health.release ?? null, rounds,
  usdPerCredit: pack.usd_per_credit, pack: {credits: pack.credits, usd: pack.usd}});
await writeFile(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
for (const entry of [{name: 'All pages', ...summary.overall}, ...summary.categories]) {
  console.log(`${entry.name.padEnd(38)} ${entry.read}/${entry.requests} read (${entry.read_pct}%), p50 ${entry.p50_s} s, p90 ${entry.p90_s} s, `
    + `${entry.credits_per_read} credits per page read, $${entry.usd_per_1000_reads} per 1,000`);
}
console.log(`${spent} credits spent; ${join(dir, 'summary.json')}`);
