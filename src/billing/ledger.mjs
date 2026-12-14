// One credit ledger per workspace (billing/workspaces.mjs): every project of a
// workspace spends from its one balance, which is
//   trial credits granted (control_workspaces.trial_credits)
//   + live purchases (paid_credit_grants, written by Stripe and UPI checkout)
//   + adjustments (opening balances, operator corrections)
//   - charges (successful requests in any of its projects)
//   - open reservations (requests still running in any of its projects).
// Charges and reservations also record their project and key, so usage is
// reported per project and per key. A job reserves up to its ceiling before the
// engine starts it, and is charged only if it succeeds, at the price of the
// step that got the data (at most the reservation). Everything else is
// released. An active payment hold (dispute, refund in progress) stops new
// spending in the whole workspace. src/fetch/front.mjs drives this.
import {fail} from '../policy.mjs';
import {trialCredits} from './trial.mjs';
import {PACK_OFFERS} from '../control-stripe-broker-protocol.mjs';

export const STEPS = Object.freeze(['http', 'http_residential', 'browser', 'browser_residential']);
// A browser session (fetch/browser-sessions.mjs) is billed once, when it ends,
// at a flat price per route class (plus residential traffic).
export const SESSION_STEPS = Object.freeze(['browser_session', 'browser_session_residential']);
// An answer from the cache (max_age_seconds): the project's own earlier
// result, copied, with nothing sent to the site. Engine contract 1.24.
export const CACHE_STEP = 'cache';
// Every step a successful fetch can be billed at.
export const BILLED_STEPS = Object.freeze([...STEPS, CACHE_STEP]);
export const DEFAULT_PRICES = Object.freeze({
  http: 1,
  http_residential: 5,
  browser: 10,
  browser_residential: 25,
  browser_session: 10,
  browser_session_residential: 25,
  captcha: 10,
  // A captcha task (POST /v1/captchas, fetch/captchas.mjs): a captcha the
  // caller met in its own crawler, solved; charged only once it is ready.
  captcha_task: 10,
  // Karthik chose 1 credit per cached page (2026-12-11), like Firecrawl's maxAge hit.
  cache: 1,
  // Residential bandwidth is paid per GB, so large pages pay for it.
  residential_included_mb: {http_residential: 1, browser_residential: 5, browser_session_residential: 5},
  residential_overage_per_mb: 5,
  // Reading a page into JSON (`extract`): per started unit of page text the
  // models read, in tokens of 4 characters, up to what the engine reads.
  extract: 10,
  extract_unit_tokens: 25_000,
  extract_max_tokens: 150_000,
});
const MB = 1_000_000;

export function prices(config) {
  const custom = config?.pricing ?? {};
  const merged = {...DEFAULT_PRICES, ...custom,
    residential_included_mb: {...DEFAULT_PRICES.residential_included_mb, ...custom.residential_included_mb}};
  for (const key of [...BILLED_STEPS, ...SESSION_STEPS, 'captcha', 'captcha_task', 'residential_overage_per_mb', 'extract']) {
    if (!Number.isSafeInteger(merged[key]) || merged[key] < 0 || merged[key] > 100_000) fail('pricing_configuration_invalid', 500);
  }
  for (const key of ['extract_unit_tokens', 'extract_max_tokens']) {
    if (!Number.isSafeInteger(merged[key]) || merged[key] < 1 || merged[key] > 10_000_000) fail('pricing_configuration_invalid', 500);
  }
  return merged;
}

// Extraction's price for the page text the models read: every started unit,
// at least one, up to the most the engine reads. null: no extraction.
export function extractCredits(table, tokens) {
  if (tokens === null || tokens === undefined) return 0;
  const read = Math.min(Number.isSafeInteger(tokens) && tokens > 0 ? tokens : 0, table.extract_max_tokens);
  return Math.max(1, Math.ceil(read / table.extract_unit_tokens)) * table.extract;
}

