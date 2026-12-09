// FetchX's own OAuth 2.1 authorization server, for MCP clients (src/mcp/server.mjs):
// an agent such as Claude signs the user in to FetchX and gets an access
// token for /mcp, with nothing to copy. The user approves on FetchX's Connect
// page (src/control-connect.mjs, startOAuth), which connects the app to their
// workspace exactly as Connect does: one key in the app's own project, within
// the limits the user sets there. Each sign-in (a grant) is backed by that one
// key, so its credit limits, usage by key and revocation in the console all
// apply; revoking the key ends the grant, and revoking the grant revokes the key.
//   GET  /.well-known/oauth-protected-resource[/mcp[/read]]  the resources (RFC 9728)
//   GET  /.well-known/oauth-authorization-server      this server (RFC 8414)
//   POST /oauth/register   dynamic client registration (RFC 7591), public clients only
//   GET  /oauth/authorize  PKCE S256 and the resource (RFC 8707) required; on to the approval page
//   POST /oauth/token      authorization_code and refresh_token (rotated; a reused one ends the grant)
//   POST /oauth/revoke     ends the grant (RFC 7009)
// Clients are identified by a Client ID Metadata Document (an https URL, the
// preferred way) or by a client_id this server registered (fxc_...).
// Tokens are opaque and stored hashed: fxa_ access tokens (1 hour, good only
// at the MCP resources) and fxr_ refresh tokens (90 days from their last use).
// The MCP server has two resources on one sign-in: /mcp (all its tools) and
// /mcp/read (FetchX's page-reading tools only, src/mcp/server.mjs); a token
// for either works at both.
import {createHash, randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';
import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {GatewayError} from './policy.mjs';
import {checkAddresses, literalAddress, urlPort} from './fetch/destination.mjs';
import {CONNECT_SCOPES, ControlConnect, OAUTH_CODE_TTL, RETURN_STATE, connectKeyInput, returnAddress} from './control-connect.mjs';

export const ACCESS_TTL = 3600;
export const REFRESH_TTL = 90 * 86400;
const RATE_WINDOW = 600;
const PKCE = /^[A-Za-z0-9._~-]{43,128}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const REGISTERED_CLIENT = /^fxc_[A-Za-z0-9_-]{22}$/;
const CODE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{64})$/;
const TOKEN = prefix => new RegExp(`^${prefix}_[A-Za-z0-9_-]{43}$`);
const METADATA_MAX_BYTES = 16 * 1024;
const METADATA_TIMEOUT_MS = 5000;
const METADATA_CACHE_MS = 5 * 60_000;
const INELIGIBLE = new Set(['project_not_found', 'project_disabled', 'key_limit', 'unauthorized']);
const hash = value => createHash('sha256').update(value).digest('hex');
const tokenFor = prefix => `${prefix}_${randomBytes(32).toString('base64url')}`;
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const loopbackHost = host => ['localhost', '127.0.0.1', '[::1]'].includes(host);

// An OAuth error answer: {error, error_description} with its HTTP status.
export class OAuthError extends Error {
  constructor(error, description, status = 400) {
    super(error);
    Object.assign(this, {error, description, status});
  }
}
const oauthFail = (error, description, status) => { throw new OAuthError(error, description, status); };

