// Captcha tasks (POST /v1/captchas, fetch/captchas.mjs): charged only once
// solved, settled once, and their answers match the contract.
import assert from 'node:assert/strict';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import spec from '../docs/openapi.json' with {type: 'json'};
import {databaseUrl, openStore, platformFor, testConfig, PROJECT} from './helpers.mjs';

const createPath = url => new URL(url).pathname === '/internal/v1/captchas';

const skip = !databaseUrl;
const ajv = new Ajv2020({allErrors: true, strict: false, validateFormats: false});
const schemaId = 'urn:fetchx:captchas';
ajv.addSchema({$id: schemaId, components: spec.components});
const responseSchema = (method, path, status) => {
  const response = spec.paths[path][method].responses[status];
  assert.ok(response, `${method} ${path} does not document HTTP ${status}`);
  const schema = Object.values(response.content)[0].schema;
  return schema.$ref ? ajv.getSchema(schemaId + schema.$ref) : ajv.compile(schema);
};
const PAGE = {website_url: 'https://track.example.com/search', site_key: '6LdKlZEpAAAAAAOQjzC2v_d36tWxCl6dWsozdSy9'};

async function setup(t, options = {}) {
  const store = await openStore();
  t.after(() => store.close());
  const platform = await platformFor(store, options);
  const expect = async (method, path, status, request, specPath = path.replace(/\/[0-9a-f-]{36}$/, '/{id}')) => {
    const response = await platform.call(method.toUpperCase(), path, request);
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(response.body)}`);
    if (response.body) {
      const validate = responseSchema(method, specPath, status);
      assert.ok(validate(response.body), `${method} ${path} ${status}: ${ajv.errorsText(validate.errors)}`);
    }
    return response;
  };
  const balance = async () => (await platform.call('GET', '/v1/balance')).body.credits;
  return {store, ...platform, expect, balance};
}

test('a solved captcha is charged its price once; a replay with its key is the same captcha; answers match the contract', {skip}, async t => {
  const {expect, balance, engine, store} = await setup(t);
  const before = await balance();
  const body = {type: 'recaptcha_v2', ...PAGE, invisible: true, idempotency_key: 'bol-123'};
  const solved = (await expect('post', '/v1/captchas', 200, {body})).body;
  assert.deepEqual([solved.status, solved.type, solved.idempotency_key, solved.credits, solved.error, solved.solution_expired],
    ['ready', 'recaptcha_v2', 'bol-123', {max: 10, charged: 10}, null, false]);
  assert.match(solved.solution.token, /^fake-token-/);
  assert.equal(await balance(), before - 10);
  // What reached the engine: the task, the platform's id, the sync wait; no platform field.
  const sent = engine.captchas.get(solved.id);
  assert.equal(sent.type, 'recaptcha_v2');
  // The same key and body: the same captcha, charged once.
  const again = (await expect('post', '/v1/captchas', 200, {body})).body;
  assert.equal(again.id, solved.id);
  assert.equal(await balance(), before - 10);
  await expect('post', '/v1/captchas', 409, {body: {...body, invisible: false}});
  const read = (await expect('get', `/v1/captchas/${solved.id}`, 200)).body;
  assert.deepEqual(read.solution, solved.solution);
  const settled = (await store.pool.query(`SELECT kind, status, step, credits_charged FROM fetch_settlements WHERE request = $1`, [solved.id])).rows[0];
  assert.deepEqual(settled, {kind: 'captcha', status: 'succeeded', step: 'captcha_task', credits_charged: '10'});
  const usage = (await expect('get', '/v1/usage', 200)).body;
  assert.deepEqual(usage.by_step.find(row => row.step === 'captcha_task'), {step: 'captcha_task', requests: 1, credits: 10});
  const image = (await expect('post', '/v1/captchas', 200, {body: {type: 'image', image: 'aW1hZ2UtYnl0ZXM=', numeric: 'digits'}})).body;
  assert.deepEqual(image.solution, {text: 'FAKE1'});
  assert.equal((await expect('get', '/v1/prices', 200)).body.captcha_tasks.credits, 10);
});

test('a captcha that fails, or is refused, costs nothing and says why', {skip}, async t => {
  const {expect, balance, store} = await setup(t, {captchaScript: input => input.site_key === 'busyBusyBusy01'
    ? {refuse: {status: 503, code: 'captcha_capacity', details: {retry_after_seconds: 10}}}
    : input.site_key === 'failFailFail01' ? {state: 'failed', error: 'captcha_unsolvable'} : {}});
  const before = await balance();
  const failed = (await expect('post', '/v1/captchas', 200, {body: {type: 'turnstile', website_url: PAGE.website_url, site_key: 'failFailFail01'}})).body;
  assert.deepEqual([failed.status, failed.solution, failed.credits.charged, failed.error.code], ['failed', null, 0, 'captcha_unsolvable']);
  assert.match(failed.error.message, /Send it again/);
  const busy = (await expect('post', '/v1/captchas', 503, {body: {type: 'turnstile', website_url: PAGE.website_url, site_key: 'busyBusyBusy01'}})).body;
  assert.deepEqual([busy.error.code, busy.error.details.reason], ['unavailable', 'capacity']);
  // A field the engine refuses names it, and nothing is held or kept.
  const wrong = (await expect('post', '/v1/captchas', 400, {body: {type: 'image', ...PAGE}})).body;
  assert.equal(wrong.error.details.field, 'website_url');
  assert.equal((await expect('post', '/v1/captchas', 400, {body: {type: 'hcaptcha', ...PAGE}})).body.error.details.field, 'type');
  assert.equal((await expect('post', '/v1/captchas', 400, {body: {type: 'image', image: 'aW1hZ2U=', wait_ms: 5}})).body.error.details.field, 'wait_ms');
  await expect('post', '/v1/captchas', 402, {body: {type: 'image', image: 'aW1hZ2U=', max_credits: 5}});
  await expect('post', '/v1/captchas', 401, {token: 'wrong', body: {type: 'image', image: 'aW1hZ2U='}});
  await expect('get', '/v1/captchas/00000000-0000-4000-8000-000000000000', 404);
  assert.equal(await balance(), before);
  assert.equal((await store.pool.query(`SELECT count(*)::int AS n FROM fetch_settlements WHERE kind = 'captcha'`)).rows[0].n, 1);
  assert.equal((await store.pool.query(`SELECT count(*)::int AS n FROM credit_reservations`)).rows[0].n, 0);
});

test('a captcha still solving answers 202 and is charged when a read finds it ready; captchas have their own limit, not the requests one', {skip}, async t => {
  let open;
  const hold = new Promise(resolve => { open = resolve; });
  const {expect, balance, engine, platform} = await setup(t, {config: testConfig({captchas: {maxPerProject: 1}}),
    captchaScript: () => ({hold})});
  const before = await balance();
  const pending = await expect('post', '/v1/captchas', 202, {body: {type: 'recaptcha_v3', ...PAGE, action: 'track', async: true}});
  assert.equal(pending.headers.location, `/v1/captchas/${pending.body.id}`);
  assert.deepEqual([pending.body.status, pending.body.credits, pending.body.solution], ['pending', {max: 10, charged: 0}, null]);
  assert.equal(await balance(), before - 10, 'its price is held');
  const full = (await expect('post', '/v1/captchas', 429, {body: {type: 'image', image: 'aW1hZ2U='}})).body;
  assert.deepEqual(full.error.details, {limit: 'captchas', max: 1, running: 1, retry_after_seconds: 10});
  const me = (await expect('get', '/v1/me', 200)).body;
  assert.deepEqual([me.concurrency.captchas, me.concurrency.requests.running], [{limit: 1, running: 1}, 0]);
  await expect('get', `/v1/captchas/${pending.body.id}`, 202);
  open();
  await hold;
  const ready = (await expect('get', `/v1/captchas/${pending.body.id}`, 200)).body;
  assert.deepEqual([ready.status, ready.credits.charged], ['ready', 10]);
  assert.equal(await balance(), before - 10);
  // Settled once: reading it again charges nothing more, and reconcile has nothing to do.
  await expect('get', `/v1/captchas/${pending.body.id}`, 200);
  assert.equal(await platform.captchas.reconcile(), 0);
  assert.equal(await balance(), before - 10);
  void engine;
});

test('reconcile settles captchas nobody read: ready ones are charged, ones the engine lost are free', {skip}, async t => {
  let open;
  const hold = new Promise(resolve => { open = resolve; });
  const {expect, balance, engine, platform, store} = await setup(t, {captchaScript: () => ({hold})});
  const before = await balance();
  const a = (await expect('post', '/v1/captchas', 202, {body: {type: 'image', image: 'aW1hZ2UtYQ==', async: true}})).body;
  const b = (await expect('post', '/v1/captchas', 202, {body: {type: 'image', image: 'aW1hZ2UtYg==', async: true}})).body;
  open();
  await hold;
  engine.captchas.delete(b.id);
  // Past the time its create could still arrive (createGraceMs, 2 minutes).
  await store.pool.query(`UPDATE fetch_settlements SET created_at = created_at - interval '3 minutes' WHERE kind = 'captcha'`);
  assert.equal(await platform.captchas.reconcile(), 2);
  const rows = (await store.pool.query(`SELECT request, status, error_code, credits_charged FROM fetch_settlements WHERE kind = 'captcha'`)).rows;
  assert.deepEqual(Object.fromEntries(rows.map(row => [row.request, [row.status, row.error_code, row.credits_charged]])),
    {[a.id]: ['succeeded', null, '10'], [b.id]: ['failed', 'captcha_lost', '0']});
  assert.equal(await balance(), before - 10);
  const lost = (await expect('get', `/v1/captchas/${b.id}`, 200)).body;
  assert.deepEqual([lost.status, lost.error.code, lost.credits.charged], ['failed', 'captcha_lost', 0]);
  void PROJECT;
});

test('a create whose answer was lost is never sent again: a repeat reads it, bills it once found, and calls it lost, free, only once it cannot arrive', {skip}, async t => {
  let mode = null;
  const creates = [];
  const {expect, balance, engine, call, store} = await setup(t, {
    wrapEngineFetch: fakeFetch => async (url, init) => {
      if (init.method === 'POST' && createPath(url)) {
        creates.push(JSON.parse(init.body).id);
        // cut: the connection broke before the engine got it; lost: after.
        if (mode === 'cut') throw Object.assign(new Error('reset'), {cause: {code: 'ECONNRESET'}});
        const response = await fakeFetch(url, init);
        if (mode === 'lost') throw Object.assign(new Error('reset'), {cause: {code: 'ECONNRESET'}});
        return response;
      }
      return fakeFetch(url, init);
    },
  });
  const before = await balance();
  const uncertain = async key => (await store.pool.query(`SELECT s.request, s.status, s.error_code FROM fetch_settlements s
    JOIN captcha_records r ON r.id = s.request WHERE r.idempotency_key = $1`, [key])).rows[0];

  // Lost after the engine got it: the repeat finds it there, so the caller has it and it is charged.
  mode = 'lost';
  const body = {type: 'image', image: 'aW1hZ2UtbG9zdA==', idempotency_key: 'lost-after'};
  assert.equal((await call('POST', '/v1/captchas', {body})).status, 503);
  mode = null;
  assert.equal((await uncertain('lost-after')).error_code, 'create_uncertain');
  const found = (await expect('post', '/v1/captchas', 200, {body})).body;
  assert.deepEqual([found.status, found.solution, found.credits.charged], ['ready', {text: 'FAKE1'}, 10]);
  assert.equal(creates.length, 1, 'the repeat sent nothing to the engine');
  assert.equal(await balance(), before - 10);

  // Lost before the engine got it: the repeat finds nothing and sends nothing. It
  // stays pending while its create could still arrive, then it is lost, free.
  mode = 'cut';
  const cut = {type: 'image', image: 'aW1hZ2UtY3V0', idempotency_key: 'lost-before'};
  assert.equal((await call('POST', '/v1/captchas', {body: cut})).status, 503);
  mode = null;
  const waiting = (await expect('post', '/v1/captchas', 202, {body: cut})).body;
  assert.deepEqual([waiting.status, waiting.credits.charged], ['pending', 0]);
  assert.equal(creates.length, 2);
  assert.equal(engine.captchas.has(waiting.id), false);
  await store.pool.query(`UPDATE fetch_settlements SET created_at = created_at - interval '3 minutes' WHERE request = $1`, [waiting.id]);
  const lost = (await expect('post', '/v1/captchas', 200, {body: cut})).body;
  assert.deepEqual([lost.id, lost.status, lost.error.code, lost.credits.charged], [waiting.id, 'failed', 'captcha_lost', 0]);
  assert.equal(creates.length, 2, 'never sent again');
  assert.equal(await balance(), before - 10);
});

test('a read that comes before the create has reached the engine leaves it pending; the create still settles it', {skip}, async t => {
  let release;
  let arrived;
  const gate = new Promise(resolve => { release = resolve; });
  const sending = new Promise(resolve => { arrived = resolve; });
  let creates = 0;
  const {expect, balance, call} = await setup(t, {
    wrapEngineFetch: fakeFetch => async (url, init) => {
      if (init.method === 'POST' && createPath(url) && creates++ === 0) {
        arrived();
        await gate;
      }
      return fakeFetch(url, init);
    },
  });
  const before = await balance();
  const body = {type: 'image', image: 'aW1hZ2UtZWFybHk=', idempotency_key: 'early-read'};
  const first = call('POST', '/v1/captchas', {body});
  await sending;
  // The same key while the first create is still on its way: the engine has no task yet.
  const second = await call('POST', '/v1/captchas', {body});
  assert.equal(creates, 1, 'the repeat sent nothing');
  assert.deepEqual([second.status, second.body.status, second.body.error], [202, 'pending', null]);
  release();
  const answer = await first;
  assert.deepEqual([answer.status, answer.body.status, answer.body.credits.charged], [200, 'ready', 10]);
  const read = (await expect('get', `/v1/captchas/${second.body.id}`, 200)).body;
  assert.deepEqual([read.status, read.solution, read.credits.charged], ['ready', {text: 'FAKE1'}, 10]);
  assert.equal(await balance(), before - 10);
});

test('captchas being solved take no request slot from browser sessions', {skip}, async t => {
  let open;
  const hold = new Promise(resolve => { open = resolve; });
  const config = testConfig();
  config.projects[PROJECT].maxConcurrentRequests = 1;
  const {expect, call} = await setup(t, {config, captchaScript: () => ({hold})});
  await expect('post', '/v1/captchas', 202, {body: {type: 'image', image: 'aW1hZ2UtYQ==', async: true}});
  await expect('post', '/v1/captchas', 202, {body: {type: 'image', image: 'aW1hZ2UtYg==', async: true}});
  const session = await call('POST', '/v1/browser-sessions', {body: {allow_hosts: ['shop.example.com']}});
  assert.equal(session.status, 201, JSON.stringify(session.body));
  open();
  await hold;
});
