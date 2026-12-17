// The MCP tools (src/mcp/server.mjs serves them at /mcp): read a page, read a
// page into JSON, fetch many pages, and the account. Each is the same call the
// public API makes (FetchFront, BatchService), for the caller's project and
// key, so it is billed, limited and logged as that key's /v1 call would be:
//   fetch_page    POST /v1/fetch (or GET /v1/fetch/{id} with fetch_id: free)
//   extract_data  POST /v1/fetch with extract (or GET with fetch_id: free)
//   fetch_many    POST /v1/batches (or GET its items with batch_id: free)
//   account       GET /v1/me, /v1/balance and /v1/prices
//   estimate      POST /v1/estimate with the balance and this key's limits: free
// Every answer ends with next_step (src/mcp/next-step.mjs), the structured
// next move, beside the text `next`.
// A tool never outlives a client's timeout: a page still running comes back
// pending with its fetch_id, and reading it later is free. A call resent
// within 10 minutes with the same arguments gets the first result and is
// charged once (an idempotency key from the key, the tool and its arguments);
// fresh: true asks for a new copy. Long pages come back in parts (offset).
import {createHash, randomBytes} from 'node:crypto';
import {GatewayError} from '../policy.mjs';
import {apiError, API_SCOPES} from '../api/v1.mjs';
import {RECORDS_URI} from './app.mjs';
import {DEFAULT_ORIGIN, NEXT_ACTIONS, nextSteps, same, step, WAYS as ROUTE_WORDS} from './next-step.mjs';

const FORMATS = Object.freeze({markdown: 'markdown', text: 'text', html: 'body', links: 'links', screenshot: 'screenshot'});
const RENDER = Object.freeze(['auto', 'always', 'never']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COUNTRY = /^[A-Za-z]{2}$/;
const FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,400}$/;
export const KEY_WINDOW_SECONDS = 600;
export const MAX_URLS = 100;
export const ITEMS_PER_READ = 20;
const MAX_FIELDS = 30;
// estimate: sample pages per call, the most pages a job may count, and the
// most pages that are read in chat (above that, a crawler).
export const MAX_SAMPLES = 20;
const MAX_PAGES = 10_000_000;
export const READ_NOW_PAGES = 20;
// The schema an estimate prices extraction with (one field: one unit of text).
const ESTIMATE_SCHEMA = Object.freeze({type: 'object', properties: {value: {type: 'string', description: 'value'}}});
// Notes of POST /v1/estimate an estimate passes on (balance notes are its own `fits`).
const ESTIMATE_NOTES = new Set(['no_history', 'low_success_rate', 'cooling_down', 'likely_needs_other_options', 'max_credits_too_low', 'extract_priced_by_text']);
const DEFAULT_CHARS = 20_000;
const TAGS = Object.freeze(['mcp']);

// A tool's refusal of its arguments: an isError result the model can act on.
export class ToolInputError extends Error {}
const refuse = message => { throw new ToolInputError(message); };

const urlOf = value => {
  if (typeof value !== 'string' || value.length > 12_000 || !/^https?:\/\/[^/\s]+/i.test(value.trim())) {
    refuse('url must be a full http(s) URL, e.g. https://example.com/page');
  }
  return value.trim();
};
const optional = (args, name, check) => args[name] === undefined || args[name] === null ? undefined : check(args[name], name);
const oneOf = list => (value, name) => list.includes(value) ? value : refuse(`${name} is one of ${list.join(', ')}`);
const integer = (min, max) => (value, name) => Number.isSafeInteger(value) && value >= min && value <= max ? value
  : refuse(`${name} is a whole number from ${min} to ${max}`);
const bool = (value, name) => typeof value === 'boolean' ? value : refuse(`${name} is true or false`);
const country = value => typeof value === 'string' && COUNTRY.test(value.trim()) ? value.trim().toUpperCase()
  : refuse('country is a two-letter country code, e.g. US, GB or AE');
const fetchId = value => typeof value === 'string' && UUID.test(value) ? value.toLowerCase()
  : refuse('fetch_id is the fetch_id an earlier answer of this tool gave');
const batchId = value => typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : refuse('batch_id is the batch_id fetch_many gave');
function expectOf(value) {
  const plain = value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!plain || !Object.keys(value).length || Object.keys(value).some(key => !['selector', 'text', 'min_markdown_length'].includes(key))) {
    refuse('expect takes selector (CSS), text and/or min_markdown_length');
  }
  return {...value};
}
function known(args, names) {
  if (args === undefined || args === null) return {};
  if (typeof args !== 'object' || Array.isArray(args)) refuse('arguments must be an object');
  const unknown = Object.keys(args).filter(name => !names.includes(name));
  if (unknown.length) refuse(`unknown argument${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`);
  return args;
}

// The same caller, tool and arguments within one 10-minute window get the
// same key, so FetchX replays the first result and charges once.
export function idempotencyKey(owner, tool, body, {fresh = false, now = Date.now()} = {}) {
  const window = Math.floor(now / 1000 / KEY_WINDOW_SECONDS);
  const digest = createHash('sha256').update(JSON.stringify({owner, tool, body, window})).digest('hex').slice(0, 32);
  return `mcp.${tool}.${digest}${fresh ? `.${randomBytes(4).toString('hex')}` : ''}`;
}

// A FetchX extract schema from field names, or names with what each one is.
export function schemaFromFields(fields, {many = false, required} = {}) {
  const entries = Array.isArray(fields) ? fields.map(name => [name, '']) : fields !== null && typeof fields === 'object' ? Object.entries(fields) : [];
  if (!entries.length) refuse('pass fields (names, or {name: what it is}) or a JSON schema');
  if (entries.length > MAX_FIELDS) refuse(`FetchX reads up to ${MAX_FIELDS} fields per record`);
  const properties = {};
  for (const [name, description] of entries) {
    if (typeof name !== 'string' || !FIELD.test(name)) refuse(`field name ${JSON.stringify(name)}: letters, digits and _ only, starting with a letter`);
    if (description !== undefined && description !== null && typeof description !== 'string') refuse(`the description of ${name} must be text`);
    properties[name] = {type: 'string', description: String(description || name.replaceAll('_', ' ')).slice(0, 300)};
  }
  const record = {type: 'object', properties};
  if (required !== undefined) {
    if (!Array.isArray(required) || required.some(name => !Object.hasOwn(properties, name))) refuse('required names fields that are in fields');
    if (required.length) record.required = [...required];
  }
  return many ? {type: 'array', description: 'every record of this kind on the page', items: record} : record;
}

