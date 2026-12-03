// The move from per-project credits to workspaces (src/billing/workspaces.mjs),
// on the schema production had before it (test/fixtures/pre-workspaces-schema.sql):
// every ledger row keeps its project and gains the project's workspace, so each
// workspace's balance is exactly the sum of its projects' old balances, usage
// per project is unchanged, and Stripe rows move to the workspace. Anything it
// cannot map stops it before anything changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {Store} from '../src/store.mjs';
import {Ledger} from '../src/billing/ledger.mjs';

const skip = !process.env.TEST_DATABASE_URL;
const OLD_SCHEMA = new URL('./fixtures/pre-workspaces-schema.sql', import.meta.url);

// The balance one project had before workspaces (the old ledger's query).
const OLD_BALANCE = `SELECT a.granted_credits::bigint AS trial,
    COALESCE((SELECT sum(credits) FROM paid_credit_grants g WHERE g.project = a.project AND g.revoked_at IS NULL AND g.credits IS NOT NULL), 0)::bigint AS purchased,
    COALESCE((SELECT sum(credits) FROM credit_adjustments j WHERE j.project = a.project), 0)::bigint AS adjusted,
    COALESCE((SELECT sum(credits) FROM credit_charges c WHERE c.project = a.project), 0)::bigint AS charged,
    COALESCE((SELECT sum(credits) FROM credit_reservations r WHERE r.project = a.project), 0)::bigint AS reserved,
    EXISTS (SELECT 1 FROM paid_credit_payment_holds h WHERE h.project = a.project AND h.cleared_at IS NULL) AS held
  FROM control_credit_accounts a WHERE a.project = $1`;

async function oldSchema(t) {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.match(decodeURIComponent(url.pathname), /^\/gateway_test_[A-Za-z0-9_]+$/, 'explicit disposable gateway_test_* database required');
  const schema = 'workspace_migration_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Pool({connectionString: url.href, max: 1});
  await admin.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  const pool = new pg.Pool({connectionString: url.href, max: 2});
  await pool.query(await readFile(OLD_SCHEMA, 'utf8'));
  t.after(async () => {
    await pool.end();
    try { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); } finally { await admin.end(); }
  });
  return {pool, url: url.href};
}

const minutes = n => new Date(Date.UTC(2026, 10, 1, 0, n));

