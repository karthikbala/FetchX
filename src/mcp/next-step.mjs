// What comes next after a FetchX MCP answer, as one object every answer ends
// with (next_step), so the host agent (Codex, Claude, ChatGPT, Cursor...)
// follows FetchX instead of guessing:
//   action               one of NEXT_ACTIONS
//   owner                agent: do it now, within what the user already agreed to;
//                        user: tell the user tell_user, ask ask_user (with url),
//                        and wait for their answer before calling FetchX again for this job
//   tell_user            facts for the user, in plain words
//   ask_user             the one question to ask the user
//   url                  the FetchX page where the user does it
//   resume               the call to make next: {tool, arguments} (exactly these), or
//                        {tool, same_arguments: true, change?} (the same call with
//                        `change` applied; a null value removes that argument)
//   retry_after_seconds  wait this long before resume
//   resets_at            when a connection's credit limit resets
// The text `next` stays beside it, for hosts that read only text.
//
// The wording depends on where the server is listed (the profile):
//   direct  /mcp added by hand (codex mcp add, Claude Code, Cursor...)
//   claude  /mcp/read: Claude's directory connector and plugin
//   openai  an OpenAI client (ChatGPT, Codex): OpenAI's plugin rules forbid
//           selling credits, promoting upgrades and links to pages that start
//           a purchase, so these answers give facts and the balance page only.
// No wording here names how FetchX gets a page (the Claude listing's rule).

export const PROFILES = Object.freeze(['direct', 'claude', 'openai']);
export const NEXT_ACTIONS = Object.freeze([
  'done', 'read_more', 'check_back', 'read_batch', 'go_ahead', 'check_result', 'retry_later', 'retry_with_changes', 'fix_arguments', 'check_url',
  'report_failure', 'raise_key_limit', 'add_credits', 'fix_billing', 'approve_cost', 'save_login', 'update_login', 'reconnect', 'sign_in', 'allow_access',
]);
export const DEFAULT_ORIGIN = 'https://fetchx.ai';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROJECT = /^cp_[a-f0-9-]{36}$/i;
const PERIOD = Object.freeze({credits_per_day: 'daily', credits_per_month: 'monthly'});
// The ways FetchX reads a page, in the words its answers use (also the estimate tool's route words).
export const WAYS = Object.freeze({http: 'plain HTTP', http_residential: 'HTTP on a costlier network', browser: 'a browser',
  browser_residential: 'a browser on a costlier network'});

const thousands = value => Math.round(value).toLocaleString('en-US');
const compact = value => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null && v !== ''));
const sells = profile => profile !== 'openai';
const hostOf = url => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
};
// A limit to suggest: what is needed, rounded up to two significant figures (1,096 -> 1,100).
export function roundLimit(value) {
  const needed = Math.max(1, Math.ceil(value));
  const step = Math.max(10, 10 ** (Math.floor(Math.log10(needed)) - 1));
  return Math.ceil(needed / step) * step;
}
const utc = iso => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
};

// The FetchX console pages a next step points at.
export function consoleLinks(origin = DEFAULT_ORIGIN, caller = {}) {
  const base = String(origin || DEFAULT_ORIGIN).replace(/\/+$/, '');
  const project = typeof caller.project === 'string' && PROJECT.test(caller.project) ? caller.project : null;
  const key = typeof caller.keyId === 'string' && UUID.test(caller.keyId) ? caller.keyId.toLowerCase() : null;
  return {
    // This connection's limits dialog, prefilled with the suggested limit (the user still saves it).
    keys: (limit, value) => {
      const params = new URLSearchParams();
      if (project) params.set('project', project);
      if (key) params.set('key', key);
      if (Number.isSafeInteger(value) && value > 0) params.set(limit === 'credits_per_month' ? 'limit_month' : 'limit_day', String(value));
      const query = params.toString();
      return `${base}/app/keys${query ? `?${query}` : ''}#limits`;
    },
    // Direct and Claude: the credits page with the smallest pack covering `need` picked.
    // OpenAI: the workspace's balance, never a page that starts a purchase.
    credits: (profile, need) => (sells(profile)
      ? `${base}/app/billing${Number.isSafeInteger(need) && need > 0 ? `?need=${need}` : ''}#buy` : `${base}/app`),
    billing: () => `${base}/app/billing`,
    logins: () => `${base}/docs/logins`,
  };
}