export async function initControlOAuth(pool) {
  await pool.query(`
  CREATE TABLE IF NOT EXISTS control_oauth_clients(
   id text PRIMARY KEY CHECK(id ~ '^fxc_[A-Za-z0-9_-]{22}$'),
   client_name text NOT NULL,
   redirect_uris jsonb NOT NULL CHECK(jsonb_typeof(redirect_uris)='array'),
   created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
   last_used_at timestamptz
  );
  CREATE TABLE IF NOT EXISTS control_oauth_grants(
   id uuid PRIMARY KEY,
   request uuid NOT NULL UNIQUE,
   client_id text NOT NULL,
   client_name text NOT NULL,
   user_id uuid NOT NULL REFERENCES control_users(id) ON DELETE CASCADE,
   project text NOT NULL REFERENCES control_projects(id) ON DELETE CASCADE,
   key_id uuid NOT NULL REFERENCES control_keys(id) ON DELETE CASCADE,
   resource text NOT NULL,
   scopes jsonb NOT NULL CHECK(jsonb_typeof(scopes)='array'),
   access_hash text NOT NULL UNIQUE CHECK(access_hash ~ '^[a-f0-9]{64}$'),
   access_expires_at timestamptz NOT NULL,
   refresh_hash text NOT NULL UNIQUE CHECK(refresh_hash ~ '^[a-f0-9]{64}$'),
   previous_refresh_hash text UNIQUE,
   refresh_expires_at timestamptz NOT NULL,
   created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
   refreshed_at timestamptz,
   revoked_at timestamptz
  );
  CREATE INDEX IF NOT EXISTS control_oauth_grants_key ON control_oauth_grants(key_id);
  CREATE INDEX IF NOT EXISTS control_oauth_grants_expiry ON control_oauth_grants(refresh_expires_at);
  `);
}

// The MCP settings (config.mcp), checked: resource (the /mcp URL), issuer
// (this server's URL, no path), consentOrigin (the website that shows the
// approval page, one of controlPlane.origins; without it there is no OAuth
// sign-in, and /mcp takes API keys only).
export function mcpSettings(config) {
  const mcp = config.mcp;
  if (mcp?.enabled !== true) return null;
  let resource;
  let issuer;
  try {
    resource = new URL(mcp.resource);
    issuer = new URL(mcp.issuer);
  } catch {
    throw new Error('mcp_configuration_invalid');
  }
  const local = config.controlPlane?.allowLoopbackDevelopment === true && loopbackHost(resource.host.replace(/:\d+$/, ''));
  if ((resource.protocol !== 'https:' && !local) || resource.hash || resource.search || mcp.resource !== resource.href || issuer.origin !== mcp.issuer
    || (mcp.consentOrigin !== undefined && (typeof mcp.consentOrigin !== 'string' || !(config.controlPlane?.origins ?? []).includes(mcp.consentOrigin)))) {
    throw new Error('mcp_configuration_invalid');
  }
  return {resource: resource.href, resources: mcpResources(resource.href), issuer: issuer.origin, consentOrigin: mcp.consentOrigin ?? null};
}

// The MCP resources: the configured /mcp URL and, beside it, /mcp/read.
export function mcpResources(resource) {
  const url = new URL(resource);
  return [url.href, `${url.origin}${url.pathname.replace(/\/$/, '')}/read`];
}

// A Client ID Metadata Document's URL: https with a path, no fragment, user
// information or dot segments.
function metadataUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x20\x7f]/.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || value.includes('#') || url.pathname === '/' || url.href !== value
    || value.split('?')[0].split('/').slice(3).some(part => part === '.' || part === '..')) return null;
  return url;
}

// Fetches a client's metadata document from its (public) host: the address
// is checked before connecting and the connection pinned to it; no redirects.
export async function fetchClientMetadata(url, {resolve = host => lookup(host, {all: true, verbatim: true})} = {}) {
  const literal = literalAddress(url);
  const [answer] = checkAddresses(literal ? [literal] : await resolve(url.hostname));
  return new Promise((done, reject) => {
    const request = https.request({hostname: url.hostname, port: urlPort(url), path: url.pathname + url.search, method: 'GET',
      headers: {accept: 'application/json', 'user-agent': 'FetchX-OAuth/1.0'}, servername: literal ? undefined : url.hostname,
      lookup: (_host, options, callback) => (options?.all ? callback(null, [answer]) : callback(null, answer.address, answer.family)),
      timeout: METADATA_TIMEOUT_MS});
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', reject);
    request.on('response', response => {
      if (response.statusCode !== 200) {
        response.resume();
        return reject(new Error(`status_${response.statusCode}`));
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > METADATA_MAX_BYTES) return response.destroy(new Error('too_large'));
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try { done(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('not_json')); }
      });
    });
    request.end();
  });
}

