// next_step in FetchX's MCP answers (src/mcp/next-step.mjs), the estimate
// tool, and the wording per listing: OpenAI's clients never get buy wording or
// a link to a page that starts a purchase; Claude's listing passes the
// plugin's banned-word check.
import test from 'node:test';
import assert from 'node:assert/strict';
import {databaseUrl, html, openStore, platformFor, setCredits, testConfig, TOKEN, PROJECT} from './helpers.mjs';
import {consoleLinks, NEXT_ACTIONS, nextSteps, PROFILES, roundLimit} from '../src/mcp/next-step.mjs';
import {createTools, toolError, TOOL_LIST} from '../src/mcp/tools.mjs';
import {GatewayError} from '../src/policy.mjs';
import {CLAUDE_BANNED} from '../scripts/plugin-package.mjs';
import {STEERING} from '../src/mcp/server.mjs';

const RESOURCE = 'https://mcp.fetchx.test/mcp';
const MODERN = '2026-07-28';
const KEY = '11111111-2222-4333-8444-555555555555';
const PRICES = {http: 1, http_residential: 5, browser: 10, browser_residential: 25};
// OpenAI's plugin guidelines (5.1): no selling credits, no promoting upgrades, no checkout links.
const OPENAI_BANNED = /\b(buy|buying|purchase|purchases|upgrade|upgrades|upgrading|pricing|plan|plans|pack|packs|checkout|top[ -]?up|subscribe|subscription|price|prices)\b/i;
const OPENAI_BANNED_URL = /\/app\/billing\?|need=|plan=|#buy/;
// Words /mcp/read (Claude's listing) keeps out of what it says.
const READ_BANNED = /captcha|residential|proxy|proxies|stealth|unblock|bypass|block|wall|bot.?check|anti.?bot|fingerprint|need(s)? FetchX|studio_start|site_blocked/i;

const REFUSALS = [
  {code: 'key_limit_reached', details: {limit: 'credits_per_day', credits: 100, used: 96, remaining: 4, needed: 10, resets_at: '2026-12-13T00:00:00.000Z'}},
  {code: 'key_limit_reached', details: {limit: 'credits_per_month', credits: 2000, used: 1995, remaining: 5, needed: 25, resets_at: '2027-01-01T00:00:00.000Z'}},
  {code: 'insufficient_credits', details: {available: 4, needed: 10}},
  {code: 'payment_hold'}, {code: 'max_credits_too_low', details: {min_credits: 10}}, {code: 'too_many_requests', retry_after_seconds: 5},
  {code: 'maintenance', retry_after_seconds: 120}, {code: 'unavailable'}, {code: 'extract_unavailable'}, {code: 'internal_error'},
  {code: 'api_key_expired'}, {code: 'api_key_scope_forbidden', details: {needed_scope: 'usage:read'}}, {code: 'url_not_allowed'},
  {code: 'idempotency_conflict'}, {code: 'sign_in_required'}, {code: 'not_found'}, {code: 'invalid_request'},
];
const FAILURES = [
  {status: 'failed', page_status: 'login_required', url: 'https://www.shop.example.com/account', error: {code: 'login_required', next: {action: 'provide_credentials', retry_with_new_key: false}}},
  {status: 'failed', page_status: 'login_required', url: 'https://shop.example.com/a', error: {code: 'login_failed', next: {action: 'update_login', retry_with_new_key: false}}},
  {status: 'failed', page_status: 'challenge', url: 'https://shop.example.com/a', error: {code: 'blocked', retry_after_seconds: 900, next: {action: 'retry_later', retry_with_new_key: true}}},
  {status: 'failed', page_status: 'empty', url: 'https://shop.example.com/a', error: {code: 'content_missing', next: {action: 'check_expect', retry_with_new_key: true}}},
  {status: 'failed', page_status: 'error', url: 'https://shop.example.com/a', error: {code: 'unreachable', next: {action: 'check_url', retry_with_new_key: true}}},
  {status: 'failed', page_status: 'error', url: 'https://shop.example.com/a', error: {code: 'too_large', next: {action: 'render_never', retry_with_new_key: false}}},
  {status: 'failed', page_status: 'error', url: 'https://shop.example.com/a', error: {code: 'uncertain', next: {action: 'recover', retry_with_new_key: false}}},
  {status: 'failed', page_status: 'login_required', url: 'https://shop.example.com/a', error: {code: 'login_required', message: 'The site\'s sign-in asks for the login on sso.example.org, which the saved login does not cover, so the password was not sent.', next: {action: 'update_login', retry_with_new_key: false}}},
];
const caller = {project: PROJECT, keyId: KEY, scopes: ['fetch:write', 'fetch:read', 'usage:read']};
const stepsOf = (profile, more = {}) => nextSteps({profile, origin: 'https://fetchx.ai', caller, tool: 'fetch_page', args: {url: 'https://shop.example.com/a'},
  prices: PRICES, ...more});
