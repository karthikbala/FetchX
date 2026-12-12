// FetchX's MCP server at /mcp (Streamable HTTP, JSON answers, no sessions),
// listed as FetchX Studio: Studio's free crawler-building tools
// (src/mcp/studio.mjs, answered here, no sign-in) and
// FetchX's own tools (src/mcp/tools.mjs), which act for the user's workspace
// and so need an agent signed in with FetchX's OAuth (src/control-oauth.mjs,
// an fxa_ token) or holding an API key (fxk_).
// Beside it, /mcp/read serves only FetchX's four page-reading tools, with
// their own instructions: the endpoint for directories that list a connector
// by the job it does for the user (Claude's). Same sign-in, same behaviour.
// It serves both eras of the protocol on one endpoint:
//   - modern (2026-07-28): every request carries its version and the client's
//     capabilities in params._meta, and the MCP-Protocol-Version, Mcp-Method
//     and Mcp-Name headers must match the body; server/discover says what the
//     server supports. Stateless.
//   - legacy (2025-03-26 to 2025-11-25): initialize, then requests. No
//     Mcp-Session-Id is minted, which those versions allow.
// The resources are FetchX Studio's in-chat card (src/mcp/app.mjs).
// Sign-in is lazy: connecting, listing tools and Studio's tools need none. A
// call of a FetchX tool without a token asks for one: HTTP 401 with
// WWW-Authenticate naming the protected-resource metadata (Claude and most
// clients start OAuth from that), or, for ChatGPT, which starts account
// linking only from a tool result, an isError result whose
// _meta["mcp/www_authenticate"] carries the same challenge. A token that is
// sent and not valid always gets the 401.
import {GatewayError} from '../policy.mjs';
import {API_SCOPES, ANY_SCOPE} from '../api/v1.mjs';
import {API_VERSION} from '../api/version.mjs';
import {createTools, toolError, ToolInputError, READ_TOOL_LIST, SIGNED_IN_TOOLS, TOOL_LIST} from './tools.mjs';
import {DEFAULT_ORIGIN, nextSteps} from './next-step.mjs';
import {createStudio, studioEnabled, STUDIO_TOOL_NAMES, STUDIO_TOOLS} from './studio.mjs';
import {APP_RESOURCES, readAppResource} from './app.mjs';
import {mcpResources} from '../control-oauth.mjs';

export const MODERN_VERSIONS = Object.freeze(['2026-07-28']);
export const LEGACY_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26']);
const SUPPORTED = Object.freeze([...MODERN_VERSIONS, ...LEGACY_VERSIONS]);
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
const META_SERVER = 'io.modelcontextprotocol/serverInfo';
const SERVER_INFO = Object.freeze({name: 'fetchx-studio', title: 'FetchX Studio', version: API_VERSION, websiteUrl: 'https://fetchx.ai'});
const TTL_MS = 3_600_000;
const BODY_LIMIT = 1024 * 1024;
// The rules that make FetchX's answers drive the work, first: some hosts
// (Codex) weigh the first 512 characters of the instructions most.
export const STEERING = 'Every FetchX answer ends with next_step. When its owner is agent, do it now: resume is the call to make. When its owner is user, '
  + 'tell the user tell_user, ask ask_user with its url, and wait for their answer before calling FetchX again for that job. '
  + 'Before collecting more than about 10 pages, call estimate (free), show the user its summary and follow its suggested_path. ';
const FETCHX_INSTRUCTIONS = 'FetchX\'s tools read web pages, including JavaScript pages and sites that need FetchX to get the data, billed in credits from the user\'s FetchX workspace; '
  + 'the first call asks the user to sign in to FetchX. Use fetch_page to read one page, extract_data to read a page into JSON fields, fetch_many for up to 100 URLs at once, '
  + 'account for the balance and prices, and estimate for what a job would cost. Failed pages are free. FetchX keeps each result 7 days: reading it again by fetch_id, '
  + 'or more of a long page with offset, is free. Only fetch pages the user asked for or that their task needs.';
const STUDIO_INSTRUCTIONS = 'FetchX Studio builds web crawlers from the data the user describes. When you can run commands on the user\'s computer, '
  + 'studio_start gives the Studio kit, which builds and verifies the crawler there for free; site_blocked, coach and save_recipe are for sites that need FetchX to get the data. '
  + 'In a chat app that can\'t run commands, read the user\'s pages with extract_data instead of giving them commands. ';