const clientName = value => typeof value === 'string' && value.trim() && value.trim().length <= 80 && !/[\u0000-\u001f\u007f]/.test(value)
  ? value.trim() : null;

// Whether a metadata document's client can sign in as a public client (no
// client authentication, PKCE), the only kind FetchX's token endpoint takes.
// A document may list the methods it can use (OpenID Connect RP Metadata
// Choices); the server then picks one it supports and the single
// token_endpoint_auth_method is only the client's preference. ChatGPT's lists
// ["none", "private_key_jwt"] and prefers private_key_jwt, and it uses none
// with a server that offers only none. Without a list, the single method
// decides (absent means none, as FetchX has always read it).
export function publicClient(document) {
  const methods = document.token_endpoint_auth_methods_supported;
  if (methods !== undefined) return Array.isArray(methods) && methods.includes('none');
  return document.token_endpoint_auth_method === undefined || document.token_endpoint_auth_method === 'none';
}

// The redirect URIs a client may use: https, or http on a loopback address
// (the same rule as Connect's return addresses).
function redirectUris(value) {
  if (!Array.isArray(value) || !value.length || value.length > 10) return null;
  const uris = [];
  for (const uri of value) {
    try { uris.push(returnAddress(uri)); } catch { return null; }
    if (uris.at(-1) !== uri) return null;
  }
  return uris;
}

// Whether a redirect URI is one the client registered: exactly, except that a
// loopback http URI may use any port (RFC 8252 7.3).
export function redirectMatches(registered, presented) {
  if (registered.includes(presented)) return true;
  let url;
  try { url = new URL(presented); } catch { return false; }
  if (url.protocol !== 'http:' || !loopbackHost(url.hostname)) return false;
  return registered.some(uri => {
    try {
      const known = new URL(uri);
      return known.protocol === 'http:' && known.hostname === url.hostname && known.pathname === url.pathname && known.search === url.search;
    } catch { return false; }
  });
}

// The canonical form of a resource indicator: scheme and host case folded, no trailing slash.
function canonicalResource(value) {
  try {
    const url = new URL(value);
    if (url.hash) return null;
    return url.href.replace(/\/$/, '');
  } catch { return null; }
}

// The MCP resource a resource indicator names, as configured; null for any other.
function knownResource(settings, value) {
  const wanted = typeof value === 'string' ? canonicalResource(value) : null;
  return wanted ? settings.resources.find(resource => canonicalResource(resource) === wanted) ?? null : null;
}

export class ControlOAuth {
  // identity: ControlIdentity; config: the platform's; fetchMetadata(url): a
  // client's metadata document (tests pass their own).
  constructor({identity, config, fetchMetadata = fetchClientMetadata}) {
    Object.assign(this, {identity, config, fetchMetadata});
    this.store = identity.store;
    this.connect = new ControlConnect(identity);
    this.cache = new Map();
  }

  settings() {
    const settings = mcpSettings(this.config);
    if (!settings?.consentOrigin || this.config.controlPlane?.agentConnectEnabled !== true) oauthFail('temporarily_unavailable', 'Sign-in is not available right now.', 503);
    this.identity.settings();
    return settings;
  }

  // resource: one of the MCP resources (the first, /mcp, when left out).
  resourceMetadata(resource) {
    const settings = this.settings();
    return {resource: knownResource(settings, resource ?? settings.resource), authorization_servers: [settings.issuer], scopes_supported: [...CONNECT_SCOPES],
      bearer_methods_supported: ['header'], resource_name: 'FetchX', resource_documentation: 'https://fetchx.ai/docs/mcp'};
  }

  authorizationServerMetadata() {
    const {issuer} = this.settings();
    return {issuer, authorization_endpoint: `${issuer}/oauth/authorize`, token_endpoint: `${issuer}/oauth/token`,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      ...(this.config.mcp.dynamicRegistration === false ? {} : {registration_endpoint: `${issuer}/oauth/register`}),
      scopes_supported: [...CONNECT_SCOPES], response_types_supported: ['code'], response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
      service_documentation: 'https://fetchx.ai/docs/mcp'};
  }

