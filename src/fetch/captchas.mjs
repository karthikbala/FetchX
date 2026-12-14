// The platform side of captcha tasks (POST /v1/captchas): a captcha a caller
// met in its own crawler, solved by the engine (karthikbala/fetchx-engine,
// contract 1.26) from what the caller's page shows, and answered with the
// token or text to send the site.
//
// A task bills as one row of fetch_settlements (kind captcha): create holds
// its price, and it is charged once the engine says it is ready (billable),
// else released, so a task that could not be solved costs nothing. A task is
// settled when create's wait sees it finish, when its caller reads it, or by
// reconcile(). What it ended as is kept with the row (captcha_records.receipt,
// never the solution), so it outlives the engine's 7 days.
import {randomUUID} from 'node:crypto';
import {GatewayError, ID, fail} from '../policy.mjs';
import {sha} from '../crypto.mjs';
import {keyLimitError, keyLimitState} from './key-limits.mjs';
import {budget} from '../budgets.mjs';

export const CAPTCHA_TYPES = Object.freeze(['image', 'recaptcha_v2', 'recaptcha_v3', 'turnstile']);
export const CAPTCHA_LIMITS = Object.freeze({
  // Tasks a project may have solving at once (config.captchas.maxPerProject).
  maxPerProject: 20,
  // How long create waits before it answers 202 (async false).
  syncWaitMs: 60_000,
  // When a task still pending is settled as failed by reconcile(): the engine's
  // solves end within 3 minutes.
  deadlineMs: 600_000,
  // A task the engine does not know is lost only once its create can no longer
  // reach it: the create's own timeout is its wait (60 s at most) plus 30 s.
  createGraceMs: 120_000,
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// What a failed task says, and what to do next. Every failed task is free.
const ERRORS = {
  captcha_unsolvable: "2Captcha's workers could not solve it. Send it again; for an image, send a new picture.",
  captcha_timeout: 'It was not solved in time. Send it again.',
  captcha_task_rejected: 'The solver refused the task: check type, site_key and website_url against the page.',
  captcha_budget_exhausted: "FetchX's captcha spending limit is reached for now. Try again later.",
  captcha_account_held: 'Captcha solving is paused on FetchX\'s side. Try again in a few minutes.',
  captcha_account_rejected: 'Captcha solving is paused on FetchX\'s side. Try again in a few minutes.',
  captcha_interrupted: 'FetchX restarted while solving it. Send it again.',
  captcha_lost: 'FetchX lost track of the task. Send it again.',
};
const DEFAULT_ERROR = 'The captcha could not be solved. Send it again; if it keeps failing, check the fields against the page.';

const invalid = (field, reason) => Object.assign(new GatewayError('invalid_request', 400), {details: {field, ...(reason ? {reason} : {})}});
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const notFound = () => new GatewayError('captcha_not_found', 404);
const tooMany = details => Object.assign(new GatewayError('too_many_requests', 429), {details});
const sort = value => Array.isArray(value) ? value.map(sort)
  : plain(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sort(value[key])])) : value;

