// The platform side of POST /v1/fetch: everything about a fetch except doing
// it. The engine (karthikbala/fetchx-engine) fetches; this module decides what
// a job may cost, reserves credits for it, settles it exactly once when it
// finishes, and serves results to the project that owns them.
//
//   submit   reserve (in one transaction with a pending settlement row), send
//            the job with the cost tiers the reservation covers, settle at once
//            if it finished, release if the engine refused it.
//   submitNext   the same for the page after an earlier request's: a new job,
//            reserved, charged and released like any other.
//   settle   once per job id: charge the winning step's price (at most the
//            reservation) or release; queue the customer webhook.
//   reconcile   settle jobs whose event never came, and release reservations
//            for jobs the engine never started.
//   startBatchItem   the same as submit for one item of a batch (fetch/batches.mjs):
//            claimed in the reservation's transaction, started paced.
//
// The engine never sees prices, credits or users: only the project id as an
// opaque tenant, and allowed_steps.
import {randomBytes, randomUUID} from 'node:crypto';
import {GatewayError, fail} from '../policy.mjs';
import {keyLimitError, keyLimitState, keyLineage, publicLimits} from './key-limits.mjs';
import {Sealer} from '../crypto.mjs';
import {BILLED_STEPS, STEPS, extractCredits, priceOf, priceParts, worstCaseOf} from '../billing/ledger.mjs';
import {budget} from '../budgets.mjs';
import {blockedHosts, explainUrlRefusal} from './destination.mjs';

// Credits one request may reserve and requests at once per project are
// budgets (src/budgets.mjs), adjustable in the admin portal.
export const DEFAULT_LIMITS = Object.freeze({
  maxCredits: 100_000,
  // The engine's response cap; the worst case of a residential step pays for it.
  maxWireBytes: 30_000_000,
  // A job's deadline before the engine answers (its longest timeout_ms, 300 s
  // for a request with actions, plus slack).
  provisionalDeadlineMs: 320_000,
  // How long after its deadline a job with no event is looked up.
  settleGraceMs: 30_000,
  metadataDays: 90,
});
// What a page read deeper than 10 screens may load (the engine's PAGE_DEPTH):
// 2.5 MB more for each screen past 10, up to 150 MB. A caller's own `scroll`
// sets the depth; a next page's depth is its replay, which only the engine
// knows, so it reserves for the deepest. Residential traffic is paid per MB, so
// the reservation covers it.
export const PAGE_DEPTH = Object.freeze({screens: 10, wireBytes: 2_500_000, maxWireBytes: 150_000_000});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Batch items' own idempotency keys (fetch/batches.mjs); refused on single requests.
const ITEM_KEY_PREFIX = 'batch.';
// A batch item taken (or its batch stopped) between the runner's pick and its claim.
const CLAIM_LOST = Symbol('claim_lost');
// A batch item whose full reservation the balance cannot cover while the
// project's other requests hold credits: it waits for them to settle.
const CREDITS_WAIT = Symbol('credits_wait');

