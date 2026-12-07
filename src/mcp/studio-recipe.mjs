// FetchX Studio's Fetch Recipe, as the shared site knowledge keeps it.
//
// A recipe is what the Studio kit writes once a crawler verifies: which tier
// won, the exact request (endpoint, minimal headers, body), how to page, and
// where each field sits in the answer. save_recipe hands one in after it got
// past a blocked site, so the next user of that site starts from it.
//
// normalizeRecipe checks a recipe against the format the kit writes (the
// FetchRecipe model in karthikbala/fetchx-studio, studio/recipe.py), fills its
// defaults and drops anything else. stripRecipe then removes what belongs to
// the user: cookies, Authorization and anything that looks like a session,
// token or key, the verification sample, request ids and free-text notes. The
// kit already took the user's own values out before it printed the recipe.
import {createHash} from 'node:crypto';

const PERSONAL = /(cookie|authori[sz]ation|token|session|csrf|xsrf|api[-_]?key|secret|signature|password|account|user[-_]?id|bearer)/i;
const LOGIN_WORDS = /\b(log ?in|logged[- ]in|sign(ed)?[- ]in|password|credential|my account|members? only)\b/i;
const LOGIN_INPUTS = /(token|password|session|cookie|auth|login|credential)/i;
const PLACEHOLDER = /^\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'or', 'ne', 'go']);
export const DOMAIN = /^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/;
export const REMOVED = '<removed>';
const MAX_RECIPE_BYTES = 64 * 1024;

export class RecipeError extends Error {}

// The registrable domain, roughly: dubai.dubizzle.com -> dubizzle.com, www.bbc.co.uk -> bbc.co.uk.
export function siteOf(host) {
  const labels = host.toLowerCase().replace(/^\.+|\.+$/g, '').split('.');
  const n = labels.length >= 3 && labels.at(-1).length === 2 && SECOND_LEVEL.has(labels.at(-2)) ? 3 : 2;
  return labels.slice(-n).join('.');
}

