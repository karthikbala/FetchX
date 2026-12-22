// The engine's private API, as the platform calls it (docs/engine-api.json,
// pinned from karthikbala/fetchx-engine). Every call carries the service
// token. Engine refusals come back as GatewayErrors with the engine's code,
// status and details; an engine that cannot be reached is `unavailable` (503),
// with `sent: false` when the connection was never made, so nothing can have
// started.
import {GatewayError} from '../policy.mjs';

export const ENGINE_CONTRACT = '1.27';
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);
// 503 answers that are refusals: nothing was started, and the caller is told why.
const REFUSED_503 = new Set(['extract_unavailable']);

function unavailable(sent, cause) {
  const error = new GatewayError('unavailable', 503);
  error.sent = sent;
  error.engineCause = cause;
  return error;
}

export class EngineClient {
  // settings: {url, serviceToken, timeoutMs?}. fetchImpl replaces the network in tests.
  constructor(settings = {}, {fetchImpl = globalThis.fetch} = {}) {
    this.url = typeof settings.url === 'string' ? settings.url.replace(/\/+$/, '') : null;
    this.token = settings.serviceToken;
    this.timeoutMs = settings.timeoutMs ?? 90_000;
    this.fetchImpl = fetchImpl;
  }

  get configured() { return !!this.url && typeof this.token === 'string' && this.token.length >= 32; }

