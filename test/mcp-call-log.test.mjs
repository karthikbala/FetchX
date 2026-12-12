// The MCP call log (mcp_calls): every tool call leaves one row that outlives
// the gateway's container log, with the shape of its arguments and never
// their values; Studio's rows name no project, key or app; rows go after the
// request metadata's 90 days; a row that can't be written never fails the call.
import test from 'node:test';
import assert from 'node:assert/strict';
import {databaseUrl, html, openStore, platformFor, setCredits, testConfig, TOKEN, PROJECT} from './helpers.mjs';
import {argumentShape, cleanText, McpCallLog, userAgentProduct} from '../src/mcp/call-log.mjs';

const RESOURCE = 'https://mcp.fetchx.test/mcp';
const mcpConfig = (more = {}) => testConfig({mcp: {enabled: true, resource: RESOURCE, issuer: 'https://mcp.fetchx.test', ...more}});

function client(app) {
  let next = 1;
  const call = async (name, args, {token = TOKEN, headers = {}} = {}) => {
    const response = await app.inject({method: 'POST', url: '/mcp', payload: {jsonrpc: '2.0', id: next++, method: 'tools/call', params: {name, arguments: args}},
      headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? {authorization: `Bearer ${token}`} : {}), ...headers}});
    return {status: response.statusCode, body: response.json()};
  };
  return {call};
}

const rows = async store => (await store.pool.query('SELECT * FROM mcp_calls ORDER BY id')).rows;

test('call log: arguments are kept as their shape, never their values', () => {
  assert.deepEqual(argumentShape({url: 'https://secret.example/a?token=1', format: 'markdown', render: 'always', country: 'de', max_chars: 5000}),
    {given: ['country', 'format', 'max_chars', 'render', 'url'], urls: 1, format: 'markdown', render: 'always', country: 'DE'});
  assert.deepEqual(argumentShape({url: 'https://a.test', fields: {price: 'the price', title: 'its title'}, many: true, required: ['price']}),
    {given: ['fields', 'many', 'required', 'url'], urls: 1, fields: 2, many: true});
  assert.deepEqual(argumentShape({urls: ['https://a.test', 'https://b.test'], schema: {type: 'object'}}), {given: ['schema', 'urls'], urls: 2, schema: true});
  assert.deepEqual(argumentShape({fetch_id: 'f', offset: 10}), {given: ['fetch_id', 'offset'], read_back: true});
  assert.deepEqual(argumentShape({agent: 'claude-code'}), {given: ['agent'], agent: 'claude-code'});
  // A free-text setting is not a word from a list, and a key that isn't a plain name is left out.
  assert.deepEqual(argumentShape({format: 'markdown; drop table', 'Bad Key': 1, report: {domain: 'x.test'}}), {given: ['format', 'report']});
  assert.deepEqual(argumentShape(null), {});
  assert.deepEqual(argumentShape(['a']), {});
  assert.equal(userAgentProduct('claude-user/1.0 (+https://support.anthropic.com/; user 42)'), 'claude-user/1.0');
  assert.equal(userAgentProduct('  openai-mcp/1.0.0'), 'openai-mcp/1.0.0');
  assert.equal(userAgentProduct(undefined), null);
  assert.equal(cleanText('Claude\u0000 Code☃', 80), 'Claude Code');
  assert.equal(cleanText('x'.repeat(100), 80).length, 80);
});