// How the price of one successful step adds up: the step, a solved captcha,
// residential traffic past what the step includes (per started MB), and the
// page text read for `extract`. Bytes are the wire bytes of that step;
// extractTokens is null when the request had no extract.
export function priceParts(table, {step, captchaSolved = false, wireBytes = 0, extractTokens = null}) {
  const included = table.residential_included_mb[step];
  const bytes = Number.isSafeInteger(wireBytes) && wireBytes > 0 ? wireBytes : 0;
  const traffic = included !== undefined && bytes > included * MB
    ? Math.ceil((bytes - included * MB) / MB) * table.residential_overage_per_mb : 0;
  return {step, step_credits: table[step], captcha_credits: captchaSolved ? table.captcha : 0, traffic_mb: Math.round(bytes / (MB / 10)) / 10,
    included_mb: included ?? null, traffic_credits: traffic,
    extract_tokens: extractTokens === null || extractTokens === undefined ? null : Math.max(0, extractTokens),
    extract_credits: extractCredits(table, extractTokens)};
}

// The price of one successful step.
export function priceOf(table, options) {
  const parts = priceParts(table, options);
  return parts.step_credits + parts.captcha_credits + parts.traffic_credits + parts.extract_credits;
}

// The most a step can cost given the response size cap, and with extract, the
// most page text the engine reads.
export function worstCaseOf(table, step, {captcha = false, maxWireBytes, extract = false}) {
  return priceOf(table, {step, captchaSolved: captcha && step.startsWith('browser'), wireBytes: maxWireBytes,
    extractTokens: extract ? table.extract_max_tokens : null});
}

// The credit packs on sale, smallest first: credits and their price in USD
// (card) and INR (UPI), in currency units, and what one credit costs in USD.
export const PACKS = Object.freeze(Object.values(Object.values(PACK_OFFERS).reduce((packs, offer) => {
  const pack = packs[offer.credits] ??= {credits: offer.credits, usd: null, inr: null, usd_per_credit: null};
  pack[offer.currency] = offer.amountMinor / 100;
  if (offer.currency === 'usd') pack.usd_per_credit = offer.amountMinor / 100 / offer.credits;
  return packs;
}, {})).sort((a, b) => a.credits - b.credits).map(pack => Object.freeze(pack)));

// GET /v1/prices (no key): the price table in credits, the credit packs, and
// the trial credits a new account gets (null when no credit policy is configured).
export function pricesView(table, trial) {
  const step = (name, residential, browser, routeClasses) => ({credits: table[name], residential, browser,
    route_classes: routeClasses, included_mb: table.residential_included_mb[name] ?? null});
  return {
    unit: 'credits',
    steps: {
      http: step('http', false, false, ['direct', 'datacenter']),
      http_residential: step('http_residential', true, false, ['residential']),
      browser: step('browser', false, true, ['direct', 'datacenter']),
      browser_residential: step('browser_residential', true, true, ['residential']),
    },
    browser_sessions: {
      datacenter: step('browser_session', false, true, ['datacenter']),
      residential: step('browser_session_residential', true, true, ['residential']),
    },
    captcha: {credits: table.captcha},
    captcha_tasks: {credits: table.captcha_task},
    // A page answered from the cache (max_age_seconds), whatever step first got it.
    cache: {credits: table.cache},
    traffic: {credits_per_mb: table.residential_overage_per_mb},
    extract: {credits: table.extract, unit_tokens: table.extract_unit_tokens, max_tokens: table.extract_max_tokens,
      max_credits: extractCredits(table, table.extract_max_tokens)},
    packs: PACKS.map(pack => ({...pack})),
    trial_credits: trial,
    pricing_url: 'https://fetchx.ai/pricing',
  };
}