// Fields the page did not show: null in the record, or in every record of a list.
function notOnPage(data, schema) {
  const shape = schema?.type === 'array' ? schema.items : schema;
  const names = Object.keys(shape?.properties ?? {});
  if (data && typeof data === 'object' && !Array.isArray(data)) return names.filter(name => data[name] === null || data[name] === undefined);
  const rows = Array.isArray(data) ? data.filter(row => row && typeof row === 'object') : [];
  return rows.length ? names.filter(name => rows.every(row => row[name] === null || row[name] === undefined)) : [];
}

const compact = value => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null && v !== ''));

// The fields every page answer starts with.
function head(view) {
  const error = view.error ? compact({code: view.error.code, message: view.error.message, next: view.error.next ?? null}) : null;
  return compact({fetch_id: view.id, status: view.status, url: view.url, final_url: view.data?.final_url, page_status: view.page_status,
    source_status: view.data?.status_code, credits: view.credits?.charged ?? 0, error});
}

function failureNext(view) {
  const advice = view.error?.next?.detail;
  if (view.page_status === 'login_required') {
    return 'The page needs a sign-in. Nothing was charged. The user can save a login for the site with FetchX (never in this chat); FetchX then signs in by itself.';
  }
  return `FetchX could not get the page (${view.error?.code ?? 'failed'}); nothing was charged.${advice ? ` ${advice}` : ''}`;
}

// A call repeated within KEY_WINDOW_SECONDS answers the first call's fetch.
const REUSED = 'This is the result of the same call made in the last 10 minutes, so it was not charged again; pass fresh: true for a new copy.';

const pending = (view, tool, steps) => ({fetch_id: view.id, status: 'pending', credits: 0, next_step: steps.pending(view.id),
  next: `FetchX is still on it (a browser page can take a minute). Call ${tool} with fetch_id '${view.id}' in about 20 seconds; reading it is free.`});

const linksText = links => (links ?? []).map(link => link?.text?.trim() ? `${link.text.trim()} <${link.url}>` : link?.url ?? '').join('\n');

