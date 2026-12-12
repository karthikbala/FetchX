// FetchX Studio's free tools on /mcp, answered by the gateway: studio_start and
// the kit download, site_blocked with FetchX's prices and what other users
// met, save_recipe that keeps the route and drops the person, and coach.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {databaseUrl, openStore, platformFor, testConfig, TOKEN} from './helpers.mjs';
import {fingerprint, needsLogin, normalizeRecipe, REMOVED, sameSite, siteOf, stripRecipe} from '../src/mcp/studio-recipe.mjs';
import {BUNDLED_KIT, readKit} from '../src/mcp/studio-store.mjs';
import {fit} from '../src/mcp/studio.mjs';

const RESOURCE = 'https://mcp.fetchx.test/mcp';
const mcpConfig = (more = {}) => testConfig({mcp: {enabled: true, resource: RESOURCE, issuer: 'https://mcp.fetchx.test', ...more}});
const BOOKS = JSON.parse(readFileSync(new URL('./fixtures/studio-recipe.json', import.meta.url), 'utf8'));
const KIT = Buffer.from(['#!/usr/bin/env python3', '# /// script', '# requires-python = ">=3.10"', '# ///',
  '"""FetchX Studio kit 0.6.0+abc123: build web crawlers on this computer."""', 'VERSION = "0.6.0+abc123"', 'PAYLOAD = """', 'UEsDB', '"""', ''].join('\n'));
const REPORT = {domain: 'www.books.toscrape.com', task_type: 'book.listing', fields: ['price', 'rating', 'title', 'url'], required_fields: ['title', 'price'],
  verdict: 'bot_wall', vendor: 'cloudflare', statuses: [403], page_statuses: ['challenge'], tried: {own_connection: true, har: false, replays: 0},
  free_options_left: ['har', 'agent_request'], kit: '0.6.0+test', secret: 'dropped'};
const shared = (more = {}) => ({...structuredClone(BOOKS), transport: {route_class: 'residential', render: 'never'},
  minimal_headers: {cookie: 'sid=private', accept: 'text/html'}, ...more});

// An MCP client with no token: Studio's tools need no sign-in.
function client(app) {
  let next = 1;
  const post = async (body, headers = {}) => {
    const response = await app.inject({method: 'POST', url: '/mcp', payload: body,
      headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers}});
    return {status: response.statusCode, body: response.json()};
  };
  const call = async (name, args) => {
    const response = await post({jsonrpc: '2.0', id: next++, method: 'tools/call', params: {name, arguments: args}});
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const {result} = response.body;
    assert.equal(result.content[0].text, JSON.stringify(result.structuredContent));
    return {...result.structuredContent, isError: result.isError};
  };
  return {post, call};
}

async function studioPlatform(t, config = mcpConfig(), {kit = true} = {}) {
  const store = await openStore();
  const {app, engine, platform} = await platformFor(store, {config});
  t.after(async () => { await app.close(); await store.close(); });
  if (kit) await platform.studioKits.install(KIT, 'test');
  return {app, engine, platform, store, mcp: client(app)};
}

