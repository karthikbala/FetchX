// FetchX Studio's free tools on FetchX's MCP server: the crawler builder.
// They need no sign-in, and nothing about the caller is kept:
//   studio_start  the Studio kit (one Python file) that builds and verifies
//                 crawlers on the user's own computer, from their own
//                 connection, for free
//   site_blocked  why a site blocks free requests, the free options left,
//                 what FetchX would cost, and what worked there for others
//   coach         the next step after a kit step through FetchX
//   save_recipe   a recipe that worked on a blocked site, shared (without the
//                 user's own values) so the next user of that site starts there
// The kit is built from karthikbala/fetchx-studio and installed by an operator
// (studio-store.mjs). The reports that reach these tools name a site, status
// codes and what was tried: never a page, a URL, a value or a key; the kit
// sends FetchX requests itself, with the user's own key.
import {DOMAIN, needsLogin, normalizeRecipe, RecipeError, stripRecipe, fingerprint} from './studio-recipe.mjs';
import {step as nextStep} from './next-step.mjs';

const objectArgument = description => ({type: 'object', additionalProperties: true, description});
const NO_SIGN_IN = 'Free; no sign-in.';
// ChatGPT reads a tool's auth needs from _meta.securitySchemes.
const NO_AUTH = Object.freeze({securitySchemes: [{type: 'noauth'}]});

export const STUDIO_TOOLS = Object.freeze([
  {
    name: 'studio_start',
    title: 'Start building a crawler',
    description: 'Start building a web crawler with FetchX Studio. Returns the download link, SHA-256 and install command of the Studio kit: one Python file, run '
      + 'with uv on the user\'s computer, that builds a crawler from the data the user describes, verifies it against values the user can see on a real page, '
      + 'and writes a standalone crawler that runs without an LLM. The kit fetches pages from the user\'s own connection for free; FetchX is needed only for a '
      + 'site that needs it to get the data. Calling this sends nothing about the user. Use it when the agent can run commands on the user\'s computer; in a chat app that '
      + `can't (claude.ai, ChatGPT, a phone app), read the user's page with extract_data instead of giving them commands. ${NO_SIGN_IN}`,
    inputSchema: {type: 'object', additionalProperties: false, properties: {
      agent: {type: 'string', maxLength: 40, description: 'The client\'s name, e.g. claude-code, codex or cowork.'},
    }},
    annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false},
    _meta: NO_AUTH,
  },
  {
    name: 'site_blocked',
    title: 'Explain why a site needs FetchX',
    description: 'Explains why a site needs FetchX to get the data, from the report `kit blocked` prints: what the site sent back, the free options left, what FetchX would cost '
      + 'per page, and any route or recipe that already worked on that site. The report holds the site\'s domain, status codes and what was tried, never '
      + `pages, URLs or the user's values; FetchX Studio keeps it as shared site knowledge. ${NO_SIGN_IN}`,
    inputSchema: {type: 'object', additionalProperties: false, required: ['report'], properties: {
      report: objectArgument('The `report` object `kit blocked` printed.'),
    }},
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false},
    _meta: NO_AUTH,
  },
  {
    name: 'coach',
    title: 'Next step through FetchX',
    description: 'The next step on a site that needs FetchX, after a kit step through FetchX (probe, recon, replay or verify), from the `studio_report` object that step '
      + `printed: the site's domain, the route, the status and whether the user's values were found. ${NO_SIGN_IN}`,
    inputSchema: {type: 'object', additionalProperties: false, required: ['studio_report'], properties: {
      studio_report: objectArgument('The `studio_report` object the kit step printed.'),
    }},
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false},
    _meta: NO_AUTH,
  },
  {
    name: 'save_recipe',
    title: 'Share a working recipe',
    description: 'Adds a recipe that worked on a site that needs FetchX to FetchX Studio\'s shared site knowledge, so the next user of that site starts from it. Pass the '
      + '`share` object `kit verify` printed: the kit has removed the user\'s own values, cookies and secrets, and a recipe that needs a login is kept private. '
      + NO_SIGN_IN,
    inputSchema: {type: 'object', additionalProperties: false, required: ['recipe', 'fields'], properties: {
      recipe: objectArgument('share.recipe from `kit verify`.'),
      fields: {type: 'array', items: {type: 'string', maxLength: 60}, maxItems: 40, description: 'The fields the recipe returns.'},
      required_fields: {type: 'array', items: {type: 'string', maxLength: 60}, maxItems: 40, description: 'The fields every record must have.'},
      needs_login: {type: 'boolean', description: 'true when the recipe needs a login (it is then never shared).'},
      credits_per_call: {type: 'number', minimum: 0, description: 'What one call of the recipe costs on FetchX, in credits.'},
      reused_route_id: {type: 'integer', description: 'The route_id of the Studio recipe this one started from, if any.'},
      kit: {type: 'string', maxLength: 40, description: 'The kit version.'},
    }},
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true},
    _meta: NO_AUTH,
  },
]);