// The tools for one platform. `waitMs`: how long a call waits for a page
// before answering pending; `origin`: the FetchX website next steps link to.
// Each handler takes (args, caller), where caller is {project, keyId, scopes,
// requestId, profile}, and returns {result, image?}.
export function createTools({front, batches, ledger, estimator, waitMs = 45_000, maxChars = DEFAULT_CHARS, origin = DEFAULT_ORIGIN}) {
  const owner = caller => caller.keyId ?? caller.project;
  // Each step's price, and the least extraction adds (extract_data's pages pay both: admission checks the two together).
  const stepPrices = () => {
    const table = ledger.publicPrices();
    return {...Object.fromEntries(Object.entries(table.steps).map(([name, value]) => [name, value.credits])),
      ...(Number.isSafeInteger(table.extract?.credits) ? {extract: table.extract.credits} : {})};
  };
  // The next steps of one call (also used for its refusals: stepsFor).
  const stepsFor = (tool, args, caller) => nextSteps({profile: caller.profile, origin, caller, tool, args, prices: stepPrices()});
  const need = (caller, scope) => {
    if (!caller.scopes.includes(scope)) {
      throw Object.assign(new GatewayError('api_key_scope_forbidden', 403), {details: {needed_scope: scope}});
    }
  };

  async function text(view, format, caller) {
    const data = view.data ?? {};
    if (format === 'markdown') return data.markdown ?? null;
    if (format === 'text') return data.text ?? null;
    if (format === 'links') return data.links ? linksText(data.links) : null;
    if (data.body !== undefined && data.body_encoding !== 'base64') return data.body;
    // A body too large to inline, or a read without it: the stored copy.
    try {
      const {body, contentType} = await front.content(caller.project, view.id, 'body');
      return /^(text\/|application\/(json|xml|xhtml|javascript))|\+json|\+xml/i.test(contentType ?? '') ? Buffer.from(body).toString('utf8') : null;
    } catch (error) {
      if (error instanceof GatewayError && ['not_found', 'content_expired', 'not_stored'].includes(error.code)) return null;
      throw error;
    }
  }

  async function page(view, {format, offset, chars, stored, reused = false, caller, steps}) {
    const out = head(view);
    if (stored) {
      out.stored_copy = true;
      out.credits = 0;
    }
    if (reused) Object.assign(out, {credits: 0, reused: true});
    if (view.status === 'failed') return {result: {...out, next_step: steps.failedPage(view), next: failureNext(view)}};
    if (view.data?.content_expired) {
      return {result: {...out, next_step: steps.expired(view.url),
        next: 'FetchX no longer keeps this page (it keeps pages 7 days). Fetch the url again; that costs credits.'}};
    }
    if (format === 'screenshot') {
      let shot = view.data?.screenshot ?? null;
      if (!shot) {
        try {
          const {body} = await front.content(caller.project, view.id, 'screenshot');
          shot = Buffer.from(body).toString('base64');
        } catch (error) {
          if (!(error instanceof GatewayError) || !['not_found', 'content_expired', 'not_stored'].includes(error.code)) throw error;
        }
      }
      if (!shot) {
        return {result: {...out, next_step: step('retry_with_changes', 'agent', {resume: {tool: 'fetch_page', arguments: {url: view.url, format: 'screenshot'}}}),
          next: 'This fetch has no screenshot. Call fetch_page with the url and format screenshot.'}};
      }
      return {result: {...out, format, screenshot_bytes: Buffer.from(shot, 'base64').length, next_step: steps.done(), next: 'The screenshot is attached as a JPEG image.'},
        image: shot};
    }
    const content = await text(view, format, caller);
    if (content === null) {
      return {result: {...out, next_step: step('retry_with_changes', 'agent', {resume: {tool: 'fetch_page', arguments: {url: view.url, format}}}),
        next: `This fetch has no ${format} (it was made with another format). Fetch the url again with format ${format}.`}};
    }
    const part = content.slice(offset, offset + chars);
    const end = offset + part.length;
    Object.assign(out, {format, offset, total_chars: content.length, content: part});
    if (end < content.length) {
      out.more = true;
      out.next_step = steps.readMore(view.id, end, format);
      out.next = `The page goes on for ${(content.length - end).toLocaleString('en-US')} more characters. Read on with fetch_page fetch_id='${view.id}' offset=${end} (free: FetchX keeps the page 7 days).`;
    } else if (view.page_status === 'content' || view.page_status === null || view.page_status === 'not_found') {
      out.next_step = steps.done();
      out.next = 'That is the whole page.';
    } else {
      out.next_step = steps.checkResult(`FetchX judged this page ${view.page_status}: it may not be the content asked for.`);
      out.next = `That is the whole page, but FetchX judged it ${view.page_status}: it may not be the content you wanted.`;
    }
    if (reused) out.next += ` ${REUSED}`;
    return {result: out};
  }

  async function fetchPage(raw, caller) {
    const args = known(raw, ['url', 'format', 'render', 'country', 'expect', 'max_credits', 'fresh', 'fetch_id', 'offset', 'max_chars']);
    const format = optional(args, 'format', oneOf(Object.keys(FORMATS))) ?? 'markdown';
    const offset = optional(args, 'offset', integer(0, 100_000_000)) ?? 0;
    const chars = optional(args, 'max_chars', integer(1000, 100_000)) ?? maxChars;
    const id = optional(args, 'fetch_id', fetchId);
    const steps = stepsFor('fetch_page', args, caller);
    if (id) {
      need(caller, API_SCOPES.read);
      const view = await front.get(caller.project, id, {includeBody: format === 'html'});
      return view.status === 'pending' ? {result: pending(view, 'fetch_page', steps)} : page(view, {format, offset, chars, stored: true, caller, steps});
    }
    if (args.url === undefined) refuse('pass url (the page to read), or fetch_id to read an earlier result');
    need(caller, API_SCOPES.write);
    let render = optional(args, 'render', oneOf(RENDER)) ?? 'auto';
    if (format === 'screenshot') {
      if (render === 'never') refuse('a screenshot needs a browser: leave render at auto');
      render = 'always';
    }
    const body = compact({url: urlOf(args.url), formats: [FORMATS[format]], render, country: optional(args, 'country', country),
      expect: optional(args, 'expect', expectOf), max_credits: optional(args, 'max_credits', integer(1, 100_000))});
    body.idempotency_key = idempotencyKey(owner(caller), 'fetch_page', body, {fresh: optional(args, 'fresh', bool) === true});
    body.tags = [...TAGS];
    let reused = false;
    const view = await front.submit(caller.project, body, {keyId: caller.keyId, requestId: caller.requestId, waitMs,
      onReplay: () => { reused = true; }});
    return view.status === 'pending' ? {result: pending(view, 'fetch_page', steps)} : page(view, {format, offset, chars, stored: false, reused, caller, steps});
  }

  function extracted(view, schema, {reused = false, steps}) {
    const out = head(view);
    if (reused) Object.assign(out, {credits: 0, reused: true});
    if (view.status === 'failed') return {result: {...out, next_step: steps.failedPage(view), next: failureNext(view)}};
    out.data = view.data?.extract ?? null;
    const missing = notOnPage(out.data, schema);
    if (missing.length) out.not_on_page = missing;
    const extractCredits = view.credits?.breakdown?.extract_credits;
    if (typeof extractCredits === 'number' && extractCredits > 0) out.extract_credits = extractCredits;
    if (view.data?.extract_report) out.report = view.data.extract_report;
    const fields = Object.keys((schema?.type === 'array' ? schema.items : schema)?.properties ?? {});
    out.next_step = out.data === null || (fields.length && missing.length === fields.length)
      ? steps.checkResult('The page showed none of the fields asked for: it may not be the right page, or it may have nothing for this input.')
      : steps.done();
    out.next = `Every value is checked against the page: a field the page does not show is null, never guessed${missing.length ? ' (see not_on_page)' : ''}.`;
    if (reused) {
      delete out.extract_credits;
      out.next += ` ${REUSED}`;
    }
    return {result: out};
  }

  async function extractData(raw, caller) {
    const args = known(raw, ['url', 'fields', 'schema', 'many', 'required', 'render', 'country', 'max_credits', 'fresh', 'fetch_id']);
    const id = optional(args, 'fetch_id', fetchId);
    const steps = stepsFor('extract_data', args, caller);
    let schema = args.schema ?? null;
    if (schema !== null && (typeof schema !== 'object' || Array.isArray(schema) || !['object', 'array'].includes(schema.type))) {
      refuse('schema is a JSON schema whose root is an object (one record) or an array of objects (every record)');
    }
    if (id) {
      need(caller, API_SCOPES.read);
      const view = await front.get(caller.project, id, {includeBody: false});
      // A poll that carries the call's fields checks the records against them too.
      if (schema === null && args.fields !== undefined && view.status !== 'pending') {
        schema = schemaFromFields(args.fields, {many: optional(args, 'many', bool) === true, required: args.required ?? undefined});
      }
      return view.status === 'pending' ? {result: pending(view, 'extract_data', steps)} : extracted(view, schema, {steps});
    }
    if (args.url === undefined) refuse('pass url (the page to read), or fetch_id to read an earlier result');
    need(caller, API_SCOPES.write);
    schema ??= schemaFromFields(args.fields, {many: optional(args, 'many', bool) === true, required: args.required ?? undefined});
    const body = compact({url: urlOf(args.url), formats: ['metadata'], render: optional(args, 'render', oneOf(RENDER)) ?? 'auto',
      extract: {schema}, country: optional(args, 'country', country), max_credits: optional(args, 'max_credits', integer(1, 100_000))});
    body.idempotency_key = idempotencyKey(owner(caller), 'extract_data', body, {fresh: optional(args, 'fresh', bool) === true});
    body.tags = [...TAGS];
    let reused = false;
    const view = await front.submit(caller.project, body, {keyId: caller.keyId, requestId: caller.requestId, waitMs,
      onReplay: () => { reused = true; }});
    return view.status === 'pending' ? {result: pending(view, 'extract_data', steps)} : extracted(view, schema, {reused, steps});
  }

  async function readBatch(id, cursor, caller, steps) {
    need(caller, API_SCOPES.read);
    const batch = await batches.get(caller.project, id);
    const page = await batches.items(caller.project, id, {order: 'finished', limit: String(ITEMS_PER_READ), results: 'true',
      ...(cursor ? {cursor} : {})});
    const items = page.items.map(item => {
      const result = item.result;
      const preview = result?.data?.markdown ?? result?.data?.text ?? null;
      return compact({index: item.index, url: item.url, status: item.status, fetch_id: result?.id ?? item.request_id,
        page_status: result?.page_status, credits: item.credits?.charged, error: result?.error?.code ?? item.error?.code ?? null,
        preview: preview ? preview.slice(0, 300) : null});
    });
    const read = 'Read a page in full with fetch_page fetch_id=<its fetch_id> (free).';
    const out = {batch_id: batch.id, status: batch.status, paused_reason: batch.paused_reason ?? undefined, counts: batch.items,
      credits: batch.credits?.charged ?? 0, items, cursor: page.next_cursor};
    if (batch.status === 'paused' && ['insufficient_credits', 'key_limit_reached', 'payment_hold'].includes(batch.paused_reason)) {
      out.next_step = await pausedStep(batch, caller, steps);
      out.next = `The batch is paused (${batch.paused_reason}) and starts again by itself once that clears. Follow next_step. ${read}`;
      return {result: compact(out)};
    }
    out.next_step = page.next_cursor ? steps.readBatch(batch.id, page.next_cursor, batch.status === 'running' ? 15 : 0) : steps.done();
    out.next = page.next_cursor
      ? `Call fetch_many with batch_id '${batch.id}' and cursor '${page.next_cursor}' for the pages that finish next. ${read}`
      : `The batch is over and every page has been read. ${read}`;
    return {result: compact(out)};
  }

  // What a paused batch waits for, and what its remaining pages need, from what its finished pages cost.
  async function pausedStep(batch, caller, steps) {
    const counts = batch.items ?? {};
    const succeeded = counts.succeeded ?? 0;
    const left = Math.max(0, (counts.total ?? 0) - succeeded - (counts.failed ?? 0) - (counts.canceled ?? 0) - (counts.refused ?? 0));
    const perPage = succeeded ? (batch.credits?.charged ?? 0) / succeeded : null;
    const needed = perPage !== null ? Math.ceil(perPage * left) : null;
    if (batch.paused_reason === 'key_limit_reached') {
      const limits = await front.keyLimits(caller.keyId);
      // The binding limit is the one with the least left: a batch pauses once the next page no longer fits, before it reaches 0.
      const [name, hit] = ['credits_per_day', 'credits_per_month'].map(key => [key, limits[key]]).filter(([, value]) => value)
        .sort((a, b) => a[1].remaining - b[1].remaining)[0] ?? ['credits_per_day', {}];
      return steps.raiseLimit({limit: name, credits: hit.limit, used: hit.used, needed: needed ?? hit.limit ?? 0, high: needed, resets_at: hit.resets_at});
    }
    if (batch.paused_reason === 'insufficient_credits') {
      const balance = await front.balance(caller.project);
      return steps.addCredits({available: balance.credits ?? 0, needed: needed ?? (balance.credits ?? 0) + 1});
    }
    return steps.refusal({code: 'payment_hold'});
  }

  async function fetchMany(raw, caller) {
    const args = known(raw, ['urls', 'format', 'render', 'country', 'max_credits', 'fresh', 'batch_id', 'cursor']);
    const id = optional(args, 'batch_id', batchId);
    if (id) {
      const cursor = optional(args, 'cursor', value => typeof value === 'string' && CURSOR.test(value) ? value : refuse('cursor is the cursor the last read gave'));
      return readBatch(id, cursor, caller, stepsFor('fetch_many', args, caller));
    }
    if (!Array.isArray(args.urls) || !args.urls.length) refuse(`pass urls (1 to ${MAX_URLS}), or batch_id to read a batch`);
    if (args.urls.length > MAX_URLS) refuse(`up to ${MAX_URLS} URLs per call; split the list`);
    const format = optional(args, 'format', oneOf(Object.keys(FORMATS).filter(name => name !== 'screenshot'))) ?? 'markdown';
    need(caller, API_SCOPES.write);
    const urls = args.urls.map(urlOf);
    const defaults = compact({formats: [FORMATS[format]], render: optional(args, 'render', oneOf(RENDER)) ?? 'auto',
      country: optional(args, 'country', country), max_credits: optional(args, 'max_credits', integer(1, 100_000)), tags: [...TAGS]});
    const key = idempotencyKey(owner(caller), 'fetch_many', {urls, defaults}, {fresh: optional(args, 'fresh', bool) === true});
    const {batch} = await batches.submit(caller.project, {items: urls, defaults, idempotency_key: key}, {keyId: caller.keyId});
    return {result: compact({batch_id: batch.id, status: batch.status, counts: batch.items, max_credits_per_page: defaults.max_credits,
      next_step: stepsFor('fetch_many', args, caller).readBatch(batch.id, null, 15),
      next: `FetchX fetches the pages at each site's own pace. Call fetch_many with batch_id '${batch.id}' to read the pages that have finished; each answer has a cursor for the next read.`})};
  }

  async function account(raw, caller) {
    known(raw, []);
    // No internal ids (workspace, project, key): what the user needs is the balance, the limits and the prices.
    const out = {connection: compact({name: caller.keyName, scopes: caller.scopes}),
      limits: await front.keyLimits(caller.keyId), concurrency: await front.concurrency(caller.project)};
    if (caller.scopes.includes(API_SCOPES.usage)) {
      const balance = await front.balance(caller.project);
      out.balance = compact({credits: balance.credits, reserved: balance.reserved, trial: balance.trial, purchased: balance.purchased,
        payment_hold: balance.payment_hold, usd_per_credit: balance.usd_per_credit});
    } else {
      out.balance = null;
      out.balance_note = 'This key cannot read the balance (it lacks the usage:read scope).';
    }
    const prices = ledger.publicPrices();
    out.prices = {unit: prices.unit, per_page: Object.fromEntries(Object.entries(prices.steps).map(([step, value]) => [step, value.credits])),
      captcha: prices.captcha?.credits, extract_per_unit: prices.extract?.credits, extract_unit_tokens: prices.extract?.unit_tokens};
    out.next_step = stepsFor('account', {}, caller).done();
    out.next = 'Prices are credits per page that succeeds: failed pages and wrong pages FetchX recognises, such as a regional page, are free. A workspace\'s projects share its balance. '
      + 'Before collecting more than a few pages, call estimate for what the job would cost and whether it fits.';
    return {result: out};
  }

  // What a job would cost, whether it fits the balance and this connection's
  // limits, and the way to collect it. Nothing is fetched or charged.
  async function estimate(raw, caller) {
    const args = known(raw, ['url', 'urls', 'pages', 'extract', 'render', 'country', 'max_credits']);
    if (args.url !== undefined && args.urls !== undefined) refuse('pass url or urls, not both');
    let samples;
    if (args.urls !== undefined) {
      if (!Array.isArray(args.urls) || !args.urls.length || args.urls.length > MAX_SAMPLES) refuse(`urls is a list of 1 to ${MAX_SAMPLES} pages like the ones the job reads`);
      samples = args.urls.map(urlOf);
    } else if (args.url !== undefined) {
      samples = [urlOf(args.url)];
    } else {
      refuse('pass url (a page like the ones the job reads), or urls (a few of them)');
    }
    const pages = optional(args, 'pages', integer(1, MAX_PAGES)) ?? samples.length;
    const extract = optional(args, 'extract', bool) === true;
    const request = compact({formats: [extract ? 'metadata' : 'markdown'], render: optional(args, 'render', oneOf(RENDER)) ?? 'auto',
      country: optional(args, 'country', country), max_credits: optional(args, 'max_credits', integer(1, 100_000)),
      extract: extract ? {schema: ESTIMATE_SCHEMA} : undefined});
    need(caller, API_SCOPES.write);
    const steps = stepsFor('estimate', args, caller);
    const report = await estimator.estimate(caller.project, samples.length === 1 ? {...request, url: samples[0]} : {items: samples, defaults: request});
    const priced = report.items.filter(item => !item.error);
    const refused = report.items.filter(item => item.error).map(item => compact({url: item.url, code: item.error.code, reason: item.error.details?.reason}));
    if (!priced.length) {
      return {result: {pages, refused, next_step: refused.some(item => item.code === 'url_not_allowed') ? steps.refusal({code: 'url_not_allowed'}) : steps.fixArguments(),
        next: 'FetchX would refuse these pages: refused says why. Fix the URLs or arguments and call estimate again.'}};
    }
    // No step is open to the pages: the balance or max_credits rules out even the cheapest one, or every route to
    // the site is resting. Their figures are all 0, so say what stands in the way instead of a cost.
    const unrouted = priced.filter(item => !item.step);
    if (unrouted.length === priced.length) {
      const codes = new Set(unrouted.flatMap(item => item.notes.map(note => note.code)));
      const table = ledger.publicPrices();
      const planned = [...new Set(unrouted.flatMap(item => item.planned ?? []))].filter(name => table.steps[name]);
      const cheapest = planned.length ? Math.min(...planned.map(name => table.steps[name].credits)) + (extract ? table.extract?.credits ?? 0 : 0) : null;
      const messages = [...new Set(unrouted.flatMap(item => item.notes.map(note => note.message)))].slice(0, 5);
      let blocked;
      if (codes.has('max_credits_too_low') && cheapest !== null) blocked = steps.refusal({code: 'max_credits_too_low', details: {min_credits: cheapest}});
      else if (codes.has('insufficient_credits') && cheapest !== null) {
        blocked = steps.addCredits({available: report.balance.credits ?? 0, needed: cheapest * pages});
      } else {
        const cooling = unrouted.flatMap(item => item.notes).find(note => note.code === 'cooling_down');
        const wait = Number(/Retry after (\d+) s/.exec(cooling?.message ?? '')?.[1]) || 60;
        blocked = step('retry_later', 'agent', {retry_after_seconds: wait, resume: same('estimate')});
      }
      return {result: compact({pages, sampled: priced.length, fits: false, credits: null, notes: messages.length ? messages : null,
        refused: refused.length ? refused : null, summary: blocked.tell_user ?? 'FetchX has no way open to these pages right now.', next_step: blocked,
        next: 'No way to read these pages is open at these settings: follow next_step before fetching.'})};
    }
    // Samples with no open step add 0 to the totals: the job is priced from the others.
    const routed = priced.filter(item => item.step);
    const per = key => report.credits[key] / routed.length;
    const perPage = {typical: Math.round(per('typical') * 10) / 10, high: Math.round(per('high') * 10) / 10};
    const job = {typical: Math.ceil(per('typical') * pages), high: Math.ceil(per('high') * pages), expected: Math.ceil(per('expected') * pages)};
    const counts = new Map();
    for (const item of routed) counts.set(item.step, (counts.get(item.step) ?? 0) + 1);
    const route = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const secondsPerPage = {typical: Math.round(routed.reduce((sum, item) => sum + item.seconds.typical, 0) / routed.length * 10) / 10,
      high: Math.max(...routed.map(item => item.seconds.high))};

    // What the job is measured against: the workspace's balance, and this connection's day and month limits.
    const limits = await front.keyLimits(caller.keyId);
    const room = {balance: report.balance.credits};
    for (const name of ['credits_per_day', 'credits_per_month']) {
      const limit = limits[name];
      room[name] = limit ? {limit: limit.limit, used: limit.used, left: limit.remaining, resets_at: limit.resets_at} : null;
    }
    const left = name => (name === 'balance' ? room.balance : room[name]?.left);
    const checked = ['balance', 'credits_per_day', 'credits_per_month'].filter(name => left(name) !== null && left(name) !== undefined);
    const shortOf = checked.filter(name => left(name) < job.typical);
    const tight = checked.filter(name => left(name) >= job.typical && left(name) < job.high);

    const words = route ? ROUTE_WORDS[route] ?? route : 'the way FetchX picks';
    let path;
    let why;
    if (pages <= READ_NOW_PAGES) {
      path = 'read_now';
      why = `${pages} page${pages === 1 ? '' : 's'}: read ${pages === 1 ? 'it' : 'them'} now with fetch_page, extract_data or fetch_many.`;
    } else if (route === 'http') {
      path = 'crawler_local';
      why = 'These pages come over plain HTTP, so a crawler on the user\'s own computer can likely read them for free. Where you can\'t run commands there, '
        + 'read them through FetchX (crawler_fetchx).';
    } else {
      path = 'crawler_fetchx';
      why = `These pages need ${words}: read them through FetchX, with fetch_many (up to ${MAX_URLS} pages a call) or a crawler on the FetchX API, at about `
        + `${perPage.typical} credits a page.`;
    }
    const cost = `About ${job.typical.toLocaleString('en-US')} credits${job.high > job.typical ? ` (up to ${job.high.toLocaleString('en-US')})` : ''} for `
      + `${pages.toLocaleString('en-US')} page${pages === 1 ? '' : 's'}, about ${perPage.typical} a page with ${words}`;
    const notes = [];
    const seen = new Set();
    for (const note of [...report.notes, ...priced.flatMap(item => item.notes)]) {
      const pass = ESTIMATE_NOTES.has(note.code) || (note.code === 'likely_needs_more_credits' && request.max_credits !== undefined);
      if (pass && !seen.has(note.code) && notes.length < 5) {
        seen.add(note.code);
        notes.push(note.message);
      }
    }
    if (routed.length < priced.length) {
      notes.unshift(`${priced.length - routed.length} of the ${priced.length} sample pages have no way open at these settings, so the cost comes from the others.`);
    }

    let nextStep;
    let summary;
    if (shortOf.includes('balance')) {
      nextStep = steps.addCredits({available: room.balance, needed: job.typical, high: job.high, local: path === 'crawler_local'});
      summary = `${cost}; the workspace balance (${room.balance.toLocaleString('en-US')} credits) does not cover it.`;
    } else if (shortOf.length) {
      const name = shortOf[0];
      nextStep = steps.raiseLimit({limit: name, credits: room[name].limit, used: room[name].used, needed: job.typical, high: job.high,
        resets_at: room[name].resets_at, local: path === 'crawler_local'});
      summary = `${cost}; this connection's ${name === 'credits_per_month' ? 'monthly' : 'daily'} limit has ${room[name].left.toLocaleString('en-US')} credits left.`;
    } else {
      summary = `${cost}; it fits${tight.length ? `, though the high estimate is above what ${tight.includes('balance') ? 'the balance' : 'this connection\'s limit'} has left` : ''}.`;
      nextStep = steps.goAhead(summary);
    }
    const out = compact({pages, sampled: routed.length, route: route ? {step: route, words} : null, credits_per_page: perPage, credits: job,
      seconds_per_page: secondsPerPage, fits: !shortOf.length, short_of: shortOf.length ? shortOf : null, room,
      suggested_path: path, why, notes: notes.length ? notes : null, refused: refused.length ? refused : null, summary, next_step: nextStep,
      next: shortOf.length ? 'The job does not fit: follow next_step before fetching.'
        : `Show the user summary, then follow suggested_path. Failed pages are free, and only pages that succeed are charged.`});
    return {result: out};
  }

  return {fetch_page: fetchPage, extract_data: extractData, fetch_many: fetchMany, account, estimate};
}