async function seed(pool) {
  const ids = {
    karthik: randomUUID(), solo: randomUUID(), idle: randomUUID(),
    portTrack: 'cp_' + randomUUID(), test: 'cp_' + randomUUID(), fresh: 'cp_' + randomUUID(), solo1: 'cp_' + randomUUID(),
  };
  const q = (sql, values) => pool.query(sql, values);
  for (const [id, email] of [[ids.karthik, 'owner@example.test'], [ids.solo, 'solo@example.test'], [ids.idle, 'idle@example.test']]) {
    await q('INSERT INTO control_users (id, email) VALUES ($1, $2)', [id, email]);
  }
  // Karthik: three projects (the oldest has the trial and the purchases), like production.
  const projects = [[ids.portTrack, ids.karthik, 'PortTrack', 1], [ids.test, ids.karthik, 'porttrack-test', 2],
    [ids.fresh, ids.karthik, 'New project', 3], [ids.solo1, ids.solo, 'Solo', 4]];
  for (const [id, user, name, at] of projects) {
    await q('INSERT INTO control_projects (id, user_id, name, created_at) VALUES ($1, $2, $3, $4)', [id, user, name, minutes(at)]);
    await q('INSERT INTO control_memberships (user_id, project) VALUES ($1, $2)', [user, id]);
  }
  for (const [project, granted] of [[ids.portTrack, 1000], [ids.test, 0], [ids.fresh, 0], [ids.solo1, 1000]]) {
    await q('INSERT INTO control_credit_accounts (project, granted_credits) VALUES ($1, $2)', [project, granted]);
  }
  for (const [user, project] of [[ids.karthik, ids.portTrack], [ids.solo, ids.solo1]]) {
    await q(`INSERT INTO control_trial_grant_receipts (user_id, target_credits, project, prior_granted, granted_credits)
      VALUES ($1, 1000, $2, 0, 1000)`, [user, project]);
  }
  // Purchases: three on PortTrack (one later refunded), one 3,000 grant on porttrack-test.
  const grant = (project, n, credits, amount, currency, revoked = false) => q(`INSERT INTO paid_credit_grants
    (project, account_id, mode, checkout_session_id, payment_intent_id, credits, amount_minor, currency, revoked_at)
    VALUES ($1, 'acct_live', 'live', $2, $3, $4, $5, $6, $7)`, [project, 'cs_live_' + n, 'pi_' + n, credits, amount, currency, revoked ? new Date() : null]);
  await grant(ids.portTrack, 1, 10_000, 200, 'usd');
  await grant(ids.portTrack, 2, 50_000, 75_000, 'inr');
  await grant(ids.portTrack, 3, 10_000, 17_500, 'inr');
  await grant(ids.portTrack, 4, 10_000, 200, 'usd', true);
  await grant(ids.test, 5, 10_000, 200, 'usd');
  await q(`INSERT INTO paid_credit_grants (project, account_id, mode, checkout_session_id, payment_intent_id, revoked_at)
    VALUES ($1, 'acct_live', 'live', 'cs_live_6', 'pi_6', now())`, [ids.test]);
  // Operator adjustments, charges (with keys) and running reservations.
  await q(`INSERT INTO credit_adjustments (project, kind, credits, note, actor) VALUES ($1, 'operator', -343, 'refund correction', 'ops'),
    ($2, 'operator', -7001, 'test cap', 'ops'), ($3, 'opening', 25, 'opening', 'ops')`, [ids.portTrack, ids.test, ids.solo1]);
  const charge = (project, credits, step, key) => q(`INSERT INTO credit_charges (request, project, step, credits, captcha, key_id)
    VALUES ($1, $2, $3, $4, false, $5)`, [randomUUID(), project, step, credits, key]);
  for (let n = 0; n < 40; n++) await charge(ids.portTrack, 1000 + n, n % 2 ? 'browser' : 'browser_residential', 'key-a');
  await charge(ids.portTrack, 433, 'http', null);
  await charge(ids.test, 1, 'http', 'key-test');
  await charge(ids.solo1, 90, 'browser', 'key-solo');
  await q('INSERT INTO credit_reservations (request, project, credits) VALUES ($1, $2, 25), ($3, $4, 10)', [randomUUID(), ids.test, randomUUID(), ids.solo1]);
  // A cleared dispute hold on PortTrack, an active one on porttrack-test: the workspace is held.
  await q(`INSERT INTO paid_credit_payment_holds (project, account_id, mode, hold_id, cleared_at) VALUES
    ($1, 'acct_live', 'live', 'dispute:dp_1', now()), ($2, 'acct_live', 'live', 'dispute:dp_2', NULL)`, [ids.portTrack, ids.test]);
  // Stripe: Karthik's customer, two orders and a purchase with a reversal, all on PortTrack.
  const order1 = randomUUID(), order2 = randomUUID();
  await q(`INSERT INTO control_stripe_customers (mode, account_id, project, creation_key, api_version, request_body, customer_id)
    VALUES ('live', 'acct_live', $1, $2, '2026-10-28.endive', 'metadata=1', 'cus_live')`, [ids.portTrack, randomUUID()]);
  for (const [id, key, state, session] of [[order1, randomUUID(), 'complete', 'cs_live_1'], [order2, randomUUID(), 'expired', 'cs_live_x']]) {
    await q(`INSERT INTO control_stripe_orders (id, mode, account_id, project, operation_key, plan, return_origin, api_version, request_body, state, session_id)
      VALUES ($1, 'live', 'acct_live', $2, $3, '{"id":"credits-10000"}', 'https://fetchx.ai', '2026-10-28.endive', 'body', $4, $5)`,
    [id, ids.portTrack, key, state, session]);
  }
  await q(`INSERT INTO control_stripe_purchases (mode, account_id, session_id, order_id, project, payment_intent_id, charge_id, state, paid_at)
    VALUES ('live', 'acct_live', 'cs_live_1', $1, $2, 'pi_1', 'ch_1', 'paid', now())`, [order1, ids.portTrack]);
  await q(`INSERT INTO control_stripe_credit_reversals (mode, account_id, charge_id, session_id, payment_intent_id, project, reason)
    VALUES ('live', 'acct_live', 'ch_4', 'cs_live_4', 'pi_4', $1, 'refund')`, [ids.portTrack]);
  return ids;
}

const total = row => Number(row.trial) + Number(row.purchased) + Number(row.adjusted) - Number(row.charged);