const words = next => [next.tell_user, next.ask_user].filter(Boolean).join(' ');

test('every refusal and failure maps to a next_step with a known action and owner, on every profile', () => {
  for (const profile of PROFILES) {
    const steps = stepsOf(profile);
    for (const refusal of REFUSALS) {
      const next = steps.refusal(refusal);
      assert.ok(NEXT_ACTIONS.includes(next.action), `${profile} ${refusal.code}: ${next.action}`);
      assert.ok(['agent', 'user'].includes(next.owner), `${profile} ${refusal.code}`);
      if (next.owner === 'user') assert.ok(next.tell_user && next.ask_user, `${profile} ${refusal.code}: a user step says what and asks one question`);
      assert.doesNotMatch(words(next), READ_BANNED, `${profile} ${refusal.code}`);
      assert.doesNotMatch(words(next), CLAUDE_BANNED, `${profile} ${refusal.code}`);
    }
    for (const view of FAILURES) {
      const next = steps.failedPage(view);
      assert.ok(NEXT_ACTIONS.includes(next.action) && ['agent', 'user'].includes(next.owner), `${profile} ${view.error.code}`);
      assert.doesNotMatch(words(next), READ_BANNED, `${profile} ${view.error.code}`);
    }
  }
  // Every refusal code the tools explain has a step of its own (not the fallback).
  const steps = stepsOf('direct');
  for (const code of ['key_limit_reached', 'insufficient_credits', 'payment_hold', 'max_credits_too_low', 'too_many_requests', 'api_key_expired']) {
    assert.notEqual(steps.refusal({code}).action, 'fix_arguments', code);
  }
});

test('the OpenAI wording never sells: no buy, pack or upgrade words, and no link to a page that starts a purchase', () => {
  const steps = stepsOf('openai');
  const all = [...REFUSALS.map(refusal => steps.refusal(refusal)), ...FAILURES.map(view => steps.failedPage(view)),
    steps.addCredits({available: 45, needed: 1000, high: 1300}), steps.raiseLimit({limit: 'credits_per_day', credits: 100, used: 96, needed: 900, high: 1000}),
    steps.addCredits({available: 45, needed: 1000, high: 1300, local: true}), steps.raiseLimit({limit: 'credits_per_day', credits: 100, used: 96, needed: 900, local: true}),
    stepsOf('openai', {args: {url: 'https://shop.example.com/a', max_credits: 5}}).failedPage(FAILURES[2])];
  for (const next of all) {
    assert.doesNotMatch(words(next), OPENAI_BANNED, JSON.stringify(next));
    if (next.url) assert.doesNotMatch(next.url, OPENAI_BANNED_URL, JSON.stringify(next));
  }
  const credits = steps.refusal({code: 'insufficient_credits', details: {available: 4, needed: 10}});
  assert.equal(credits.url, 'https://fetchx.ai/app');
  assert.match(credits.tell_user, /has 4 credits left/);
  // Claude and direct MCP: the credits page with the smallest pack covering the shortfall picked.
  for (const profile of ['direct', 'claude']) {
    const next = stepsOf(profile).addCredits({available: 45, needed: 1000, high: 1300});
    assert.equal(next.url, 'https://fetchx.ai/app/billing?need=1255#buy');
    assert.match(next.tell_user, /has 45 credits left; this page needs about 1,000 \(up to 1,300\)/);
    assert.match(next.ask_user, /smallest pack/);
  }
});