  async rate(name, ip, limit) {
    try {
      await this.identity.rate([[`oauth-${name}-ip`, this.identity.ip(ip), limit, RATE_WINDOW]]);
    } catch (error) {
      if (error instanceof GatewayError && error.code === 'rate_limited') oauthFail('slow_down', 'Too many requests; wait a few minutes.', 429);
      throw error;
    }
  }

  // Dynamic client registration: public clients with https or loopback redirect URIs.
  async register(body, ip) {
    this.settings();
    if (this.config.mcp.dynamicRegistration === false) oauthFail('invalid_request', 'Registration is closed: use a Client ID Metadata Document.', 403);
    await this.rate('register', ip, 20);
    if (!plain(body)) oauthFail('invalid_client_metadata', 'Send the client metadata as a JSON object.');
    const uris = redirectUris(body.redirect_uris);
    if (!uris) oauthFail('invalid_redirect_uri', 'redirect_uris: 1 to 10 https URLs, or http on localhost, 127.0.0.1 or [::1], without a fragment.');
    if (body.token_endpoint_auth_method !== undefined && body.token_endpoint_auth_method !== 'none') {
      oauthFail('invalid_client_metadata', 'Only public clients (token_endpoint_auth_method none, with PKCE) can register.');
    }
    if (body.grant_types !== undefined && (!Array.isArray(body.grant_types) || body.grant_types.some(type => !['authorization_code', 'refresh_token'].includes(type)))) {
      oauthFail('invalid_client_metadata', 'grant_types: authorization_code and refresh_token.');
    }
    if (body.response_types !== undefined && (!Array.isArray(body.response_types) || body.response_types.some(type => type !== 'code'))) {
      oauthFail('invalid_client_metadata', 'response_types: code.');
    }
    const name = body.client_name === undefined ? 'MCP client' : clientName(body.client_name);
    if (!name) oauthFail('invalid_client_metadata', 'client_name: up to 80 characters.');
    const id = `fxc_${randomBytes(16).toString('base64url')}`;
    const row = await this.store.tx(async c => {
      // Registrations nobody used for 90 days go.
      await c.query(`DELETE FROM control_oauth_clients WHERE id IN (SELECT id FROM control_oauth_clients
        WHERE COALESCE(last_used_at, created_at) < clock_timestamp() - interval '90 days' LIMIT 64 FOR UPDATE SKIP LOCKED)`);
      return (await c.query('INSERT INTO control_oauth_clients(id, client_name, redirect_uris) VALUES($1, $2, $3) RETURNING created_at',
        [id, name, JSON.stringify(uris)])).rows[0];
    });
    return {client_id: id, client_id_issued_at: Math.floor(new Date(row.created_at).getTime() / 1000), client_name: name, redirect_uris: uris,
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none'};
  }

  // A client: {client_id, client_name, redirect_uris}, or null when unknown.
  async client(clientId) {
    if (typeof clientId === 'string' && REGISTERED_CLIENT.test(clientId)) {
      const row = (await this.store.pool.query('UPDATE control_oauth_clients SET last_used_at = clock_timestamp() WHERE id = $1 RETURNING *',
        [clientId])).rows[0];
      return row ? {client_id: row.id, client_name: row.client_name, redirect_uris: row.redirect_uris} : null;
    }
    const url = metadataUrl(clientId);
    if (!url) return null;
    const cached = this.cache.get(clientId);
    if (cached && cached.until > Date.now()) return cached.client;
    let document;
    try {
      document = await this.fetchMetadata(url);
    } catch {
      return null;
    }
    const uris = plain(document) ? redirectUris(document.redirect_uris) : null;
    const name = plain(document) ? clientName(document.client_name) : null;
    if (!plain(document) || document.client_id !== clientId || !uris || !name || !publicClient(document)) return null;
    const client = {client_id: clientId, client_name: name, redirect_uris: uris};
    if (this.cache.size > 200) this.cache.clear();
    this.cache.set(clientId, {client, until: Date.now() + METADATA_CACHE_MS});
    return client;
  }

  // The authorization request: {redirect} to the approval page (or back to the
  // client with an error), or {page} when the client or its redirect URI
  // cannot be trusted, so nothing may be sent there.
  async authorize(query, ip) {
    const settings = this.settings();
    await this.rate('authorize', ip, 60);
    const single = name => (typeof query[name] === 'string' ? query[name] : undefined);
    const client = await this.client(single('client_id'));
    if (!client) return {page: {status: 400, title: 'Unknown app', message: 'This app did not identify itself to FetchX (client_id). Start the sign-in again from the app.'}};
    let redirectUri = single('redirect_uri');
    if (redirectUri === undefined && client.redirect_uris.length === 1) redirectUri = client.redirect_uris[0];
    if (!redirectUri || !redirectMatches(client.redirect_uris, redirectUri)) {
      return {page: {status: 400, title: 'Wrong return address', message: 'The address this app asked FetchX to send you back to is not one it registered. Start the sign-in again from the app.'}};
    }
    const state = single('state');
    if (state !== undefined && !RETURN_STATE.test(state)) {
      return {page: {status: 400, title: 'Sign-in could not start', message: 'The app sent a state FetchX cannot return. Start the sign-in again from the app.'}};
    }
    const back = (error, description) => {
      const url = new URL(redirectUri);
      url.searchParams.set('error', error);
      url.searchParams.set('error_description', description);
      if (state !== undefined) url.searchParams.set('state', state);
      url.searchParams.set('iss', settings.issuer);
      return {redirect: url.href};
    };
    if (single('response_type') !== 'code') return back('unsupported_response_type', 'response_type must be code.');
    if (single('code_challenge_method') !== 'S256' || !CHALLENGE.test(single('code_challenge') ?? '')) {
      return back('invalid_request', 'PKCE is required: code_challenge (S256) and code_challenge_method=S256.');
    }
    const resource = single('resource') === undefined ? settings.resource : knownResource(settings, single('resource'));
    if (!resource) return back('invalid_target', `This server issues tokens only for ${settings.resources.join(' and ')}.`);
    // Scopes: what the app asks for, of FetchX's; all of them when it asks for none of them.
    const asked = (single('scope') ?? '').split(' ').filter(Boolean);
    const known = CONNECT_SCOPES.filter(scope => asked.includes(scope));
    const scopes = known.length ? known : [...CONNECT_SCOPES];
    const {approval_url: approval} = await this.connect.startOAuth({client_name: client.client_name, redirect_uri: redirectUri, state: state ?? null,
      oauth: {client_id: client.client_id, redirect_uri: redirectUri, code_challenge: single('code_challenge'), resource, scopes,
        issuer: settings.issuer, consent_origin: settings.consentOrigin}});
    return {redirect: approval};
  }

  // POST /oauth/token.
  async token(form, ip) {
    this.settings();
    await this.rate('token', ip, 600);
    if (form.grant_type === 'authorization_code') return this.#exchange(form);
    if (form.grant_type === 'refresh_token') return this.#refresh(form);
    oauthFail('unsupported_grant_type', 'grant_type: authorization_code or refresh_token.');
  }

  #tokens() {
    const access = tokenFor('fxa');
    const refresh = tokenFor('fxr');
    return {access, refresh, accessHash: hash(access), refreshHash: hash(refresh)};
  }