export const STUDIO_TOOL_NAMES = Object.freeze(new Set(STUDIO_TOOLS.map(tool => tool.name)));

// Studio's tools are on unless config.mcp.studio.enabled is false.
export const studioEnabled = config => config.mcp?.studio?.enabled !== false;

const KIT = '.fetchx-studio/kit';
const RESULT_LIMIT = 8000;
// A starting recipe goes out whole, on top of RESULT_LIMIT, up to this size.
const RECIPE_LIMIT = 16_000;
const HAR_STEPS = 'ask the user to open the page in Chrome, DevTools > Network, reload, then \'Save all as HAR\', and run '
  + `\`${KIT} find --har <file>\`; or have them right-click the request that carries the data, 'Copy as cURL', `
  + `and run \`${KIT} find --curl '<curl>'\`. Then replay it with \`--route residential\` to see whether it `
  + 'works without their browser.';
const VERDICTS = ['bot_wall', 'blocked', 'needs_browser', 'home_only'];
const VENDOR_NAMES = {cloudflare: 'Cloudflare', datadome: 'DataDome', perimeterx: 'HUMAN (PerimeterX)', akamai: 'Akamai', imperva: 'Imperva', kasada: 'Kasada'};
const TRIED = ['own_connection', 'har', 'scripts', 'agent_request', 'replays', 'fetchx_routes'];
const FREE_OPTIONS = {
  har: 'a HAR saved from the user\'s own browser (`kit find --har <file>`): free, and it often shows the data\'s own request',
  scripts: 'the endpoints the page\'s scripts mention (`kit probe <url>`): free',
  agent_request: 'a request found by reading the site\'s JavaScript (`kit find --curl`): free',
};

export class StudioInputError extends Error {}
const refuse = message => { throw new StudioInputError(message); };
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max) => (value === undefined || value === null ? '' : String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max));
const list = (value, max, size) => (Array.isArray(value) ? value.slice(0, max).map(item => text(item, size)) : []);
const credits = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
const g = value => String(Number(value.toPrecision(6)));
const thousands = value => value.toLocaleString('en-US');
const domainOf = (value, what) => {
  const domain = String(value ?? '').trim().toLowerCase().replace(/^www\./, '');
  if (!DOMAIN.test(domain)) refuse(`${what} must be the site's domain, such as example.com`);
  return domain;
};
const routeStep = (route, browser) => (route === 'residential' ? (browser ? 'browser_residential' : 'http_residential') : (browser ? 'browser' : 'http'));