// What a FetchX refusal tells the model to do next.
const ADVICE = {
  insufficient_credits: 'The FetchX workspace has too few credits for this; nothing was charged. Tell the user next_step.tell_user, ask next_step.ask_user with its url, and wait for their answer.',
  key_limit_reached: 'This connection reached its credit limit for the day or month (it resets at error.details.resets_at); nothing was charged. Tell the user next_step.tell_user, ask next_step.ask_user with its url, and wait for their answer.',
  api_key_expired: 'This connection has expired. The user can connect FetchX again.',
  api_key_scope_forbidden: 'This key is not allowed to do that (error.details.needed_scope). The user can make a key with that scope in the FetchX console.',
  too_many_requests: 'Too many requests are running for this project. Wait error.retry_after_seconds and try again; nothing was charged.',
  payment_hold: 'Spending is paused while a payment issue is resolved. The user can check billing in the FetchX console.',
  max_credits_too_low: 'max_credits is below the cheapest way FetchX could fetch this page (error.details.min_credits). Raise it or leave it out.',
  not_found: 'Nothing with that id in this project: pass an id an earlier answer gave.',
  url_not_allowed: 'FetchX fetches only public http(s) sites: error.details.reason says what is wrong with this URL. Reserved names such as .example, .test or localhost never resolve on the internet; a real name that does not exist comes back failed with unreachable instead.',
  maintenance: 'FetchX is paused for maintenance; nothing was charged. Try again after error.retry_after_seconds.',
  unavailable: 'FetchX cannot take work right now; nothing was charged. Try again in a minute.',
  idempotency_conflict: 'Call again with fresh: true.',
};