test('a capped connection gets a raise link to its own limits dialog, prefilled, and the reset time', () => {
  const next = stepsOf('openai').refusal(REFUSALS[0]);
  assert.equal(next.action, 'raise_key_limit');
  assert.equal(next.owner, 'user');
  assert.equal(next.resets_at, '2026-12-13T00:00:00.000Z');
  // One page asked: double the limit, so the next pages fit too.
  assert.equal(next.url, `https://fetchx.ai/app/keys?project=${PROJECT}&key=${KEY}&limit_day=200#limits`);
  assert.match(next.tell_user, /may spend 100 credits a day and has used 96; this page needs about 10 more\. The limit resets at 2026-12-13 00:00 UTC/);
  assert.match(next.ask_user, /daily limit to 200 credits/);
  assert.deepEqual(next.resume, {tool: 'fetch_page', same_arguments: true});
  // A whole job (estimate, a paused batch): what it may take on top of what is used.
  const job = stepsOf('claude').raiseLimit({limit: 'credits_per_month', credits: 2000, used: 1995, needed: 900, high: 1096});
  assert.match(job.url, /limit_month=3100#limits$/);
  assert.match(job.ask_user, /, or wait for the reset\?$/);
  // A job bigger than a whole day's limit: the reset alone can't cover it, so the other way is to spread it over days.
  // The suggestion is what it likely takes with room for half again, not its high estimate (12,000 typical, 61,000 high).
  const big = stepsOf('direct', {tool: 'estimate'}).raiseLimit({limit: 'credits_per_day', credits: 1000, used: 96, needed: 12_000, high: 61_000});
  assert.match(big.url, /limit_day=19000#limits$/);
  assert.match(big.tell_user, /this job needs about 12,000 \(up to 61,000\) more, more than a whole day's limit\./);
  assert.equal(big.ask_user, 'Raise this connection\'s daily limit to 19,000 credits on the FetchX page linked, or spread this job over about 12 days at the current limit?');
  // One page costlier than the whole limit: only a raise helps.
  const page = stepsOf('direct').refusal({code: 'key_limit_reached', details: {limit: 'credits_per_day', credits: 10, used: 0, needed: 25}});
  assert.equal(page.ask_user, 'Raise this connection\'s daily limit to 30 credits on the FetchX page linked?');
  // Plain-HTTP pages: a crawler on the user's computer is the other way, on every listing's words.
  const local = stepsOf('claude', {tool: 'estimate'}).raiseLimit({limit: 'credits_per_day', credits: 1000, used: 0, needed: 900, high: 1000, local: true});
  assert.match(local.tell_user, /crawler on your computer can likely read them without FetchX credits\.$/);
  assert.match(local.ask_user, /, or wait for the reset, or build a crawler that runs on your computer instead\?$/);
  assert.doesNotMatch(words(local), READ_BANNED);
  assert.doesNotMatch(words(local), CLAUDE_BANNED);
  assert.equal(roundLimit(1096), 1100);
  assert.equal(roundLimit(37), 40);
  assert.equal(roundLimit(12_345), 13_000);
  // Ids only when they are real console ids: no project or key from other sources.
  assert.equal(consoleLinks('https://fetchx.ai/', {project: 'static', keyId: null}).keys('credits_per_day', 50), 'https://fetchx.ai/app/keys?limit_day=50#limits');
});

test('a failed page says what the agent changes, or what to ask the user', () => {
  const steps = stepsOf('claude');
  const [login, badLogin, blocked, missing, unreachable, large, uncertain, otherHost] = FAILURES.map(view => steps.failedPage(view));
  assert.deepEqual([login.action, login.owner, login.url], ['save_login', 'user', 'https://fetchx.ai/docs/logins']);
  assert.match(login.ask_user, /shop\.example\.com.*never in this chat/);
  assert.deepEqual([badLogin.action, badLogin.owner], ['update_login', 'user']);
  // A sign-in on a host the login does not cover: the user says whether it is the site's own, never the agent.
  assert.deepEqual([otherHost.action, otherHost.owner, otherHost.url], ['update_login', 'user', 'https://fetchx.ai/docs/logins']);
  assert.match(otherHost.tell_user, /asks for the login on sso\.example\.org, which the saved login does not cover/);
  assert.match(otherHost.ask_user, /other_sites/);
  // A retry needs a new idempotency key: fresh.
  assert.deepEqual([blocked.action, blocked.retry_after_seconds, blocked.resume], ['retry_later', 900, {tool: 'fetch_page', same_arguments: true, change: {fresh: true}}]);
  assert.equal(missing.action, 'check_result');
  assert.equal(unreachable.action, 'check_url');
  assert.deepEqual(large.resume.change, {render: 'never', fresh: true});
  assert.equal(uncertain.action, 'report_failure');
  // render: never on a page that needs a browser: the agent calls again on auto, and says what it costs.
  const never = stepsOf('direct', {args: {url: 'https://shop.example.com/a', render: 'never'}}).failedPage(FAILURES[3]);
  assert.deepEqual([never.action, never.owner, never.resume.change], ['retry_with_changes', 'agent', {render: null, fresh: true}]);
  assert.match(never.tell_user, /from 10 credits instead of 1/);
  // A cap that ruled out the ways that would work: the user decides on spending more.
  const capped = stepsOf('direct', {args: {url: 'https://shop.example.com/a', max_credits: 5}}).failedPage(FAILURES[2]);
  assert.deepEqual([capped.action, capped.owner, capped.resume.change], ['approve_cost', 'user', {max_credits: null, fresh: true}]);
  // It says what the ways above the cap cost, so the user decides on a number.
  assert.match(capped.tell_user, /Ways above the cap cost at least: a browser \(10 credits a page\), a browser on a costlier network \(25 credits a page\)\.$/);
  assert.match(capped.ask_user, /^Let FetchX spend more on this page, from 10 credits\?/);
  assert.doesNotMatch(words(capped), READ_BANNED);
  // extract_data's pages also pay one unit of extraction, as admission counts them: a browser at 20 is above a cap of 15.
  const fields = {name: 'the product name'};
  const extracting = nextSteps({profile: 'direct', origin: 'https://fetchx.ai', caller, tool: 'extract_data',
    args: {url: 'https://shop.example.com/a', fields, max_credits: 15}, prices: {...PRICES, extract: 10}}).failedPage(FAILURES[2]);
  assert.match(extracting.tell_user, /at least: a browser \(20 credits a page\), a browser on a costlier network \(35 credits a page\)\.$/);
  assert.match(extracting.ask_user, /from 20 credits\?/);
  const low = stepsOf('direct', {args: {url: 'https://shop.example.com/a', max_credits: 5}}).refusal({code: 'max_credits_too_low', details: {min_credits: 10}});
  assert.match(low.tell_user, /^The credit cap of 5 is below/);
  assert.deepEqual(low.resume.change, {max_credits: 10});
});

test('a page read by fetch_id is polled with the call\'s options, and a retry sends its url again', () => {
  // Pending: the poll carries the call's own options, so a screenshot comes back as one.
  const shot = nextSteps({profile: 'direct', tool: 'fetch_page', caller, args: {url: 'https://shop.example.com/a', format: 'screenshot', fresh: true}}).pending('f1');
  assert.deepEqual([shot.action, shot.resume], ['check_back', {tool: 'fetch_page', arguments: {url: 'https://shop.example.com/a', format: 'screenshot', fetch_id: 'f1'}}]);
  const fields = {name: 'the product name'};
  const records = nextSteps({profile: 'direct', tool: 'extract_data', caller, args: {url: 'https://shop.example.com/a', fields}}).pending('f2');
  assert.deepEqual(records.resume.arguments, {url: 'https://shop.example.com/a', fields, fetch_id: 'f2'});
  // A poll that failed: the retry drops fetch_id and sends the url, or it would only read the same failure again.
  const polled = nextSteps({profile: 'direct', tool: 'fetch_page', caller, args: {fetch_id: 'f1', format: 'links', offset: 0}}).failedPage(FAILURES[2]);
  assert.deepEqual(polled.resume, {tool: 'fetch_page', same_arguments: true, change: {fresh: true, fetch_id: null, offset: null, url: 'https://shop.example.com/a'}});
  const carried = nextSteps({profile: 'direct', tool: 'extract_data', caller, args: {fetch_id: 'f2', url: 'https://shop.example.com/a', fields}}).failedPage(FAILURES[2]);
  assert.deepEqual(carried.resume.change, {fresh: true, fetch_id: null, url: 'https://shop.example.com/a'});
  // extract_data polled without its fields can't be sent again from here: no resume rather than a call without them.
  assert.equal(nextSteps({profile: 'direct', tool: 'extract_data', caller, args: {fetch_id: 'f2'}}).failedPage(FAILURES[2]).resume, undefined);
  assert.deepEqual(nextSteps({profile: 'direct', tool: 'fetch_page', caller, args: {fetch_id: 'f1'}}).expired('https://shop.example.com/a').resume.change,
    {fresh: true, fetch_id: null, offset: null, url: 'https://shop.example.com/a'});
});

test('a batch paused by a key limit names the limit that binds, even with credits left on it', async () => {
  const ledger = {publicPrices: () => ({unit: 'credit', steps: Object.fromEntries(Object.entries(PRICES).map(([step, credits]) => [step, {credits}]))})};
  const batch = {id: 'b1', status: 'paused', paused_reason: 'key_limit_reached', items: {total: 20, succeeded: 10, failed: 0, canceled: 0, refused: 0},
    credits: {charged: 100}};
  const batches = {get: async () => batch, items: async () => ({items: [], next_cursor: null})};
  const front = {keyLimits: async () => ({credits_per_day: {limit: 1000, used: 100, remaining: 900, resets_at: '2026-12-13T00:00:00.000Z'},
    credits_per_month: {limit: 105, used: 100, remaining: 5, resets_at: '2027-01-01T00:00:00.000Z'}})};
  const tools = createTools({front, batches, ledger, estimator: {}});
  const read = (await tools.fetch_many({batch_id: '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'}, {...caller, profile: 'direct'})).result;
  assert.equal(read.next_step.action, 'raise_key_limit');
  assert.match(read.next_step.url, /limit_month=200#limits$/);
  assert.match(read.next_step.tell_user, /105 credits a month/);
});

test('toolError adds next_step to a refusal when it has the call\'s steps', () => {
  const steps = stepsOf('direct');
  const refused = toolError(Object.assign(new GatewayError('key_limit_reached', 402), {details: REFUSALS[0].details}), steps);
  assert.equal(refused.next_step.action, 'raise_key_limit');
  assert.match(refused.next, /next_step\.tell_user/);
  assert.equal(toolError(new GatewayError('payment_hold', 402)).next_step, undefined, 'no steps, no next_step');
  for (const tool of TOOL_LIST) assert.ok(tool.outputSchema.properties.next_step, tool.name);
});

test('the reading tools are all read-only, so clients that refuse tools which change things still run them', () => {
  for (const name of ['fetch_page', 'extract_data', 'fetch_many', 'account', 'estimate']) {
    const tool = TOOL_LIST.find(entry => entry.name === name);
    assert.deepEqual([tool.annotations.readOnlyHint, tool.annotations.destructiveHint], [true, false], name);
  }
});

// The estimate tool on stubs: the balance, this key's limits and the estimator's report.
function estimateTools({report, limits = {credits_per_day: null, credits_per_month: null}}) {
  const ledger = {publicPrices: () => ({unit: 'credit', steps: Object.fromEntries(Object.entries(PRICES).map(([step, credits]) => [step, {credits}]))})};
  const front = {keyLimits: async () => limits};
  const estimator = {estimate: async (project, body) => report(body)};
  return createTools({front, batches: {}, ledger, estimator});
}
const item = (url, step, typical, high) => ({index: 0, url, host: new URL(url).hostname, step, credits: {expected: typical, typical, high, hold: 100},
  seconds: {typical: 2, high: 6}, notes: []});
const reportOf = (items, balance) => ({kind: items.length > 1 ? 'batch' : 'fetch', items, notes: [{code: 'balance_may_run_out', message: 'Top up.'}],
  credits: {expected: items.reduce((sum, x) => sum + x.credits.expected, 0), typical: items.reduce((sum, x) => sum + x.credits.typical, 0),
    high: items.reduce((sum, x) => sum + x.credits.high, 0)}, balance: {credits: balance}});

test('estimate: cost per page and for the job, fit against the balance and the key\'s limits, and the path to take', async () => {
  let sent;
  const browser = estimateTools({report: body => { sent = body; return reportOf([item('https://shop.example.com/p/1', 'browser', 10, 13)], 5000); }});
  const fits = (await browser.estimate({url: 'https://shop.example.com/p/1', pages: 100, extract: true}, {...caller, profile: 'direct'})).result;
  assert.equal(sent.url, 'https://shop.example.com/p/1');
  assert.deepEqual(sent.extract.schema.type, 'object');
  assert.deepEqual(fits.credits, {typical: 1000, high: 1300, expected: 1000});
  assert.deepEqual(fits.credits_per_page, {typical: 10, high: 13});
  assert.equal(fits.fits, true);
  assert.equal(fits.suggested_path, 'crawler_fetchx');
  assert.deepEqual(fits.route, {step: 'browser', words: 'a browser'});
  assert.match(fits.summary, /^About 1,000 credits \(up to 1,300\) for 100 pages, about 10 a page with a browser; it fits\.$/);
  assert.deepEqual([fits.next_step.action, fits.next_step.owner], ['go_ahead', 'agent']);
  assert.equal(fits.notes, undefined, 'balance notes are its own fits, not the API\'s top-up words');

  // Over the balance: the user is asked first; Claude gets the credits link with the shortfall.
  const poor = estimateTools({report: () => reportOf([item('https://shop.example.com/p/1', 'browser', 10, 13)], 45)});
  const short = (await poor.estimate({url: 'https://shop.example.com/p/1', pages: 100}, {...caller, profile: 'claude'})).result;
  assert.equal(short.fits, false);
  assert.deepEqual(short.short_of, ['balance']);
  assert.deepEqual([short.next_step.action, short.next_step.url], ['add_credits', 'https://fetchx.ai/app/billing?need=1255#buy']);
  assert.match(short.next_step.tell_user, /this job needs about 1,000 \(up to 1,300\)/);
  const openai = (await poor.estimate({url: 'https://shop.example.com/p/1', pages: 100}, {...caller, profile: 'openai'})).result;
  assert.equal(openai.next_step.url, 'https://fetchx.ai/app');
  assert.doesNotMatch(JSON.stringify(openai), OPENAI_BANNED);

  // Over this connection's daily limit: raise it to what the job takes.
  const capped = estimateTools({report: () => reportOf([item('https://shop.example.com/p/1', 'browser', 10, 13)], 5000),
    limits: {credits_per_day: {limit: 100, used: 96, remaining: 4, resets_at: '2026-12-13T00:00:00.000Z'}, credits_per_month: null}});
  const day = (await capped.estimate({url: 'https://shop.example.com/p/1', pages: 100}, {...caller, profile: 'openai'})).result;
  assert.deepEqual(day.short_of, ['credits_per_day']);
  assert.equal(day.next_step.action, 'raise_key_limit');
  assert.match(day.next_step.url, /limit_day=1400#limits$/);
  assert.deepEqual(day.room.credits_per_day, {limit: 100, used: 96, left: 4, resets_at: '2026-12-13T00:00:00.000Z'});

  // A few pages: read them now. Many plain-HTTP pages: a crawler on the user's computer.
  const plain = estimateTools({report: body => reportOf((body.items ?? [body.url]).map(url => item(typeof url === 'string' ? url : url.url, 'http', 1, 1)), 5000)});
  assert.equal((await plain.estimate({urls: ['https://a.example.com/1', 'https://a.example.com/2']}, {...caller, profile: 'direct'})).result.suggested_path, 'read_now');
  const many = (await plain.estimate({url: 'https://a.example.com/1', pages: 5000}, {...caller, profile: 'claude'})).result;
  assert.equal(many.suggested_path, 'crawler_local');
  assert.doesNotMatch(JSON.stringify({why: many.why, summary: many.summary, next_step: many.next_step}), READ_BANNED);
  // Such a job over the connection's limit: the step offers the crawler on the user's computer too, as suggested_path does.
  const plainCapped = estimateTools({report: () => reportOf([item('https://a.example.com/1', 'http', 1, 1)], 5000),
    limits: {credits_per_day: {limit: 1000, used: 0, remaining: 1000, resets_at: '2026-12-13T00:00:00.000Z'}, credits_per_month: null}});
  const over = (await plainCapped.estimate({url: 'https://a.example.com/1', pages: 5000}, {...caller, profile: 'claude'})).result;
  assert.deepEqual([over.suggested_path, over.next_step.action], ['crawler_local', 'raise_key_limit']);
  assert.match(over.next_step.ask_user, /daily limit to 5,000 credits .*, or spread this job over about 5 days at the current limit, or build a crawler that runs on your computer instead\?$/);

  // No step open at these settings: the estimator's figures are 0, so the answer says what stands in the way, never that it fits.
  const none = (code, message, planned = ['http', 'browser']) => estimateTools({report: () => reportOf([{...item('https://shop.example.com/p/1', null, 0, 0),
    planned, notes: [{code, message}]}], 3)});
  const broke = (await none('insufficient_credits', 'The balance (3 credits) is below the cheapest step.').estimate({url: 'https://shop.example.com/p/1', pages: 50},
    {...caller, profile: 'claude'})).result;
  assert.equal(broke.fits, false);
  assert.equal(broke.credits, undefined);
  assert.deepEqual([broke.next_step.action, broke.next_step.owner, broke.next_step.url], ['add_credits', 'user', 'https://fetchx.ai/app/billing?need=47#buy']);
  assert.doesNotMatch(broke.summary, /fits/);
  const tight = (await none('max_credits_too_low', 'max_credits 1 is below the cheapest step.', ['browser']).estimate(
    {url: 'https://shop.example.com/p/1', pages: 50, max_credits: 1}, {...caller, profile: 'direct'})).result;
  assert.deepEqual([tight.next_step.action, tight.next_step.resume], ['approve_cost', {tool: 'estimate', same_arguments: true, change: {max_credits: 10}}]);
  const resting = (await none('cooling_down', 'Every route is resting. Retry after 240 s.').estimate({url: 'https://shop.example.com/p/1'}, {...caller, profile: 'direct'})).result;
  assert.deepEqual([resting.next_step.action, resting.next_step.retry_after_seconds], ['retry_later', 240]);
  // Some samples open, some not: the cost comes from the open ones.
  const mixed = estimateTools({report: () => reportOf([item('https://shop.example.com/p/1', 'browser', 10, 13),
    {...item('https://shop.example.com/p/2', null, 0, 0), index: 1, planned: ['browser'], notes: [{code: 'no_route', message: 'No route.'}]}], 5000)});
  const half = (await mixed.estimate({urls: ['https://shop.example.com/p/1', 'https://shop.example.com/p/2'], pages: 100}, {...caller, profile: 'direct'})).result;
  assert.deepEqual([half.credits_per_page, half.sampled], [{typical: 10, high: 13}, 1]);
  assert.match(half.notes[0], /^1 of the 2 sample pages have no way open/);

  // Bad arguments are refused before anything is asked.
  for (const args of [{}, {url: 'ftp://x'}, {url: 'https://a.example.com/', urls: ['https://a.example.com/']}, {urls: []}, {url: 'https://a.example.com/', pages: 0}]) {
    await assert.rejects(plain.estimate(args, {...caller, profile: 'direct'}), /url|pages|urls/, JSON.stringify(args));
  }
});

test('the server instructions lead with the next_step and estimate rules, within the first 512 characters', () => {
  assert.ok(STEERING.length <= 512);
  assert.match(STEERING, /next_step/);
  assert.match(STEERING, /estimate/);
  assert.doesNotMatch(STEERING, READ_BANNED);
  assert.doesNotMatch(STEERING, OPENAI_BANNED);
});

const mcpConfig = (more = {}) => testConfig({mcp: {enabled: true, resource: RESOURCE, issuer: 'https://mcp.fetchx.test', studio: {enabled: false}, ...more}});
function client(app, url = '/mcp') {
  let next = 1;
  return async (name, args, {headers = {}, meta = {}} = {}) => {
    const response = await app.inject({method: 'POST', url, payload: {jsonrpc: '2.0', id: next++, method: 'tools/call',
      params: {name, arguments: args, _meta: {'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {}, ...meta}}},
    headers: {'content-type': 'application/json', authorization: `Bearer ${TOKEN}`, 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/call', 'mcp-name': name, ...headers}});
    assert.equal(response.statusCode, 200, response.body);
    return response.json().result;
  };
}

test('MCP: answers end with next_step then next; the wording follows the listing and OpenAI\'s clients', {skip: !databaseUrl}, async t => {
  const store = await openStore();
  await setCredits(store, 100_000);
  const {app} = await platformFor(store, {config: mcpConfig({consentOrigin: undefined}), script: request => request.url.includes('nothing')
    ? {status: 'failed', error_code: 'content_missing', page_status: 'empty'} : {body: html('x'.repeat(30_000))}});
  t.after(async () => { await app.close(); await store.close(); });
  const call = client(app);

  const page = await call('fetch_page', {url: 'https://example.com/page', max_chars: 1000});
  const keys = Object.keys(page.structuredContent);
  assert.deepEqual(keys.slice(-2), ['next_step', 'next'], 'next_step, then next, last');
  assert.deepEqual(page.structuredContent.next_step, {action: 'read_more', owner: 'agent',
    resume: {tool: 'fetch_page', arguments: {fetch_id: page.structuredContent.fetch_id, offset: 1000}}});
  const rest = await call('fetch_page', {fetch_id: page.structuredContent.fetch_id, offset: 1000, max_chars: 100_000});
  assert.equal(rest.structuredContent.next_step.action, 'done');
  const never = await call('fetch_page', {url: 'https://nothing.example.com/', render: 'never'});
  assert.equal(never.structuredContent.next_step.action, 'retry_with_changes');
  assert.deepEqual(never.structuredContent.next_step.resume.change, {render: null, fresh: true});
  const account = await call('account', {});
  assert.equal(account.structuredContent.next_step.action, 'done');
  assert.match(account.structuredContent.next, /call estimate/);

  // Out of credits: Claude's listing and /mcp get the credits link; OpenAI's clients the balance page.
  await setCredits(store, 0);
  const direct = await call('fetch_page', {url: 'https://example.com/other'});
  assert.equal(direct.isError, true);
  assert.equal(direct.structuredContent.error.code, 'insufficient_credits');
  assert.deepEqual([direct.structuredContent.next_step.action, direct.structuredContent.next_step.owner], ['add_credits', 'user']);
  assert.match(direct.structuredContent.next_step.url, /^https:\/\/fetchx\.ai\/app\/billing\?need=\d+#buy$/);
  const claude = await client(app, '/mcp/read')('fetch_page', {url: 'https://example.com/other'});
  assert.match(claude.structuredContent.next_step.url, /\/app\/billing\?need=\d+#buy$/);
  for (const options of [{headers: {'user-agent': 'codex_cli_rs/0.80.0 (Mac OS 15.1.0; arm64) iTerm.app'}}, {meta: {'openai/subject': 'v1/abc'}},
    {headers: {'user-agent': 'openai-mcp/1.0.0'}}]) {
    const openai = await call('fetch_page', {url: 'https://example.com/other'}, options);
    assert.equal(openai.structuredContent.next_step.url, 'https://fetchx.ai/app', JSON.stringify(options));
    assert.doesNotMatch(JSON.stringify(openai.structuredContent.next_step), OPENAI_BANNED);
  }
  assert.doesNotMatch(direct.content[0].text, /"next":"[^"]*"\s*,/, 'next is the last field of the text too');
});

test('MCP: estimate prices a job from site history, against the balance, on /mcp and /mcp/read', {skip: !databaseUrl}, async t => {
  const store = await openStore();
  await setCredits(store, 45);
  const history = {requests: 40, succeeded: 40, success_rate: 1, seconds: {p50: 30, p90: 50}, since: '2026-11-01T00:00:00.000Z',
    steps: [{step: 'browser', share: 1, captcha_share: 0, wire_bytes: {p50: 3_000_000, p90: 6_000_000}, seconds: {p50: 30, p90: 50}, samples: 40}]};
  const {app, engine} = await platformFor(store, {config: mcpConfig(), estimates: {history: {'shop.example.com': history}}});
  t.after(async () => { await app.close(); await store.close(); });
  for (const path of ['/mcp', '/mcp/read']) {
    const answer = await client(app, path)('estimate', {url: 'https://shop.example.com/p/1', pages: 100});
    assert.equal(answer.isError, false, JSON.stringify(answer.structuredContent));
    const result = answer.structuredContent;
    assert.equal(result.route.step, 'browser');
    assert.ok(result.credits.typical >= 1000, JSON.stringify(result.credits));
    assert.equal(result.fits, false);
    assert.deepEqual(result.short_of, ['balance']);
    assert.equal(result.room.balance, 45);
    assert.equal(result.next_step.action, 'add_credits');
    assert.match(result.next_step.url, /\/app\/billing\?need=\d+#buy$/);
    assert.equal(result.suggested_path, 'crawler_fetchx');
  }
  assert.equal(engine.jobs.size, 0, 'an estimate fetches nothing');
  await setCredits(store, 100_000);
  const few = (await client(app)('estimate', {urls: ['https://shop.example.com/p/1', 'https://shop.example.com/p/2']})).structuredContent;
  assert.deepEqual([few.fits, few.suggested_path, few.next_step.action], [true, 'read_now', 'go_ahead']);
});