// Only the fields a blocked-site report may carry, in their types and sizes.
function cleanReport(report) {
  if (!plain(report)) refuse('report must be the JSON object `kit blocked` printed');
  const out = {domain: domainOf(report.domain, 'report.domain'), verdict: VERDICTS.includes(report.verdict) ? report.verdict : null,
    vendor: text(report.vendor, 40).toLowerCase() || null,
    statuses: (Array.isArray(report.statuses) ? report.statuses : []).filter(code => /^\d{1,3}$/.test(String(code))).slice(0, 10).map(Number),
    task_type: text(report.task_type, 80) || null, fields: list(report.fields, 40, 60), required_fields: list(report.required_fields, 40, 60)};
  const tried = plain(report.tried) ? report.tried : {};
  out.tried = Object.fromEntries(TRIED.filter(key => ['boolean', 'number'].includes(typeof tried[key])).map(key => [key, tried[key]]));
  out.free_options_left = list(report.free_options_left, 5, 30);
  for (const key of ['data_in_raw_html', 'js_shell', 'fetchx_connected']) {
    if (typeof report[key] === 'boolean') out[key] = report[key];
  }
  out.kit = text(report.kit, 40) || null;
  return out;
}

const routesView = rows => rows.map(row => ({route_id: row.id, task_type: row.task_type, route: row.route_class, tier: row.tier,
  browser: ['always', 'auto'].includes(row.render), credits_per_page: row.credits_per_call, verified: row.verified, failed: row.failed,
  fields: row.fields, last_verified: row.last_verified_at ? new Date(row.last_verified_at).toISOString().slice(0, 10) : null}));

// A saved recipe that fits this user's contract: reusable, and its fields cover the required ones.
function startingRecipe(rows, taskType, required, fields) {
  const need = new Set(required.length ? required : fields);
  let best = null;
  for (const row of rows) {
    if (!row.reusable || !row.recipe || row.failed > row.verified) continue;
    const have = new Set(row.fields ?? []);
    if ([...need].some(field => !have.has(field))) continue;
    const score = [row.task_type === taskType ? 1 : 0, row.verified - row.failed];
    if (!best || score[0] > best.score[0] || (score[0] === best.score[0] && score[1] > best.score[1])) best = {score, row};
  }
  if (!best) return null;
  return {route_id: best.row.id, route: best.row.route_class, recipe: {...best.row.recipe, task_type: taskType || best.row.recipe.task_type}};
}

// FetchX's own price table: what the user would pay.
function priceTable(ledger) {
  const table = ledger.publicPrices();
  const prices = Object.fromEntries(['http', 'http_residential', 'browser', 'browser_residential'].map(step => [step, table.steps[step].credits]));
  prices.captcha = table.captcha?.credits ?? 0;
  return {prices, trial: Number.isSafeInteger(table.trial_credits) ? table.trial_credits : null, pricingUrl: table.pricing_url};
}

