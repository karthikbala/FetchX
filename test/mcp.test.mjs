// FetchX's MCP server (/mcp): both protocol eras, the header checks, the
// 401 that starts sign-in, and the four tools on the fake engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import {databaseUrl, html, openStore, platformFor, setCredits, testConfig, TOKEN, PROJECT} from './helpers.mjs';
import {headerValue} from '../src/mcp/server.mjs';
import {idempotencyKey, schemaFromFields, READ_TOOL_LIST, TOOL_LIST} from '../src/mcp/tools.mjs';

const RESOURCE = 'https://mcp.fetchx.test/mcp';
const MODERN = '2026-07-28';
const mcpConfig = (more = {}) => testConfig({mcp: {enabled: true, resource: RESOURCE, issuer: 'https://mcp.fetchx.test', ...more}});
const meta = {'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {}};

function client(app, url = '/mcp') {
  let next = 1;
  const post = async (body, {token = TOKEN, headers = {}} = {}) => {
    const response = await app.inject({method: 'POST', url, payload: body,
      headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? {authorization: `Bearer ${token}`} : {}), ...headers}});
    let json = null;
    try { json = response.json(); } catch { /* empty */ }
    return {status: response.statusCode, body: json, headers: response.headers};
  };
  // A modern request with matching headers.
  const modern = (method, params = {}, options = {}) => post({jsonrpc: '2.0', id: next++, method, params: {...params, _meta: {...meta, ...params._meta}}},
    {...options, headers: {'mcp-protocol-version': MODERN, 'mcp-method': method, ...(method === 'tools/call' ? {'mcp-name': params.name} : {}), ...options.headers}});
  const legacy = (method, params, options = {}) => post({jsonrpc: '2.0', id: next++, method, ...(params ? {params} : {})}, options);
  const call = async (name, args) => {
    const response = await modern('tools/call', {name, arguments: args});
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.result;
  };
  return {post, modern, legacy, call};
}

test('headers in the Base64 sentinel form are decoded; malformed ones are refused', () => {
  assert.equal(headerValue('fetch_page'), 'fetch_page');
  assert.equal(headerValue(`=?base64?${Buffer.from('café').toString('base64')}?=`), 'café');
  assert.equal(headerValue('café'), null);
  assert.equal(headerValue(undefined), null);
});

test('the idempotency key is the same within 10 minutes for the same arguments, and fresh makes a new one', () => {
  const at = Date.UTC(2026, 11, 4, 5, 0, 0);
  const one = idempotencyKey('k', 'fetch_page', {url: 'https://a.test'}, {now: at});
  assert.equal(idempotencyKey('k', 'fetch_page', {url: 'https://a.test'}, {now: at + 60_000}), one);
  assert.notEqual(idempotencyKey('k', 'fetch_page', {url: 'https://b.test'}, {now: at}), one);
  assert.notEqual(idempotencyKey('other', 'fetch_page', {url: 'https://a.test'}, {now: at}), one);
  assert.notEqual(idempotencyKey('k', 'fetch_page', {url: 'https://a.test'}, {now: at + 600_000}), one);
  assert.notEqual(idempotencyKey('k', 'fetch_page', {url: 'https://a.test'}, {now: at, fresh: true}), one);
  assert.match(one, /^[A-Za-z0-9_.:-]{1,160}$/);
});

test('fields become an extract schema: one record, every record, required fields', () => {
  assert.deepEqual(schemaFromFields(['title', 'price']), {type: 'object', properties: {title: {type: 'string', description: 'title'},
    price: {type: 'string', description: 'price'}}});
  const many = schemaFromFields({name: 'The hotel name'}, {many: true, required: ['name']});
  assert.equal(many.type, 'array');
  assert.deepEqual(many.items.required, ['name']);
  assert.throws(() => schemaFromFields(['bad name']), /letters, digits/);
  assert.throws(() => schemaFromFields([]), /pass fields/);
  assert.throws(() => schemaFromFields(['a'], {required: ['b']}), /required/);
  for (const tool of TOOL_LIST) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.ok(tool.description.length > 40 && tool.title && tool.annotations, tool.name);
  }
});