// A refusal (FetchX's own error, or the tool's check of its arguments) as the
// fields of an isError result; `steps` (nextSteps of the call) adds next_step.
export function toolError(error, steps = null) {
  if (error instanceof ToolInputError) {
    return compact({error: {code: 'invalid_arguments', message: error.message}, next_step: steps?.fixArguments(), next: 'Fix the arguments and call again.'});
  }
  const {body} = apiError(error);
  const known = error instanceof GatewayError;
  return compact({error: body.error, next_step: steps?.refusal(body.error),
    next: known ? ADVICE[body.error.code] ?? 'Nothing was charged.' : 'FetchX had an internal problem; nothing was charged. Try again in a minute.'});
}

const NOT_GUESSED = 'Values the page does not show come back null, never guessed.';
const urlProperty = {type: 'string', description: 'The page\'s full URL, http or https.'};
const renderProperty = {type: 'string', enum: [...RENDER], default: 'auto', description: 'auto: plain HTTP first, a browser only when needed; always: a browser; never: HTTP only.'};
const countryProperty = {type: 'string', pattern: '^[A-Za-z]{2}$', description: 'Two-letter country for the exit IP, e.g. US or AE. Left out: the country that worked for the site before.'};
const capProperty = {type: 'integer', minimum: 1, maximum: 100000, description: 'The most this may cost, in credits. Ways to fetch that would cost more are skipped.'};
const freshProperty = {type: 'boolean', default: false, description: 'A new copy, not the result of the same call made in the last 10 minutes.'};
const errorSchema = {type: 'object', properties: {code: {type: 'string'}, message: {type: 'string'}}, additionalProperties: true};
export const NEXT_STEP_SCHEMA = Object.freeze({type: 'object', description: 'What comes next. owner agent: do it now (resume is the call). owner user: '
  + 'tell the user tell_user, ask ask_user with url, and wait for their answer before calling FetchX again for this job.',
properties: {action: {type: 'string', enum: [...NEXT_ACTIONS]}, owner: {type: 'string', enum: ['agent', 'user']}, tell_user: {type: 'string'},
  ask_user: {type: 'string'}, url: {type: 'string'}, resume: {type: 'object', description: '{tool, arguments}: call with exactly these. '
    + '{tool, same_arguments: true, change}: the same call with change applied (null removes an argument).'},
  retry_after_seconds: {type: 'integer'}, resets_at: {type: 'string'}}, required: ['action', 'owner'], additionalProperties: true});