export async function initLedger(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS credit_adjustments (
      id bigserial PRIMARY KEY,
      workspace text NOT NULL REFERENCES control_workspaces (id),
      -- The project an adjustment was made for before credits moved to workspaces.
      project text,
      kind text NOT NULL CHECK (kind IN ('opening', 'operator')),
      credits bigint NOT NULL,
      note text NOT NULL,
      actor text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS credit_adjustments_opening ON credit_adjustments (project) WHERE kind = 'opening';
    CREATE INDEX IF NOT EXISTS credit_adjustments_workspace ON credit_adjustments (workspace);
    CREATE TABLE IF NOT EXISTS credit_reservations (
      request uuid PRIMARY KEY,
      workspace text NOT NULL,
      project text NOT NULL,
      credits bigint NOT NULL CHECK (credits > 0),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    DROP INDEX IF EXISTS credit_reservations_project;
    CREATE INDEX IF NOT EXISTS credit_reservations_workspace ON credit_reservations (workspace);
    CREATE TABLE IF NOT EXISTS credit_charges (
      request uuid PRIMARY KEY,
      workspace text NOT NULL,
      project text NOT NULL,
      step text NOT NULL,
      credits bigint NOT NULL CHECK (credits > 0),
      captcha boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS credit_charges_project_created ON credit_charges (project, created_at);
    CREATE INDEX IF NOT EXISTS credit_charges_workspace_created ON credit_charges (workspace, created_at);
    -- The console key whose request it was (fetch_settlements.key_id), for
    -- GET /v1/usage?key_id=. Charges from before the column take it from their
    -- settlement while that is still kept.
    ALTER TABLE credit_charges ADD COLUMN IF NOT EXISTS key_id text;
    CREATE INDEX IF NOT EXISTS credit_charges_key_created ON credit_charges (key_id, created_at) WHERE key_id IS NOT NULL;
    DO $$ BEGIN
      IF to_regclass('fetch_settlements') IS NOT NULL THEN
        UPDATE credit_charges c SET key_id = s.key_id FROM fetch_settlements s
          WHERE s.request = c.request AND c.key_id IS NULL AND s.key_id IS NOT NULL;
      END IF;
    END $$;
  `);
}

const balanceSql = `
  SELECT w.trial_credits::bigint AS trial,
    COALESCE((SELECT sum(credits) FROM paid_credit_grants g
      WHERE g.workspace = w.id AND g.revoked_at IS NULL AND g.credits IS NOT NULL), 0)::bigint AS purchased,
    COALESCE((SELECT sum(credits) FROM credit_adjustments j WHERE j.workspace = w.id), 0)::bigint AS adjusted,
    COALESCE((SELECT sum(credits) FROM credit_charges c WHERE c.workspace = w.id), 0)::bigint AS charged,
    COALESCE((SELECT sum(credits) FROM credit_reservations r WHERE r.workspace = w.id), 0)::bigint AS reserved,
    EXISTS (SELECT 1 FROM paid_credit_payment_holds h WHERE h.workspace = w.id AND h.cleared_at IS NULL) AS held
  FROM control_workspaces w WHERE w.id = $1`;

export class Ledger {
  constructor({store, config}) {
    this.store = store;
    this.config = config;
    // project -> workspace. A project never changes workspace.
    this.workspaces = new Map();
  }

  get prices() { return prices(this.config); }

  publicPrices() {
    let trial = null;
    try { trial = trialCredits(this.config); } catch { /* no valid credit policy: no trial to show */ }
    return pricesView(this.prices, trial);
  }

  // Projects provisioned in config (not through the console) are unmetered.
  metered(project) { return typeof project === 'string' && project.startsWith('cp_'); }

  // The workspace whose balance a metered project spends.
  async workspaceOf(project, client = this.store.pool) {
    const known = this.workspaces.get(project);
    if (known) return known;
    const workspace = (await client.query('SELECT workspace FROM control_projects WHERE id = $1', [project])).rows[0]?.workspace;
    if (!workspace) fail('credit_account_unavailable', 503);
    this.workspaces.set(project, workspace);
    return workspace;
  }

  // The balance a project can spend: its workspace's. null: unmetered.
  async balance(project, client = this.store.pool) {
    if (!this.metered(project)) return null;
    return this.workspaceBalance(await this.workspaceOf(project, client), client);
  }

  async workspaceBalance(workspace, client = this.store.pool) {
    const row = (await client.query(balanceSql, [workspace])).rows[0];
    if (!row) fail('credit_account_unavailable', 503);
    const total = Number(row.trial) + Number(row.purchased) + Number(row.adjusted) - Number(row.charged);
    return {
      workspace,
      credits: total,
      reserved: Number(row.reserved),
      available: Math.max(0, total - Number(row.reserved)),
      trial: Number(row.trial),
      purchased: Number(row.purchased),
      held: row.held,
    };
  }

  // What one credit costs in USD for this workspace: the list price of the pack
  // it bought last (in either currency), else of the smallest pack. Trial and
  // operator credits are not counted: they were not bought.
  async usdPerCredit(workspace) {
    const smallest = PACKS.find(pack => pack.usd_per_credit !== null)?.usd_per_credit ?? null;
    const last = (await this.store.pool.query(`SELECT credits FROM paid_credit_grants
      WHERE workspace = $1 AND revoked_at IS NULL AND credits IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1`, [workspace])).rows[0];
    const pack = last ? PACKS.find(item => item.credits === Number(last.credits)) : null;
    return pack?.usd_per_credit ?? smallest;
  }

  // Serialises admissions for the project's workspace (so for every project
  // spending its balance) until the caller's transaction ends.
  async lock(client, project) {
    const key = this.metered(project) ? 'credits:' + await this.workspaceOf(project, client) : 'credits:' + project;
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
  }

  // Holds `credits` for a job until it is charged or released. Call under lock()
  // after checking balance(); runs in the caller's transaction.
  async hold(client, {project, request, credits}) {
    if (!Number.isSafeInteger(credits) || credits < 1) fail('invalid_request', 400);
    await client.query('INSERT INTO credit_reservations (request, workspace, project, credits) VALUES ($1, $2, $3, $4)',
      [request, await this.workspaceOf(project, client), project, credits]);
  }

  // Charges a successful job (never more than it reserved) and closes its
  // reservation. Idempotent per job.
  async charge(client, {project, request, step, credits, captcha = false, keyId = null}) {
    if (!this.metered(project)) return 0;
    const reservation = (await client.query('DELETE FROM credit_reservations WHERE request = $1 RETURNING credits', [request])).rows[0];
    const amount = Math.min(credits, Number(reservation?.credits ?? credits));
    if (amount > 0) {
      await client.query(`INSERT INTO credit_charges (request, workspace, project, step, credits, captcha, key_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (request) DO NOTHING`,
      [request, await this.workspaceOf(project, client), project, step, amount, captcha, keyId]);
    }
    return amount;
  }

  async release(client, {request}) {
    await client.query('DELETE FROM credit_reservations WHERE request = $1', [request]);
  }

  // One project's usage. keyIds: only the charges of requests made with these
  // console keys (null: all).
  async usage(project, {from, to, keyIds = null}) {
    const pool = this.store.pool;
    const where = 'project = $1 AND created_at >= $2 AND created_at < $3 AND ($4::text[] IS NULL OR key_id = ANY($4::text[]))';
    const values = [project, from, to, keyIds];
    const byStep = (await pool.query(`SELECT step, count(*)::int AS requests, sum(credits)::bigint AS credits
      FROM credit_charges WHERE ${where} GROUP BY step ORDER BY step`,
    values)).rows.map(row => ({step: row.step, requests: row.requests, credits: Number(row.credits)}));
    const captcha = (await pool.query(`SELECT count(*)::int AS requests FROM credit_charges WHERE ${where} AND captcha`, values)).rows[0].requests;
    const daily = (await pool.query(`SELECT to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS date,
        count(*)::int AS requests, sum(credits)::bigint AS credits
      FROM credit_charges WHERE ${where} GROUP BY 1 ORDER BY 1`,
    values)).rows.map(row => ({date: row.date, requests: row.requests, credits: Number(row.credits)}));
    return {by_step: byStep, captcha_solved: captcha, daily, credits: byStep.reduce((sum, row) => sum + row.credits, 0)};
  }

  // What each project of a workspace used in [from, to): every project, most
  // credits first (projects that used nothing too).
  async usageByProject(workspace, {from, to}) {
    const rows = (await this.store.pool.query(`SELECT p.id, p.name, p.status, COALESCE(u.requests, 0)::int AS requests,
        COALESCE(u.credits, 0)::bigint AS credits
      FROM control_projects p LEFT JOIN (SELECT project, count(*) AS requests, sum(credits) AS credits FROM credit_charges
        WHERE workspace = $1 AND created_at >= $2 AND created_at < $3 GROUP BY project) u ON u.project = p.id
      WHERE p.workspace = $1 ORDER BY credits DESC, p.created_at, p.id`, [workspace, from, to])).rows;
    return rows.map(row => ({project_id: row.id, name: row.name, status: row.status, requests: row.requests, credits: Number(row.credits)}));
  }

  // Operator correction, written to the audit trail by the caller. project:
  // the project it is for, if any (kept as history).
  async adjust(client, {workspace, project = null, credits, note, actor}) {
    if (!Number.isSafeInteger(credits) || credits === 0 || !note) fail('invalid_request', 400);
    if (!(await client.query('SELECT id FROM control_workspaces WHERE id = $1', [workspace])).rowCount) fail('credit_account_unavailable', 503);
    await client.query(`INSERT INTO credit_adjustments (workspace, project, kind, credits, note, actor) VALUES ($1, $2, 'operator', $3, $4, $5)`,
      [workspace, project, credits, note.slice(0, 300), actor]);
  }
}