  async #call(method, path, {query, body, headers = {}, raw = false, timeoutMs = this.timeoutMs, refused503 = false} = {}) {
    if (!this.configured) throw unavailable(false, 'not_configured');
    // A repeated parameter (contains=a&contains=b) is an array.
    const search = query ? new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined)
      .flatMap(([key, value]) => [value].flat().map(item => [key, String(item)]))).toString() : '';
    let response;
    try {
      response = await this.fetchImpl(`${this.url}${path}${search ? `?${search}` : ''}`, {method, redirect: 'error',
        headers: {authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : {'content-type': 'application/json'}), ...headers},
        ...(body === undefined ? {} : {body: JSON.stringify(body)}), signal: AbortSignal.timeout(timeoutMs)});
    } catch (error) {
      const code = error?.cause?.code ?? error?.code;
      throw unavailable(!NOT_SENT.has(code), error?.name === 'TimeoutError' ? 'timeout' : code ?? 'network');
    }
    if (raw && response.ok) {
      return {status: response.status, body: Buffer.from(await response.arrayBuffer()),
        contentType: response.headers.get('content-type') ?? 'application/octet-stream'};
    }
    const text = await response.text();
    if (response.status === 204) return {status: 204, body: null};
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (response.ok) {
      if (json === null) throw unavailable(true, 'bad_response');
      return {status: response.status, body: json};
    }
    const error = json?.error;
    if (typeof error?.code === 'string' && ((response.status >= 400 && response.status < 500)
      || (response.status === 503 && (refused503 || REFUSED_503.has(error.code))))) {
      // The token is the platform's own configuration, never the caller's fault.
      if (response.status === 401) throw unavailable(true, 'engine_unauthorized');
      const refusal = new GatewayError(error.code, response.status);
      if (error.details) refusal.details = error.details;
      refusal.fromEngine = true;
      throw refusal;
    }
    throw unavailable(true, `http_${response.status}`);
  }

  // {id, tenant, request, allowed_steps, wait_ms?, paced?} -> {status, envelope}. A paced
  // job (a batch item) is refused with host_busy when its host has no free slot.
  async startJob(input) {
    const waitMs = input.wait_ms ?? 60_000;
    const {status, body} = await this.#call('POST', '/internal/v1/jobs', {body: input, timeoutMs: Math.max(this.timeoutMs, waitMs + 30_000)});
    return {status, envelope: body};
  }

  // The page after job `previous`'s: {id, tenant, request (NextPageRequest), allowed_steps, wait_ms?} -> {status, envelope}
  async startNextJob(previous, input) {
    const waitMs = input.wait_ms ?? 60_000;
    const {status, body} = await this.#call('POST', `/internal/v1/jobs/${encodeURIComponent(previous)}/next`,
      {body: input, timeoutMs: Math.max(this.timeoutMs, waitMs + 30_000)});
    return {status, envelope: body};
  }

  async getJob(tenant, id, {includeBody = true} = {}) {
    return (await this.#call('GET', `/internal/v1/jobs/${encodeURIComponent(id)}`,
      {query: {tenant, ...(includeBody ? {} : {include_body: 'false'})}})).body;
  }

  async listJobs(tenant, query = {}) {
    const {tenant: _ignored, ...rest} = query;
    return (await this.#call('GET', '/internal/v1/jobs', {query: {...rest, tenant}})).body;
  }

  async content(tenant, id, kind) {
    const {body, contentType} = await this.#call('GET', `/internal/v1/jobs/${encodeURIComponent(id)}/${kind}`, {query: {tenant}, raw: true});
    return {body, contentType};
  }

  // A job's network capture (a job made with `capture`): the list, one call,
  // one call's body and the HAR document. `query` is passed on as the caller sent it.
  async networkList(tenant, id, query = {}) {
    const {tenant: _ignored, ...rest} = query;
    return (await this.#call('GET', `/internal/v1/jobs/${encodeURIComponent(id)}/network`, {query: {...rest, tenant}})).body;
  }

  async networkHar(tenant, id, query = {}) {
    const {tenant: _ignored, ...rest} = query;
    return (await this.#call('GET', `/internal/v1/jobs/${encodeURIComponent(id)}/network.har`, {query: {...rest, tenant}})).body;
  }

  async networkCall(tenant, id, index, query = {}) {
    const {tenant: _ignored, ...rest} = query;
    return (await this.#call('GET', `/internal/v1/jobs/${encodeURIComponent(id)}/network/${encodeURIComponent(index)}`,
      {query: {...rest, tenant}})).body;
  }

  async networkBody(tenant, id, index) {
    const {body, contentType} = await this.#call('GET', `/internal/v1/jobs/${encodeURIComponent(id)}/network/${encodeURIComponent(index)}/body`,
      {query: {tenant}, raw: true});
    return {body, contentType};
  }

  async remove(tenant, id) {
    await this.#call('DELETE', `/internal/v1/jobs/${encodeURIComponent(id)}`, {query: {tenant}});
  }

  // A tenant's saved site logins (the engine keeps them sealed; a password or
  // refresh token goes in and never comes back). Each answer is the engine's Login view.
  async listLogins(tenant) {
    return (await this.#call('GET', '/internal/v1/logins', {query: {tenant}})).body.logins;
  }

  async getLogin(tenant, id) {
    return (await this.#call('GET', `/internal/v1/logins/${encodeURIComponent(id)}`, {query: {tenant}})).body.login;
  }

  async createLogin(tenant, body) {
    return (await this.#call('POST', '/internal/v1/logins', {query: {tenant}, body})).body.login;
  }

  async updateLogin(tenant, id, body) {
    return (await this.#call('PATCH', `/internal/v1/logins/${encodeURIComponent(id)}`, {query: {tenant}, body})).body.login;
  }

  async removeLogin(tenant, id) {
    await this.#call('DELETE', `/internal/v1/logins/${encodeURIComponent(id)}`, {query: {tenant}});
  }

  // Remote browser sessions (contract 1.17). The engine answers a create once
  // the session can be connected to (its browser takes up to a minute to
  // start); a 503 from it started nothing billable, so it is a refusal with the
  // engine's code (browser_capacity, browser_failed...), not an uncertain call.
  async createBrowserSession(tenant, body) {
    return (await this.#call('POST', '/internal/v1/browser-sessions', {query: {tenant}, body, refused503: true,
      timeoutMs: Math.max(this.timeoutMs, 120_000)})).body.session;
  }

  async getBrowserSession(tenant, id) {
    return (await this.#call('GET', `/internal/v1/browser-sessions/${encodeURIComponent(id)}`, {query: {tenant}, timeoutMs: 15_000})).body.session;
  }

  async listBrowserSessions(tenant, state) {
    return (await this.#call('GET', '/internal/v1/browser-sessions', {query: {tenant, state}, timeoutMs: 15_000})).body.sessions;
  }

  // Closes a session and answers with its receipt (the engine waits up to 20 s for its browser).
  async closeBrowserSession(tenant, id) {
    return (await this.#call('DELETE', `/internal/v1/browser-sessions/${encodeURIComponent(id)}`, {query: {tenant}, timeoutMs: 40_000})).body.session;
  }

  async fillBrowserSession(tenant, id, body) {
    return (await this.#call('POST', `/internal/v1/browser-sessions/${encodeURIComponent(id)}/fill`, {query: {tenant}, body, refused503: true,
      timeoutMs: 40_000})).body.fill;
  }

  // Captcha tasks (contract 1.26). The engine waits up to wait_ms and answers
  // the task as it stands (pending, ready or failed); a 503 from it started
  // nothing (captcha_unavailable, captcha_capacity).
  async createCaptchaTask(tenant, body) {
    return (await this.#call('POST', '/internal/v1/captchas', {query: {tenant}, body, refused503: true,
      timeoutMs: Math.max(this.timeoutMs, (body.wait_ms ?? 60_000) + 30_000)})).body.captcha;
  }

  async getCaptchaTask(tenant, id) {
    return (await this.#call('GET', `/internal/v1/captchas/${encodeURIComponent(id)}`, {query: {tenant}, timeoutMs: 15_000})).body.captcha;
  }

  // Where a session's caller WebSocket goes: the engine's address and the
  // upgrade's path and token (the platform carries the upgrade itself).
  sessionUpgradeTarget(tenant, id) {
    if (!this.configured) return null;
    const url = new URL(this.url);
    if (url.protocol !== 'http:') return null;
    return {host: url.hostname, port: Number(url.port || 80),
      path: `${url.pathname.replace(/\/+$/, '')}/internal/v1/browser-sessions/${encodeURIComponent(id)}/ws?tenant=${encodeURIComponent(tenant)}`,
      authorization: `Bearer ${this.token}`};
  }

  // Checks requests without starting them: [{host} | {error: {code, details?}}], in order.
  async checkRequests(requests) {
    return (await this.#call('POST', '/internal/v1/requests/check', {body: {requests}})).body.results;
  }

  // How fast each host may take paced work now: {hosts: {host: {tier, running,
  // max_running, start_gap_ms, next_start_in_ms}}, browser_waiting}.
  async pace(hosts) {
    return (await this.#call('POST', '/internal/v1/pace', {body: {hosts}, timeoutMs: 10_000})).body;
  }

  // What requests would take, before they are sent: {requests} -> {items, hosts, defaults}.
  async estimate(requests) {
    return (await this.#call('POST', '/internal/v1/estimates', {body: {requests}, timeoutMs: 30_000})).body;
  }

  async status() {
    return (await this.#call('GET', '/internal/v1/status', {timeoutMs: 10_000})).body;
  }

  // The admin portal's back end. `path` is under /internal/v1/admin.
  async admin(method, path, {body, actor} = {}) {
    return (await this.#call(method, `/internal/v1/admin${path}`, {body, headers: actor ? {'x-fetchx-actor': actor} : {}})).body;
  }
}