// One next step, with its fields in a fixed order.
export function step(action, owner, fields = {}) {
  if (!NEXT_ACTIONS.includes(action)) throw new Error(`unknown next_step action ${action}`);
  return compact({action, owner, tell_user: fields.tell_user, ask_user: fields.ask_user, url: fields.url, resume: fields.resume,
    retry_after_seconds: fields.retry_after_seconds, resets_at: fields.resets_at});
}
export const same = (tool, change) => compact({tool, same_arguments: true, change: change && Object.keys(change).length ? change : undefined});

// The steps for one call: ctx = {profile, origin, caller, tool, args, prices}.
export function nextSteps(ctx) {
  const profile = PROFILES.includes(ctx.profile) ? ctx.profile : 'direct';
  const links = consoleLinks(ctx.origin, ctx.caller ?? {});
  const tool = ctx.tool;
  const args = ctx.args ?? {};
  const prices = ctx.prices ?? {};
  // extract_data's pages also pay for reading them into fields: at least one unit of extraction.
  const extra = tool === 'extract_data' ? prices.extract ?? 0 : 0;
  const what = tool === 'fetch_many' ? 'this batch' : tool === 'estimate' ? 'this job' : 'this page';

  // A new request for the page. A call that read a stored result by fetch_id
  // (polling a pending page) sends the page's url instead, with the options it
  // carried; extract_data can't be sent again without its fields.
  function again(change, url) {
    if (!tool) return undefined;
    if (args.fetch_id === undefined) return same(tool, change);
    const target = args.url ?? url;
    if (!target || (tool === 'extract_data' && args.fields === undefined && args.schema === undefined)) return undefined;
    return same(tool, {...change, fetch_id: null, ...(tool === 'fetch_page' ? {offset: null} : {}), url: target});
  }

  const about = (needed, high) => `about ${thousands(needed ?? 0)}${high && high > (needed ?? 0) ? ` (up to ${thousands(high)})` : ''}`;

  // A job whose pages come over plain HTTP (estimate's crawler_local): a crawler on the user's own computer is the other way.
  const LOCAL = Object.freeze({tell: ' These pages come over plain HTTP, so a crawler on your computer can likely read them without FetchX credits.',
    ask: 'build a crawler that runs on your computer instead'});

  // The connection's day or month limit is too low: the user raises it, waits for the reset, or (a job bigger than a
  // whole day's limit) spreads it over several days at this limit.
  // high: what a whole job may take (estimate, a paused batch); without it, one page asked.
  function raiseLimit({limit, credits, used, needed, high = null, resets_at: resetsAt, local = false}) {
    const name = PERIOD[limit] ? limit : 'credits_per_day';
    const unit = name === 'credits_per_month' ? 'month' : 'day';
    const spent = used ?? 0;
    const need = needed ?? 0;
    // A job: what it likely takes with room for half as much again (its high estimate can be many times that), on top of
    // what is used. One page: double the limit, so the next pages fit too.
    const job = high !== null ? Math.max(need, Math.min(high, Math.ceil(need * 1.5))) : null;
    const suggested = roundLimit(job !== null ? spent + job : Math.max(spent + need, (credits ?? 0) * 2));
    const reset = utc(resetsAt);
    // Waiting for the reset helps only when a whole period's limit covers what is needed.
    const periods = credits > 0 && need > credits ? Math.ceil(need / credits) : null;
    const other = periods === null ? 'wait for the reset'
      : job !== null ? `spread ${what} over about ${periods} ${unit}s at the current limit` : null;
    const options = [other, local ? LOCAL.ask : null].filter(Boolean).map(option => `, or ${option}`).join('');
    return step('raise_key_limit', 'user', {
      tell_user: `This FetchX connection may spend ${thousands(credits ?? 0)} credits a ${unit} and has used `
        + `${thousands(spent)}; ${what} needs ${about(needed, high)} more${periods !== null ? `, more than a whole ${unit}'s limit` : ''}.`
        + `${reset ? ` The limit resets at ${reset}.` : ''} Nothing was charged.${local ? LOCAL.tell : ''}`,
      ask_user: `Raise this connection's ${PERIOD[name]} limit to ${thousands(suggested)} credits on the FetchX page linked${options}?`,
      url: links.keys(name, suggested), resume: tool ? same(tool) : undefined, resets_at: resetsAt});
  }

  // The workspace's balance is below what the call or job needs.
  function addCredits({available, needed, high = null, local = false}) {
    const short = Math.max(0, Math.ceil((high ?? needed ?? 0) - (available ?? 0)));
    const tell = `Your FetchX workspace has ${thousands(available ?? 0)} credits left; ${what} needs ${about(needed, high)}. Nothing was charged.`;
    const instead = local ? `, or ${LOCAL.ask}` : '';
    return sells(profile)
      ? step('add_credits', 'user', {tell_user: `${tell}${local ? LOCAL.tell : ''}`,
        ask_user: `Add credits to your FetchX workspace and go on${instead}? The link opens the credits page with the smallest pack that covers it picked.`,
        url: links.credits(profile, short || null), resume: tool ? same(tool) : undefined})
      : step('add_credits', 'user', {tell_user: `${tell} The balance is shown in your FetchX account.${local ? LOCAL.tell : ''}`,
        ask_user: `Stop here, or have me try again once your FetchX balance covers it${instead}?`, url: links.credits(profile), resume: tool ? same(tool) : undefined});
  }

  // A refusal before anything ran: FetchX's error code, details and wait.
  function refusal(error) {
    const details = error?.details ?? {};
    const wait = error?.retry_after_seconds ?? details.retry_after_seconds;
    switch (error?.code) {
      case 'key_limit_reached': return raiseLimit(details);
      case 'insufficient_credits': return addCredits(details);
      case 'payment_hold': return step('fix_billing', 'user', {
        tell_user: 'Spending in your FetchX workspace is paused until a payment issue is resolved. Nothing was charged.',
        ask_user: 'Check billing in your FetchX account, then tell me to go on?', url: links.billing(), resume: tool ? same(tool) : undefined});
      case 'max_credits_too_low': return step('approve_cost', 'user', {
        tell_user: `${Number.isSafeInteger(args.max_credits) ? `The credit cap of ${thousands(args.max_credits)}` : 'The credit cap'} is below the least FetchX `
          + `could get ${what} for: about ${thousands(details.min_credits ?? 0)} credits a page. Nothing was charged.`,
        ask_user: `Go ahead at up to ${thousands(details.min_credits ?? 0)} credits a page?`,
        resume: tool ? same(tool, {max_credits: details.min_credits ?? null}) : undefined});
      case 'too_many_requests': case 'maintenance': case 'unavailable': case 'extract_unavailable': case 'internal_error':
        return step('retry_later', 'agent', {retry_after_seconds: wait ?? 60, resume: tool ? same(tool) : undefined});
      case 'api_key_expired': return step('reconnect', 'user', {tell_user: 'This FetchX connection has expired. Nothing was charged.',
        ask_user: 'Connect FetchX again (your app shows a sign-in button), then tell me to go on?', resume: tool ? same(tool) : undefined});
      case 'api_key_scope_forbidden': return step('allow_access', 'user', {
        tell_user: `This FetchX connection isn't allowed to do that (it needs ${details.needed_scope ?? 'another scope'}).`,
        ask_user: 'Connect FetchX again and allow it, then tell me to go on?', url: links.keys(), resume: tool ? same(tool) : undefined});
      case 'url_not_allowed': return step('check_url', 'agent', {tell_user: 'FetchX reads public http(s) sites only, and this address is not one.'});
      case 'idempotency_conflict': return step('retry_with_changes', 'agent', {resume: tool ? same(tool, {fresh: true}) : undefined});
      case 'sign_in_required': return step('sign_in', 'user', {tell_user: 'FetchX reads pages with your FetchX credits, so it needs you to sign in to FetchX first.',
        ask_user: `Sign in to FetchX with the button your app shows?${sells(profile) ? ' New accounts get free trial credits.' : ''}`,
        resume: tool ? same(tool) : undefined});
      default: return step('fix_arguments', 'agent');
    }
  }

  // A page FetchX did not get. Nothing was charged.
  function failedPage(view) {
    const error = view.error ?? {};
    const code = error.code ?? 'failed';
    const engine = error.next ?? {};
    const host = hostOf(view.url ?? args.url) ?? 'this site';
    const wait = error.retry_after_seconds ?? engine.retry_after_seconds;
    if (code === 'login_failed' && engine.action === 'update_login') {
      return step('update_login', 'user', {tell_user: `${host} did not accept the saved login. Nothing was charged.`,
        ask_user: `Check the saved login for ${host} in FetchX (sign in on the site yourself first), then tell me to try again?`, url: links.logins(),
        resume: again({fresh: true}, view.url)});
    }
    // A saved login whose sign-in went on to a host it does not cover (its other_sites): only the user can say that host is the site's own.
    if (code === 'login_required' && engine.action === 'update_login') {
      return step('update_login', 'user', {tell_user: `${error.message ?? `The sign-in on ${host} asks for the password on a host the saved login does not cover.`} Nothing was charged.`,
        ask_user: `Is that host part of the sign-in you know for ${host}? If so, add it to the saved login's other_sites in FetchX, then tell me to try again.`,
        url: links.logins(), resume: again({fresh: true}, view.url)});
    }
    if (code === 'login_required' || (view.page_status === 'login_required' && code !== 'login_failed')) {
      return step('save_login', 'user', {tell_user: `This page on ${host} asks for a sign-in. Nothing was charged.`,
        ask_user: `Save a login for ${host} in FetchX (never in this chat), so FetchX signs in by itself? Then I'll try again.`,
        url: links.logins(), resume: again({fresh: true}, view.url)});
    }
    const fixed = ['unreachable', 'url_not_allowed', 'too_large', 'login_failed', 'uncertain'].includes(code);
    if (args.render === 'never' && !fixed) {
      const more = prices.browser && prices.http ? ` A page read in a browser costs from ${prices.browser + extra} credits instead of ${prices.http + extra}.` : '';
      return step('retry_with_changes', 'agent', {tell_user: `This page needs a browser to show its content.${more}`,
        resume: again({render: null, fresh: true}, view.url)});
    }
    if (Number.isSafeInteger(args.max_credits) && ['blocked', 'content_missing', 'timeout', 'route_unavailable'].includes(code)) {
      // What the ways above the cap cost at least (with extraction for extract_data), so the user decides on a number, not on "more".
      const above = Object.entries(prices).filter(([name]) => WAYS[name]).map(([name, credits]) => [name, credits + extra])
        .filter(([, credits]) => credits > args.max_credits).sort((a, b) => a[1] - b[1]);
      const ways = above.length ? ` Ways above the cap cost at least: ${above.map(([name, credits]) => `${WAYS[name]} (${thousands(credits)} credits a page)`).join(', ')}.` : '';
      return step('approve_cost', 'user', {
        tell_user: `FetchX could not get this page for at most ${thousands(args.max_credits)} credits: the ways that fit the cap did not get it. Nothing was charged.${ways}`,
        ask_user: `Let FetchX spend more on this page${above.length ? `, from ${thousands(above[0][1])} credits` : ''}? The estimate tool shows what pages on this site usually cost.`,
        resume: again({max_credits: null, fresh: true}, view.url)});
    }
    if (engine.action === 'render_never') return step('retry_with_changes', 'agent', {resume: again({render: 'never', fresh: true}, view.url)});
    if (engine.action === 'check_url') return step('check_url', 'agent', {tell_user: `${host} could not be reached. Check the address.`, retry_after_seconds: wait});
    if (engine.action === 'check_expect') {
      return step('check_result', 'agent', {tell_user: 'The page loaded without what this call asked it to show, so it was not charged. It may have nothing for this input.'});
    }
    if (engine.retry_with_new_key === true) {
      return step('retry_later', 'agent', {tell_user: `FetchX could not get this page from ${host} just now. Nothing was charged.`,
        retry_after_seconds: wait ?? 300, resume: again({fresh: true}, view.url)});
    }
    return step('report_failure', 'agent', {tell_user: `FetchX could not get this page from ${host} (${code}). Nothing was charged.`});
  }

  return {
    refusal,
    failedPage,
    raiseLimit,
    addCredits,
    done: () => step('done', 'agent'),
    checkResult: tell => step('check_result', 'agent', {tell_user: tell}),
    readMore: (fetchId, offset, format) => step('read_more', 'agent', {resume: {tool: 'fetch_page', arguments: compact({fetch_id: fetchId, offset,
      format: format && format !== 'markdown' ? format : undefined})}}),
    // Read the page again by fetch_id, with the call's own options (format, fields), so the answer is the one asked for.
    pending: fetchId => step('check_back', 'agent', {retry_after_seconds: 20, resume: {tool, arguments: {...compact({...args, fresh: undefined}), fetch_id: fetchId}}}),
    readBatch: (batchId, cursor, wait = 15) => step('read_batch', 'agent', {retry_after_seconds: wait,
      resume: {tool: 'fetch_many', arguments: compact({batch_id: batchId, cursor})}}),
    expired: url => step('retry_with_changes', 'agent', {tell_user: 'FetchX keeps a page 7 days; fetching it again costs credits.',
      resume: again({fresh: true}, url)}),
    goAhead: tell => step('go_ahead', 'agent', {tell_user: tell}),
    fixArguments: () => step('fix_arguments', 'agent'),
  };
}

// What the instructions and the skills say about next_step, in one sentence.
export const NEXT_STEP_RULE = 'Every FetchX answer ends with next_step: when its owner is agent, do it now (resume says the call); when its owner is user, '
  + 'tell the user tell_user, ask ask_user with its url, and wait for their answer before calling FetchX again for that job.';