  #answer({access, refresh}, scopes) {
    return {access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: scopes.join(' ')};
  }

  async #exchange(form) {
    const settings = this.settings();
    const match = typeof form.code === 'string' ? CODE.exec(form.code) : null;
    if (!match) oauthFail('invalid_grant', 'The authorization code is not valid.');
    const [, requestId, mac] = match;
    const expected = this.identity.digest('oauth-code', requestId);
    if (!timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(expected, 'hex'))) oauthFail('invalid_grant', 'The authorization code is not valid.');
    if (typeof form.code_verifier !== 'string' || !PKCE.test(form.code_verifier)) oauthFail('invalid_grant', 'code_verifier is missing or malformed.');
    if (form.resource !== undefined && !knownResource(settings, form.resource)) {
      oauthFail('invalid_target', `This server issues tokens only for ${settings.resources.join(' and ')}.`);
    }
    const tokens = this.#tokens();
    const outcome = await this.store.tx(async c => {
      const row = (await c.query(`SELECT *, expires_at <= clock_timestamp() AS expired FROM control_connect_requests WHERE id = $1 FOR UPDATE`,
        [requestId])).rows[0];
      if (!row?.oauth) return {error: 'The authorization code is not valid.'};
      if (row.state === 'connected') {
        // A code used twice: whoever holds it, the grant it made ends too.
        await this.#revokeWhere(c, 'request = $1', [row.id]);
        return {error: 'The authorization code was already used.'};
      }
      if (row.state !== 'approved' || row.expired) return {error: 'The authorization code has expired or was not approved.'};
      const {oauth} = row;
      if (form.client_id !== oauth.client_id) return {error: 'The authorization code was issued to another client.'};
      if (form.redirect_uri !== undefined && form.redirect_uri !== oauth.redirect_uri) return {error: 'redirect_uri does not match the authorization request.'};
      const challenge = createHash('sha256').update(form.code_verifier).digest('base64url');
      if (challenge !== oauth.code_challenge) return {error: 'code_verifier does not match the code_challenge.'};
      let key;
      try {
        key = await this.identity.createKeyInTransaction(c, row.user_id, row.project, connectKeyInput(row, oauth.scopes), tokenFor('fxk'));
      } catch (error) {
        if (error instanceof GatewayError && INELIGIBLE.has(error.code)) return {error: error.code === 'key_limit'
          ? 'The project has as many API keys as it may; revoke one in the FetchX console and sign in again.'
          : 'The project this app was connected to is no longer available.'};
        throw error;
      }
      await c.query(`UPDATE control_connect_requests SET state = 'connected', key_id = $2 WHERE id = $1`, [row.id, key.id]);
      await c.query(`DELETE FROM control_oauth_grants WHERE id IN (SELECT id FROM control_oauth_grants
        WHERE (revoked_at IS NOT NULL OR refresh_expires_at < clock_timestamp()) AND COALESCE(revoked_at, refresh_expires_at) < clock_timestamp() - interval '30 days'
        LIMIT 64 FOR UPDATE SKIP LOCKED)`);
      await c.query(`INSERT INTO control_oauth_grants(id, request, client_id, client_name, user_id, project, key_id, resource, scopes, access_hash,
        access_expires_at, refresh_hash, refresh_expires_at) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        clock_timestamp() + $11 * interval '1 second', $12, clock_timestamp() + $13 * interval '1 second')`,
      [randomUUID(), row.id, oauth.client_id, row.client_name, row.user_id, row.project, key.id, oauth.resource, JSON.stringify(oauth.scopes),
        tokens.accessHash, ACCESS_TTL, tokens.refreshHash, REFRESH_TTL]);
      return {scopes: oauth.scopes, project: row.project};
    });
    if (outcome.error) oauthFail('invalid_grant', outcome.error);
    await this.identity.hydrateProject(outcome.project);
    return this.#answer(tokens, outcome.scopes);
  }

  async #refresh(form) {
    const settings = this.settings();
    const presented = typeof form.refresh_token === 'string' && TOKEN('fxr').test(form.refresh_token) ? hash(form.refresh_token) : null;
    if (!presented) oauthFail('invalid_grant', 'The refresh token is not valid.');
    if (form.resource !== undefined && !knownResource(settings, form.resource)) {
      oauthFail('invalid_target', `This server issues tokens only for ${settings.resources.join(' and ')}.`);
    }
    const tokens = this.#tokens();
    const outcome = await this.store.tx(async c => {
      const grant = (await c.query(`SELECT g.*, g.refresh_expires_at <= clock_timestamp() AS refresh_expired, k.revoked_at AS key_revoked_at,
        k.expires_at <= clock_timestamp() AS key_expired, p.status AS project_status
        FROM control_oauth_grants g JOIN control_keys k ON k.id = g.key_id JOIN control_projects p ON p.id = g.project
        WHERE g.refresh_hash = $1 OR g.previous_refresh_hash = $1 FOR UPDATE OF g`, [presented])).rows[0];
      if (!grant || grant.revoked_at) return {error: 'The refresh token is not valid.'};
      if (grant.refresh_hash !== presented) {
        // An old refresh token came back: it was copied. End the grant.
        await this.#revokeWhere(c, 'id = $1', [grant.id]);
        return {error: 'The refresh token was already used.'};
      }
      if (form.client_id !== grant.client_id) return {error: 'The refresh token was issued to another client.'};
      if (grant.refresh_expired || grant.key_revoked_at || grant.key_expired || grant.project_status !== 'active') {
        return {error: 'The sign-in has ended. Sign in to FetchX again.'};
      }
      if (form.scope !== undefined && String(form.scope).split(' ').filter(Boolean).some(scope => !grant.scopes.includes(scope))) {
        return {scopeError: true};
      }
      await c.query(`UPDATE control_oauth_grants SET access_hash = $2, access_expires_at = clock_timestamp() + $3 * interval '1 second',
        previous_refresh_hash = refresh_hash, refresh_hash = $4, refresh_expires_at = clock_timestamp() + $5 * interval '1 second',
        refreshed_at = clock_timestamp() WHERE id = $1`, [grant.id, tokens.accessHash, ACCESS_TTL, tokens.refreshHash, REFRESH_TTL]);
      return {scopes: grant.scopes};
    });
    if (outcome.scopeError) oauthFail('invalid_scope', 'A refresh cannot add scopes the user did not approve.');
    if (outcome.error) oauthFail('invalid_grant', outcome.error);
    return this.#answer(tokens, outcome.scopes);
  }

  // Ends grants and revokes their keys.
  async #revokeWhere(c, where, values) {
    const rows = (await c.query(`UPDATE control_oauth_grants SET revoked_at = COALESCE(revoked_at, clock_timestamp()) WHERE ${where} RETURNING key_id`,
      values)).rows;
    if (rows.length) {
      await c.query('UPDATE control_keys SET revoked_at = COALESCE(revoked_at, clock_timestamp()) WHERE id = ANY($1::uuid[])', [rows.map(row => row.key_id)]);
    }
  }

  // RFC 7009: holding either token is enough to end the grant. Always 200.
  async revoke(form) {
    this.settings();
    const token = typeof form.token === 'string' ? form.token : '';
    if (TOKEN('fxa').test(token) || TOKEN('fxr').test(token)) {
      const digest = hash(token);
      await this.store.tx(c => this.#revokeWhere(c, 'access_hash = $1 OR refresh_hash = $1 OR previous_refresh_hash = $1', [digest]));
    }
    return {};
  }

  // An access token at the MCP resource: the project and key it acts as.
  async authenticateAccess(token) {
    const settings = this.settings();
    if (!TOKEN('fxa').test(token)) throw new GatewayError('unauthorized', 401);
    const row = (await this.store.pool.query(`SELECT g.id, g.project, g.key_id, g.scopes, g.resource, g.client_name,
      g.access_expires_at <= clock_timestamp() AS access_expired, k.expires_at AS key_expires_at, k.expires_at <= clock_timestamp() AS key_expired,
      p.status FROM control_oauth_grants g JOIN control_keys k ON k.id = g.key_id JOIN control_projects p ON p.id = g.project
      WHERE g.access_hash = $1 AND g.revoked_at IS NULL AND k.revoked_at IS NULL`, [hash(token)])).rows[0];
    if (!row || row.access_expired || !knownResource(settings, row.resource)) throw new GatewayError('unauthorized', 401);
    if (row.key_expired) throw Object.assign(new GatewayError('api_key_expired', 401), {details: {expired_at: new Date(row.key_expires_at).toISOString()}});
    this.identity.assertProject(row);
    await this.identity.hydrateProject(row.project);
    await this.store.pool.query('UPDATE control_keys SET last_used_at = clock_timestamp() WHERE id = $1', [row.key_id]);
    return {project: row.project, key_id: row.key_id, scopes: row.scopes, name: row.client_name};
  }
}