export async function initCaptchas(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS captcha_records (
      id uuid PRIMARY KEY REFERENCES fetch_settlements (request) ON DELETE CASCADE,
      project text NOT NULL,
      type text NOT NULL,
      -- What the task ended as, once settled: {state, error, finished_at}. Never its solution.
      receipt jsonb,
      idempotency_key text,
      input_hash text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS captcha_records_project ON captcha_records (project, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS captcha_records_key ON captcha_records (project, idempotency_key)
      WHERE idempotency_key IS NOT NULL;
  `);
}

export class CaptchaFront {
  constructor({store, config, ledger, engine}) {
    Object.assign(this, {store, config, ledger, engine});
    this.limits = {...CAPTCHA_LIMITS, ...config.captchas};
  }

  #limitFor(project) {
    return this.config.projects?.[project]?.maxCaptchas ?? this.limits.maxPerProject;
  }

  // The platform's fields (async, idempotency_key, max_credits) and the type;
  // the engine checks the rest of the task, naming a wrong field.
  #input(raw) {
    if (!plain(raw)) throw invalid('body');
    if (!CAPTCHA_TYPES.includes(raw.type)) throw invalid('type', CAPTCHA_TYPES.join(', '));
    for (const key of ['id', 'wait_ms']) if (key in raw) throw invalid(key, 'unknown field');
    const key = raw.idempotency_key ?? null;
    if (key !== null && (typeof key !== 'string' || !ID.test(key))) throw invalid('idempotency_key', '1 to 160 characters from A-Z a-z 0-9 _ . : -');
    if (raw.async !== undefined && typeof raw.async !== 'boolean') throw invalid('async', 'true or false');
    const maxCredits = raw.max_credits ?? null;
    if (maxCredits !== null && (!Number.isSafeInteger(maxCredits) || maxCredits < 1 || maxCredits > 100_000)) throw invalid('max_credits', '1 to 100000');
    const {idempotency_key: _key, async: wait, max_credits: _max, ...task} = raw;
    const hashed = {...raw};
    delete hashed.idempotency_key;
    delete hashed.async;
    return {task, key, maxCredits, waitMs: wait === true ? 0 : this.limits.syncWaitMs, hash: sha(JSON.stringify(sort(hashed)))};
  }

  // -> {captcha, created}: created false when the idempotency_key already has a task.
  async create(project, raw, {keyId = null, requestId = null} = {}) {
    const input = this.#input(raw);
    const id = randomUUID();
    const price = this.ledger.prices.captcha_task;
    const existing = await this.store.tx(async client => {
      await this.ledger.lock(client, project);
      if (input.key !== null) {
        const row = (await client.query(`SELECT r.id, r.input_hash, s.status, s.error_code FROM captcha_records r
          JOIN fetch_settlements s ON s.request = r.id WHERE r.project = $1 AND r.idempotency_key = $2`, [project, input.key])).rows[0];
        if (row) return row;
      }
      const running = (await client.query(`SELECT count(*)::int AS n FROM fetch_settlements
        WHERE project = $1 AND kind = 'captcha' AND status = 'pending'`, [project])).rows[0].n;
      const cap = this.#limitFor(project);
      if (running >= cap) throw tooMany({limit: 'captchas', max: cap, running, retry_after_seconds: 10});
      if (Math.min(input.maxCredits ?? Infinity, budget(this.config, 'fetch.maxCreditsPerRequest')) < price) {
        throw Object.assign(new GatewayError('max_credits_too_low', 402), {details: {min_credits: price}});
      }
      let held = null;
      if (this.ledger.metered(project) && price > 0) {
        const balance = await this.ledger.balance(project, client);
        if (balance.held) fail('payment_hold', 402);
        const key = await keyLimitState(client, keyId);
        if (key.room < price) throw keyLimitError(key, price);
        if (balance.available < price) throw Object.assign(new GatewayError('insufficient_credits', 402), {details: {available: balance.available, needed: price}});
        held = price;
        await this.ledger.hold(client, {project, request: id, credits: held});
      }
      await client.query(`INSERT INTO fetch_settlements (request, project, key_id, kind, credits_max, deadline, request_id)
        VALUES ($1, $2, $3, 'captcha', $4, clock_timestamp() + make_interval(secs => $5), $6)`,
      [id, project, keyId, held, this.limits.deadlineMs / 1000, requestId]);
      await client.query('INSERT INTO captcha_records (id, project, type, idempotency_key, input_hash) VALUES ($1, $2, $3, $4, $5)',
        [id, project, input.task.type, input.key, input.hash]);
      return null;
    });
    if (existing) {
      if (existing.input_hash !== input.hash) throw new GatewayError('idempotency_conflict', 409);
      // The key's task, read as it stands. One whose create's answer was lost is
      // never sent again: get() finds it at the engine (the caller has it now),
      // or settles it as lost, free, once its create can no longer arrive.
      return {captcha: await this.get(project, existing.id), created: false};
    }
    const task = await this.#send(project, id, input);
    if (task.state !== 'pending') await this.#settle(project, id, task);
    return {captcha: this.#view(task, await this.#record(project, id)), created: true};
  }

  // Sends a task to the engine, once, with the platform's id. One the engine
  // refused, or never got, is dropped with its hold. One whose answer was lost
  // is kept as create_uncertain: free unless its caller gets it after all (a
  // read of it, by id or by a create with the same idempotency_key).
  async #send(project, id, input) {
    let task;
    try {
      task = await this.engine.createCaptchaTask(project, {id, ...input.task, wait_ms: input.waitMs});
    } catch (error) {
      if (error.fromEngine || error.sent === false) {
        await this.#discard(id);
      } else {
        await this.store.pool.query(`UPDATE fetch_settlements SET error_code = 'create_uncertain' WHERE request = $1 AND status = 'pending'`, [id]);
      }
      if (error.fromEngine && ['captcha_unavailable', 'captcha_capacity'].includes(error.code)) {
        throw Object.assign(new GatewayError('unavailable', 503), {details: {reason: error.code === 'captcha_capacity' ? 'capacity'
          : error.details?.reason ?? 'not_configured', retry_after_seconds: error.code === 'captcha_capacity' ? 10 : 60}});
      }
      throw error;
    }
    return task;
  }

  // The caller has an uncertain task after all: it bills like any other.
  async #delivered(id) {
    await this.store.pool.query(`UPDATE fetch_settlements SET error_code = NULL
      WHERE request = $1 AND status = 'pending' AND error_code = 'create_uncertain'`, [id]);
  }

  async #discard(id) {
    await this.store.tx(async client => {
      await this.ledger.release(client, {request: id});
      await client.query(`DELETE FROM fetch_settlements WHERE request = $1 AND status = 'pending'`, [id]);
    });
  }

  // Settles a finished task once: charges its price when the engine says it
  // is billable (ready), else releases the hold. Keeps its receipt.
  async #settle(project, id, task) {
    if (task?.state !== 'ready' && task?.state !== 'failed') return;
    await this.store.tx(async client => {
      const current = (await client.query(`SELECT * FROM fetch_settlements WHERE request = $1 AND kind = 'captcha' FOR UPDATE`, [id])).rows[0];
      if (!current || current.project !== project) return;
      if (current.status === 'pending') {
        const billable = task.billable === true && current.error_code !== 'create_uncertain';
        let charged = 0;
        if (billable && this.ledger.metered(project) && current.credits_max !== null) {
          charged = await this.ledger.charge(client, {project, request: id, step: 'captcha_task',
            credits: Math.min(this.ledger.prices.captcha_task, Number(current.credits_max)), keyId: current.key_id});
        } else {
          await this.ledger.release(client, {request: id});
        }
        await client.query(`UPDATE fetch_settlements SET status = $2, error_code = $3, step = $4, credits_charged = $5,
          settled_at = clock_timestamp() WHERE request = $1`, [id, billable ? 'succeeded' : 'failed',
          billable ? null : task.error ?? current.error_code ?? 'captcha_failed', billable ? 'captcha_task' : null, charged]);
      }
      await client.query('UPDATE captcha_records SET receipt = $2 WHERE id = $1 AND receipt IS NULL',
        [id, {state: task.state, error: task.error ?? null, finished_at: task.finished_at ?? new Date().toISOString()}]);
    });
  }

  // A task the engine does not know (its create never reached it, or it is
  // older than the engine keeps): settled as failed, free.
  async #lost(project, id) {
    await this.#settle(project, id, {state: 'failed', error: 'captcha_lost', billable: false, finished_at: new Date().toISOString()});
  }

  // Tasks not settled yet: each is read from the engine and settled once it
  // has finished, or once it is past its deadline. Runs beside the fetch reconciler.
  async reconcile({limit = 100} = {}) {
    const rows = (await this.store.pool.query(`SELECT request, project, deadline < clock_timestamp() AS overdue,
        created_at < clock_timestamp() - make_interval(secs => $2) AS arrived FROM fetch_settlements
      WHERE kind = 'captcha' AND status = 'pending' AND created_at < clock_timestamp() - interval '30 seconds'
      ORDER BY created_at LIMIT $1`, [limit, this.limits.createGraceMs / 1000])).rows;
    let settled = 0;
    for (const row of rows) {
      try {
        const task = await this.#engineView(row.project, row.request);
        if (task && task.state !== 'pending') await this.#settle(row.project, row.request, task);
        else if ((task === null && row.arrived) || row.overdue) await this.#lost(row.project, row.request);
        else continue;
        settled++;
      } catch {
        // The engine is down: try again next pass.
      }
    }
    return settled;
  }

  async #record(project, id) {
    if (typeof id !== 'string' || !UUID.test(id)) return null;
    // arrived: its create can no longer be on its way to the engine.
    return (await this.store.pool.query(`SELECT r.*, s.status, s.credits_max, s.credits_charged, s.error_code,
        s.created_at < clock_timestamp() - make_interval(secs => $3) AS arrived
      FROM captcha_records r JOIN fetch_settlements s ON s.request = r.id WHERE r.id = $1 AND r.project = $2`,
    [id, project, this.limits.createGraceMs / 1000])).rows[0] ?? null;
  }

  async #engineView(project, id) {
    try {
      return await this.engine.getCaptchaTask(project, id);
    } catch (error) {
      if (error.code === 'not_found') return null;
      throw error;
    }
  }

  async get(project, id) {
    let record = await this.#record(project, id);
    if (!record) throw notFound();
    let task;
    try {
      task = await this.#engineView(project, id);
    } catch (error) {
      // The engine cannot be reached: a settled task still answers from its receipt.
      if (!record.receipt) throw error;
      task = null;
    }
    if (record.status === 'pending') {
      if (task === null) {
        // Not at the engine yet: its create may still be on the way (another
        // request with the same key, a moment ago), so it stays pending until
        // that can no longer be.
        if (!record.arrived) return this.#view(null, record);
        await this.#lost(project, id);
      } else {
        // Whoever reads it has it, so an uncertain create bills after all.
        if (record.error_code === 'create_uncertain') await this.#delivered(id);
        if (task.state === 'pending') return this.#view(task, record);
        await this.#settle(project, id, task);
      }
      record = await this.#record(project, id);
    }
    return this.#view(task, record);
  }

  // Tasks the project may have solving at once, and how many are, for GET /v1/me.
  async concurrency(project) {
    const running = (await this.store.pool.query(`SELECT count(*)::int AS n FROM fetch_settlements
      WHERE project = $1 AND kind = 'captcha' AND status = 'pending'`, [project])).rows[0].n;
    return {limit: this.#limitFor(project), running};
  }

  // The public view (docs/openapi.json Captcha). The settlement decides the
  // status: a task settled as failed never shows a solution.
  #view(task, record) {
    const receipt = record.receipt ?? null;
    const status = record.status === 'pending' ? 'pending' : record.status === 'succeeded' ? 'ready' : 'failed';
    const ready = status === 'ready';
    const code = status === 'failed' ? receipt?.error ?? record.error_code ?? 'captcha_failed' : null;
    const solution = ready && task?.state === 'ready' && task.solution ? task.solution : null;
    return {
      id: record.id,
      idempotency_key: record.idempotency_key ?? null,
      type: record.type,
      status,
      created_at: new Date(record.created_at).toISOString(),
      finished_at: status === 'pending' ? null : receipt?.finished_at ?? task?.finished_at ?? null,
      solution,
      solution_expired: ready && solution === null,
      credits: {max: record.credits_max === null || record.credits_max === undefined ? null : Number(record.credits_max),
        charged: Number(record.credits_charged ?? 0)},
      error: code ? {code, message: ERRORS[code] ?? DEFAULT_ERROR} : null,
    };
  }
}