test('existing per-project balances merge into one workspace per account, exactly', {skip}, async t => {
  const {pool, url} = await oldSchema(t);
  const ids = await seed(pool);
  const before = {};
  for (const project of [ids.portTrack, ids.test, ids.fresh, ids.solo1]) before[project] = (await pool.query(OLD_BALANCE, [project])).rows[0];
  const usageBefore = (await pool.query('SELECT project, key_id, sum(credits)::bigint AS credits FROM credit_charges GROUP BY 1, 2 ORDER BY 1, 2')).rows;

  const store = new Store(url);
  t.after(() => store.close());
  await store.init();
  await store.init();

  // One workspace per account with projects, named after its oldest project.
  const karthik = 'cw_' + ids.portTrack.slice(3), solo = 'cw_' + ids.solo1.slice(3);
  const workspaces = (await pool.query('SELECT id, owner, trial_credits FROM control_workspaces ORDER BY created_at')).rows;
  assert.deepEqual(workspaces.map(row => [row.id, row.owner, Number(row.trial_credits)]), [[karthik, ids.karthik, 1000], [solo, ids.solo, 1000]]);
  const placed = Object.fromEntries((await pool.query('SELECT id, workspace FROM control_projects')).rows.map(row => [row.id, row.workspace]));
  assert.deepEqual(placed, {[ids.portTrack]: karthik, [ids.test]: karthik, [ids.fresh]: karthik, [ids.solo1]: solo});
  assert.equal((await pool.query("SELECT to_regclass('control_credit_accounts') AS t")).rows[0].t, null);

  // Each workspace's balance is the sum of its projects' old balances.
  const ledger = new Ledger({store, config: {}});
  const sum = projects => projects.map(id => before[id]).reduce((acc, row) => ({credits: acc.credits + total(row),
    reserved: acc.reserved + Number(row.reserved), trial: acc.trial + Number(row.trial), purchased: acc.purchased + Number(row.purchased),
    held: acc.held || row.held}), {credits: 0, reserved: 0, trial: 0, purchased: 0, held: false});
  for (const [workspace, projects] of [[karthik, [ids.portTrack, ids.test, ids.fresh]], [solo, [ids.solo1]]]) {
    const expected = sum(projects), balance = await ledger.workspaceBalance(workspace);
    assert.deepEqual(balance, {workspace, ...expected, available: Math.max(0, expected.credits - expected.reserved)}, workspace);
    for (const project of projects) assert.deepEqual(await ledger.balance(project), balance, 'every project spends its workspace balance');
  }
  // The production shape: 1,000 trial + 80,000 bought - 343 - 41,213 charged, plus porttrack-test's 2,999.
  assert.equal(total(before[ids.portTrack]) + total(before[ids.test]), (await ledger.workspaceBalance(karthik)).credits);
  assert.equal((await ledger.workspaceBalance(karthik)).held, true, 'an active hold on any project holds the workspace');

  // Usage stays per project and per key.
  const usageAfter = (await pool.query('SELECT project, key_id, sum(credits)::bigint AS credits FROM credit_charges GROUP BY 1, 2 ORDER BY 1, 2')).rows;
  assert.deepEqual(usageAfter, usageBefore);
  const range = {from: new Date(Date.now() - 3_600_000), to: new Date(Date.now() + 3_600_000)};
  assert.deepEqual((await ledger.usageByProject(karthik, range)).map(row => [row.project_id, row.credits]),
    [[ids.portTrack, 41_213], [ids.test, 1], [ids.fresh, 0]]);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM credit_charges WHERE workspace IS NULL')).rows[0].n, 0);

  // History keeps its project; receipts, holds and Stripe rows move to the workspace.
  const grants = (await pool.query('SELECT project, workspace FROM paid_credit_grants ORDER BY id')).rows;
  assert.ok(grants.every(row => row.workspace === placed[row.project]));
  assert.deepEqual((await pool.query('SELECT workspace FROM control_trial_grant_receipts ORDER BY created_at')).rows.map(row => row.workspace), [karthik, solo]);
  assert.deepEqual((await pool.query('SELECT workspace, hold_id FROM paid_credit_payment_holds ORDER BY hold_id')).rows,
    [{workspace: karthik, hold_id: 'dispute:dp_1'}, {workspace: karthik, hold_id: 'dispute:dp_2'}]);
  assert.deepEqual((await pool.query('SELECT mode, workspace, customer_id FROM control_stripe_customers')).rows, [{mode: 'live', workspace: karthik, customer_id: 'cus_live'}]);
  assert.deepEqual((await pool.query('SELECT DISTINCT workspace FROM control_stripe_orders')).rows, [{workspace: karthik}]);
  assert.deepEqual((await pool.query('SELECT workspace FROM control_stripe_purchases')).rows, [{workspace: karthik}]);
  assert.deepEqual((await pool.query('SELECT workspace FROM control_stripe_credit_reversals')).rows, [{workspace: karthik}]);
  for (const table of ['control_stripe_customers', 'control_stripe_orders', 'control_stripe_purchases', 'control_stripe_credit_reversals',
    'paid_credit_payment_holds', 'control_trial_grant_receipts']) {
    const column = (await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1
      AND column_name = 'project'`, [table])).rowCount;
    assert.equal(column, 0, table + ' no longer has a project');
  }

  // A user who signed up but never made a project gets a workspace on first sign-in, not here.
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM control_workspaces WHERE owner = $1', [ids.idle])).rows[0].n, 0);
});

test('a workspace with Stripe customers in two projects stops the migration before anything changes', {skip}, async t => {
  const {pool, url} = await oldSchema(t);
  const ids = await seed(pool);
  await pool.query(`INSERT INTO control_stripe_customers (mode, account_id, project, creation_key, api_version, request_body, customer_id)
    VALUES ('live', 'acct_live', $1, $2, '2026-10-28.endive', 'metadata=2', 'cus_second')`, [ids.test, randomUUID()]);
  const before = (await pool.query(OLD_BALANCE, [ids.portTrack])).rows[0];
  const store = new Store(url);
  t.after(() => store.close());
  await assert.rejects(store.init(), /workspace_migration: a workspace has Stripe customers in more than one project/);
  // The ledger is untouched: the old accounts are still there and still add up.
  assert.deepEqual((await pool.query(OLD_BALANCE, [ids.portTrack])).rows[0], before);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM control_workspaces')).rows[0].n, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM control_projects WHERE workspace IS NOT NULL')).rows[0].n, 0);
});