const instructionsFor = studio => STEERING + (studio ? STUDIO_INSTRUCTIONS : '') + FETCHX_INSTRUCTIONS;
const READ_INSTRUCTIONS = 'FetchX reads web pages for the user, including JavaScript pages, billed in credits from the user\'s FetchX workspace; '
  + `the first call asks the user to sign in to FetchX. ${STEERING}`
  + 'Use fetch_page to read one page, extract_data to read a page into JSON fields, fetch_many for up to 100 URLs at once, '
  + 'account for the balance and prices, and estimate for what a job would cost. Failed pages are free. FetchX keeps each result 7 days: reading it again by fetch_id, '
  + 'or more of a long page with offset, is free. Only fetch pages the user asked for or that their task needs.';

const SIGN_IN_NEEDED = 'Sign in to FetchX to use this tool';
// Tools and FetchX Studio's in-chat card (resources, src/mcp/app.mjs); the card's
// MCP Apps extension needs nothing from the server beyond serving its resource.
const CAPABILITIES = Object.freeze({tools: {listChanged: false}, resources: {listChanged: false}});
const rpcError = (code, message, data) => ({code, message, ...(data === undefined ? {} : {data})});
const notFound = uri => rpcError(-32002, 'Resource not found', {uri: typeof uri === 'string' ? uri.slice(0, 200) : null});
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = id => typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));
// An answer's fields with next_step and next last, in that order: what a host reads last.
export function lastSteps(fields) {
  const rest = Object.fromEntries(Object.entries(fields).filter(([key]) => key !== 'next' && key !== 'next_step'));
  return {...rest, ...(Object.hasOwn(fields, 'next_step') ? {next_step: fields.next_step} : {}), ...(Object.hasOwn(fields, 'next') ? {next: fields.next} : {})};
}

// A header value in the Base64 sentinel form (=?base64?...?=) decoded; null when malformed.
export function headerValue(raw) {
  if (typeof raw !== 'string') return null;
  const encoded = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(raw);
  if (encoded) return Buffer.from(encoded[1], 'base64').toString('utf8');
  return /^[\x20-\x7e]*$/.test(raw) ? raw.trim() : null;
}

// What a challenge says: where the client finds how to sign in to the resource
// (the endpoint's URL) it called.
export function challenge(resource, {error, description} = {}) {
  const parts = [`resource_metadata="${resourceMetadataUrl(resource)}"`, `scope="${Object.values(API_SCOPES).join(' ')}"`];
  if (error) parts.push(`error="${error}"`);
  if (description) parts.push(`error_description="${description.replaceAll('"', "'")}"`);
  return `Bearer ${parts.join(', ')}`;
}