// The routes. Bodies of /oauth/token and /oauth/revoke are form-encoded
// (JSON is taken too); answers are never cached. Browser-based clients may
// call the metadata, registration, token and revocation endpoints from any
// origin (no cookies are involved).
export function registerOAuth(app, oauth, {clientIp}) {
  const cors = reply => reply.header('access-control-allow-origin', '*').header('access-control-allow-headers', 'authorization, content-type, mcp-protocol-version')
    .header('access-control-allow-methods', 'GET, POST, OPTIONS');
  app.register(async scope => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', {parseAs: 'string', bodyLimit: 16 * 1024}, (req, body, done) => {
      const form = {};
      for (const [name, value] of new URLSearchParams(body)) {
        if (Object.hasOwn(form, name)) return done(Object.assign(new OAuthError('invalid_request', `${name} was sent twice.`), {statusCode: 400}));
        form[name] = value;
      }
      done(null, form);
    });
    scope.addHook('onRequest', async (req, reply) => { reply.header('cache-control', 'no-store').header('pragma', 'no-cache'); });
    scope.setErrorHandler((error, req, reply) => {
      if (error instanceof OAuthError) return reply.code(error.status).send({error: error.error, error_description: error.description});
      if (error?.statusCode >= 400 && error.statusCode < 500) return reply.code(400).send({error: 'invalid_request', error_description: 'The request could not be read.'});
      process.stderr.write(JSON.stringify({event: 'oauth_failed', path: req.routeOptions?.url ?? null, name: error?.name ?? null}) + '\n');
      return reply.code(500).send({error: 'server_error', error_description: 'FetchX had an internal problem.'});
    });
    const metadata = (path, build) => {
      scope.get(path, async (req, reply) => { cors(reply).header('cache-control', 'public, max-age=300'); return build(); });
      scope.options(path, async (req, reply) => cors(reply).code(204).send());
    };
    metadata('/.well-known/oauth-protected-resource', () => oauth.resourceMetadata());
    for (const resource of mcpResources(app.gateway.config.mcp.resource)) {
      const {pathname} = new URL(resource);
      if (pathname !== '/') metadata(`/.well-known/oauth-protected-resource${pathname}`, () => oauth.resourceMetadata(resource));
    }
    metadata('/.well-known/oauth-authorization-server', () => oauth.authorizationServerMetadata());
    for (const [path, handle] of [['/oauth/register', req => oauth.register(req.body, clientIp(req))], ['/oauth/token', req => oauth.token(req.body ?? {}, clientIp(req))],
      ['/oauth/revoke', req => oauth.revoke(req.body ?? {})]]) {
      scope.options(path, async (req, reply) => cors(reply).code(204).send());
      scope.post(path, async (req, reply) => {
        cors(reply);
        const body = await handle(req);
        return reply.code(path === '/oauth/register' ? 201 : 200).send(body);
      });
    }
    scope.get('/oauth/authorize', async (req, reply) => {
      let outcome;
      try {
        outcome = await oauth.authorize(req.query ?? {}, clientIp(req));
      } catch (error) {
        if (!(error instanceof OAuthError)) throw error;
        outcome = {page: {status: error.status, title: 'Sign-in is not available', message: error.description}};
      }
      if (outcome.redirect) return reply.redirect(outcome.redirect, 302);
      const escape = text => text.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
      return reply.code(outcome.page.status).header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'").type('text/html; charset=utf-8')
        .send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FetchX: ${escape(outcome.page.title)}</title>`
          + `<body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1 style="font-size:1.4rem">${escape(outcome.page.title)}</h1>`
          + `<p>${escape(outcome.page.message)}</p></body></html>`);
    });
  });
}