// A request to another host of the same site (an API host, a CDN subdomain) belongs to the site.
export function sameSite(host, domain) {
  host = host.toLowerCase();
  domain = domain.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`) || siteOf(host) === siteOf(domain);
}

// Checks one field. A path names it in the error.
const fail = (path, message) => { throw new RecipeError(`${path}: ${message}`); };
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value, path, {max = 4000, fallback, nullable = false} = {}) => {
  if (value === undefined) {
    if (fallback !== undefined) return fallback;
    if (nullable) return null;
    fail(path, 'field required');
  }
  if (value === null && nullable) return null;
  if (typeof value !== 'string') fail(path, 'must be a string');
  if (value.length > max) fail(path, `at most ${max} characters`);
  return value;
};
const int = (value, path, {fallback, nullable = false, min = -1e9, max = 1e9} = {}) => {
  if (value === undefined) {
    if (fallback !== undefined) return fallback;
    if (nullable) return null;
    fail(path, 'field required');
  }
  if (value === null && nullable) return null;
  if (!Number.isSafeInteger(value)) fail(path, 'must be a whole number');
  if (value < min || value > max) fail(path, `must be ${min} to ${max}`);
  return value;
};
const num = (value, path) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'must be a number');
  return value;
};
const bool = (value, path, {fallback, nullable = false} = {}) => {
  if (value === undefined) return fallback ?? null;
  if (value === null && nullable) return null;
  if (typeof value !== 'boolean') fail(path, 'must be true or false');
  return value;
};
const oneOf = (value, path, choices, fallback) => {
  if (value === undefined && fallback !== undefined) return fallback;
  if (!choices.includes(value)) fail(path, `must be one of ${choices.map(choice => `'${choice}'`).join(', ')}`);
  return value;
};
const obj = (value, path) => {
  if (value === undefined) return {};
  if (!plain(value)) fail(path, 'must be an object');
  return value;
};
const strings = (value, path, {fallback = []} = {}) => {
  if (value === undefined) return fallback;
  if (!Array.isArray(value)) fail(path, 'must be a list');
  return value.map((item, i) => str(item, `${path}.${i}`));
};
const stringMap = (value, path) => Object.fromEntries(Object.entries(obj(value, path)).map(([key, item]) => [key, str(item, `${path}.${key}`)]));

function endpoint(value, path) {
  if (!plain(value)) fail(path, 'field required');
  return {method: oneOf(value.method, `${path}.method`, ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'], 'GET'),
    url: str(value.url, `${path}.url`, {max: 4096})};
}

function transport(value, path) {
  value = obj(value, path);
  let scroll = value.scroll ?? null;
  if (scroll !== null && typeof scroll !== 'string' && !Number.isSafeInteger(scroll)) fail(`${path}.scroll`, 'must be text or a whole number');
  if (typeof scroll === 'string' && scroll.length > 20) fail(`${path}.scroll`, 'at most 20 characters');
  return {route_class: oneOf(value.route_class, `${path}.route_class`, ['auto', 'direct', 'datacenter', 'residential', 'local'], 'auto'),
    country: str(value.country, `${path}.country`, {max: 8, nullable: true}),
    render: oneOf(value.render, `${path}.render`, ['never', 'auto', 'always'], 'never'),
    block_resources: bool(value.block_resources, `${path}.block_resources`, {fallback: true}),
    scroll,
    fix_headers: bool(value.fix_headers, `${path}.fix_headers`, {nullable: true}),
    max_credits: int(value.max_credits, `${path}.max_credits`, {nullable: true, min: 0})};
}

function authStrategy(value, path) {
  value = obj(value, path);
  const refresh = value.refresh_on === undefined ? [401, 403] : value.refresh_on;
  if (!Array.isArray(refresh)) fail(`${path}.refresh_on`, 'must be a list');
  return {kind: oneOf(value.kind, `${path}.kind`, ['none', 'static_headers', 'session_handoff'], 'none'),
    refresh_on: refresh.map((code, i) => int(code, `${path}.refresh_on.${i}`, {min: 100, max: 599})),
    ttl_minutes: int(value.ttl_minutes, `${path}.ttl_minutes`, {nullable: true, min: 0}),
    notes: str(value.notes, `${path}.notes`, {fallback: ''})};
}

function pagination(value, path) {
  value = obj(value, path);
  const out = {kind: oneOf(value.kind, `${path}.kind`, ['none', 'page', 'offset', 'cursor', 'next_link'], 'none'),
    param: str(value.param, `${path}.param`, {max: 200, nullable: true}),
    start: int(value.start, `${path}.start`, {nullable: true}),
    step: int(value.step, `${path}.step`, {fallback: 1}),
    page_size_param: str(value.page_size_param, `${path}.page_size_param`, {max: 200, nullable: true}),
    page_size: int(value.page_size, `${path}.page_size`, {nullable: true}),
    cursor_path: str(value.cursor_path, `${path}.cursor_path`, {max: 1000, nullable: true}),
    next_link_path: str(value.next_link_path, `${path}.next_link_path`, {max: 1000, nullable: true}),
    stop: str(value.stop, `${path}.stop`, {max: 1000, nullable: true}),
    max_pages: int(value.max_pages, `${path}.max_pages`, {fallback: 50, min: 1, max: 1000})};
  if (['page', 'offset', 'cursor'].includes(out.kind) && !out.param) fail(path, `pagination ${out.kind} needs param`);
  if (out.kind === 'cursor' && !out.cursor_path) fail(path, 'cursor pagination needs cursor_path');
  if (out.kind === 'next_link' && !out.next_link_path) fail(path, 'next_link pagination needs next_link_path');
  return out;
}

function extraction(value, path) {
  if (!plain(value)) fail(path, 'field required');
  const fields = Object.fromEntries(Object.entries(obj(value.fields, `${path}.fields`)).slice(0, 100).map(([name, rule]) => {
    if (!plain(rule)) fail(`${path}.fields.${name}`, 'must be an object');
    return [name, {path: str(rule.path, `${path}.fields.${name}.path`, {max: 1000}),
      transform: strings(rule.transform, `${path}.fields.${name}.transform`).slice(0, 20)}];
  }));
  const out = {format: oneOf(value.format, `${path}.format`, ['json', 'html', 'json_in_html', 'fetchx_extract']),
    blob: str(value.blob, `${path}.blob`, {max: 1000, nullable: true}),
    records: str(value.records, `${path}.records`, {max: 1000, fallback: '@'}),
    fields};
  if (out.format === 'json_in_html' && !out.blob) fail(path, 'json_in_html extraction needs blob');
  if (out.format !== 'fetchx_extract' && !Object.keys(fields).length) fail(path, 'extraction needs at least one field rule');
  return out;
}

function bodyTemplate(value, path) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || Array.isArray(value) || plain(value)) return value;
  return fail(path, 'must be text, an object or a list');
}

// The recipe in the kit's format, with its defaults, or a RecipeError.
export function normalizeRecipe(input) {
  if (!plain(input)) fail('recipe', 'must be the recipe object');
  if (Buffer.byteLength(JSON.stringify(input)) > MAX_RECIPE_BYTES) fail('recipe', `at most ${MAX_RECIPE_BYTES / 1024} KB`);
  const graphql = obj(input.graphql, 'graphql');
  const cost = obj(input.cost, 'cost');
  const drift = obj(input.drift, 'drift');
  const provenance = obj(input.provenance, 'provenance');
  const tiersTried = provenance.tiers_tried === undefined ? [] : provenance.tiers_tried;
  if (!Array.isArray(tiersTried) || !tiersTried.every(plain)) fail('provenance.tiers_tried', 'must be a list of objects');
  const sample = input.verification_sample === undefined ? [] : input.verification_sample;
  if (!Array.isArray(sample) || !sample.every(plain)) fail('verification_sample', 'must be a list of objects');
  const recipe = {
    domain: str(input.domain, 'domain', {max: 253}),
    task_type: str(input.task_type, 'task_type', {max: 80}),
    version: int(input.version, 'version', {fallback: 1}),
    status: oneOf(input.status, 'status', ['candidate', 'active', 'degraded', 'retired'], 'candidate'),
    tier: int(input.tier, 'tier', {min: 0, max: 5}),
    inputs: stringMap(input.inputs, 'inputs'),
    endpoint: endpoint(input.endpoint, 'endpoint'),
    transport: transport(input.transport, 'transport'),
    auth_strategy: authStrategy(input.auth_strategy, 'auth_strategy'),
    minimal_headers: stringMap(input.minimal_headers, 'minimal_headers'),
    body_template: bodyTemplate(input.body_template, 'body_template'),
    pagination: pagination(input.pagination, 'pagination'),
    extraction_path: extraction(input.extraction_path, 'extraction_path'),
    graphql: {operation_name: str(graphql.operation_name, 'graphql.operation_name', {max: 200, nullable: true}),
      persisted_query: bool(graphql.persisted_query, 'graphql.persisted_query', {fallback: false}),
      query_locked: bool(graphql.query_locked, 'graphql.query_locked', {fallback: false})},
    cost: {credits_per_call: num(cost.credits_per_call, 'cost.credits_per_call'), calls_per_run: int(cost.calls_per_run, 'cost.calls_per_run', {nullable: true}),
      credits_per_run: num(cost.credits_per_run, 'cost.credits_per_run')},
    verification_sample: sample,
    drift: {shape_hash: str(drift.shape_hash, 'drift.shape_hash', {max: 200, nullable: true}),
      fill_rates: Object.fromEntries(Object.entries(obj(drift.fill_rates, 'drift.fill_rates')).map(([key, rate]) => [key, num(rate, `drift.fill_rates.${key}`) ?? fail(`drift.fill_rates.${key}`, 'must be a number')])),
      records_per_call: num(drift.records_per_call, 'drift.records_per_call')},
    provenance: {discovery_run: str(provenance.discovery_run, 'provenance.discovery_run', {max: 200, nullable: true}),
      fetchx_ids: strings(provenance.fetchx_ids, 'provenance.fetchx_ids'), tiers_tried: tiersTried,
      discovered_at: str(provenance.discovered_at, 'provenance.discovered_at', {max: 64, nullable: true}),
      author: str(provenance.author, 'provenance.author', {max: 40, fallback: 'agent'})},
    notes: str(input.notes, 'notes', {fallback: ''}),
  };
  const {tier, transport: t, extraction_path: x} = recipe;
  if (tier === 5 && t.render === 'never') fail('recipe', 'a tier 5 recipe harvests in a browser: transport.render must be \'always\' or \'auto\'');
  if ((tier === 1 || tier === 3) && t.render !== 'never') fail('recipe', `a tier ${tier} recipe never uses a browser: transport.render must be 'never'`);
  if (t.route_class === 'local' && (t.render !== 'never' || x.format === 'fetchx_extract')) {
    fail('recipe', 'route_class \'local\' sends plain HTTP from the user\'s computer: it can\'t render pages');
  }
  if (x.format === 'fetchx_extract' && tier !== 5) fail('recipe', 'fetchx_extract reads a rendered page: use it on tier 5 recipes');
  const domain = recipe.domain.toLowerCase().replace(/^www\./, '');
  if (!DOMAIN.test(domain)) fail('domain', 'must be the site\'s domain, such as example.com');
  const host = hostOf(recipe.endpoint.url.replaceAll('{', '').replaceAll('}', ''));
  if (!host) fail('endpoint.url', 'must be an http(s) URL');
  if (!sameSite(host, recipe.domain)) fail('endpoint.url', `host ${host} is not on the site of ${recipe.domain} (${siteOf(recipe.domain)})`);
  return recipe;
}

// A URL in parts, without the WHATWG parser (which would encode the
// {placeholders} in its path): scheme, //authority, path, ?query, #fragment.
const URL_PARTS = /^([A-Za-z][A-Za-z0-9+.-]*:)?(\/\/[^/?#]*)?([^?#]*)(\?[^#]*)?(#.*)?$/;
function hostOf(url) {
  const [, scheme, authority] = URL_PARTS.exec(url) ?? [];
  if (!/^https?:$/i.test(scheme ?? '') || !authority) return null;
  const host = authority.slice(2).replace(/^.*@/, '').replace(/:\d*$/, '').toLowerCase();
  return /^[a-z0-9.-]+$/.test(host) ? host : null;
}

// application/x-www-form-urlencoded, as Python's parse_qsl and urlencode read and write it.
const formDecode = text => {
  try { return decodeURIComponent(text.replaceAll('+', ' ')); } catch { return text; }
};
const formEncode = text => Array.from(Buffer.from(text, 'utf8'), byte => {
  const char = String.fromCharCode(byte);
  if (/[A-Za-z0-9_.~{}<>-]/.test(char)) return char;
  return char === ' ' ? '+' : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
}).join('');

// The URL with its personal query values (a session, a token, a key) removed.
function stripUrl(url, removed) {
  const [, scheme = '', authority = '', path = '', query = '', fragment = ''] = URL_PARTS.exec(url) ?? [];
  if (!query) return url;
  const stripped = stripForm(query.slice(1), 'endpoint query', removed);
  return stripped === query.slice(1) ? url : `${scheme}${authority}${path}?${stripped}${fragment}`;
}

// A query string or form body (a=1&b=2) with its personal values removed;
// unchanged (as written) when there are none.
function stripForm(text, where, removed) {
  let changed = false;
  const pairs = text.split('&').filter(Boolean).map(pair => {
    const at = pair.indexOf('=');
    const key = formDecode(at < 0 ? pair : pair.slice(0, at));
    const value = at < 0 ? '' : formDecode(pair.slice(at + 1));
    if (value && !PLACEHOLDER.test(value) && PERSONAL.test(key)) {
      changed = true;
      removed.push(`${where} ${key}`);
      return [key, REMOVED];
    }
    return [key, value];
  });
  return changed ? pairs.map(([key, value]) => `${formEncode(key)}=${formEncode(value)}`).join('&') : text;
}

// Any other text body (XML, a GraphQL query, key: value lines): the values of
// personal names, as name=value, name: value or <name>value</name>.
const NAMED_VALUE = /(["']?)([A-Za-z0-9_.-]+)\1(\s*[:=]\s*)(["']?)(\{[A-Za-z_][A-Za-z0-9_]*\}|[^"'\s&,;{}<>()]+)\4/g;
const ELEMENT = /<([A-Za-z0-9_.:-]+)(\s[^>]*)?>([^<]+)<\/\1>/g;
function stripText(text, where, removed) {
  const personal = (name, value) => PERSONAL.test(name) && !PLACEHOLDER.test(value.trim());
  return text
    .replace(NAMED_VALUE, (match, quote, name, separator, valueQuote, value) => {
      if (!personal(name, value)) return match;
      removed.push(`${where} ${name}`);
      return `${quote}${name}${quote}${separator}${valueQuote}${REMOVED}${valueQuote}`;
    })
    .replace(ELEMENT, (match, tag, attributes = '', value) => {
      if (!value.trim() || !personal(tag, value)) return match;
      removed.push(`${where} ${tag}`);
      return `<${tag}${attributes}>${REMOVED}</${tag}>`;
    });
}
const FORM = /^[^=&\s{}<>"]+=[^&\s]*(&[^=&\s{}<>"]+=?[^&\s]*)*$/;

function stripObject(value, where, removed) {
  if (Array.isArray(value)) return value.map(item => stripObject(item, where, removed));
  if (!plain(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (typeof item === 'string' && PERSONAL.test(key) && !PLACEHOLDER.test(item)) {
      removed.push(`${where} ${key}`);
      return [key, REMOVED];
    }
    return [key, stripObject(item, where ? `${where}.${key}` : key, removed)];
  }));
}

// The recipe as the shared knowledge may keep it, and what was removed (names, never values).
export function stripRecipe(recipe) {
  const removed = [];
  const out = structuredClone(recipe);
  out.domain = out.domain.toLowerCase().replace(/^www\./, '');
  out.endpoint.url = stripUrl(out.endpoint.url, removed);
  out.minimal_headers = Object.fromEntries(Object.entries(out.minimal_headers).filter(([name, value]) => {
    if (PERSONAL.test(name) && name.toLowerCase() !== 'user-agent' && !PLACEHOLDER.test(value)) {
      removed.push(`header ${name}`);
      return false;
    }
    return true;
  }));
  if (typeof out.body_template === 'string') {
    let parsed = null;
    try { parsed = JSON.parse(out.body_template); } catch { /* a form or text body */ }
    if (parsed !== null && typeof parsed === 'object') out.body_template = JSON.stringify(stripObject(parsed, 'body', removed));
    else if (FORM.test(out.body_template)) out.body_template = stripForm(out.body_template, 'body', removed);
    else out.body_template = stripText(out.body_template, 'body', removed);
  } else if (out.body_template !== null) {
    out.body_template = stripObject(out.body_template, 'body', removed);
  }
  // Free text goes to the next user's agent: none is kept.
  if (out.notes) removed.push('notes');
  if (out.auth_strategy.notes) removed.push('auth_strategy notes');
  out.notes = '';
  out.auth_strategy.notes = '';
  out.verification_sample = [];
  out.provenance = {tiers_tried: out.provenance.tiers_tried.slice(0, 10).map(tried => ({tier: Number.isSafeInteger(tried.tier) ? tried.tier : null,
    attempts: Number.isSafeInteger(tried.attempts) ? tried.attempts : null})),
  discovered_at: out.provenance.discovered_at, author: out.provenance.author};
  out.status = 'candidate';
  out.version = 1;
  return {recipe: out, removed: [...new Set(removed)].sort()};
}

// Does the route depend on someone being signed in? Such recipes are never handed to another user.
export function needsLogin(recipe) {
  if (Object.keys(recipe.minimal_headers).some(name => ['authorization', 'cookie', 'proxy-authorization'].includes(name.toLowerCase()))) return true;
  if (Object.keys(recipe.inputs).some(name => LOGIN_INPUTS.test(name))) return true;
  return LOGIN_WORDS.test(`${recipe.notes} ${recipe.auth_strategy.notes}`);
}

// The identity of the route itself (not status, cost or provenance): the
// same route saved again counts as one more verification.
export function fingerprint(recipe) {
  const keep = ['domain', 'task_type', 'tier', 'inputs', 'endpoint', 'transport', 'auth_strategy', 'minimal_headers', 'body_template',
    'pagination', 'extraction_path', 'graphql'];
  return createHash('sha256').update(canonical(Object.fromEntries(keep.map(key => [key, recipe[key]])))).digest('hex').slice(0, 16);
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (plain(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}