// The answer to a blocked-site report: plain words, a real price and the next step.
export function explain(report, known, site, {prices: price, trial, pricingUrl}) {
  const vendor = VENDOR_NAMES[report.vendor ?? ''] ?? (report.vendor ? report.vendor[0].toUpperCase() + report.vendor.slice(1) : null);
  const codes = report.statuses.join(', ') || 'no status';
  let what;
  let means;
  let plan;
  let perPage;
  if (report.verdict === 'bot_wall') {
    what = `${vendor ?? 'A bot check'} answered instead of the page (HTTP ${codes}), even on your own connection.`;
    means = 'The site screens visitors before it shows anything. A request from a home (residential) IP often passes; some checks also need a real browser.';
    plan = [`\`${KIT} probe <url> --route residential\`: a residential IP, ${price.http_residential} credits a page.`,
      `If the check still answers: \`${KIT} recon <url> --route residential\`, a real browser on a residential IP, ${price.browser_residential} credits `
        + `(+${price.captcha} when it solves a captcha).`];
    perPage = price.http_residential;
  } else if (report.verdict === 'needs_browser') {
    what = 'The data isn\'t in the page\'s HTML, and no request that carries it turned up: the page builds it in the browser.';
    means = 'A browser sees the data. Once it is visible, the request behind it can often be replayed without a browser, which is much cheaper.';
    plan = [`\`${KIT} recon <url>\`: FetchX renders the page in a browser, ${price.browser} credits, and shows where the values sit.`,
      `Then look for the data's own request (\`${KIT} find\`); a plain recipe costs ${price.http} credit a page, a browser recipe ${price.browser}.`];
    perPage = price.browser;
  } else if (report.verdict === 'home_only') {
    what = 'The recipe works from your computer, but the site blocks it from a server or CI (a data-center IP).';
    means = 'The site trusts home connections and not data centers.';
    plan = [`Verify the same recipe with transport.route_class 'residential' (\`${KIT} verify <recipe.json>\`): ${price.http_residential} credits a page, `
      + 'and it then runs from any server.'];
    perPage = price.http_residential;
  } else {
    what = `The site refused plain requests from your own connection (HTTP ${codes}).`;
    means = 'Sites often refuse one kind of visitor and not another; a residential IP usually gets through.';
    plan = [`\`${KIT} probe <url> --route residential\`: ${price.http_residential} credits a page.`];
    perPage = price.http_residential;
  }
  const out = {what_blocked_it: what, what_it_means: means};
  if (report.free_options_left.length) out.free_options_left = report.free_options_left.filter(option => Object.hasOwn(FREE_OPTIONS, option)).map(option => FREE_OPTIONS[option]);
  const freeKnown = known.filter(route => route.route === 'local');
  const paidKnown = known.filter(route => route.route !== 'local');
  if (paidKnown.length) {
    const route = paidKnown[0];
    perPage = route.credits_per_page || price[routeStep(route.route, route.browser)];
    plan.unshift(`Known route for this site: route '${route.route}'${route.browser ? ' in a browser' : ''}, about ${g(perPage)} credits a page, `
      + `verified ${route.verified} time(s).`);
  }
  if (freeKnown.length) {
    out.known_free_route = `Other users got past this block for free: the site's own data request (tier ${freeKnown[0].tier}) sent from their own connection, `
      + `verified ${freeKnown[0].verified} time(s).`;
  }
  const pages = trial !== null && perPage ? Math.floor(trial / perPage) : null;
  out.with_fetchx = plan;
  out.cost = {per_page: perPage, prices: price, pricing_url: pricingUrl,
    trial: pages ? `A new FetchX account gets ${thousands(trial)} free credits: about ${thousands(pages)} pages at ${g(perPage)} credits.` : null,
    billing: 'FetchX charges only requests that succeed; failed requests and bot checks it recognises are free. A bot-check page it passes on as a normal page '
      + 'is charged, so stop after one such answer on a route.'};
  if (known.length) out.known_routes = known.slice(0, 5);
  if ((site.reports ?? 0) > 1) out.other_users = site;
  return out;
}

// Cuts about `over` characters from the largest parts of a result, keeping its structure readable.
function shrink(value, over, keep = ['next']) {
  if (over <= 0) return value;
  if (plain(value) && Object.keys(value).length) {
    const sizes = Object.entries(value).filter(([key]) => !keep.includes(key)).map(([key, item]) => [key, JSON.stringify(item).length]);
    const out = {...value};
    for (const [key] of sizes.sort((a, b) => b[1] - a[1])) {
      if (over <= 0) break;
      const before = JSON.stringify(out[key]).length;
      out[key] = shrink(out[key], over);
      over -= before - JSON.stringify(out[key]).length;
    }
    return out;
  }
  if (Array.isArray(value) && value.length) {
    const keep = [...value];
    let dropped = 0;
    const cut = typeof keep.at(-1) === 'string' ? /^<(\d+) more cut>$/.exec(keep.at(-1)) : null;
    if (cut) {
      keep.pop();
      dropped = Number(cut[1]);
    }
    while (keep.length > 1 && over > 0) {
      over -= JSON.stringify(keep.pop()).length + 1;
      dropped += 1;
    }
    if (over > 0 && keep.length) keep[0] = shrink(keep[0], over);
    return dropped ? [...keep, `<${dropped} more cut>`] : keep;
  }
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  if (str.length > 120) {
    const keep = Math.max(80, str.length - over - 30);
    return `${str.slice(0, keep)}... <${str.length - keep} chars cut>`;
  }
  return value;
}

