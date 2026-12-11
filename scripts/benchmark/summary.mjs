// Scoring and summing up a benchmark run (scripts/benchmark.mjs), kept apart
// from the network so test/benchmark.test.mjs can check it.
import {CATEGORIES} from './pages.mjs';

const words = text => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

// One answer from POST /v1/fetch (or its poll), scored. A page counts as read
// only when the request succeeded, the page was the site's content, and its
// markdown holds one of the page's markers and enough words.
export function score(page, answer, {latencyS, http}) {
  const data = answer?.data ?? {};
  const markdown = typeof data.markdown === 'string' ? data.markdown : '';
  const lower = markdown.toLowerCase();
  const marker = page.markers.some(text => lower.includes(text.toLowerCase()));
  const count = words(markdown);
  const succeeded = answer?.status === 'succeeded';
  const content = answer?.page_status === 'content';
  const read = succeeded && content && marker && count >= page.minWords;
  const breakdown = answer?.credits?.breakdown ?? null;
  // What the request costs at list price: its breakdown (shown for unmetered
  // keys too, which are charged nothing), capped at its reservation.
  const listed = breakdown ? ['step_credits', 'captcha_credits', 'traffic_credits', 'extract_credits']
    .reduce((sum, part) => sum + Number(breakdown[part] ?? 0), 0) : null;
  const max = answer?.credits?.max;
  const credits = listed === null ? Number(answer?.credits?.charged ?? 0) : Number.isFinite(max) && max !== null ? Math.min(listed, max) : listed;
  return {
    page: page.id, category: page.category, http, read,
    why: read ? null : !succeeded ? `failed: ${answer?.error?.code ?? `http ${http}`}` : !content ? `page_status ${answer?.page_status}`
      : !marker ? 'marker missing' : `only ${count} words`,
    latency_s: Math.round(latencyS * 10) / 10, credits,
    step: breakdown?.step ?? null, captcha: (breakdown?.captcha_credits ?? 0) > 0, traffic_mb: breakdown?.traffic_mb ?? null,
    words: count, fetch_id: answer?.id ?? null,
  };
}

const quantile = (values, q) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const value = sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
  return Math.round(value * 10) / 10;
};

// Wilson score interval for k of n, in percent: what the rate could be.
export function wilson(k, n, z = 1.96) {
  if (!n) return null;
  const p = k / n;
  const centre = p + z * z / (2 * n);
  const spread = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  const scale = 1 + z * z / n;
  return [Math.max(0, Math.round((centre - spread) / scale * 1000) / 10), Math.min(100, Math.round((centre + spread) / scale * 1000) / 10)];
}

function figures(rows, usdPerCredit) {
  const read = rows.filter(row => row.read);
  const credits = read.map(row => row.credits);
  // Every charge of the run, failed reads that were still billed included,
  // spread over the pages that were read: what a read page really cost.
  const charged = rows.reduce((sum, row) => sum + row.credits, 0);
  return {
    requests: rows.length, read: read.length,
    read_pct: rows.length ? Math.round(read.length / rows.length * 1000) / 10 : null,
    read_pct_range: wilson(read.length, rows.length),
    p50_s: quantile(read.map(row => row.latency_s), 0.5), p90_s: quantile(read.map(row => row.latency_s), 0.9),
    credits_p50: quantile(credits, 0.5),
    credits_per_read: read.length ? Math.round(charged / read.length * 10) / 10 : null,
    usd_per_1000_reads: read.length && usdPerCredit ? Math.round(charged / read.length * usdPerCredit * 1000 * 100) / 100 : null,
  };
}

// The published summary: per category and overall, with how the run was made.
// Pages are named in `pages` (the method); results are per category only.
// A request with no final answer (unresolved: its cost unknown) is left out
// of every figure and counted apart, so it can neither pass nor cheapen a run.
export function summarize(all, {pages, startedAt, finishedAt, api, release, rounds, usdPerCredit, pack}) {
  const rows = all.filter(row => !row.unresolved);
  return {
    run: {started_at: startedAt, finished_at: finishedAt, api, release, rounds, requests: rows.length, unresolved: all.length - rows.length,
      usd_per_credit: usdPerCredit, pack},
    overall: figures(rows, usdPerCredit),
    categories: CATEGORIES.map(category => ({...category, ...figures(rows.filter(row => row.category === category.id), usdPerCredit),
      sites: [...new Set(pages.filter(entry => entry.category === category.id).map(entry => new URL(entry.url).hostname.replace(/^www\./, '')))]}))
      .filter(category => category.requests > 0),
    steps: Object.entries(rows.filter(row => row.read).reduce((counts, row) => ({...counts, [row.step]: (counts[row.step] ?? 0) + 1}), {}))
      .map(([step, read]) => ({step, read})).sort((a, b) => b.read - a.read),
  };
}