export async function initFetchFront(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS fetch_settlements (
      request uuid PRIMARY KEY,
      project text NOT NULL,
      key_id text,
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
      error_code text,
      step text,
      captcha boolean NOT NULL DEFAULT false,
      credits_max bigint,
      credits_charged bigint NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      deadline timestamptz,
      settled_at timestamptz
    );
    -- The winning step's wire bytes, for the price breakdown results show.
    ALTER TABLE fetch_settlements ADD COLUMN IF NOT EXISTS wire_bytes bigint;
    -- Whether the request reads its page into JSON (a next page inherits it),
    -- and how much page text the models read on success.
    ALTER TABLE fetch_settlements ADD COLUMN IF NOT EXISTS extract boolean NOT NULL DEFAULT false;
    ALTER TABLE fetch_settlements ADD COLUMN IF NOT EXISTS extract_tokens integer;
    -- What the row bills: an engine job (fetch), or a browser session
    -- (browser_session, fetch/browser-sessions.mjs), settled from its receipt.
    ALTER TABLE fetch_settlements ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'fetch';
    CREATE INDEX IF NOT EXISTS fetch_settlements_project_created ON fetch_settlements (project, created_at);
    CREATE INDEX IF NOT EXISTS fetch_settlements_pending ON fetch_settlements (deadline) WHERE status = 'pending';
    -- The call (request_id, X-Request-Id) that started the job, so support can
    -- find a job from the id a caller quotes. Null for batch items.
    ALTER TABLE fetch_settlements ADD COLUMN IF NOT EXISTS request_id text;
    -- A console key's spend this day and month (its credit limits, fetch/key-limits.mjs).
    CREATE INDEX IF NOT EXISTS fetch_settlements_key_created ON fetch_settlements (key_id, created_at) WHERE key_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS webhook_secrets (
      project text PRIMARY KEY,
      secret bytea NOT NULL,
      rotated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      request uuid PRIMARY KEY REFERENCES fetch_settlements (request) ON DELETE CASCADE,
      project text NOT NULL,
      url bytea NOT NULL,
      attempts int NOT NULL DEFAULT 0,
      next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      delivered_at timestamptz,
      gave_up_at timestamptz,
      last_error text,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS webhook_deliveries_due ON webhook_deliveries (next_attempt_at)
      WHERE delivered_at IS NULL AND gave_up_at IS NULL;
  `);
}

const invalid = (field, reason) => Object.assign(new GatewayError('invalid_request', 400), {details: {field, ...(reason ? {reason} : {})}});
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export class FetchFront {
  // engine: an EngineClient. onSettled(id) runs after a settlement that queued a webhook.
  // batches: the BatchService, whose hooks run inside settlement transactions (set after construction).
  constructor({store, config, ledger, engine, limits = {}, onSettled = () => {}}) {
    Object.assign(this, {store, config, ledger, engine, onSettled});
    this.batches = null;
    this.limits = {...DEFAULT_LIMITS, ...config.fetchLimits, ...limits};
    this.sealer = new Sealer(config.sealingKey);
    this.blocked = blockedHosts(config);
  }

  // ---------- admission ----------

  // What the platform itself checks: the parts of the request it bills from.
  // Everything else is the engine's to validate.
  #billingInput(raw) {
    if (!plain(raw)) throw invalid('body');
    const maxCredits = raw.max_credits ?? null;
    if (maxCredits !== null && (!Number.isSafeInteger(maxCredits) || maxCredits < 1 || maxCredits > this.limits.maxCredits)) {
      throw invalid('max_credits', `1 to ${this.limits.maxCredits}`);
    }
    const method = typeof raw.method === 'string' ? raw.method.toUpperCase() : 'GET';
    const deeper = Number.isSafeInteger(raw.scroll) ? Math.max(0, raw.scroll - PAGE_DEPTH.screens) : 0;
    return {maxCredits, method, extract: raw.extract !== undefined && raw.extract !== null, maxWireBytes: deeper ? Math.min(this.#deepestWireBytes(),
      this.limits.maxWireBytes + PAGE_DEPTH.wireBytes * deeper) : this.limits.maxWireBytes};
  }

  #deepestWireBytes() { return Math.max(this.limits.maxWireBytes, PAGE_DEPTH.maxWireBytes); }

  // The platform's own checks on one request body (what it bills from), for
  // a batch's items before they are queued.
  billingCheck(raw) { this.#billingInput(raw); }

  // The most any step could cost this request: the ceiling of its reservation.
  #ceiling({maxCredits, method, maxWireBytes, extract}) {
    const table = this.ledger.prices;
    const worst = Math.max(...STEPS.map(step => worstCaseOf(table, step, {captcha: method === 'GET', maxWireBytes, extract})));
    return Math.min(maxCredits ?? Infinity, worst, budget(this.config, 'fetch.maxCreditsPerRequest'));
  }

  // What a request would reserve while it runs: the most it can cost
  // (POST /v1/estimate shows it as credits.hold). Throws like submit on a bad max_credits.
  holdFor(raw) { return this.#ceiling(this.#billingInput(raw)); }

  // waitMs: how long a synchronous request waits before it answers pending
  // (the engine's 60 s when left out; the MCP tools wait less, src/mcp/tools.mjs).
  // onReplay(envelope): called when the idempotency key already had a job, so
  // nothing new started and nothing new is charged (the MCP tools say so).
  async submit(project, raw, {keyId = null, requestId = null, waitMs, onReplay = null} = {}) {
    const billing = this.#billingInput(raw);
    if (typeof raw.idempotency_key === 'string' && raw.idempotency_key.startsWith(ITEM_KEY_PREFIX)) {
      throw invalid('idempotency_key', `keys starting with ${ITEM_KEY_PREFIX} belong to batch items`);
    }
    try {
      return await this.#start(project, billing, {keyId, requestId, onReplay},
        (id, allowed) => this.engine.startJob({id, tenant: project, request: raw, allowed_steps: allowed, ...(waitMs === undefined ? {} : {wait_ms: waitMs})}));
    } catch (error) {
      throw explainUrlRefusal(error, raw.url, {blocked: this.blocked});
    }
  }

  // One batch item: a fetch like submit's, but claimed (marked running) in
  // the transaction that reserves for it, and started paced, so the engine
  // refuses it with host_busy when its host has no free slot. Returns the
  // view, or null when the item was no longer queued.
  async startBatchItem(project, raw, {keyId = null, batch, index}) {
    const billing = this.#billingInput(raw);
    let replayed = null;
    const view = await this.#start(project, billing, {keyId, claim: (client, id) => this.batches.claim(client, {batch, index}, id),
      waitForCredits: true, onReplay: envelope => { replayed = envelope.job.id; }},
    (id, allowed) => this.engine.startJob({id, tenant: project, request: raw, allowed_steps: allowed, paced: true, wait_ms: 0}));
    // The key already had a job (a restart after an uncertain start): the item is that job.
    if (replayed) await this.batches.linkExisting({batch, index}, replayed);
    return view;
  }

  // The page after request `previous` (POST /v1/fetch/{id}/next). The engine
  // builds it from the earlier request, so only what may change per page is
  // sent; a next page is always a GET, which sets the reservation's ceiling.
  async submitNext(project, previous, raw = {}, {keyId = null, requestId = null} = {}) {
    // A next page reads its page into JSON when the earlier one did.
    const earlier = UUID.test(previous ?? '') ? (await this.store.pool.query(
      'SELECT extract FROM fetch_settlements WHERE request = $1 AND project = $2', [previous, project])).rows[0] : null;
    const billing = {...this.#billingInput(raw), method: 'GET', maxWireBytes: this.#deepestWireBytes(), extract: earlier?.extract === true};
    return this.#start(project, billing, {keyId, requestId},
      (id, allowed) => this.engine.startNextJob(previous, {id, tenant: project, request: raw, allowed_steps: allowed}));
  }

  // Reserves for a new job, then send(id, allowed_steps) starts it on the engine.
  // claim(client, id), when given, runs in the reservation's transaction; when
  // it returns false the job is dropped before anything is held or sent (null).
  // waitForCredits: rather than start with less than its full reservation while
  // other requests of the workspace hold credits, refuse with credits_busy (a
  // batch item waits for them; it never runs with fewer steps than it could).
  async #start(project, billing, {keyId, requestId = null, claim = null, waitForCredits = false, onReplay = null}, send) {
    const id = randomUUID();
    const table = this.ledger.prices;
    const metered = this.ledger.metered(project);
    // Why allowed_steps is empty, so the engine's budget_too_low can be told
    // back to the caller as the reason it really is. Refusing here instead would
    // stop idempotent replays of finished jobs from returning their results.
    const admission = {reserved: null, available: null, held: false, busy: null, cap: null, key: null};
    let allowed = null;
    const reserved = await this.store.tx(async client => {
      await this.ledger.lock(client, project);
      const running = (await client.query(`SELECT count(*)::int AS n FROM fetch_settlements WHERE project = $1 AND status = 'pending' AND kind <> 'captcha'`,
        [project])).rows[0].n;
      await client.query(`INSERT INTO fetch_settlements (request, project, key_id, deadline, extract, request_id)
        VALUES ($1, $2, $3, clock_timestamp() + make_interval(secs => $4), $5, $6)`,
        [id, project, keyId, this.limits.provisionalDeadlineMs / 1000, billing.extract, requestId]);
      if (claim && !(await claim(client, id))) throw CLAIM_LOST;
      const cap = this.concurrencyLimit(project);
      if (running >= cap) {
        admission.busy = running;
        admission.cap = cap;
        allowed = [];
        return;
      }
      if (!metered) return;
      const balance = await this.ledger.balance(project, client);
      admission.available = balance.available;
      if (balance.held) {
        admission.held = true;
        allowed = [];
        return;
      }
      const ceiling = this.#ceiling(billing);
      // Other requests of the workspace (any of its projects) hold credits.
      if (waitForCredits && balance.reserved > 0 && balance.available < ceiling) throw CREDITS_WAIT;
      // A key with its own credit limit reserves no more than the limit has
      // left; a batch item waits for the key's running requests first.
      const key = await keyLimitState(client, keyId);
      if (key.room < Math.min(ceiling, balance.available)) {
        admission.key = key;
        if (waitForCredits && key.held > 0) throw CREDITS_WAIT;
      }
      const credits = Math.min(ceiling, balance.available, key.room);
      if (credits >= 1) {
        await this.ledger.hold(client, {project, request: id, credits});
        await client.query('UPDATE fetch_settlements SET credits_max = $2 WHERE request = $1', [id, credits]);
        admission.reserved = credits;
      }
      // A step is allowed when it and the least extraction can cost both fit.
      const least = billing.extract ? extractCredits(table, 0) : 0;
      allowed = STEPS.filter(step => table[step] + least <= (admission.reserved ?? 0));
    }).then(() => true, error => {
      if (error === CLAIM_LOST) return false;
      if (error === CREDITS_WAIT) throw new GatewayError('credits_busy', 429);
      throw error;
    });
    if (!reserved) return null;

    let answer;
    try {
      answer = await send(id, allowed);
    } catch (error) {
      // Refused, or never sent: nothing ran, so nothing is owed. A call that
      // may have reached the engine stays pending for the reconciler.
      if (error.fromEngine || error.sent === false) await this.#discard(id);
      if (error.code === 'budget_too_low') throw this.#budgetError(error, billing, admission);
      if (error.code === 'job_id_conflict') fail('unavailable', 503);
      if (error.code === 'extract_unavailable') {
        error.details = {...error.details, retry_after_seconds: 300};
      }
      throw error;
    }
    const {envelope} = answer;
    if (envelope.created === false) {
      // The idempotency key already has a job: show that one, start nothing.
      await this.#discard(id);
      onReplay?.(envelope);
      return this.#viewOf(project, envelope);
    }
    await this.store.pool.query('UPDATE fetch_settlements SET deadline = $2 WHERE request = $1 AND status = $3',
      [id, envelope.deadline, 'pending']);
    return this.#viewOf(project, envelope);
  }

  #budgetError(error, billing, {held, busy, cap, available, key}) {
    const {maxCredits} = billing;
    // details.limit names the limit that was reached (GET /v1/me concurrency).
    if (busy !== null) {
      return Object.assign(new GatewayError('too_many_requests', 429),
        {details: {limit: 'requests', max: cap, running: busy, retry_after_seconds: 5}});
    }
    if (held) return new GatewayError('payment_hold', 402);
    const table = this.ledger.prices;
    const planned = (error.details?.planned_steps ?? []).filter(step => STEPS.includes(step));
    const least = billing.extract ? extractCredits(table, 0) : 0;
    const minimum = Math.min(...(planned.length ? planned : STEPS).map(step => table[step])) + least;
    // The request's own max_credits, or the per-request budget, is below the cheapest planned step.
    if (Math.min(maxCredits ?? Infinity, budget(this.config, 'fetch.maxCreditsPerRequest')) < minimum) {
      return Object.assign(new GatewayError('max_credits_too_low', 402), {details: {min_credits: minimum}});
    }
    // The key's own day or month limit, not the balance, left too little.
    if (key && key.room < minimum) return keyLimitError(key, minimum);
    return Object.assign(new GatewayError('insufficient_credits', 402), {details: {available: available ?? 0, needed: minimum}});
  }

  // Drops a job that never started: its reservation and its settlement row,
  // and puts a batch item back in its queue.
  async #discard(id) {
    let queued = false;
    await this.store.tx(async client => {
      await this.ledger.release(client, {request: id});
      const deleted = await client.query(`DELETE FROM fetch_settlements WHERE request = $1 AND status = 'pending'`, [id]);
      if (deleted.rowCount === 1 && this.batches) queued = await this.batches.discarded(client, id);
    });
    if (queued) this.onSettled(id);
  }

  // ---------- settlement ----------

  // Settles a finished job once: charges the winning step (never more than the
  // reservation) or releases it, and queues the webhook. A job the platform
  // does not know, or one for another project, is ignored. Returns the row.
  async settle(id, {tenant, status, error_code: errorCode = null, usage = null, webhook_url: webhookUrl = null}) {
    if (!UUID.test(id ?? '') || !['succeeded', 'failed'].includes(status)) return null;
    let queued = false;
    let item = false;
    const row = await this.store.tx(async client => {
      const current = (await client.query('SELECT * FROM fetch_settlements WHERE request = $1 FOR UPDATE', [id])).rows[0];
      if (!current || current.kind !== 'fetch' || (tenant !== undefined && current.project !== tenant)) return null;
      if (current.status !== 'pending') return current;
      let charged = 0;
      const step = status === 'succeeded' && BILLED_STEPS.includes(usage?.step) ? usage.step : null;
      const captcha = step !== null && usage.captcha_solved === true;
      const wireBytes = step !== null && Number.isSafeInteger(usage.wire_bytes) && usage.wire_bytes >= 0 ? usage.wire_bytes : null;
      // The page text read for extract; a request with extract whose job read
      // nothing (the site's 404) pays no extraction.
      const extractTokens = step !== null && Number.isSafeInteger(usage.extract?.page_tokens) && usage.extract.page_tokens >= 0
        ? usage.extract.page_tokens : null;
      if (step && this.ledger.metered(current.project) && current.credits_max !== null) {
        const price = priceOf(this.ledger.prices, {step, captchaSolved: captcha, wireBytes: wireBytes ?? 0, extractTokens});
        charged = await this.ledger.charge(client, {project: current.project, request: id, step,
          credits: Math.min(price, Number(current.credits_max)), captcha, keyId: current.key_id});
      } else {
        await this.ledger.release(client, {request: id});
      }
      const updated = (await client.query(`UPDATE fetch_settlements SET status = $2, error_code = $3, step = $4, captcha = $5,
        credits_charged = $6, wire_bytes = $7, extract_tokens = $8, settled_at = clock_timestamp() WHERE request = $1 RETURNING *`,
      [id, status, status === 'succeeded' ? null : errorCode, step, captcha, charged, wireBytes, extractTokens])).rows[0];
      if (typeof webhookUrl === 'string' && webhookUrl) {
        await client.query('INSERT INTO webhook_deliveries (request, project, url) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
          [id, current.project, this.sealer.seal(webhookUrl)]);
        queued = true;
      }
      // A batch item takes the job's outcome; its batch may be done.
      const batch = await this.batches?.settled(client, updated);
      if (batch?.webhook) queued = true;
      item = !!batch?.item;
      return updated;
    });
    if (queued) this.onSettled(id);
    if (item) this.batches.kickRunner();
    return row;
  }

  // Jobs whose event has not come by their deadline (plus grace) are read from
  // the engine: finished ones are settled, unknown ones were never started and
  // their reservation is released.
  async reconcile({limit = 100} = {}) {
    const rows = (await this.store.pool.query(`SELECT request, project FROM fetch_settlements WHERE status = 'pending' AND kind = 'fetch'
      AND deadline < clock_timestamp() - make_interval(secs => $1) ORDER BY deadline LIMIT $2`,
    [this.limits.settleGraceMs / 1000, limit])).rows;
    let settled = 0;
    for (const row of rows) {
      try {
        const envelope = await this.engine.getJob(row.project, row.request, {includeBody: false});
        if (envelope.job.status !== 'pending') {
          await this.settle(row.request, {tenant: row.project, status: envelope.job.status, error_code: envelope.job.error?.code ?? null,
            usage: envelope.usage, webhook_url: envelope.webhook_url});
          settled++;
        }
      } catch (error) {
        if (error.code === 'not_found') {
          await this.#discard(row.request);
          settled++;
        }
        // Anything else (the engine is down): try again next pass.
      }
    }
    return settled;
  }

  // ---------- reading ----------

  // Settlements by job id, with the batch item each job is (batch_id, batch_index), if any.
  async #settlementsFor(ids) {
    if (!ids.length) return new Map();
    const rows = (await this.store.pool.query(`SELECT s.*, i.batch AS batch_id, i.n AS batch_index FROM fetch_settlements s
      LEFT JOIN fetch_batch_items i ON i.request = s.request WHERE s.request = ANY($1::uuid[])`, [ids])).rows;
    return new Map(rows.map(row => [row.request, row]));
  }

  // The public FetchResult: the engine's job plus what it cost. A finished job
  // whose settlement is still pending (its event is on the way) is settled now.
  async #viewOf(project, envelope) {
    const {job} = envelope;
    let settlement = (await this.#settlementsFor([job.id])).get(job.id) ?? null;
    if (settlement?.status === 'pending' && job.status !== 'pending') {
      await this.settle(job.id, {tenant: project, status: job.status, error_code: job.error?.code ?? null,
        usage: envelope.usage, webhook_url: envelope.webhook_url});
      settlement = (await this.#settlementsFor([job.id])).get(job.id) ?? settlement;
    }
    const credits = {charged: Number(settlement?.credits_charged ?? 0),
      max: settlement?.credits_max === null || settlement?.credits_max === undefined ? null : Number(settlement.credits_max),
      balance: (await this.ledger.balance(project))?.available ?? null,
      breakdown: this.#breakdownOf(settlement)};
    const {id, status, page_status: pageStatus = null, idempotency_key: key, url, created_at: createdAt, finished_at: finishedAt, tags, data,
      challenge = null, attempts, skipped, fixes, error, warnings = [], ...extra} = job;
    const batch = settlement?.batch_id ? {id: settlement.batch_id, index: settlement.batch_index} : null;
    return {id, status, page_status: pageStatus, idempotency_key: key, url, created_at: createdAt, finished_at: finishedAt, tags, data,
      credits, challenge, attempts, skipped, fixes, error, warnings, batch, ...extra};
  }

  // How the price of the step that got the data adds up (shown for unmetered
  // projects too, which are not charged it). Null unless the job succeeded.
  #breakdownOf(settlement) {
    if (settlement?.status !== 'succeeded' || !BILLED_STEPS.includes(settlement.step) || settlement.wire_bytes === null
      || settlement.wire_bytes === undefined) return null;
    return priceParts(this.ledger.prices, {step: settlement.step, captchaSolved: settlement.captcha, wireBytes: Number(settlement.wire_bytes),
      extractTokens: settlement.extract_tokens === null || settlement.extract_tokens === undefined ? null : Number(settlement.extract_tokens)});
  }

  // The credits the project can spend now, for GET /v1/balance: its
  // workspace's (shared by every project of the workspace), with what a credit
  // costs in USD. Unmetered projects have no workspace and no balance.
  async balance(project) {
    const balance = await this.ledger.balance(project);
    const usd = {usd_per_credit: balance ? await this.ledger.usdPerCredit(balance.workspace) : null, currency: 'USD'};
    return balance ? {workspace_id: balance.workspace, credits: balance.available, reserved: balance.reserved, trial: balance.trial,
      purchased: balance.purchased, payment_hold: balance.held, ...usd}
      : {workspace_id: null, credits: null, reserved: 0, trial: 0, purchased: 0, payment_hold: false, ...usd};
  }

  // The workspace a project spends from (null: unmetered).
  async workspaceOf(project) {
    return this.ledger.metered(project) ? this.ledger.workspaceOf(project) : null;
  }

  // Requests a project may have running at once, of any kind (browser sessions
  // included): the project's own maxConcurrentRequests (platform config), else
  // the budget for all.
  concurrencyLimit(project) {
    return this.config.projects?.[project]?.maxConcurrentRequests ?? budget(this.config, 'fetch.maxConcurrentPerProject');
  }

  // The project's concurrency limit and what runs now, for GET /v1/me. Running
  // requests are those admission counts: every request still unsettled,
  // batch items and browser sessions included, captchas (fetch/captchas.mjs) not.
  async concurrency(project) {
    const running = (await this.store.pool.query(`SELECT count(*)::int AS n FROM fetch_settlements WHERE project = $1 AND status = 'pending' AND kind <> 'captcha'`,
      [project])).rows[0].n;
    return {requests: {limit: this.concurrencyLimit(project), running}};
  }

  async get(project, id, {includeBody = true} = {}) {
    return this.#viewOf(project, await this.engine.getJob(project, id, {includeBody}));
  }

  async list(project, query = {}) {
    const page = await this.engine.listJobs(project, query);
    const settlements = await this.#settlementsFor(page.items.map(item => item.id));
    return {...page, items: page.items.map(({id, status, url, created_at: createdAt, ...rest}) => ({id, status, url, created_at: createdAt,
      credits: {charged: Number(settlements.get(id)?.credits_charged ?? 0)}, ...rest}))};
  }

  async content(project, id, kind = 'body') {
    return this.engine.content(project, id, kind === 'body' ? 'content' : 'screenshot');
  }

  async remove(project, id) {
    await this.engine.remove(project, id);
  }

  // The calling key's credit limits and expiry, with what it has used (GET /v1/me).
  async keyLimits(keyId) { return publicLimits(await keyLimitState(this.store.pool, keyId)); }

  // A request's network capture, as the engine stores it (capture is free, so nothing here bills).
  networkList(project, id, query = {}) { return this.engine.networkList(project, id, query); }
  networkHar(project, id, query = {}) { return this.engine.networkHar(project, id, query); }
  networkCall(project, id, index, query = {}) { return this.engine.networkCall(project, id, index, query); }
  networkBody(project, id, index) { return this.engine.networkBody(project, id, index); }

  // ---------- saved site logins ----------

  // The engine keeps them, sealed, and signs in with them; the platform only
  // passes them on for the project. A login is not a fetch: nothing is billed.
  async listLogins(project) { return {items: await this.engine.listLogins(project)}; }
  getLogin(project, id) { return this.engine.getLogin(project, id); }
  saveLogin(project, body) {
    if (!plain(body)) throw invalid('body', 'a JSON object');
    return this.engine.createLogin(project, body);
  }
  updateLogin(project, id, body) {
    if (!plain(body)) throw invalid('body', 'a JSON object');
    return this.engine.updateLogin(project, id, body);
  }
  removeLogin(project, id) { return this.engine.removeLogin(project, id); }

  // How many of a project's jobs finished in a period, for /v1/usage (browser
  // sessions are in its by_step, not here); keyIds: only those made with these
  // console keys (null: all).
  async counts(project, {from, to, keyIds = null}) {
    return (await this.store.pool.query(`SELECT count(*) FILTER (WHERE status = 'succeeded')::int AS succeeded,
        count(*) FILTER (WHERE status = 'failed')::int AS failed FROM fetch_settlements
      WHERE project = $1 AND kind = 'fetch' AND created_at >= $2 AND created_at < $3 AND ($4::text[] IS NULL OR key_id = ANY($4::text[]))`,
    [project, from, to, keyIds])).rows[0];
  }

  // The keys GET /v1/usage?key_id= counts (the key and its lineage), or null
  // when the project has no such key.
  usageKeys(project, keyId) { return keyLineage(this.store.pool, project, keyId); }

  // ---------- webhooks and retention ----------

  async webhookSecret(project, {rotate = false} = {}) {
    const existing = (await this.store.pool.query('SELECT secret FROM webhook_secrets WHERE project = $1', [project])).rows[0];
    if (existing && !rotate) return this.sealer.open(existing.secret);
    const secret = 'whsec_' + randomBytes(24).toString('base64url');
    await this.store.pool.query(`INSERT INTO webhook_secrets (project, secret) VALUES ($1, $2)
      ON CONFLICT (project) DO UPDATE SET secret = EXCLUDED.secret, rotated_at = now()`, [project, this.sealer.seal(secret)]);
    return secret;
  }

  // Settled jobs are kept as long as the engine keeps the job itself.
  async prune() {
    await this.store.pool.query(`DELETE FROM fetch_settlements WHERE status <> 'pending'
      AND created_at < now() - make_interval(days => $1)`, [this.limits.metadataDays]);
  }
}