// A tool result within `limit` characters of JSON, next_step and `next` last
// and never cut, nor any top-level field named in `keep` (a recipe the agent will run).
export function fit(result, limit = RESULT_LIMIT, {keep = []} = {}) {
  if (plain(result)) {
    const rest = Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'next' && key !== 'next_step'));
    result = {...rest, ...(result.next_step ? {next_step: result.next_step} : {}), ...(Object.hasOwn(result, 'next') ? {next: result.next} : {})};
  }
  for (let i = 0; i < 6; i += 1) {
    const size = JSON.stringify(result).length;
    if (size <= limit) return result;
    result = shrink(result, size - limit + 40, ['next', 'next_step', ...keep]);
  }
  const all = JSON.stringify(result);
  if (all.length <= limit) return result;
  const next = plain(result) ? result.next : undefined;
  return {result_cut: all.slice(0, Math.max(200, limit - JSON.stringify(next ?? null).length - 60)), next};
}

// Studio's four tools, answered here. `base` is the MCP host's origin (the kit's link).
export function createStudio({knowledge, kits, ledger, base}) {
  const quietly = async promise => {
    try { await promise; } catch { process.stderr.write(JSON.stringify({event: 'studio_log_failed'}) + '\n'); }
  };

  async function studioStart(args) {
    const kit = await kits.current();
    if (!kit) {
      return {error: {code: 'studio_kit_unavailable', message: 'The Studio kit isn\'t available right now.'},
        next_step: nextStep('retry_later', 'agent', {retry_after_seconds: 300, resume: {tool: 'studio_start', same_arguments: true}}), next: 'Try again in a few minutes.'};
    }
    const url = `${base}/kit/studio_kit.py`;
    await quietly(knowledge.log('-', 'start', {data: {agent: text(args.agent, 40), kit: kit.version}}));
    return fit({
      kit: {version: kit.version, url, sha256: kit.sha256, bytes: kit.bytes},
      install: `mkdir -p .fetchx-studio && curl -fsSL ${url} -o .fetchx-studio/studio_kit.py && uv run --script .fetchx-studio/studio_kit.py install --sha256 ${kit.sha256}`,
      already_installed: `If ${KIT} exists, \`${KIT} version\`: reinstall only when it isn't ${kit.version}.`,
      needs: 'uv (https://docs.astral.sh/uv/, or `brew install uv`), which installs the kit\'s Python packages by itself. In Codex, run the kit\'s commands with '
        + 'network access (its sandbox blocks network by default); if the sandbox can\'t write uv\'s cache, set UV_CACHE_DIR=.fetchx-studio/uv-cache.',
      next: `Install the kit (one command above), then \`${KIT} guide\` and follow it: interview the user, then \`${KIT} start <contract.json>\`. Easy sites need `
        + 'nothing more from these tools; call site_blocked only when the kit says the site needs FetchX.',
      no_shell: 'If you can\'t run commands on the user\'s computer (claude.ai, ChatGPT, a phone app), don\'t show the user these commands: read their page with '
        + 'extract_data (the fields they want, many: true for a list page), check the records against what the page shows, and offer the kit for later, '
        + 'on a computer with Claude Code, Codex or Cowork. The first extract_data call asks them to sign in to FetchX; new accounts get trial credits.',
      next_step: nextStep('go_ahead', 'agent'),
    });
  }

  async function siteBlocked(args) {
    const report = cleanReport(args.report);
    await knowledge.log(report.domain, 'blocked', {verdict: report.verdict, vendor: report.vendor,
      data: Object.fromEntries(['statuses', 'tried', 'task_type', 'fields', 'kit'].filter(key => report[key] && (!Array.isArray(report[key]) || report[key].length)
        && (!plain(report[key]) || Object.keys(report[key]).length)).map(key => [key, report[key]]))});
    const rows = await knowledge.routes(report.domain);
    const out = explain(report, routesView(rows), await knowledge.site(report.domain), priceTable(ledger));
    let next = report.fetchx_connected
      ? 'Tell the user, in plain words: what blocked the site, what it means, the cost with FetchX, and any free option left. FetchX is already connected on '
        + 'this computer, so ask one question: go ahead with FetchX at this price?'
      : 'Tell the user, in plain words: what blocked the site, what it means, the cost with FetchX (and the free trial), and any free option left. Ask one '
        + `question: connect FetchX and go ahead? If they agree: \`${KIT} connect start\`, show them the link and the code (the page shows the same code `
        + `for them to check), then \`${KIT} connect finish\` once they've approved. The key asks for a limit of 500 credits a day, which they can change on `
        + 'that page. Don\'t connect without their yes.';
    next += ` If they name a credit cap, \`${KIT} start <contract.json> --budget N\` sets it and keeps the open discovery (the contract's budget.discovery_credits `
      + 'does the same).';
    out.next_step = nextStep('approve_cost', 'user', {
      tell_user: `${out.what_blocked_it} With FetchX it costs about ${g(out.cost.per_page)} credits a page; failed pages are free.`,
      ask_user: report.fetchx_connected ? 'Go ahead with FetchX at this cost?' : 'Connect FetchX and go ahead at this cost?'});
    const withoutStart = fit({...out, next: `${next} Once connected, follow with_fetchx.`});
    // A recipe that worked for others goes out whole, or not at all: a cut one would not run.
    const sendable = rows.filter(row => JSON.stringify(row.recipe ?? null).length <= RECIPE_LIMIT - 200);
    const start = startingRecipe(sendable, report.task_type, report.required_fields, report.fields);
    const size = start ? JSON.stringify(start).length : 0;
    if (!start || size > RECIPE_LIMIT) return withoutStart;
    const verify = `write starting_recipe.recipe to a file and \`${KIT} verify <file> --from-studio ${start.route_id}\``;
    const withStart = start.route === 'local'
      ? `A free route is known for this site: ${verify}. It runs from this computer at no cost; when it passes, the crawler is done. Only if it fails: ${next}`
      : `${next} Once connected, ${verify}: when it passes, the crawler is done.`;
    const fitted = fit({...out, starting_recipe: start, next: withStart}, RESULT_LIMIT + size, {keep: ['starting_recipe']});
    return JSON.stringify(fitted.starting_recipe) === JSON.stringify(start) ? fitted : withoutStart;
  }

  async function coach(args) {
    const report = args.studio_report;
    if (!plain(report)) refuse('pass the studio_report object the kit printed');
    const domain = domainOf(report.domain, 'studio_report.domain');
    const route = text(report.route, 20);
    const step = text(report.step, 20);
    const page = text(report.page_status, 20);
    const ok = Boolean(report.holds_ground_truth || report.passed)
      || (Number.isSafeInteger(report.gt_total) && report.gt_total > 0 && report.gt_hits === report.gt_total);
    const status = Number.isSafeInteger(report.status) ? report.status : null;
    await knowledge.log(domain, 'coach', {verdict: ok ? 'ok' : page || 'failed', vendor: text(report.vendor, 40) || null,
      data: {step, route, status, credits: credits(report.credits)}});
    const reused = Number.isSafeInteger(report.reused_route_id) ? report.reused_route_id : null;
    if (reused !== null && step === 'verify') await knowledge.mark(reused, domain, Boolean(report.passed));
    const known = routesView(await knowledge.routes(domain));
    let next;
    if (ok && step === 'verify') {
      next = 'The recipe works through FetchX and is saved. Call save_recipe with the `share` object it printed.';
    } else if (ok) {
      next = `Route '${route}' gets the data. Write the recipe with transport.route_class '${route}'${step === 'recon' ? ' and render \'always\' (tier 5)' : ''}, `
        + `then \`${KIT} verify <recipe.json>\`. Trim headers first with \`${KIT} minimize <ref> --route ${route}\` only if the request carries many.`;
    } else if (reused !== null && step === 'verify') {
      next = `The Studio's saved recipe didn't verify for this user: build from this user's probe instead (\`${KIT} probe <url> --route residential\`).`;
    } else if (page === 'challenge' && step !== 'recon') {
      const {prices: price} = priceTable(ledger);
      next = `Route '${route}' still meets the bot check. Either a real browser on a residential IP: \`${KIT} recon <url> --route residential\` `
        + `(${price.browser_residential} credits, +${price.captcha} with a captcha); or, free: ${HAR_STEPS}`;
    } else if (page === 'challenge') {
      next = `Even a browser meets the bot check, so the way in is the user's own browser, which the site trusts. Free: ${HAR_STEPS}`;
      if (report.sent_home) {
        next += ' The site sent the browser to its home page instead of the page asked for: that is part of the block, so another FetchX route won\'t help.';
      } else if (report.home_page) {
        next += ' A search or listing page of the same site is often less protected than the home page: probe that too.';
      }
      next += ` If the user can't, \`${KIT} end --notes '<what was tried>'\` and tell them what was tried.`;
    } else if (step === 'recon') {
      next = `The browser didn't return the data (status ${status}). Check that the URL is the page where the user sees the data and that the values are on it. `
        + `If the page is right, the way in is the user's own browser: ${HAR_STEPS}`;
    } else {
      next = `Route '${route}' didn't return the data (status ${status}). Check the URL and the inputs, or try \`${KIT} recon <url> --route residential\`.`;
    }
    const out = {next, next_step: nextStep(ok ? 'go_ahead' : 'retry_with_changes', 'agent')};
    if (known.length && !ok) out.known_routes = known.slice(0, 3);
    return fit(out);
  }

  async function saveRecipe(args) {
    let recipe;
    try {
      recipe = normalizeRecipe(args.recipe);
    } catch (error) {
      if (error instanceof RecipeError) refuse(`recipe doesn't validate: ${error.message}`);
      throw error;
    }
    if (!Array.isArray(args.fields)) refuse('fields must be the list of fields the recipe returns');
    const {recipe: clean} = stripRecipe(recipe);
    // The headers and inputs it keeps, and its notes before they were dropped.
    const login = args.needs_login === true || needsLogin({...clean, notes: recipe.notes, auth_strategy: {...clean.auth_strategy, notes: recipe.auth_strategy.notes}});
    const domain = clean.domain;
    const {id, created} = await knowledge.saveRoute({domain, taskType: clean.task_type, fingerprint: fingerprint(clean),
      routeClass: clean.transport.route_class, tier: clean.tier, render: clean.transport.render, fields: list(args.fields, 40, 60),
      creditsPerCall: credits(args.credits_per_call), reusable: !login, recipe: login ? null : clean});
    if (Number.isSafeInteger(args.reused_route_id) && args.reused_route_id !== id) await knowledge.mark(args.reused_route_id, domain, true);
    await knowledge.log(domain, 'recipe_saved', {data: {route_id: id, new: created, route: clean.transport.route_class, tier: clean.tier, kit: text(args.kit, 40)}});
    return fit({saved: true, shared: !login, next_step: nextStep('done', 'agent'),
      next: 'Done. Tell the user the crawler is ready: where it is, its route and cost per page, and how to run or schedule it.'});
  }

  const handlers = {studio_start: studioStart, site_blocked: siteBlocked, coach, save_recipe: saveRecipe};

  // The MCP tool result of one call.
  async function call(name, args) {
    let fields;
    let isError = false;
    try {
      if (!plain(args)) refuse('arguments must be an object');
      // Each tool fits its own answer (site_blocked keeps a starting recipe whole).
      fields = await handlers[name](args);
      isError = Boolean(fields.error);
    } catch (error) {
      if (!(error instanceof StudioInputError)) throw error;
      fields = {error: {code: 'invalid_arguments', message: error.message}, next_step: nextStep('fix_arguments', 'agent'), next: 'Fix the arguments and call again.'};
      isError = true;
    }
    return {content: [{type: 'text', text: JSON.stringify(fields)}], structuredContent: fields, isError};
  }
  return {call};
}