test('call log: one row per tool call, signed in or not, Studio too, pruned after the metadata days', {skip: !databaseUrl}, async t => {
  const store = await openStore();
  await setCredits(store, 100_000);
  const {app, platform} = await platformFor(store, {config: mcpConfig(), script: request => {
    if (request.url.includes('blocked')) return {status: 'failed', error_code: 'blocked', page_status: 'challenge'};
    if (request.extract) return {extract: {title: 'Data', price: null}, extract_tokens: 1200};
    return {body: html('page text')};
  }});
  t.after(async () => { await app.close(); await store.close(); });
  const mcp = client(app);

  // No token: the 401 that starts sign-in, and ChatGPT's in-result sign-in.
  assert.equal((await mcp.call('fetch_page', {url: 'https://private.example.com/inbox?session=abc'}, {token: null,
    headers: {'user-agent': 'claude-user/1.0 (+https://example.test)'}})).status, 401);
  assert.equal((await mcp.call('extract_data', {url: 'https://private.example.com/', fields: ['salary']}, {token: null,
    headers: {'user-agent': 'openai-mcp/1.0.0'}})).body.result.structuredContent.error.code, 'sign_in_required');
  // Signed in with a key: a page, a failed page, an extraction.
  const page = (await mcp.call('fetch_page', {url: 'https://private.example.com/inbox?session=abc', format: 'markdown'})).body.result;
  assert.equal(page.isError, false);
  const blocked = (await mcp.call('fetch_page', {url: 'https://blocked.example.com/'})).body.result;
  assert.equal(blocked.structuredContent.status, 'failed');
  // A call FetchX refuses: an isError answer.
  assert.equal((await mcp.call('fetch_page', {url: 'http://localhost/'})).body.result.isError, true);
  assert.equal((await mcp.call('extract_data', {url: 'https://private.example.com/pay', fields: {salary: 'the salary', employer: 'who pays'}})).body.result.isError, false);
  // A Studio tool, sent with a key: its row still names no project, key or app.
  await mcp.call('studio_start', {agent: 'claude-code'});

  const logged = await rows(store);
  assert.deepEqual(logged.map(row => [row.tool, row.outcome, row.studio]), [
    ['fetch_page', 'sign_in_asked', false], ['extract_data', 'sign_in_asked', false], ['fetch_page', 'ok', false], ['fetch_page', 'ok', false],
    ['fetch_page', 'error', false], ['extract_data', 'ok', false], ['studio_start', logged.at(-1).outcome, true]]);
  const [asked, linking, ok, failed, refused, extracted, studio] = logged;
  assert.equal(asked.project, null);
  assert.equal(asked.user_agent, 'claude-user/1.0');
  assert.equal(asked.endpoint, 'mcp');
  assert.equal(asked.era, 'legacy');
  assert.match(asked.request_id, /^req_[0-9a-f]{24}$/);
  // Whose wording each answer used, and the next step it gave the agent.
  assert.deepEqual(logged.map(row => row.profile), ['direct', 'openai', 'direct', 'direct', 'direct', 'direct', 'direct']);
  assert.equal(logged[2].next_step, page.structuredContent.next_step.action);
  assert.equal(logged[3].next_step, blocked.structuredContent.next_step.action);
  assert.ok(logged.slice(2).every(row => typeof row.next_step === 'string'), JSON.stringify(logged.map(row => row.next_step)));
  assert.equal(linking.user_agent, 'openai-mcp/1.0.0');
  assert.deepEqual(linking.args, {given: ['fields', 'url'], urls: 1, fields: 1});
  assert.equal(ok.project, PROJECT);
  assert.equal(ok.client, null, 'a key\'s own name is the customer\'s label, not an app');
  assert.match(ok.fetch_id, /^[0-9a-f-]{36}$/);
  assert.ok(Number.isInteger(ok.ms));
  assert.deepEqual(ok.args, {given: ['format', 'url'], urls: 1, format: 'markdown'});
  assert.equal(ok.status, 'succeeded');
  assert.ok(ok.credits > 0);
  assert.deepEqual([failed.status, failed.error, failed.credits], ['failed', 'blocked', 0]);
  assert.deepEqual([refused.status, refused.error, refused.fetch_id], [null, 'url_not_allowed', null]);
  assert.equal(extracted.status, 'succeeded');
  assert.deepEqual(extracted.args, {given: ['fields', 'url'], urls: 1, fields: 2});
  assert.equal(studio.project, null);
  assert.equal(studio.key_id, null);
  assert.equal(studio.client, null);
  assert.deepEqual(studio.args, {given: ['agent'], agent: 'claude-code'});
  // Nothing the caller sent is kept: no URL, path, query or field name.
  const stored = JSON.stringify(logged);
  for (const value of ['private.example.com', 'inbox', 'session=abc', 'salary', 'employer', 'blocked.example.com', 'localhost']) assert.ok(!stored.includes(value), value);

  // Rows older than the request metadata's days go; newer ones stay.
  assert.equal(platform.mcpCalls.days, 90);
  await store.pool.query(`UPDATE mcp_calls SET at = now() - interval '91 days' WHERE id = $1`, [asked.id]);
  await platform.mcpCalls.prune();
  assert.deepEqual((await rows(store)).map(row => row.id), logged.slice(1).map(row => row.id));
});

test('call log: a row that can\'t be written never fails the tool call', {skip: !databaseUrl}, async t => {
  const store = await openStore();
  await setCredits(store, 100_000);
  const broken = new McpCallLog({query: async () => { throw Object.assign(new Error('down'), {code: '57P01'}); }});
  const {app} = await platformFor(store, {config: mcpConfig(), deps: {mcpCalls: broken}, script: () => ({body: html('page text')})});
  t.after(async () => { await app.close(); await store.close(); });
  const written = [];
  const write = process.stderr.write;
  process.stderr.write = chunk => { written.push(String(chunk)); return true; };
  try {
    const page = (await client(app).call('fetch_page', {url: 'https://a.example.com/'})).body.result;
    assert.equal(page.isError, false);
  } finally {
    process.stderr.write = write;
  }
  assert.ok(written.some(line => line.includes('"event":"mcp_call_log_failed"') && line.includes('57P01')));
  assert.equal((await rows(store)).length, 0);
});