export function resourceMetadataUrl(resource) {
  const url = new URL(resource);
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname === '/' ? '' : url.pathname}`;
}

// The browser origins allowed to call /mcp (DNS-rebinding and cross-site
// protection): none by default; a request without Origin (a server or CLI
// client) is fine.
function originAllowed(config, origin) {
  if (origin === undefined) return true;
  const own = new URL(config.mcp.resource).origin;
  return origin === own || (Array.isArray(config.mcp.allowedOrigins) && config.mcp.allowedOrigins.includes(origin));
}

const agentMatches = (req, patterns) => {
  const agent = String(req.headers['user-agent'] ?? '').toLowerCase();
  return patterns.some(pattern => typeof pattern === 'string' && pattern && agent.includes(pattern.toLowerCase()));
};

// ChatGPT starts account linking from a tool result, not from an HTTP 401: its
// calls carry openai/ keys in params._meta, or a User-Agent naming OpenAI.
export function asksSignInInResult(req, meta, config) {
  if (Object.keys(meta).some(key => key.startsWith('openai/'))) return true;
  return agentMatches(req, Array.isArray(config.mcp.signInResultAgents) ? config.mcp.signInResultAgents : ['openai-mcp', 'chatgpt']);
}

// Whose wording a call's next steps use (src/mcp/next-step.mjs): OpenAI's
// clients (ChatGPT, and Codex, whose User-Agent starts with its originator,
// such as codex_cli_rs or codex-tui) get the OpenAI plugin's wording on any
// endpoint; otherwise the endpoint's own.
export function profileFor(req, meta, endpoint, config) {
  if (Object.keys(meta).some(key => key.startsWith('openai/'))) return 'openai';
  const patterns = Array.isArray(config.mcp.openaiAgents) ? config.mcp.openaiAgents : ['openai-mcp', 'chatgpt', 'codex'];
  return agentMatches(req, patterns) ? 'openai' : endpoint.profile;
}

// The token OpenAI's plugin dashboard asks the MCP host to serve, as plain
// text, to prove the domain is ours (config.mcp.openaiAppsChallenge).
function registerOpenAiChallenge(app, config) {
  const token = config.mcp.openaiAppsChallenge;
  if (typeof token !== 'string' || !/^[A-Za-z0-9._~+/=-]{8,512}$/.test(token)) return;
  app.get('/.well-known/openai-apps-challenge', async (req, reply) => reply.code(200).header('cache-control', 'no-store').type('text/plain; charset=utf-8').send(token));
}

// The Studio kit that studio_start links to: one Python file, and its
// version record. No sign-in; nothing about the caller is kept.
function registerStudioKit(app, kits, base) {
  const unavailable = reply => reply.code(503).header('cache-control', 'no-store').header('retry-after', '300')
    .send({error: {code: 'studio_kit_unavailable', message: 'The Studio kit isn\'t available right now. Try again in a few minutes.'}});
  app.get('/kit/studio_kit.py', async (req, reply) => {
    const kit = await kits.current();
    if (!kit) return unavailable(reply);
    return reply.code(200).header('cache-control', 'no-cache').header('x-kit-version', kit.version).header('x-content-type-options', 'nosniff')
      .type('text/x-python; charset=utf-8').send(kit.body);
  });
  app.get('/kit/version.json', async (req, reply) => {
    const kit = await kits.current();
    if (!kit) return unavailable(reply);
    return reply.code(200).header('cache-control', 'no-cache').send({version: kit.version, sha256: kit.sha256, bytes: kit.bytes, url: `${base}/kit/studio_kit.py`});
  });
}

export function registerMcp(app, platform, {oauth}) {
  const {config} = platform;
  // Next steps link to the FetchX website: the one that shows the sign-in page.
  const origin = config.mcp.consentOrigin ?? DEFAULT_ORIGIN;
  const tools = createTools({front: platform.front, batches: platform.batches, ledger: platform.ledger, estimator: platform.estimator, origin,
    waitMs: Number.isSafeInteger(config.mcp.waitSeconds) ? config.mcp.waitSeconds * 1000 : 45_000});
  const stepPrices = () => Object.fromEntries(Object.entries(platform.ledger.publicPrices().steps).map(([name, value]) => [name, value.credits]));
  const base = new URL(config.mcp.resource).origin;
  const studio = studioEnabled(config) ? createStudio({knowledge: platform.studio, kits: platform.studioKits, ledger: platform.ledger, base}) : null;
  // annotations.title repeats each tool's title: some directories read the name from the annotations.
  const listed = tools => Object.freeze(tools.map(tool => Object.freeze({...tool, annotations: {title: tool.title, ...tool.annotations}})));
  // The endpoints: /mcp (Studio's tools, when on, and FetchX's) and /mcp/read (FetchX's only).
  const [mainResource, readResource] = mcpResources(config.mcp.resource);
  const endpoints = [
    {name: 'mcp', resource: mainResource, studio, toolList: listed(studio ? [...STUDIO_TOOLS, ...TOOL_LIST] : [...TOOL_LIST]),
      instructions: instructionsFor(Boolean(studio)), profile: 'direct'},
    {name: 'mcp/read', resource: readResource, studio: null, toolList: listed([...READ_TOOL_LIST]), instructions: READ_INSTRUCTIONS, profile: 'claude'},
  ];
  registerOpenAiChallenge(app, config);
  if (studio) registerStudioKit(app, platform.studioKits, base);

  // The caller: an OAuth access token (fxa_, only good here) or an API key.
  async function caller(req) {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token) return null;
    if (token.startsWith('fxa_')) {
      const principal = await oauth.authenticateAccess(token);
      return {project: principal.project, keyId: principal.key_id, scopes: principal.scopes, keyName: principal.name, keyPrefix: null,
        client: principal.name};
    }
    await app.authenticate(req, ANY_SCOPE);
    return {project: req.project, keyId: req.keyId, scopes: req.key?.scopes ?? Object.values(API_SCOPES), keyName: req.key?.name ?? null,
      keyPrefix: req.key?.prefix ?? null, client: null};
  }

  // Each tool call's row in the MCP call log (call-log.mjs). A key's own name
  // is the customer's label, so only a sign-in's app name counts as the client.
  const logCall = (req, endpoint, params, who, fields) => platform.mcpCalls?.record({requestId: req.id, endpoint: endpoint.name,
    tool: params.name, project: who?.project ?? null, keyId: who?.keyId ?? null, client: who?.client ?? null,
    userAgent: req.headers['user-agent'], args: params.arguments, ...fields});

  const send = (reply, status, body, headers = {}) => {
    reply.code(status).header('cache-control', 'no-store');
    for (const [name, value] of Object.entries(headers)) reply.header(name, value);
    return body === undefined ? reply.send() : reply.type('application/json').send(body);
  };
  const failure = (reply, status, id, error, headers) => send(reply, status, {jsonrpc: '2.0', id: id ?? null, error}, headers);
  const unauthorized = (reply, endpoint, error) => send(reply, 401, {error: {code: 'unauthorized', message: error
    ? 'The token is not valid here. Sign in to FetchX again, or send a valid API key: Authorization: Bearer fxk_...'
    : 'Sign in to FetchX (OAuth), or send an API key: Authorization: Bearer fxk_...'}},
  {'www-authenticate': challenge(endpoint.resource, error ? {error: 'invalid_token', description: error} : {error: 'invalid_token', description: SIGN_IN_NEEDED})});

  // Who is calling: {who} (null without a token), or null once a 401 has been
  // sent for a token that is not valid.
  async function identify(req, reply, endpoint) {
    try {
      const who = await caller(req);
      if (who) {
        req.project = who.project;
        req.keyId = who.keyId;
      }
      return {who};
    } catch (error) {
      if (error instanceof GatewayError && error.status === 401) {
        unauthorized(reply, endpoint, error.code === 'api_key_expired' ? 'The sign-in or key has expired' : 'The token was not accepted');
        return null;
      }
      throw error;
    }
  }

  // A FetchX tool called without a sign-in, as an isError result that starts
  // ChatGPT's account linking.
  const signInResult = (endpoint, name, profile) => {
    const fields = {error: {code: 'sign_in_required', message: `${name} uses the user's FetchX credits, so it needs them to sign in to FetchX first.`},
      next_step: nextSteps({profile, origin, tool: name}).refusal({code: 'sign_in_required'}),
      next: 'The user is asked to connect FetchX; once they have, call the tool again.'};
    return {content: [{type: 'text', text: JSON.stringify(fields)}], structuredContent: fields, isError: true,
      _meta: {'mcp/www_authenticate': [challenge(endpoint.resource, {error: 'invalid_token', description: SIGN_IN_NEEDED})]}};
  };

  app.register(async mcp => {
    // A body that is not JSON: a JSON-RPC parse error, not the API's error shape.
    mcp.setErrorHandler((error, req, reply) => {
      if (error?.statusCode === 413) return failure(reply, 413, null, rpcError(-32600, 'The request is over 1 MB.'));
      if (error?.statusCode === 415) return failure(reply, 415, null, rpcError(-32700, 'Send JSON (Content-Type: application/json).'));
      if (error?.statusCode === 400) return failure(reply, 400, null, rpcError(-32700, 'The body is not valid JSON.'));
      process.stderr.write(JSON.stringify({event: 'mcp_failed', name: error?.name ?? null}) + '\n');
      return failure(reply, 500, null, rpcError(-32603, 'FetchX had an internal problem; nothing was charged.'));
    });

    for (const endpoint of endpoints) {
      const path = new URL(endpoint.resource).pathname;
      mcp.route({method: ['GET', 'DELETE'], url: path, handler: async (req, reply) => {
        if (!originAllowed(config, req.headers.origin)) return failure(reply, 403, null, rpcError(-32600, 'This origin may not call FetchX MCP.'));
        return send(reply, 405, {error: {code: 'method_not_allowed', message: 'Send JSON-RPC messages with POST. FetchX MCP has no event stream or sessions.'}},
          {allow: 'POST'});
      }});
      mcp.post(path, {bodyLimit: BODY_LIMIT}, async (req, reply) => answerPost(req, reply, endpoint));
    }
  });

  async function answerPost(req, reply, endpoint) {
    if (!originAllowed(config, req.headers.origin)) return failure(reply, 403, null, rpcError(-32600, 'This origin may not call FetchX MCP.'));
    const identified = await identify(req, reply, endpoint);
    if (!identified) return reply;
    const {who} = identified;
    const message = req.body;
    if (Array.isArray(message)) return failure(reply, 400, null, rpcError(-32600, 'Send one JSON-RPC message per request; batches are not supported.'));
    if (!plain(message) || message.jsonrpc !== '2.0') return failure(reply, 400, null, rpcError(-32600, 'The body must be a JSON-RPC 2.0 message.'));
    // A notification, or a response to a request we never send: accepted, nothing to answer.
    if (message.id === undefined || message.method === undefined) {
      if (typeof message.method !== 'string' && !('result' in message || 'error' in message)) {
        return failure(reply, 400, null, rpcError(-32600, 'The body must be a JSON-RPC 2.0 message.'));
      }
      return send(reply, 202);
    }
    const {id, method} = message;
    if (!validId(id) || typeof method !== 'string') return failure(reply, 400, validId(id) ? id : null, rpcError(-32600, 'The message needs a string or number id and a method.'));
    if (message.params !== undefined && !plain(message.params)) return failure(reply, 400, id, rpcError(-32602, 'params must be an object.'));
    const params = message.params ?? {};
    const meta = plain(params._meta) ? params._meta : {};
    const header = headerValue(req.headers['mcp-protocol-version']);
    const requested = meta[META_VERSION];
    const modern = method !== 'initialize' && (requested !== undefined ? !LEGACY_VERSIONS.includes(requested) : MODERN_VERSIONS.includes(header));
    return modern ? modernRequest(req, reply, endpoint, {id, method, params, meta, header, who})
      : legacyRequest(req, reply, endpoint, {id, method, params, header, who});
  }

  // 2026-07-28: version, capabilities and header checks on every request.
  async function modernRequest(req, reply, endpoint, {id, method, params, meta, header, who}) {
    const {toolList, instructions} = endpoint;
    const version = meta[META_VERSION];
    if (typeof version !== 'string') return failure(reply, 400, id, rpcError(-32602, `params._meta["${META_VERSION}"] is required.`));
    if (!MODERN_VERSIONS.includes(version)) {
      return failure(reply, 400, id, rpcError(-32022, 'Unsupported protocol version', {supported: [...SUPPORTED], requested: version}));
    }
    if (!plain(meta[META_CAPABILITIES])) return failure(reply, 400, id, rpcError(-32602, `params._meta["${META_CAPABILITIES}"] is required.`));
    const mismatch = text => failure(reply, 400, id, rpcError(-32020, `Header mismatch: ${text}`));
    if (header === null || header === undefined) return mismatch('the MCP-Protocol-Version header is required');
    if (header !== version) return mismatch(`MCP-Protocol-Version header value '${header}' does not match body value '${version}'`);
    const methodHeader = headerValue(req.headers['mcp-method']);
    if (methodHeader === null || methodHeader === undefined) return mismatch('the Mcp-Method header is required');
    if (methodHeader !== method) return mismatch(`Mcp-Method header value '${methodHeader}' does not match body value '${method}'`);
    if (method === 'tools/call') {
      const name = headerValue(req.headers['mcp-name']);
      if (name === null || name === undefined) return mismatch('the Mcp-Name header is required for tools/call');
      if (name !== params.name) return mismatch(`Mcp-Name header value '${name}' does not match body value '${params.name}'`);
    }
    const result = complete => ({jsonrpc: '2.0', id, result: {resultType: 'complete', ...complete, _meta: {[META_SERVER]: SERVER_INFO}}});
    if (method === 'server/discover') {
      return send(reply, 200, result({supportedVersions: [...SUPPORTED], capabilities: CAPABILITIES, instructions,
        ttlMs: TTL_MS, cacheScope: 'public'}));
    }
    if (method === 'tools/list') return send(reply, 200, result({tools: toolList, ttlMs: TTL_MS, cacheScope: 'public'}));
    if (method === 'resources/list') return send(reply, 200, result({resources: APP_RESOURCES, ttlMs: TTL_MS, cacheScope: 'public'}));
    if (method === 'resources/templates/list') return send(reply, 200, result({resourceTemplates: [], ttlMs: TTL_MS, cacheScope: 'public'}));
    if (method === 'resources/read') {
      const found = typeof params.uri === 'string' ? readAppResource(params.uri) : null;
      return found ? send(reply, 200, result({...found, ttlMs: TTL_MS, cacheScope: 'public'})) : failure(reply, 200, id, notFound(params.uri));
    }
    if (method === 'tools/call') {
      const profile = profileFor(req, meta, endpoint, config);
      if (needsSignIn(params, who) && !asksSignInInResult(req, meta, config)) {
        await logCall(req, endpoint, params, null, {outcome: 'sign_in_asked', modern: true, profile});
        return unauthorized(reply, endpoint);
      }
      const answer = await callTool(req, endpoint, params, who, {modern: true, profile});
      return answer.error ? failure(reply, 200, id, answer.error) : send(reply, 200, result(answer.result));
    }
    return failure(reply, 404, id, rpcError(-32601, `Method not found: ${method}`));
  }

  // 2025-03-26 to 2025-11-25: initialize negotiates; no sessions are minted.
  async function legacyRequest(req, reply, endpoint, {id, method, params, header, who}) {
    const {toolList, instructions} = endpoint;
    if (method !== 'initialize' && header !== undefined && header !== null && !LEGACY_VERSIONS.includes(header)) {
      return failure(reply, 400, id, rpcError(-32600, `Unsupported MCP-Protocol-Version: ${header}`, {supported: [...SUPPORTED]}));
    }
    const answer = result => send(reply, 200, {jsonrpc: '2.0', id, result});
    if (method === 'initialize') {
      const asked = params.protocolVersion;
      return answer({protocolVersion: LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0], capabilities: CAPABILITIES,
        serverInfo: SERVER_INFO, instructions});
    }
    if (method === 'ping') return answer({});
    if (method === 'tools/list') return answer({tools: toolList});
    if (method === 'resources/list') return answer({resources: APP_RESOURCES});
    if (method === 'resources/templates/list') return answer({resourceTemplates: []});
    if (method === 'resources/read') {
      const found = typeof params.uri === 'string' ? readAppResource(params.uri) : null;
      return found ? answer(found) : send(reply, 200, {jsonrpc: '2.0', id, error: notFound(params.uri)});
    }
    if (method === 'tools/call') {
      const meta = plain(params._meta) ? params._meta : {};
      const profile = profileFor(req, meta, endpoint, config);
      if (needsSignIn(params, who) && !asksSignInInResult(req, meta, config)) {
        await logCall(req, endpoint, params, null, {outcome: 'sign_in_asked', modern: false, profile});
        return unauthorized(reply, endpoint);
      }
      const result = await callTool(req, endpoint, params, who, {modern: false, profile});
      return result.error ? send(reply, 200, {jsonrpc: '2.0', id, error: result.error}) : answer(result.result);
    }
    return send(reply, 200, {jsonrpc: '2.0', id, error: rpcError(-32601, `Method not found: ${method}`)});
  }

  // A tool's answer: its fields as text (next last) and as structured
  // content, a screenshot as an image; a refusal as an isError result.
  // A FetchX tool, called with no sign-in.
  const needsSignIn = (params, who) => !who && typeof params.name === 'string' && SIGNED_IN_TOOLS.has(params.name);

  async function callTool(req, endpoint, params, who, {modern, profile}) {
    const name = params.name;
    if (endpoint.studio && typeof name === 'string' && STUDIO_TOOL_NAMES.has(name)) return callStudio(req, endpoint, params, who, {modern, profile});
    const handler = typeof name === 'string' && Object.hasOwn(tools, name) ? tools[name] : null;
    if (!handler) return {error: rpcError(-32602, `Unknown tool: ${typeof name === 'string' ? name.slice(0, 100) : name}`)};
    if (params.arguments !== undefined && !plain(params.arguments)) return {error: rpcError(-32602, 'arguments must be an object.')};
    if (!who) {
      process.stderr.write(JSON.stringify({event: 'mcp_sign_in_asked', request_id: req.id, tool: name, modern}) + '\n');
      await logCall(req, endpoint, params, null, {outcome: 'sign_in_asked', modern, profile});
      return {result: signInResult(endpoint, name, profile)};
    }
    const started = Date.now();
    let fields;
    let image = null;
    let isError = false;
    let crashed = false;
    const caller = {...who, requestId: req.id, profile};
    try {
      ({result: fields, image = null} = await handler(params.arguments ?? {}, caller));
    } catch (error) {
      if (!(error instanceof GatewayError) && !(error instanceof ToolInputError)) {
        process.stderr.write(JSON.stringify({event: 'mcp_tool_failed', tool: name, name: error?.name ?? null}) + '\n');
        crashed = true;
      }
      fields = toolError(error, nextSteps({profile, origin, caller, tool: name, args: plain(params.arguments) ? params.arguments : {}, prices: stepPrices()}));
      isError = true;
    }
    const ordered = lastSteps(fields);
    const content = [{type: 'text', text: JSON.stringify(ordered)}];
    if (image) content.push({type: 'image', data: image, mimeType: 'image/jpeg'});
    process.stderr.write(JSON.stringify({event: 'mcp_call', request_id: req.id, tool: name, project: who.project, key_id: who.keyId,
      error: isError ? fields.error?.code ?? null : null, fetch_id: fields.fetch_id ?? null, batch_id: fields.batch_id ?? null,
      next_step: ordered.next_step?.action ?? null, profile, modern, ms: Date.now() - started}) + '\n');
    // A page FetchX could not get is still an answer (status failed): its error code is kept too.
    await logCall(req, endpoint, params, who, {outcome: crashed ? 'failed' : isError ? 'error' : 'ok', error: fields.error?.code ?? null,
      status: fields.status ?? null, credits: fields.credits ?? null, fetchId: fields.fetch_id ?? null, batchId: fields.batch_id ?? null,
      nextStep: ordered.next_step?.action ?? null, profile, modern, ms: Date.now() - started});
    return {result: {content, structuredContent: ordered, isError}};
  }
  // One of Studio's tools: answered here, with nothing kept about the caller:
  // its call-log row names no project, key or app.
  async function callStudio(req, endpoint, params, who, {modern, profile}) {
    if (params.arguments !== undefined && !plain(params.arguments)) return {error: rpcError(-32602, 'arguments must be an object.')};
    const started = Date.now();
    let result;
    let crashed = false;
    try {
      result = await endpoint.studio.call(params.name, params.arguments ?? {});
    } catch (error) {
      crashed = true;
      process.stderr.write(JSON.stringify({event: 'mcp_tool_failed', tool: params.name, name: error?.name ?? null}) + '\n');
      const fields = {error: {code: 'internal_error', message: 'FetchX Studio could not answer.'}, next: 'Try again in a minute.'};
      result = {content: [{type: 'text', text: JSON.stringify(fields)}], structuredContent: fields, isError: true};
    }
    process.stderr.write(JSON.stringify({event: 'mcp_call', request_id: req.id, tool: params.name, project: who?.project ?? null, key_id: who?.keyId ?? null,
      error: result.isError ? result.structuredContent?.error?.code ?? 'studio_error' : null, next_step: result.structuredContent?.next_step?.action ?? null,
      studio: true, profile, modern, ms: Date.now() - started}) + '\n');
    await logCall(req, endpoint, params, null, {studio: true, outcome: crashed ? 'failed' : result.isError ? 'error' : 'ok',
      error: result.isError ? result.structuredContent?.error?.code ?? 'studio_error' : null,
      nextStep: result.structuredContent?.next_step?.action ?? null, profile, modern, ms: Date.now() - started});
    return {result};
  }
}
