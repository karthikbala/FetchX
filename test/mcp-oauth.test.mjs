// FetchX's OAuth sign-in for MCP clients (src/control-oauth.mjs): metadata,
// client registration and metadata documents, authorize -> the Connect
// approval page -> code -> tokens, refresh rotation and reuse, revocation, and
// the access token at /mcp only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import pg from 'pg';
import {Store} from '../src/store.mjs';
import {createPlatform, server} from '../src/server.mjs';
import {publicClient, redirectMatches} from '../src/control-oauth.mjs';
import {fakeEngine} from './fake-engine.mjs';
import {SERVICE_TOKEN} from './helpers.mjs';

const ORIGIN = 'http://127.0.0.1:4434';
const ISSUER = 'https://mcp.fetchx.test';
const RESOURCE = `${ISSUER}/mcp`;
const CIMD = 'https://claude.ai/oauth/claude-code-client-metadata';
const WEB = 'https://agent.example/oauth/client.json';
// ChatGPT's metadata document, as chatgpt.com/oauth/client.json served it on 2026-12-08.
const CHATGPT = 'https://chatgpt.com/oauth/client.json';
const CHATGPT_CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect';
const KEYED = 'https://keyed.example/oauth/client.json';
const KEYED_ONLY = 'https://keyed.example/oauth/only.json';
const verifier = () => randomBytes(32).toString('base64url');
const challengeOf = value => createHash('sha256').update(value).digest('base64url');

test('a metadata document signs in as a public client when it can use none', () => {
  assert.equal(publicClient({}), true);
  assert.equal(publicClient({token_endpoint_auth_method: 'none'}), true);
  assert.equal(publicClient({token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_methods_supported: ['none', 'private_key_jwt']}), true);
  assert.equal(publicClient({token_endpoint_auth_methods_supported: ['none']}), true);
  assert.equal(publicClient({token_endpoint_auth_method: 'private_key_jwt'}), false);
  assert.equal(publicClient({token_endpoint_auth_method: 'client_secret_basic'}), false);
  assert.equal(publicClient({token_endpoint_auth_methods_supported: ['private_key_jwt']}), false);
  assert.equal(publicClient({token_endpoint_auth_method: 'none', token_endpoint_auth_methods_supported: ['private_key_jwt']}), false);
  assert.equal(publicClient({token_endpoint_auth_methods_supported: 'none'}), false);
});

test('a loopback redirect URI may use any port; everything else must match exactly', () => {
  const registered = ['http://localhost/callback', 'https://claude.ai/api/mcp/auth_callback'];
  assert.equal(redirectMatches(registered, 'http://localhost:54321/callback'), true);
  assert.equal(redirectMatches(registered, 'https://claude.ai/api/mcp/auth_callback'), true);
  assert.equal(redirectMatches(registered, 'http://localhost:54321/other'), false);
  assert.equal(redirectMatches(registered, 'http://127.0.0.1:54321/callback'), false);
  assert.equal(redirectMatches(registered, 'https://claude.ai:8443/api/mcp/auth_callback'), false);
  assert.equal(redirectMatches(registered, 'https://claude.ai/api/mcp/auth_callback?x=1'), false);
});