test('MCP: sign-in challenge, both eras, header checks and the four tools', {skip: !databaseUrl}, async t => {
  const store = await openStore();
  await setCredits(store, 100_000);
  // Studio's tools off (config.mcp.studio.enabled false): only FetchX's five.
  const {app, engine} = await platformFor(store, {config: mcpConfig({studio: {enabled: false}}), script: request => {
    if (request.url.includes('blocked')) return {status: 'failed', error_code: 'blocked', page_status: 'challenge'};
    if (request.url.includes('slow')) return {hold: new Promise(() => {})};
    if (request.extract) return {extract: {title: 'Data', price: null}, extract_tokens: 1200};
    return {body: html('x'.repeat(30_000))};
  }});
  t.after(async () => { await app.close(); await store.close(); });
  const mcp = client(app);

  // No token: connecting and listing need no sign-in (lazy sign-in).
  const anonymous = await mcp.post({jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2025-06-18'}}, {token: null});
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.body.result.serverInfo.title, 'FetchX Studio');
  const anonymousList = await mcp.legacy('tools/list', undefined, {token: null});
  assert.equal(anonymousList.status, 200);
  assert.equal(anonymousList.body.result.tools.length, 5);
  // A FetchX tool without a token: 401 with the protected-resource metadata, which starts OAuth.
  const needsSignIn = await mcp.legacy('tools/call', {name: 'fetch_page', arguments: {url: 'https://example.com/'}}, {token: null});
  assert.equal(needsSignIn.status, 401);
  assert.match(needsSignIn.headers['www-authenticate'],
    /^Bearer resource_metadata="https:\/\/mcp\.fetchx\.test\/\.well-known\/oauth-protected-resource\/mcp", scope="fetch:write fetch:read usage:read", error="invalid_token", error_description="Sign in to FetchX to use this tool"$/);
  const modernNeedsSignIn = await mcp.modern('tools/call', {name: 'account', arguments: {}}, {token: null});
  assert.equal(modernNeedsSignIn.status, 401);
  // ChatGPT (openai/ keys in _meta, or its User-Agent): an isError result whose _meta carries the challenge.
  for (const [params, headers] of [[{name: 'fetch_page', arguments: {url: 'https://example.com/'}, _meta: {'openai/subject': 'v1/abc'}}, {}],
    [{name: 'extract_data', arguments: {url: 'https://example.com/', fields: ['a']}}, {'user-agent': 'openai-mcp/1.0.0'}]]) {
    const linking = await mcp.legacy('tools/call', params, {token: null, headers});
    assert.equal(linking.status, 200);
    assert.equal(linking.body.result.isError, true);
    assert.equal(linking.body.result.structuredContent.error.code, 'sign_in_required');
    assert.match(linking.body.result._meta['mcp/www_authenticate'][0], /^Bearer resource_metadata="https:\/\/mcp\.fetchx\.test\/\.well-known\/oauth-protected-resource\/mcp".*error="invalid_token", error_description="Sign in to FetchX to use this tool"$/);
  }
  assert.equal(engine.jobs.size, 0, 'nothing ran without a sign-in');
  // Every tool carries a title, the hints the directories read, and (FetchX's) the sign-in it needs.
  for (const tool of anonymousList.body.result.tools) {
    assert.ok(tool.title && typeof tool.annotations.readOnlyHint === 'boolean' && typeof tool.annotations.destructiveHint === 'boolean'
      && typeof tool.annotations.openWorldHint === 'boolean' && tool.annotations.title === tool.title, tool.name);
    assert.deepEqual(tool._meta.securitySchemes, [{type: 'oauth2', scopes: ['fetch:write', 'fetch:read', 'usage:read']}], tool.name);
  }
  const wrong = await mcp.post({jsonrpc: '2.0', id: 1, method: 'tools/list'}, {token: 'fxa_' + 'a'.repeat(43)});
  assert.equal(wrong.status, 401);
  assert.match(wrong.headers['www-authenticate'], /error="invalid_token"/);
  assert.equal((await app.inject({method: 'GET', url: '/mcp'})).statusCode, 405);
  assert.equal((await app.inject({method: 'GET', url: '/mcp', headers: {authorization: `Bearer ${TOKEN}`}})).statusCode, 405);
  assert.equal((await app.inject({method: 'DELETE', url: '/mcp'})).statusCode, 405);
  // A browser origin that is not allowed.
  assert.equal((await mcp.post({jsonrpc: '2.0', id: 1, method: 'tools/list'}, {headers: {origin: 'https://evil.test'}})).status, 403);

  // Legacy: initialize negotiates, no session id is minted, then requests.
  const init = await mcp.legacy('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 't', version: '1'}});
  assert.equal(init.status, 200);
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.body.result.capabilities, {tools: {listChanged: false}, resources: {listChanged: false}});
  assert.equal(init.body.result.serverInfo.name, 'fetchx-studio');
  assert.equal(init.headers['mcp-session-id'], undefined);
  assert.equal((await mcp.legacy('initialize', {protocolVersion: '2024-01-01'})).body.result.protocolVersion, '2025-11-25');
  assert.equal((await mcp.post({jsonrpc: '2.0', method: 'notifications/initialized'})).status, 202);
  const legacyList = await mcp.legacy('tools/list', undefined, {headers: {'mcp-protocol-version': '2025-06-18'}});
  assert.deepEqual(legacyList.body.result.tools.map(tool => tool.name), ['fetch_page', 'extract_data', 'fetch_many', 'account', 'estimate']);
  assert.equal(legacyList.body.result.resultType, undefined);
  assert.deepEqual((await mcp.legacy('ping')).body.result, {});
  assert.equal((await mcp.legacy('prompts/list')).body.error.code, -32601);
  assert.equal((await mcp.legacy('tools/list', undefined, {headers: {'mcp-protocol-version': '2099-01-01'}})).status, 400);

  // Modern: server/discover, tools/list with caching hints, per-request checks.
  const discover = await mcp.modern('server/discover');
  assert.equal(discover.status, 200);
  assert.equal(discover.body.result.resultType, 'complete');
  assert.deepEqual(discover.body.result.supportedVersions, ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26']);
  assert.equal(discover.body.result._meta['io.modelcontextprotocol/serverInfo'].name, 'fetchx-studio');
  assert.ok(discover.body.result.ttlMs > 0 && discover.body.result.cacheScope === 'public');
  const list = await mcp.modern('tools/list');
  assert.equal(list.body.result.tools.length, 5);
  assert.equal(list.body.result.cacheScope, 'public');
  const unsupported = await mcp.post({jsonrpc: '2.0', id: 9, method: 'tools/list', params: {_meta: {...meta, 'io.modelcontextprotocol/protocolVersion': '2027-01-01'}}},
    {headers: {'mcp-protocol-version': '2027-01-01', 'mcp-method': 'tools/list'}});
  assert.equal(unsupported.status, 400);
  assert.equal(unsupported.body.error.code, -32022);
  assert.deepEqual(unsupported.body.error.data, {supported: ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26'], requested: '2027-01-01'});
  const mismatch = await mcp.modern('tools/list', {}, {headers: {'mcp-method': 'tools/call'}});
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.error.code, -32020);
  assert.equal((await mcp.modern('tools/list', {}, {headers: {'mcp-protocol-version': '2025-06-18'}})).body.error.code, -32020);
  const name = await mcp.modern('tools/call', {name: 'account', arguments: {}}, {headers: {'mcp-name': 'fetch_page'}});
  assert.equal(name.body.error.code, -32020);
  const encoded = await mcp.modern('tools/call', {name: 'account', arguments: {}}, {headers: {'mcp-name': `=?base64?${Buffer.from('account').toString('base64')}?=`}});
  assert.equal(encoded.status, 200);
  const noCapabilities = await mcp.post({jsonrpc: '2.0', id: 3, method: 'tools/list', params: {_meta: {'io.modelcontextprotocol/protocolVersion': MODERN}}},
    {headers: {'mcp-protocol-version': MODERN, 'mcp-method': 'tools/list'}});
  assert.equal(noCapabilities.status, 400);
  assert.equal(noCapabilities.body.error.code, -32602);
  assert.equal((await mcp.post({jsonrpc: '2.0', id: 3, method: 'tools/list'}, {headers: {'mcp-protocol-version': MODERN}})).body.error.code, -32602);
  const unknownMethod = await mcp.modern('prompts/list');
  assert.equal(unknownMethod.status, 404);
  assert.equal(unknownMethod.body.error.code, -32601);
  assert.equal((await mcp.modern('tools/call', {name: 'nope', arguments: {}})).body.error.code, -32602);
  assert.equal((await mcp.post([{jsonrpc: '2.0', id: 1, method: 'tools/list'}])).status, 400);
  const garbage = await app.inject({method: 'POST', url: '/mcp', payload: '{nope', headers: {'content-type': 'application/json', authorization: `Bearer ${TOKEN}`}});
  assert.equal(garbage.statusCode, 400);
  assert.equal(garbage.json().error.code, -32700);

  // fetch_page: a long page in parts, the rest read free from the stored copy.
  const first = await mcp.call('fetch_page', {url: 'https://example.com/page', max_chars: 1000});
  assert.equal(first.isError, false);
  const page = first.structuredContent;
  assert.equal(page.status, 'succeeded');
  assert.equal(page.content.length, 1000);
  assert.equal(page.more, true);
  assert.ok(page.credits >= 1);
  assert.match(page.next, /offset=1000/);
  assert.deepEqual(JSON.parse(first.content[0].text), page);
  assert.ok(first.content[0].text.endsWith(`"next":${JSON.stringify(page.next)}}`), 'next comes last');
  const job = engine.jobs.get(page.fetch_id);
  assert.match(job.request.idempotency_key, /^mcp\.fetch_page\.[a-f0-9]{32}$/);
  assert.deepEqual(job.request.tags, ['mcp']);
  assert.deepEqual(job.request.formats, ['markdown']);
  // The same call within 10 minutes is the same request, charged once.
  const again = (await mcp.call('fetch_page', {url: 'https://example.com/page', max_chars: 1000})).structuredContent;
  assert.equal(again.fetch_id, page.fetch_id);
  // ...and says so: no credits for this call, reused, how to get a new copy.
  assert.equal(again.credits, 0);
  assert.equal(again.reused, true);
  assert.match(again.next, /not charged again; pass fresh: true/);
  assert.equal(page.reused, undefined);
  assert.notEqual((await mcp.call('fetch_page', {url: 'https://example.com/page', fresh: true})).structuredContent.fetch_id, page.fetch_id);
  const rest = (await mcp.call('fetch_page', {fetch_id: page.fetch_id, offset: 1000, max_chars: 100_000})).structuredContent;
  assert.equal(rest.stored_copy, true);
  assert.equal(rest.credits, 0);
  assert.equal(rest.offset, 1000);
  assert.equal(rest.more, undefined);
  assert.equal(rest.offset + rest.content.length, rest.total_chars);

  // A failure is a normal answer with FetchX's advice; nothing charged.
  const blocked = (await mcp.call('fetch_page', {url: 'https://blocked.example.com/'})).structuredContent;
  assert.equal(blocked.status, 'failed');
  assert.equal(blocked.credits, 0);
  assert.match(blocked.next, /nothing was charged/);

  // A URL FetchX may not fetch says which rule it broke: a reserved name is
  // not a private address.
  const reserved = await mcp.call('fetch_page', {url: 'https://nonexistent-host-zz9.example/'});
  assert.equal(reserved.isError, true);
  assert.equal(reserved.structuredContent.error.code, 'url_not_allowed');
  assert.match(reserved.structuredContent.error.details.reason, /reserved or local name/);
  assert.doesNotMatch(reserved.structuredContent.error.message, /private address/);
  assert.match(reserved.structuredContent.next, /unreachable/);

  // A page that takes longer than the wait comes back pending with its id.
  const {app: quick, engine: quickEngine} = await platformFor(store, {config: mcpConfig({waitSeconds: 0}), script: () => ({hold: new Promise(() => {})})});
  t.after(() => quick.close());
  const slow = (await client(quick).call('fetch_page', {url: 'https://slow.example.com/'})).structuredContent;
  assert.equal(slow.status, 'pending');
  assert.match(slow.next, /fetch_id/);
  assert.ok(quickEngine.jobs.has(slow.fetch_id));

  // Bad arguments: an isError result the model can fix.
  for (const args of [{}, {url: 'ftp://x'}, {url: 'https://a.test', format: 'pdf'}, {url: 'https://a.test', bogus: 1},
    {url: 'https://a.test', format: 'screenshot', render: 'never'}, {fetch_id: 'nope'}, {url: 'https://a.test', country: 'USA'}]) {
    const result = await mcp.call('fetch_page', args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.equal(result.structuredContent.error.code, 'invalid_arguments');
  }
  const unknownId = await mcp.call('fetch_page', {fetch_id: '00000000-0000-4000-8000-000000000000'});
  assert.equal(unknownId.isError, true);
  assert.equal(unknownId.structuredContent.error.code, 'not_found');

  // extract_data: fields to a schema; fields the page does not show are listed.
  const extracted = (await mcp.call('extract_data', {url: 'https://example.com/product', fields: {title: 'The title', price: 'The price'}})).structuredContent;
  assert.deepEqual(extracted.data, {title: "Data", price: null}, JSON.stringify(extracted));
  assert.equal(extracted.reused, undefined);
  const extractedAgain = (await mcp.call('extract_data', {url: 'https://example.com/product', fields: {title: 'The title', price: 'The price'}})).structuredContent;
  assert.equal(extractedAgain.fetch_id, extracted.fetch_id);
  assert.equal(extractedAgain.credits, 0);
  assert.equal(extractedAgain.reused, true);
  assert.equal(extractedAgain.extract_credits, undefined);
  assert.deepEqual(extracted.not_on_page, ['price']);
  const extractJob = engine.jobs.get(extracted.fetch_id);
  assert.deepEqual(extractJob.request.extract.schema.properties.title, {type: 'string', description: 'The title'});
  assert.deepEqual(extractJob.request.formats, ['metadata']);

  // fetch_many: a batch, then its finished pages with a cursor.
  const started = (await mcp.call('fetch_many', {urls: ['https://example.com/a', 'https://example.com/b']})).structuredContent;
  assert.match(started.batch_id, /^[0-9a-f-]{36}$/);
  assert.equal(started.counts.total, 2);
  assert.equal((await mcp.call('fetch_many', {urls: Array.from({length: 101}, (_, i) => `https://example.com/${i}`)})).isError, true);
  const read = (await mcp.call('fetch_many', {batch_id: started.batch_id})).structuredContent;
  assert.equal(read.batch_id, started.batch_id);
  assert.ok(Array.isArray(read.items));

  // account: the connection, its limits and prices; no internal ids.
  const account = (await mcp.call('account', {})).structuredContent;
  assert.equal(account.project_id, undefined);
  assert.equal(account.workspace_id, undefined);
  assert.ok(Array.isArray(account.connection.scopes));
  assert.equal(account.balance.credits >= 0, true);
  assert.ok(account.prices.per_page.http >= 1);
});

test('MCP: the OpenAI domain challenge is served only when configured', {skip: !databaseUrl}, async t => {
  const store = await openStore();
  const {app} = await platformFor(store, {config: mcpConfig({openaiAppsChallenge: 'chal_1234567890abcdef'})});
  const {app: bare} = await platformFor(store, {config: mcpConfig()});
  t.after(async () => { await app.close(); await bare.close(); await store.close(); });
  const served = await app.inject({method: 'GET', url: '/.well-known/openai-apps-challenge'});
  assert.equal(served.statusCode, 200);
  assert.equal(served.body, 'chal_1234567890abcdef');
  assert.match(served.headers['content-type'], /^text\/plain/);
  assert.equal((await bare.inject({method: 'GET', url: '/.well-known/openai-apps-challenge'})).statusCode, 404);
});

test('MCP: FetchX Studio\'s records card is served as an MCP App resource, with no sign-in, and extract_data points at it', {skip: !databaseUrl}, async t => {
  const store = await openStore();
  const {app} = await platformFor(store, {config: mcpConfig()});
  t.after(async () => { await app.close(); await store.close(); });
  const mcp = client(app);
  const init = await mcp.legacy('initialize', {protocolVersion: '2025-11-25'}, {token: null});
  assert.deepEqual(init.body.result.capabilities.resources, {listChanged: false});
  const discover = await mcp.modern('server/discover', {}, {token: null});
  assert.deepEqual(discover.body.result.capabilities.resources, {listChanged: false});

  const extract = TOOL_LIST.find(tool => tool.name === 'extract_data');
  const uri = extract._meta.ui.resourceUri;
  assert.equal(uri, 'ui://fetchx-studio/records.html');
  assert.deepEqual(extract._meta.securitySchemes, [{type: 'oauth2', scopes: ['fetch:write', 'fetch:read', 'usage:read']}]);
  for (const listed of [await mcp.legacy('resources/list', undefined, {token: null}), await mcp.modern('resources/list', {}, {token: null})]) {
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.result.resources.map(item => [item.uri, item.mimeType]), [[uri, 'text/html;profile=mcp-app']]);
  }
  const templates = await mcp.legacy('resources/templates/list', undefined, {token: null});
  assert.deepEqual(templates.body.result.resourceTemplates, []);

  for (const read of [await mcp.legacy('resources/read', {uri}, {token: null}), await mcp.modern('resources/read', {uri}, {token: null})]) {
    assert.equal(read.status, 200);
    const [content] = read.body.result.contents;
    assert.equal(content.uri, uri);
    assert.equal(content.mimeType, 'text/html;profile=mcp-app');
    assert.match(content.text, /^<!doctype html>/);
    assert.match(content.text, /ui\/initialize/);
    assert.match(content.text, /ui\/notifications\/tool-result/);
    // Self-contained: no outside scripts, styles, images or requests, so the default sandbox CSP fits.
    assert.doesNotMatch(content.text, /\b(src|href)=["']https?:/i);
    assert.doesNotMatch(content.text, /\bfetch\(|XMLHttpRequest|WebSocket|innerHTML/);
    assert.deepEqual(content._meta.ui.csp, {connectDomains: [], resourceDomains: []});
  }
  const missing = await mcp.legacy('resources/read', {uri: 'ui://fetchx-studio/nope.html'}, {token: null});
  assert.equal(missing.body.error.code, -32002);
  const modernMissing = await mcp.modern('resources/read', {uri: 'ui://other'}, {token: null});
  assert.equal(modernMissing.body.error.code, -32002);
});

// Words the /mcp/read listing (Claude's directory) must not use about how FetchX gets a page.
const READ_BANNED = /captcha|residential|proxy|proxies|stealth|unblock|bypass|block|wall|bot.?check|anti.?bot|fingerprint|need(s)? FetchX|studio_start|site_blocked/i;

test('MCP: /mcp/read lists only the five reading tools, in its own words, on the same sign-in', {skip: !databaseUrl}, async t => {
  const store = await openStore();
  await setCredits(store, 100_000);
  // Studio's tools are on for /mcp; /mcp/read still lists only FetchX's five.
  const {app, engine} = await platformFor(store, {config: mcpConfig(), script: request => {
    if (request.extract) return {extract: {title: 'Data'}, extract_tokens: 1200};
    return {body: html('page text')};
  }});
  t.after(async () => { await app.close(); await store.close(); });
  const full = client(app);
  const read = client(app, '/mcp/read');

  const fullNames = (await full.legacy('tools/list', undefined, {token: null})).body.result.tools.map(tool => tool.name);
  assert.ok(fullNames.includes('studio_start') && fullNames.includes('site_blocked'), 'Studio is on at /mcp');
  for (const listed of [await read.legacy('tools/list', undefined, {token: null}), await read.modern('tools/list', {}, {token: null})]) {
    assert.equal(listed.status, 200);
    const tools = listed.body.result.tools;
    assert.deepEqual(tools.map(tool => tool.name), ['fetch_page', 'extract_data', 'fetch_many', 'account', 'estimate']);
    for (const tool of tools) {
      assert.equal(tool.annotations.title, tool.title, tool.name);
      assert.doesNotMatch(JSON.stringify({title: tool.title, description: tool.description, inputSchema: tool.inputSchema}), READ_BANNED, tool.name);
    }
  }
  assert.deepEqual(READ_TOOL_LIST.map(tool => tool.name), TOOL_LIST.map(tool => tool.name));
  const init = await read.legacy('initialize', {protocolVersion: '2025-11-25'}, {token: null});
  assert.equal(init.body.result.serverInfo.title, 'FetchX Studio');
  assert.doesNotMatch(init.body.result.instructions, READ_BANNED);
  assert.match(init.body.result.instructions, /^FetchX reads web pages/);
  const discover = await read.modern('server/discover', {}, {token: null});
  assert.equal(discover.body.result.instructions, init.body.result.instructions);
  // The records card is served here too.
  assert.equal((await read.legacy('resources/list', undefined, {token: null})).body.result.resources.length, 1);

  // Sign-in starts from /mcp/read's own protected-resource metadata.
  const needsSignIn = await read.legacy('tools/call', {name: 'fetch_page', arguments: {url: 'https://example.com/'}}, {token: null});
  assert.equal(needsSignIn.status, 401);
  assert.match(needsSignIn.headers['www-authenticate'], /^Bearer resource_metadata="https:\/\/mcp\.fetchx\.test\/\.well-known\/oauth-protected-resource\/mcp\/read", /);
  const linking = await read.legacy('tools/call', {name: 'account', arguments: {}, _meta: {'openai/subject': 'v1/abc'}}, {token: null});
  assert.match(linking.body.result._meta['mcp/www_authenticate'][0], /oauth-protected-resource\/mcp\/read"/);
  // Studio's tools are not served here, signed in or not.
  for (const token of [null, TOKEN]) {
    const studio = await read.legacy('tools/call', {name: 'studio_start', arguments: {}}, {token});
    assert.equal(studio.body.error.code, -32602, JSON.stringify(studio.body));
  }
  assert.equal(engine.jobs.size, 0);

  // Signed in, the tools work as they do at /mcp.
  const page = await read.call('fetch_page', {url: 'https://example.com/read'});
  assert.equal(page.isError, false, JSON.stringify(page.structuredContent));
  assert.match(page.structuredContent.content, /page text/);
  const account = await read.call('account', {});
  assert.ok(account.structuredContent.prices.per_page.http >= 1);
  assert.equal((await app.inject({method: 'GET', url: '/mcp/read'})).statusCode, 405);
});