const answerSchema = properties => ({type: 'object', properties: {...properties, error: errorSchema, next_step: NEXT_STEP_SCHEMA,
  next: {type: 'string', description: 'What to do next, in words.'}}, additionalProperties: true});
const pageFields = {fetch_id: {type: 'string'}, status: {type: 'string'}, url: {type: 'string'}, final_url: {type: 'string'},
  page_status: {type: ['string', 'null']}, source_status: {type: 'integer'},
  credits: {type: 'integer', description: 'Credits this call charged: 0 when it read a stored copy or repeated an earlier call.'},
  stored_copy: {type: 'boolean'}, reused: {type: 'boolean', description: 'The same call was made in the last 10 minutes: this is its result, not charged again.'}};

// ChatGPT reads a tool's auth needs from _meta.securitySchemes: these tools
// need the user's FetchX sign-in (OAuth) and its scopes.
const SIGNED_IN = Object.freeze({securitySchemes: [{type: 'oauth2', scopes: Object.values(API_SCOPES)}]});

// What tools/list shows (the same for every caller).
export const TOOL_LIST = Object.freeze([
  {
    name: 'fetch_page',
    title: 'Read a web page',
    description: 'Read one web page through FetchX, as markdown (default), text, html, links or a screenshot. FetchX starts with plain HTTP and moves to a real browser '
      + 'and residential networks only when the page needs them (JavaScript pages, sites that need FetchX to get the data). '
      + 'A long page comes back in parts: read on with fetch_id and offset, free. A page still loading comes back pending: call again with its fetch_id, free. '
      + 'Cost: the way FetchX needed, from 1 credit (plain HTTP) to 25 (browser on a residential IP) plus residential traffic and captchas; failed pages are free. '
      + 'Call account for prices and the balance.',
    inputSchema: {type: 'object', additionalProperties: false, properties: {
      url: urlProperty,
      format: {type: 'string', enum: Object.keys(FORMATS), default: 'markdown', description: 'markdown, text, html, links, or screenshot (a JPEG; uses a browser).'},
      render: renderProperty, country: countryProperty,
      expect: {type: 'object', additionalProperties: false, minProperties: 1, description: 'What the right page shows. A page without it is not charged.',
        properties: {selector: {type: 'string', description: 'A CSS selector that must match.'}, text: {type: 'string', description: 'Text the page must contain.'},
          min_markdown_length: {type: 'integer', minimum: 1, description: 'The least markdown the page must have.'}}},
      max_credits: capProperty, fresh: freshProperty,
      fetch_id: {type: 'string', description: 'Read an earlier result (free): one still pending, or more of a long page with offset.'},
      offset: {type: 'integer', minimum: 0, default: 0, description: 'Where to start reading, in characters (with fetch_id).'},
      max_chars: {type: 'integer', minimum: 1000, maximum: 100000, default: DEFAULT_CHARS, description: 'The most characters one answer carries.'},
    }},
    outputSchema: answerSchema({...pageFields, format: {type: 'string'}, offset: {type: 'integer'}, total_chars: {type: 'integer'},
      content: {type: 'string'}, more: {type: 'boolean'}, screenshot_bytes: {type: 'integer'}}),
    annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true},
    _meta: SIGNED_IN,
  },
  {
    name: 'extract_data',
    title: 'Read a page into JSON',
    description: `Read a page into JSON in your own shape: pass field names (or {name: what it is}), or a JSON schema. many: true reads every record on a list page. ${NOT_GUESSED} `
      + 'Cost: the way FetchX needed (1 to 25 credits plus traffic) and 10 credits per started 25,000 tokens of page text read (most pages are one unit); failed pages are free.',
    inputSchema: {type: 'object', additionalProperties: false, properties: {
      url: urlProperty,
      fields: {description: 'Field names, or {name: what it is}. Up to 30.', oneOf: [
        {type: 'array', items: {type: 'string'}, maxItems: MAX_FIELDS},
        {type: 'object', additionalProperties: {type: 'string'}}]},
      schema: {type: 'object', description: 'A JSON schema instead of fields: a root object asks for one record, a root array of objects for every record. Field descriptions say what each field is.'},
      many: {type: 'boolean', default: false, description: 'With fields: every record on the page (a list page), not one.'},
      required: {type: 'array', items: {type: 'string'}, description: 'With fields: fields the page must show, or it is not charged.'},
      render: renderProperty, country: countryProperty, max_credits: capProperty, fresh: freshProperty,
      fetch_id: {type: 'string', description: 'Read the result of an earlier call that was still pending (free).'},
    }},
    outputSchema: answerSchema({...pageFields, data: {description: 'The record, or the list of records.'}, not_on_page: {type: 'array', items: {type: 'string'}},
      extract_credits: {type: 'integer'}, report: {type: 'object'}}),
    annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true},
    // Hosts with MCP Apps show the records in FetchX Studio's card (src/mcp/app.mjs).
    _meta: {...SIGNED_IN, ui: {resourceUri: RECORDS_URI}},
  },
  {
    name: 'fetch_many',
    title: 'Fetch many pages',
    description: `Fetch up to ${MAX_URLS} pages as one FetchX batch, paced per site by FetchX. Returns a batch_id at once; call again with batch_id (and the cursor each answer gives) to read the pages that have finished. `
      + 'Cost: per page, as fetch_page; failed pages are free.',
    inputSchema: {type: 'object', additionalProperties: false, properties: {
      urls: {type: 'array', items: {type: 'string'}, minItems: 1, maxItems: MAX_URLS, description: `Up to ${MAX_URLS} full URLs.`},
      format: {type: 'string', enum: Object.keys(FORMATS).filter(name => name !== 'screenshot'), default: 'markdown'},
      render: renderProperty, country: countryProperty, max_credits: {...capProperty, description: 'The most each page may cost, in credits.'}, fresh: freshProperty,
      batch_id: {type: 'string', description: 'Read the pages of a batch this tool started (free).'},
      cursor: {type: 'string', description: 'The cursor the last read gave.'},
    }},
    outputSchema: answerSchema({batch_id: {type: 'string'}, status: {type: 'string'}, counts: {type: 'object'}, credits: {type: 'integer'},
      items: {type: 'array', items: {type: 'object'}}, cursor: {type: ['string', 'null']}, max_credits_per_page: {type: 'integer'}}),
    // Read-only like fetch_page and extract_data: it reads pages and changes nothing on the sites (it spends credits, as they do).
    annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true},
    _meta: SIGNED_IN,
  },
  {
    name: 'account',
    title: 'FetchX balance, limits and prices',
    description: 'The FetchX workspace behind this connection: credits left, this connection\'s own credit limits and what is left of them, and FetchX\'s prices. Free.',
    inputSchema: {type: 'object', additionalProperties: false},
    outputSchema: answerSchema({connection: {type: 'object'}, limits: {type: 'object'},
      concurrency: {type: 'object'}, balance: {type: ['object', 'null']}, prices: {type: 'object'}}),
    annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false},
    _meta: SIGNED_IN,
  },
  {
    name: 'estimate',
    title: 'Estimate a job before fetching',
    description: 'What reading some pages would cost and take before anything is fetched, from what pages on the same site took recently: credits per page and '
      + 'for the whole job, whether it fits the workspace balance and this connection\'s daily and monthly credit limits, and the suggested way to collect it '
      + `(read now, or a crawler). Pass one page like the ones the job reads (or up to ${MAX_SAMPLES}) and how many pages the job has. Free: nothing is fetched or charged.`,
    inputSchema: {type: 'object', additionalProperties: false, properties: {
      url: {...urlProperty, description: 'A page like the ones the job reads.'},
      urls: {type: 'array', items: {type: 'string'}, minItems: 1, maxItems: MAX_SAMPLES, description: `Up to ${MAX_SAMPLES} pages like the ones the job reads, instead of url.`},
      pages: {type: 'integer', minimum: 1, maximum: MAX_PAGES, description: 'How many pages the whole job reads. Default: the pages passed.'},
      extract: {type: 'boolean', default: false, description: 'true: the job reads pages into JSON (extract_data), which adds its own cost.'},
      render: renderProperty, country: countryProperty, max_credits: {...capProperty, description: 'The most each page may cost, in credits, if the job caps it.'},
    }},
    outputSchema: answerSchema({pages: {type: 'integer'}, route: {type: 'object'}, credits_per_page: {type: 'object'},
      credits: {type: 'object', description: 'For the whole job: typical, high and expected (failed pages are free).'},
      fits: {type: 'boolean'}, short_of: {type: 'array', items: {type: 'string'}}, room: {type: 'object'},
      suggested_path: {type: 'string', enum: ['read_now', 'crawler_local', 'crawler_fetchx']}, why: {type: 'string'}, summary: {type: 'string'}}),
    annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false},
    _meta: SIGNED_IN,
  },
]);

// The same tools as /mcp/read lists them (src/mcp/server.mjs): fetch_page
// says what it does for the user and leaves the ways FetchX gets a page, and
// their prices, to account.
const READ_DESCRIPTIONS = Object.freeze({
  fetch_page: 'Read one web page through FetchX, as markdown (default), text, html, links or a screenshot. FetchX uses plain HTTP when that is enough '
    + 'and a real browser when the page needs one, such as a JavaScript page. '
    + 'A long page comes back in parts: read on with fetch_id and offset, free. A page still loading comes back pending: call again with its fetch_id, free. '
    + 'Cost: 1 credit for plain HTTP, more when the page needs a browser; failed pages are free. Call account for the price list and the balance.',
});
export const READ_TOOL_LIST = Object.freeze(TOOL_LIST.map(tool => (Object.hasOwn(READ_DESCRIPTIONS, tool.name)
  ? Object.freeze({...tool, description: READ_DESCRIPTIONS[tool.name]}) : tool)));

// The tools that act for the user's FetchX workspace: without a sign-in, a call
// asks for one (src/mcp/server.mjs).
export const SIGNED_IN_TOOLS = Object.freeze(new Set(TOOL_LIST.map(tool => tool.name)));