test('OAuth: sign in through the approval page, use /mcp, refresh, revoke', {skip: !process.env.TEST_DATABASE_URL}, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.match(decodeURIComponent(url.pathname), /^\/gateway_test_[A-Za-z0-9_]+$/);
  const schema = 'mcp_oauth_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Pool({connectionString: url.href, max: 1});
  let store;
  let app;
  t.after(async () => { try { await app?.close(); await store?.close(); await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); } finally { await admin.end(); } });
  await admin.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  store = new Store(url.href);
  await store.init();
  const controlPlane = {enabled: true, origins: [ORIGIN], bridgeSecret: randomBytes(32).toString('hex'), sessionSecure: false, allowLoopbackDevelopment: true,
    apiBaseUrl: 'http://127.0.0.1:8789', agentConnectEnabled: true, creditPolicy: {trialCredits: 100}};
  const config = {sealingKey: randomBytes(32).toString('hex'), projects: {}, controlPlane, engine: {url: 'http://engine.test:8790', serviceToken: SERVICE_TOKEN},
    mcp: {enabled: true, resource: RESOURCE, issuer: ISSUER, consentOrigin: ORIGIN}};
  const documents = {
    [CIMD]: {client_id: CIMD, client_name: 'Claude Code', redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'], token_endpoint_auth_method: 'none'},
    [WEB]: {client_id: 'https://agent.example/other.json', client_name: 'Liar', redirect_uris: ['https://agent.example/cb']},
    [CHATGPT]: {client_id: CHATGPT, client_uri: 'https://chatgpt.com/', redirect_uris: [CHATGPT_CALLBACK], token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'], grant_types: ['authorization_code', 'refresh_token',
        'urn:ietf:params:oauth:grant-type:jwt-bearer'], response_types: ['code'], client_name: 'ChatGPT',
      logo_uri: 'https://persistent.oaistatic.com/sonic/misc/openai-logo.png', token_endpoint_auth_signing_alg: 'RS256', jwks_uri: 'https://chatgpt.com/oauth/jwks.json'},
    [KEYED]: {client_id: KEYED, client_name: 'Keyed', redirect_uris: ['https://keyed.example/cb'], token_endpoint_auth_method: 'private_key_jwt',
      jwks_uri: 'https://keyed.example/jwks.json'},
    [KEYED_ONLY]: {client_id: KEYED_ONLY, client_name: 'Keyed', redirect_uris: ['https://keyed.example/cb'], token_endpoint_auth_methods_supported: ['private_key_jwt'],
      jwks_uri: 'https://keyed.example/jwks.json'},
  };
  const fetched = [];
  const platform = createPlatform({store, config, deps: {engineFetch: fakeEngine({token: SERVICE_TOKEN}).fetchImpl,
    oauthFetchMetadata: async target => { fetched.push(target.href); if (!documents[target.href]) throw new Error('status_404'); return documents[target.href]; }}});
  app = server(platform);
  const identity = platform.controlIdentity;
  const bridge = {origin: ORIGIN, 'x-fetchx-control-secret': controlPlane.bridgeSecret};
  const control = async (path, payload, actor) => {
    const response = await app.inject({method: payload === undefined ? 'GET' : 'POST', url: '/control' + path, headers: {...bridge, ...actor?.headers},
      ...(payload === undefined ? {} : {payload})});
    return {status: response.statusCode, body: response.json()};
  };
  const form = async (path, fields) => {
    const response = await app.inject({method: 'POST', url: path, payload: new URLSearchParams(fields).toString(),
      headers: {'content-type': 'application/x-www-form-urlencoded'}});
    assert.equal(response.headers['cache-control'], 'no-store');
    return {status: response.statusCode, body: response.json()};
  };
  const mcp = (token, path = '/mcp') => app.inject({method: 'POST', url: path, headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'},
    payload: {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'account', arguments: {}}}});
  async function actor(label) {
    const mailbox = [];
    identity.mail = {configured: true, sendCode: async mail => mailbox.push(mail)};
    const email = `${label}@example.com`;
    assert.equal((await control('/auth/code', {email})).status, 200);
    const response = await app.inject({method: 'POST', url: '/control/auth/verify', headers: bridge, payload: {email, challenge_id: mailbox[0].challenge_id, code: mailbox[0].code}});
    assert.equal(response.statusCode, 200);
    return {id: response.json().user.id, headers: {cookie: response.headers['set-cookie'].split(';')[0], 'x-csrf-token': response.json().csrf_token}};
  }
  const authorize = query => app.inject({method: 'GET', url: `/oauth/authorize?${new URLSearchParams(query)}`});
  const flowQuery = (more = {}) => {
    const secret = verifier();
    return {secret, query: {response_type: 'code', client_id: CIMD, redirect_uri: 'http://localhost:54321/callback', code_challenge: challengeOf(secret),
      code_challenge_method: 'S256', state: 'st-' + randomBytes(6).toString('hex'), resource: RESOURCE, ...more}};
  };
  // Authorize, then approve on the page: the code the browser goes back with.
  async function signIn(user, more = {}, decision = {}) {
    const {secret, query} = flowQuery(more);
    const started = await authorize(query);
    assert.equal(started.statusCode, 302, started.body);
    const location = new URL(started.headers.location);
    assert.equal(location.origin + location.pathname, `${ORIGIN}/connect`);
    const requestId = location.hash.slice(1);
    const reviewed = await control('/connect/review', {request_id: requestId}, user);
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
    const decided = await control('/connect/decision', {request_id: requestId, decision: 'approve', ...decision}, user);
    assert.equal(decided.status, 200, JSON.stringify(decided.body));
    const back = new URL(decided.body.return_to);
    return {secret, query, requestId, reviewed: reviewed.body, back, code: back.searchParams.get('code')};
  }
  const exchange = (code, secret, more = {}) => form('/oauth/token', {grant_type: 'authorization_code', code, code_verifier: secret, client_id: CIMD,
    redirect_uri: 'http://localhost:54321/callback', resource: RESOURCE, ...more});

  // Metadata: where to sign in, and how.
  const resource = await app.inject({method: 'GET', url: '/.well-known/oauth-protected-resource/mcp'});
  assert.equal(resource.statusCode, 200);
  assert.deepEqual(resource.json().authorization_servers, [ISSUER]);
  assert.equal(resource.json().resource, RESOURCE);
  assert.equal(resource.headers['access-control-allow-origin'], '*');
  assert.equal((await app.inject({method: 'GET', url: '/.well-known/oauth-protected-resource'})).json().resource, RESOURCE);
  const readResource = await app.inject({method: 'GET', url: '/.well-known/oauth-protected-resource/mcp/read'});
  assert.equal(readResource.statusCode, 200);
  assert.equal(readResource.json().resource, `${RESOURCE}/read`);
  assert.deepEqual(readResource.json().authorization_servers, [ISSUER]);
  const metadata = (await app.inject({method: 'GET', url: '/.well-known/oauth-authorization-server'})).json();
  assert.equal(metadata.issuer, ISSUER);
  assert.equal(metadata.token_endpoint, `${ISSUER}/oauth/token`);
  assert.equal(metadata.client_id_metadata_document_supported, true);
  assert.deepEqual(metadata.token_endpoint_auth_methods_supported, ['none']);
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
  assert.equal(metadata.authorization_response_iss_parameter_supported, true);
  assert.equal(metadata.scopes_supported.includes('offline_access'), false);

  // Dynamic registration: public clients with https or loopback redirect URIs only.
  const registered = await app.inject({method: 'POST', url: '/oauth/register', payload: {client_name: 'Other agent', redirect_uris: ['https://other.example/cb']}});
  assert.equal(registered.statusCode, 201);
  assert.match(registered.json().client_id, /^fxc_[A-Za-z0-9_-]{22}$/);
  assert.equal(registered.json().token_endpoint_auth_method, 'none');
  for (const body of [{redirect_uris: ['http://other.example/cb']}, {redirect_uris: ['https://other.example/cb#x']}, {redirect_uris: []},
    {redirect_uris: ['https://other.example/cb'], token_endpoint_auth_method: 'client_secret_basic'}]) {
    const refused = await app.inject({method: 'POST', url: '/oauth/register', payload: body});
    assert.equal(refused.statusCode, 400, JSON.stringify(body));
  }

  // Authorize refusals: an unknown client or return address gets a page, never a redirect.
  const unknown = await authorize(flowQuery({client_id: 'https://nobody.example/client.json'}).query);
  assert.equal(unknown.statusCode, 400);
  assert.match(unknown.headers['content-type'], /text\/html/);
  assert.equal((await authorize(flowQuery({client_id: WEB, redirect_uri: 'https://agent.example/cb'}).query)).statusCode, 400, 'client_id must match the document');
  assert.equal((await authorize(flowQuery({redirect_uri: 'https://evil.example/cb'}).query)).statusCode, 400);
  // ...a bad request from a known client goes back to it, with state and iss.
  const noPkce = await authorize(flowQuery({code_challenge_method: 'plain'}).query);
  assert.equal(noPkce.statusCode, 302);
  const noPkceBack = new URL(noPkce.headers.location);
  assert.equal(noPkceBack.searchParams.get('error'), 'invalid_request');
  assert.equal(noPkceBack.searchParams.get('iss'), ISSUER);
  assert.match(noPkceBack.searchParams.get('state'), /^st-/);
  assert.equal(new URL((await authorize(flowQuery({resource: 'https://other.example/mcp'}).query)).headers.location).searchParams.get('error'), 'invalid_target');
  assert.equal(new URL((await authorize(flowQuery({response_type: 'token'}).query)).headers.location).searchParams.get('error'), 'unsupported_response_type');
  // The metadata document is fetched once and cached.
  assert.equal(fetched.filter(href => href === CIMD).length, 1);

  // Sign in: the page shows the app and where it returns; approving sends a code, state and iss back.
  const user = await actor('oauth-user');
  const flow = await signIn(user);
  assert.equal(flow.reviewed.client_name, 'Claude Code');
  assert.equal(flow.reviewed.return_host, 'localhost:54321');
  assert.deepEqual(flow.reviewed.scopes, ['fetch:read', 'fetch:write', 'usage:read']);
  assert.equal(flow.back.origin + flow.back.pathname, 'http://localhost:54321/callback');
  assert.equal(flow.back.searchParams.get('state'), flow.query.state);
  assert.equal(flow.back.searchParams.get('iss'), ISSUER);
  // The code cannot be claimed through Connect, and only the right verifier redeems it.
  assert.equal((await control('/connect/claim', {request_id: flow.requestId, device_code: randomBytes(32).toString('base64url')})).status, 404);
  assert.equal((await exchange(flow.code, verifier())).body.error, 'invalid_grant');
  assert.equal((await exchange(flow.code, flow.secret, {client_id: 'https://other.example/c.json'})).body.error, 'invalid_grant');
  assert.equal((await exchange(flow.code, flow.secret, {redirect_uri: 'http://localhost:1/callback'})).body.error, 'invalid_grant');
  assert.equal((await exchange(flow.code, flow.secret, {resource: 'https://other.example/mcp'})).body.error, 'invalid_target');
  const tokens = await exchange(flow.code, flow.secret);
  assert.equal(tokens.status, 200, JSON.stringify(tokens.body));
  assert.match(tokens.body.access_token, /^fxa_[A-Za-z0-9_-]{43}$/);
  assert.match(tokens.body.refresh_token, /^fxr_[A-Za-z0-9_-]{43}$/);
  assert.equal(tokens.body.token_type, 'Bearer');
  assert.equal(tokens.body.expires_in, 3600);
  assert.equal(tokens.body.scope, 'fetch:read fetch:write usage:read');

  // The token works at /mcp, as a key in the app's own project, and nowhere else.
  const used = await mcp(tokens.body.access_token);
  assert.equal(used.statusCode, 200, used.body);
  const account = used.json().result.structuredContent;
  const project = (await store.pool.query('SELECT p.id, p.name FROM control_projects p JOIN control_keys k ON k.project = p.id JOIN control_oauth_grants g ON g.key_id = k.id')).rows[0];
  assert.equal(project.name, 'Claude Code');
  assert.equal(account.connection.name, 'Claude Code');
  assert.equal(account.balance.credits, 100);
  // The MCP call log names the app the user signed in with, and the key the sign-in made.
  const logged = (await store.pool.query(`SELECT tool, outcome, client, key_id, project FROM mcp_calls WHERE tool = 'account' ORDER BY id DESC LIMIT 1`)).rows[0];
  assert.deepEqual([logged.tool, logged.outcome, logged.client, logged.project], ['account', 'ok', 'Claude Code', project.id]);
  assert.ok(logged.key_id);
  assert.equal((await app.inject({method: 'GET', url: '/v1/me', headers: {authorization: `Bearer ${tokens.body.access_token}`}})).statusCode, 401);

  // Refresh: both tokens rotate; the old access token stops working.
  const refreshed = await form('/oauth/token', {grant_type: 'refresh_token', refresh_token: tokens.body.refresh_token, client_id: CIMD, resource: RESOURCE});
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
  assert.notEqual(refreshed.body.refresh_token, tokens.body.refresh_token);
  assert.equal((await mcp(tokens.body.access_token)).statusCode, 401);
  assert.equal((await mcp(refreshed.body.access_token)).statusCode, 200);
  assert.equal((await form('/oauth/token', {grant_type: 'refresh_token', refresh_token: refreshed.body.refresh_token, client_id: 'https://x.example/c.json'})).body.error,
    'invalid_grant');
  // An old refresh token coming back ends the grant and revokes its key.
  assert.equal((await form('/oauth/token', {grant_type: 'refresh_token', refresh_token: tokens.body.refresh_token, client_id: CIMD})).body.error, 'invalid_grant');
  assert.equal((await mcp(refreshed.body.access_token)).statusCode, 401);
  assert.equal((await form('/oauth/token', {grant_type: 'refresh_token', refresh_token: refreshed.body.refresh_token, client_id: CIMD})).body.error, 'invalid_grant');
  assert.ok((await store.pool.query('SELECT revoked_at FROM control_keys WHERE id = (SELECT key_id FROM control_oauth_grants WHERE request = $1)', [flow.requestId])).rows[0].revoked_at);

  // A code used twice: the second use fails and ends the grant the first made.
  const twice = await signIn(user);
  const firstUse = await exchange(twice.code, twice.secret);
  assert.equal(firstUse.status, 200);
  assert.equal((await exchange(twice.code, twice.secret)).body.error, 'invalid_grant');
  assert.equal((await mcp(firstUse.body.access_token)).statusCode, 401);

  // Revocation ends the grant (always 200); so does revoking the key in the console.
  const revoked = await signIn(user);
  const revokedTokens = (await exchange(revoked.code, revoked.secret)).body;
  assert.equal((await form('/oauth/revoke', {token: revokedTokens.refresh_token, client_id: CIMD})).status, 200);
  assert.equal((await mcp(revokedTokens.access_token)).statusCode, 401);
  assert.equal((await form('/oauth/revoke', {token: 'nonsense'})).status, 200);
  const consoleRevoked = await signIn(user);
  const consoleTokens = (await exchange(consoleRevoked.code, consoleRevoked.secret)).body;
  await store.pool.query('UPDATE control_keys SET revoked_at = clock_timestamp() WHERE id = (SELECT key_id FROM control_oauth_grants WHERE request = $1)',
    [consoleRevoked.requestId]);
  assert.equal((await mcp(consoleTokens.access_token)).statusCode, 401);
  assert.equal((await form('/oauth/token', {grant_type: 'refresh_token', refresh_token: consoleTokens.refresh_token, client_id: CIMD})).body.error, 'invalid_grant');

  // An expired code is refused; a denial goes back as access_denied with iss.
  const late = await signIn(user);
  await store.pool.query("UPDATE control_connect_requests SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1", [late.requestId]);
  assert.equal((await exchange(late.code, late.secret)).body.error, 'invalid_grant');
  const {query} = flowQuery();
  const denied = new URL((await authorize(query)).headers.location).hash.slice(1);
  const deniedBack = new URL((await control('/connect/decision', {request_id: denied, decision: 'deny'}, user)).body.return_to);
  assert.equal(deniedBack.searchParams.get('error'), 'access_denied');
  assert.equal(deniedBack.searchParams.get('iss'), ISSUER);
  assert.equal(deniedBack.searchParams.get('code'), null);

  // Limits set on the page apply to the key behind the grant.
  const limited = await signIn(user, {}, {limits: {credits_per_day: 50}});
  const limitedTokens = (await exchange(limited.code, limited.secret)).body;
  const limitedAccount = (await mcp(limitedTokens.access_token)).json().result.structuredContent;
  assert.equal(limitedAccount.limits.credits_per_day.limit, 50);
  // A narrower scope request gives a narrower key.
  const narrow = await signIn(user, {scope: 'fetch:read'});
  assert.deepEqual(narrow.reviewed.scopes, ['fetch:read']);
  const narrowTokens = (await exchange(narrow.code, narrow.secret)).body;
  assert.equal(narrowTokens.scope, 'fetch:read');
  const narrowAccount = (await mcp(narrowTokens.access_token)).json().result.structuredContent;
  assert.equal(narrowAccount.balance, null);

  // A sign-in for /mcp/read: its token works there and at /mcp (one server, one sign-in).
  const reader = await signIn(user, {resource: `${RESOURCE}/read`});
  const readerTokens = await exchange(reader.code, reader.secret, {resource: `${RESOURCE}/read`});
  assert.equal(readerTokens.status, 200, JSON.stringify(readerTokens.body));
  assert.equal((await mcp(readerTokens.body.access_token, '/mcp/read')).statusCode, 200);
  assert.equal((await mcp(readerTokens.body.access_token)).statusCode, 200);
  assert.equal((await mcp(tokens.body.access_token, '/mcp/read')).statusCode, 401, 'a revoked grant fails at /mcp/read too');
  assert.equal((await mcp(limitedTokens.access_token, '/mcp/read')).statusCode, 200);
  assert.equal((await form('/oauth/token', {grant_type: 'refresh_token', refresh_token: readerTokens.body.refresh_token, client_id: CIMD,
    resource: `${RESOURCE}/read`})).status, 200);
  assert.equal(new URL((await authorize(flowQuery({resource: `${RESOURCE}/other`}).query)).headers.location).searchParams.get('error'), 'invalid_target');

  // ChatGPT's document prefers private_key_jwt but lists none too: it signs in as a public client with PKCE.
  // Its app connector sends a state of about 760 characters, which comes back whole.
  const longState = 'cg_' + randomBytes(570).toString('base64url');
  const chatgpt = await signIn(user, {client_id: CHATGPT, redirect_uri: CHATGPT_CALLBACK, state: longState});
  assert.equal(chatgpt.reviewed.client_name, 'ChatGPT');
  assert.equal(chatgpt.back.origin + chatgpt.back.pathname, CHATGPT_CALLBACK);
  assert.equal(chatgpt.back.searchParams.get('state'), longState);
  const tooLong = await authorize(flowQuery({client_id: CHATGPT, redirect_uri: CHATGPT_CALLBACK, state: 'x'.repeat(4097)}).query);
  assert.equal(tooLong.statusCode, 400);
  const chatgptTokens = await exchange(chatgpt.code, chatgpt.secret, {client_id: CHATGPT, redirect_uri: CHATGPT_CALLBACK});
  assert.equal(chatgptTokens.status, 200, JSON.stringify(chatgptTokens.body));
  assert.equal((await mcp(chatgptTokens.body.access_token)).statusCode, 200);
  // A client that can only authenticate with its own key is refused before anything is sent to it.
  for (const client_id of [KEYED, KEYED_ONLY]) {
    const keyed = await authorize(flowQuery({client_id, redirect_uri: 'https://keyed.example/cb'}).query);
    assert.equal(keyed.statusCode, 400, client_id);
    assert.match(keyed.headers['content-type'], /text\/html/);
  }
});