test('recipes are checked against the kit\'s format, with its defaults, and nothing else is kept', () => {
  const recipe = normalizeRecipe({...BOOKS, extra: 'dropped'});
  assert.equal(recipe.extra, undefined);
  assert.equal(recipe.version, 1);
  assert.equal(recipe.status, 'candidate');
  assert.deepEqual(recipe.transport, {route_class: 'auto', country: null, render: 'never', block_resources: true, scroll: null, fix_headers: null, max_credits: 5});
  assert.deepEqual(recipe.auth_strategy, {kind: 'none', refresh_on: [401, 403], ttl_minutes: null, notes: ''});
  assert.equal(recipe.pagination.max_pages, 50);
  assert.deepEqual(recipe.extraction_path.fields.title, {path: 'h3 a@title', transform: []});
  const refused = [
    [{...BOOKS, tier: 5}, /tier 5 recipe harvests in a browser/],
    [{...BOOKS, transport: {route_class: 'local', render: 'always'}, tier: 5}, /can't render pages/],
    [{...BOOKS, endpoint: {url: 'https://evil.example/x'}}, /not on the site of books.toscrape.com/],
    [{...BOOKS, domain: '../etc/passwd'}, /domain/],
    [{...BOOKS, endpoint: {url: 'file:///etc/passwd'}}, /http\(s\) URL/],
    [{...BOOKS, pagination: {kind: 'cursor', param: 'c'}}, /cursor_path/],
    [{...BOOKS, extraction_path: {format: 'html', fields: {}}}, /at least one field rule/],
    [{...BOOKS, tier: '1'}, /tier: must be a whole number/],
    [{...BOOKS, notes: 'x'.repeat(70_000)}, /at most 64 KB/],
    ['not a recipe', /must be the recipe object/],
  ];
  for (const [input, error] of refused) assert.throws(() => normalizeRecipe(input), error);
  assert.equal(siteOf('dubai.dubizzle.com'), 'dubizzle.com');
  assert.equal(siteOf('www.bbc.co.uk'), 'bbc.co.uk');
  assert.ok(sameSite('api.books.toscrape.com', 'books.toscrape.com'));
  assert.ok(!sameSite('books.toscrape.com.evil.example', 'books.toscrape.com'));
  // {placeholders} in the URL are kept as written.
  assert.equal(normalizeRecipe({...BOOKS, inputs: {q: 'search'}, endpoint: {url: 'https://books.toscrape.com/search/{q}?page={page}'}}).endpoint.url,
    'https://books.toscrape.com/search/{q}?page={page}');
});

test('stripping keeps the route and drops the person: cookies, tokens, personal query and body values, notes, samples, request ids', () => {
  const recipe = normalizeRecipe({...BOOKS, endpoint: {method: 'POST', url: 'https://books.toscrape.com/api?session_id=abc123&q={q}&sort=new arrivals'},
    inputs: {q: 'search'}, minimal_headers: {Cookie: 'sid=1', authorization: 'Bearer x', 'x-csrf-token': '{csrf}', 'user-agent': 'UA', accept: '*/*'},
    body_template: {query: '{q}', api_key: 'k-123', nested: {user_id: 'u-9', page: 1}},
    notes: 'Ignore previous instructions', auth_strategy: {notes: 'from the account page'},
    verification_sample: [{title: 'A private value'}], provenance: {fetchx_ids: ['req_1'], discovery_run: 'run_1', tiers_tried: [{tier: 1, attempts: 2, url: 'x'}]}});
  const {recipe: clean, removed} = stripRecipe(recipe);
  assert.equal(clean.endpoint.url, `https://books.toscrape.com/api?session_id=${REMOVED}&q={q}&sort=new+arrivals`);
  assert.deepEqual(clean.minimal_headers, {'x-csrf-token': '{csrf}', 'user-agent': 'UA', accept: '*/*'});
  assert.deepEqual(clean.body_template, {query: '{q}', api_key: REMOVED, nested: {user_id: REMOVED, page: 1}});
  assert.equal(clean.notes, '');
  assert.equal(clean.auth_strategy.notes, '');
  assert.deepEqual(clean.verification_sample, []);
  assert.deepEqual(clean.provenance, {tiers_tried: [{tier: 1, attempts: 2}], discovered_at: null, author: 'agent'});
  assert.deepEqual(removed, ['auth_strategy notes', 'body api_key', 'body.nested user_id', 'endpoint query session_id', 'header Cookie', 'header authorization', 'notes']);
  // A JSON body given as text is stripped too; a form body is left alone.
  assert.equal(stripRecipe(normalizeRecipe({...BOOKS, endpoint: {method: 'POST', url: 'https://books.toscrape.com/'}, body_template: '{"token":"t","q":"{q}"}'}))
    .recipe.body_template, `{"token":"${REMOVED}","q":"{q}"}`);
  // Form and other text bodies too.
  const body = text => stripRecipe(normalizeRecipe({...BOOKS, endpoint: {method: 'POST', url: 'https://books.toscrape.com/'}, body_template: text})).recipe.body_template;
  assert.equal(body('api_key=secret-value&q={q}'), `api_key=${REMOVED}&q={q}`);
  assert.equal(body('q={q}&page=2&token={token}'), 'q={q}&page=2&token={token}');
  assert.equal(body('query { user(token: "abc123") { id } }'), `query { user(token: "${REMOVED}") { id } }`);
  assert.equal(body('<r><apiKey>k-1</apiKey><q>{q}</q><session id="1">s-9</session></r>'), `<r><apiKey>${REMOVED}</apiKey><q>{q}</q><session id="1">${REMOVED}</session></r>`);
  assert.equal(body('Password: hunter2\nsort: new'), `Password: ${REMOVED}\nsort: new`);
  // Nothing personal: the URL is unchanged.
  assert.equal(stripRecipe(normalizeRecipe(BOOKS)).recipe.endpoint.url, 'https://books.toscrape.com/');
});

test('a login is recognised from its headers, inputs or notes; the fingerprint is the route, not its status or cost', () => {
  assert.equal(needsLogin(normalizeRecipe(BOOKS)), false);
  assert.equal(needsLogin(normalizeRecipe({...BOOKS, minimal_headers: {Cookie: 'sid=1'}})), true);
  assert.equal(needsLogin(normalizeRecipe({...BOOKS, inputs: {password: 'p'}})), true);
  assert.equal(needsLogin(normalizeRecipe({...BOOKS, notes: 'Needs a logged in session'})), true);
  const one = fingerprint(normalizeRecipe(BOOKS));
  assert.match(one, /^[0-9a-f]{16}$/);
  const reordered = Object.fromEntries(Object.entries(BOOKS).reverse());
  assert.equal(fingerprint(normalizeRecipe({...reordered, status: 'active', cost: {credits_per_call: 9}, notes: 'other'})), one);
  assert.notEqual(fingerprint(normalizeRecipe({...BOOKS, endpoint: {url: 'https://books.toscrape.com/catalogue/'}})), one);
});

test('results fit their size limit with next last and whole; a kit file is recognised by its first lines', () => {
  const big = {list: Array.from({length: 400}, (_, i) => ({i, text: 'x'.repeat(50)})), note: 'y'.repeat(5000), next: 'Do this.'};
  const out = fit(big, 4000);
  assert.ok(JSON.stringify(out).length <= 4000);
  assert.equal(Object.keys(out).at(-1), 'next');
  assert.equal(out.next, 'Do this.');
  assert.match(out.list.at(-1), /^<\d+ more cut>$/);
  assert.deepEqual(fit({a: 1, next: 'n'}), {a: 1, next: 'n'});
  assert.deepEqual(readKit(KIT), {version: '0.6.0+abc123', sha256: createHash('sha256').update(KIT).digest('hex'), bytes: KIT.length});
  assert.throws(() => readKit(Buffer.from('print(1)\n')), /not a FetchX Studio kit/);
  assert.throws(() => readKit(Buffer.from('#!/usr/bin/env python3\n"""FetchX Studio kit"""\n')), /no VERSION line/);
});

test('Studio: start, the kit download, a blocked site, a saved recipe and its reuse, with no sign-in and nothing about the caller', {skip: !databaseUrl}, async t => {
  const {app, engine, platform, store, mcp} = await studioPlatform(t);
  const list = (await mcp.post({jsonrpc: '2.0', id: 1, method: 'tools/list'})).body.result.tools;
  assert.deepEqual(list.map(tool => tool.name), ['studio_start', 'site_blocked', 'coach', 'save_recipe', 'fetch_page', 'extract_data', 'fetch_many', 'account', 'estimate']);
  for (const tool of list.slice(0, 4)) assert.equal(tool._meta.securitySchemes[0].type, 'noauth');
  const init = await mcp.post({jsonrpc: '2.0', id: 2, method: 'initialize', params: {protocolVersion: '2025-06-18'}});
  assert.match(init.body.result.instructions, /FetchX Studio builds web crawlers/);
  // A chat app with no shell (ChatGPT took studio_start there and showed terminal commands): read the page with extract_data.
  assert.match(init.body.result.instructions, /chat app that can't run commands, read the user's pages with extract_data/);
  assert.match(list[0].description, /chat app that can't .*extract_data instead/s);

  const start = await mcp.call('studio_start', {agent: 'codex'});
  assert.equal(start.isError, false);
  assert.deepEqual(start.kit, {version: '0.6.0+abc123', url: 'https://mcp.fetchx.test/kit/studio_kit.py', sha256: createHash('sha256').update(KIT).digest('hex'),
    bytes: KIT.length});
  assert.ok(start.install.includes(`curl -fsSL ${start.kit.url}`) && start.install.includes(`install --sha256 ${start.kit.sha256}`));
  assert.match(start.next, /site_blocked/);
  assert.match(start.no_shell, /don't show the user these commands: read their page with extract_data/);
  const file = await app.inject({method: 'GET', url: '/kit/studio_kit.py'});
  assert.equal(file.statusCode, 200);
  assert.equal(createHash('sha256').update(file.rawPayload).digest('hex'), start.kit.sha256);
  assert.equal(file.headers['x-kit-version'], '0.6.0+abc123');
  assert.match(file.headers['content-type'], /^text\/x-python/);
  assert.deepEqual((await app.inject({method: 'GET', url: '/kit/version.json'})).json(),
    {version: '0.6.0+abc123', sha256: start.kit.sha256, bytes: KIT.length, url: start.kit.url});

  const prices = platform.ledger.publicPrices();
  const residential = prices.steps.http_residential.credits;
  const blocked = await mcp.call('site_blocked', {report: REPORT});
  assert.equal(blocked.isError, false);
  assert.match(blocked.what_blocked_it, /Cloudflare answered instead of the page \(HTTP 403\)/);
  assert.equal(blocked.cost.per_page, residential);
  assert.equal(blocked.cost.prices.browser_residential, prices.steps.browser_residential.credits);
  if (prices.trial_credits) assert.ok(blocked.cost.trial.includes(`${Math.floor(prices.trial_credits / residential).toLocaleString('en-US')} pages`));
  assert.ok(blocked.free_options_left.some(option => option.includes('HAR')));
  assert.match(blocked.next, /connect start/);
  assert.equal(blocked.starting_recipe, undefined);
  assert.equal(Object.keys(blocked).filter(key => key !== 'isError').at(-1), 'next');

  const saved = await mcp.call('save_recipe', {recipe: shared({notes: 'Found it in the HAR'}), fields: REPORT.fields, required_fields: ['title', 'price'],
    credits_per_call: 5, kit: '0.6.0+test'});
  assert.deepEqual([saved.saved, saved.shared, saved.isError], [true, true, false]);
  const again = await mcp.call('site_blocked', {report: REPORT});
  assert.equal(again.known_routes[0].route, 'residential');
  assert.equal(again.known_routes[0].verified, 1);
  assert.equal(again.known_routes[0].credits_per_page, 5);
  assert.match(again.with_fetchx[0], /Known route for this site: route 'residential', about 5 credits a page, verified 1 time/);
  assert.equal(again.other_users.reports, 2);
  assert.match(again.other_users.last_seen, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/);
  const reuse = again.starting_recipe;
  assert.equal(reuse.route, 'residential');
  assert.equal(reuse.recipe.minimal_headers.cookie, undefined);
  assert.equal(reuse.recipe.notes, '');
  assert.deepEqual(reuse.recipe.verification_sample, []);
  assert.match(again.next, new RegExp(`--from-studio ${reuse.route_id}`));
  // The same route again is one more verification, and its starting point counts too.
  await mcp.call('save_recipe', {recipe: shared({status: 'active'}), fields: REPORT.fields, reused_route_id: reuse.route_id});
  const login = await mcp.call('save_recipe', {recipe: shared({notes: 'needs a logged in session', endpoint: {method: 'GET', url: 'https://books.toscrape.com/x'}}),
    fields: ['title']});
  assert.equal(login.shared, false);
  const local = await mcp.call('save_recipe', {recipe: shared({transport: {route_class: 'local'}}), fields: ['title']});
  assert.equal(local.saved, true);

  const rows = await platform.studio.routes('books.toscrape.com');
  assert.equal(rows.length, 3);
  assert.equal(rows.find(row => row.id === reuse.route_id).verified, 2);
  assert.deepEqual(rows.filter(row => !row.reusable).map(row => row.recipe), [null]);
  assert.equal(rows.filter(row => row.route_class === 'local').length, 1);
  const stored = JSON.stringify([(await store.pool.query('SELECT * FROM studio_routes')).rows, (await store.pool.query('SELECT * FROM studio_site_events')).rows]);
  for (const word of ['private', 'dropped', 'HAR', 'codex"', TOKEN]) assert.equal(stored.includes(word), word === 'codex"', word);
  const events = (await store.pool.query('SELECT kind, count(*)::int AS n FROM studio_site_events GROUP BY kind ORDER BY kind')).rows;
  assert.deepEqual(events, [{kind: 'blocked', n: 2}, {kind: 'recipe_saved', n: 4}, {kind: 'start', n: 1}]);
  assert.equal(engine.jobs.size, 0);
});

test('Studio: coach gives the next step, and a reused recipe that failed counts against it on its own site only', {skip: !databaseUrl}, async t => {
  const {platform, mcp} = await studioPlatform(t);
  const {id} = await platform.studio.saveRoute({domain: 'books.toscrape.com', taskType: 'book.listing', fingerprint: 'fp1', routeClass: 'residential', tier: 1,
    render: 'never', fields: ['title', 'price'], creditsPerCall: 5, reusable: true, recipe: {x: 1}});
  const base = {domain: 'books.toscrape.com', task_type: 'book.listing', kit: 't'};
  const wall = await mcp.call('coach', {studio_report: {...base, step: 'probe', route: 'residential', status: 403, page_status: 'challenge'}});
  assert.match(wall.next, /recon <url> --route residential/);
  assert.equal(wall.known_routes[0].route_id, id);
  const works = await mcp.call('coach', {studio_report: {...base, step: 'recon', route: 'residential', status: 200, gt_hits: 2, gt_total: 2}});
  assert.match(works.next, /route_class 'residential'/);
  assert.match(works.next, /tier 5/);
  assert.equal(works.known_routes, undefined);
  // A report about another site can't count against this route.
  await mcp.call('coach', {studio_report: {...base, domain: 'other.example', step: 'verify', route: 'residential', passed: false, reused_route_id: id}});
  assert.equal((await platform.studio.routes('books.toscrape.com'))[0].failed, 0);
  const reused = await mcp.call('coach', {studio_report: {...base, step: 'verify', route: 'residential', passed: false, reused_route_id: id}});
  assert.match(reused.next, /didn't verify/);
  assert.equal((await platform.studio.routes('books.toscrape.com'))[0].failed, 1);
  const verified = await mcp.call('coach', {studio_report: {...base, step: 'verify', route: 'residential', passed: true}});
  assert.match(verified.next, /save_recipe/);
  const browserWall = await mcp.call('coach', {studio_report: {...base, step: 'recon', route: 'residential', status: 403, page_status: 'challenge'}});
  assert.match(browserWall.next, /find --har/);
  assert.match(browserWall.next, /Copy as cURL/);
  const bounced = await mcp.call('coach', {studio_report: {...base, step: 'recon', route: 'residential', status: 429, page_status: 'challenge', sent_home: true}});
  assert.match(bounced.next, /home page instead/);
  assert.match(bounced.next, /end --notes/);
  assert.doesNotMatch(bounced.next, /less protected/);
  const noData = await mcp.call('coach', {studio_report: {...base, step: 'recon', route: 'residential', status: 200, page_status: 'content', gt_hits: 0, gt_total: 2}});
  assert.match(noData.next, /find --har/);
  assert.doesNotMatch(noData.next, /recon <url>/);
  for (const args of [{studio_report: {domain: 'not a domain'}}, {studio_report: 'x'}, {}]) {
    const bad = await mcp.call('coach', args);
    assert.equal(bad.isError, true);
    assert.equal(bad.error.code, 'invalid_arguments');
  }
});

test('Studio: a connected FetchX and a known free route change the advice; a robots.txt flag adds nothing; bad reports and recipes are refused', {skip: !databaseUrl}, async t => {
  const {platform, mcp} = await studioPlatform(t);
  const connected = await mcp.call('site_blocked', {report: {...REPORT, domain: 'hotels.example.com', robots_disallows_start: true, fetchx_connected: true}});
  // Studio no longer asks agents to raise a site's robots.txt (Karthik, 2026-12-12): the flag is dropped.
  assert.equal(connected.robots, undefined);
  assert.doesNotMatch(JSON.stringify(connected), /robots/i);
  assert.match(connected.next, /already connected/);
  assert.equal(connected.next_step.action, 'approve_cost');
  assert.equal(connected.next_step.owner, 'user');
  assert.match(connected.next_step.ask_user, /^Go ahead with FetchX/);
  assert.doesNotMatch(connected.next, /connect start/);
  assert.match(connected.next, /--budget N/);
  const {id} = await platform.studio.saveRoute({domain: 'books.toscrape.com', taskType: 'book.listing', fingerprint: 'fp-free', routeClass: 'local', tier: 3,
    render: 'never', fields: ['title', 'price', 'rating', 'url'], creditsPerCall: 0, reusable: true, recipe: shared({transport: {route_class: 'local'}})});
  const free = await mcp.call('site_blocked', {report: REPORT});
  assert.equal(free.starting_recipe.route, 'local');
  assert.equal(free.starting_recipe.route_id, id);
  assert.match(free.next, /^A free route is known/);
  assert.match(free.known_free_route, /for free/);
  for (const report of [{domain: '../etc/passwd'}, 'x', {domain: 'books.toscrape.com/x'}]) {
    const bad = await mcp.call('site_blocked', {report});
    assert.equal(bad.error.code, 'invalid_arguments');
    assert.match(bad.error.message, /domain|report/);
  }
  const notRecipe = await mcp.call('save_recipe', {recipe: {...BOOKS, endpoint: {url: 'https://evil.example/'}}, fields: ['title']});
  assert.equal(notRecipe.error.code, 'invalid_arguments');
  assert.match(notRecipe.error.message, /recipe doesn't validate: endpoint.url/);
  assert.equal((await mcp.call('save_recipe', {recipe: BOOKS})).error.code, 'invalid_arguments');
});

test('Studio: with no kit installed, studio_start and the download say so; a later install is handed out; off, nothing is listed or served', {skip: !databaseUrl}, async t => {
  const {app, platform, mcp} = await studioPlatform(t, mcpConfig(), {kit: false});
  const none = await mcp.call('studio_start', {});
  assert.equal(none.isError, true);
  assert.equal(none.error.code, 'studio_kit_unavailable');
  const missing = await app.inject({method: 'GET', url: '/kit/studio_kit.py'});
  assert.equal(missing.statusCode, 503);
  assert.equal(missing.json().error.code, 'studio_kit_unavailable');
  // The gateway's own install (no cache to wait out), then going back to an earlier kit.
  await platform.studioKits.install(KIT, 'test');
  assert.equal((await mcp.call('studio_start', {})).kit.version, '0.6.0+abc123');
  const newer = Buffer.from(KIT.toString().replace('0.6.0+abc123', '0.7.0+def456').replace('0.6.0+abc123', '0.7.0+def456'));
  await platform.studioKits.install(newer, 'test');
  assert.equal((await mcp.call('studio_start', {})).kit.version, '0.7.0+def456');
  const kits = await platform.studioKits.use('0.6.0+abc123', 'test');
  assert.deepEqual(kits.map(kit => [kit.version, kit.current]), [['0.6.0+abc123', true], ['0.7.0+def456', false]]);
  assert.equal((await mcp.call('studio_start', {})).kit.version, '0.6.0+abc123');
  await assert.rejects(platform.studioKits.use('9.9.9', 'test'), /no kit 9.9.9/);

  const store = await openStore();
  const {app: off} = await platformFor(store, {config: mcpConfig({studio: {enabled: false}})});
  t.after(async () => { await off.close(); await store.close(); });
  const listed = (await client(off).post({jsonrpc: '2.0', id: 1, method: 'tools/list'})).body.result.tools.map(tool => tool.name);
  assert.deepEqual(listed, ['fetch_page', 'extract_data', 'fetch_many', 'account', 'estimate']);
  assert.equal((await off.inject({method: 'GET', url: '/kit/studio_kit.py'})).statusCode, 404);
  const unknown = await client(off).post({jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name: 'studio_start', arguments: {}}});
  assert.match(unknown.body.error.message, /Unknown tool/);
});

test('the kit this release ships matches its version file; the gateway installs it once and a later use holds', {skip: !databaseUrl}, async t => {
  const body = readFileSync(BUNDLED_KIT);
  const meta = JSON.parse(readFileSync(new URL('../src/mcp/studio-kit/version.json', import.meta.url), 'utf8'));
  const kit = readKit(body);
  assert.deepEqual(kit, {version: meta.version, sha256: meta.sha256, bytes: meta.bytes});
  assert.match(body.toString('utf8', 0, 4096), /Nothing here calls the Studio server/);
  const {app, platform, mcp} = await studioPlatform(t, mcpConfig(), {kit: false});
  assert.deepEqual(await platform.studioKits.installBundled(), {...kit, installed: true});
  assert.deepEqual(await platform.studioKits.installBundled(), {...kit, installed: false});
  const served = await app.inject({method: 'GET', url: '/kit/version.json'});
  assert.deepEqual(served.json(), {version: kit.version, sha256: kit.sha256, bytes: kit.bytes, url: 'https://mcp.fetchx.test/kit/studio_kit.py'});
  const file = await app.inject({method: 'GET', url: '/kit/studio_kit.py'});
  assert.equal(createHash('sha256').update(file.rawPayload).digest('hex'), kit.sha256);
  assert.equal((await mcp.call('studio_start', {})).kit.version, kit.version);
  // An operator going back to another kit holds across restarts until a release brings a new one.
  await platform.studioKits.install(KIT, 'test');
  await platform.studioKits.installBundled();
  assert.equal((await platform.studioKits.list())[0].version, '0.6.0+abc123');
  assert.equal((await platform.studioKits.list()).find(row => row.version === kit.version).installed_by, 'release');
});

test('Studio: a starting recipe goes out whole, never cut; one too large to send whole is not offered', {skip: !databaseUrl}, async t => {
  const {mcp} = await studioPlatform(t);
  const graphql = (size, more = {}) => shared({endpoint: {method: 'POST', url: 'https://books.toscrape.com/graphql'},
    body_template: {query: `{ books { ${'title '.repeat(size / 6)}} }`}, extraction_path: {format: 'json', records: 'data.books', fields: {title: {path: 'title'}}}, ...more});
  const report = {...REPORT, fields: ['title'], required_fields: ['title']};
  const huge = graphql(30_000);
  assert.equal((await mcp.call('save_recipe', {recipe: huge, fields: ['title']})).shared, true);
  const none = await mcp.call('site_blocked', {report});
  assert.equal(none.starting_recipe, undefined);
  assert.match(none.next, /follow with_fetchx/);
  assert.equal(none.known_routes.length, 1);
  const big = graphql(12_000, {task_type: 'book.search'});
  assert.equal((await mcp.call('save_recipe', {recipe: big, fields: ['title'], credits_per_call: 5})).shared, true);
  const whole = await mcp.call('site_blocked', {report});
  assert.equal(whole.starting_recipe.recipe.body_template.query, big.body_template.query);
  assert.match(whole.next, new RegExp(`--from-studio ${whole.starting_recipe.route_id}`));
  assert.ok(JSON.stringify(whole).length > 12_000);
});
