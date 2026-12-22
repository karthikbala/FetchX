// The developer docs at /docs, built from docs/openapi.json wherever a field,
// status or example exists there, so the docs cannot drift from the API.
import {
  contractOperation, contractOperations, parameterRows, requestExample, requestRows, responseExample,
  responseRows, statusRows,
} from '../lib/openapi-reference.ts';
import { codingAgentGuidePath, codingAgentGuideSlug, codingAgentPrompt } from './coding-agent.ts';
import {
  claudePluginCommand, codexCheck, codexCliTested, codexLogin, codexRemove, codexServer, codexSkills, codexUpdate, studioInstallPrompt,
  studioPromptCard,
} from './studio-install.ts';

export type DocSnippet = {
  label: string;
  language: 'bash' | 'javascript' | 'python' | 'json' | 'text';
  code: string;
};

export type DocBlock =
  | { kind: 'text'; text: string }
  | { kind: 'note'; title: string; text: string }
  | { kind: 'code'; title: string; snippets: DocSnippet[]; omitFromMarkdown?: boolean }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'link'; label: string; href: string };

export type DocSection = {
  id: string;
  title: string;
  blocks: DocBlock[];
};

export type DocPage = {
  slug: string;
  title: string;
  description: string;
  navTitle?: string;
  seoTitle?: string;
  seoDescription?: string;
  group: 'Getting started' | 'API reference' | 'Guides';
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  endpoint?: string;
  // A hand-written page checked against the API: when it was last read
  // through, and for which API version (docs/openapi.json info.version).
  reviewed?: { date: string; apiVersion: string };
  // A prompt a reader pastes into their agent, shown with a copy button under the page's description. Left out
  // of the Markdown: an agent reading the page doesn't need the prompt that sent it there.
  prompt?: { label: string; text: string; button: string; caption: string };
  sections: DocSection[];
};

const createFetch = contractOperation('createFetch');
const createNextPage = contractOperation('createNextPage');
const getUsage = contractOperation('getUsage');
const getBalance = contractOperation('getBalance');
const createBatch = contractOperation('createBatch');
const batchOperations = contractOperations.filter(operation => operation.path.startsWith('/v1/batches'));
const createEstimate = contractOperation('createEstimate');
const getStatus = contractOperation('getStatus');
const getPrices = contractOperation('getPrices');
const getMe = contractOperation('getMe');
const sendFeedback = contractOperation('sendFeedback');
const getFeedback = contractOperation('getFeedback');
const createLogin = contractOperation('createLogin');
const loginOperations = contractOperations.filter(operation => operation.path.startsWith('/v1/logins'));
const createBrowserSession = contractOperation('createBrowserSession');
const sessionOperations = contractOperations.filter(operation => operation.path.startsWith('/v1/browser-sessions'));
const createCaptcha = contractOperation('createCaptcha');
const captchaOperations = contractOperations.filter(operation => operation.path.startsWith('/v1/captchas'));
// Operations whose JSON body is documented field by field in their own section.
const bodyTables = new Set(['createLogin', 'updateLogin', 'createBrowserSession', 'fillBrowserSession', 'sendFeedback']);
const pypi = 'https://pypi.org/project/fetchx-sdk/';
const sdkGuide = 'https://github.com/karthikbala/FetchX/blob/main/clients/python-sdk/README.md';
const scopeText = (scope: string | undefined) => scope === 'any' ? 'any valid API key' : scope ? '`' + scope + '`' : 'none';
const hostedApi = 'https://app.fetchx.ai';
// FetchX's MCP server (src/mcp/server.mjs), signed in to with FetchX's own OAuth.
export const mcpUrl = 'https://mcp.fetchx.ai/mcp';
export const mcpReadUrl = 'https://mcp.fetchx.ai/mcp/read';
const json = (value: unknown) => JSON.stringify(value, null, 2);
const openApiLink: DocBlock = { kind: 'link', label: 'OpenAPI contract (JSON)', href: '/openapi.json' };

const minimal = requestExample(createFetch, 'minimal');
const markdownRequest = requestExample(createFetch, 'markdown');
const succeeded = responseExample(createFetch, 'succeeded');
const failed = responseExample(createFetch, 'failed');
const pending = responseExample(createFetch, 'pending', '202');
const batchRequest = requestExample(createBatch, 'urls');
const batchQueued = responseExample(createBatch, 'queued', '202');

// A JSON value written as a Python literal, for the SDK examples.
function python(value: unknown): string {
  if (value === null) return 'None';
  if (value === true) return 'True';
  if (value === false) return 'False';
  if (Array.isArray(value)) return '[' + value.map(python).join(', ') + ']';
  if (typeof value === 'object') return '{' + Object.entries(value as Record<string, unknown>).map(([key, item]) => JSON.stringify(key) + ': ' + python(item)).join(', ') + '}';
  return JSON.stringify(value);
}

function fetchSnippets(body: Record<string, unknown>): DocSnippet[] {
  return [
    { label: 'cURL', language: 'bash', code: `curl "$FETCHX_URL/v1/fetch" \\
  -H "Authorization: Bearer $FETCHX_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(body)}'` },
    { label: 'JavaScript', language: 'javascript', code: `import {FetchXClient} from './clients/javascript.mjs';

const fetchx = new FetchXClient({url: process.env.FETCHX_URL, token: process.env.FETCHX_TOKEN});
const result = await fetchx.fetch(${JSON.stringify(body)});
if (result.status === 'succeeded') console.log(result.data);
else console.log(result.error.code, result.error.next);` },
    { label: 'Python', language: 'python', code: `from fetchx import FetchX

fx = FetchX()
result = fx.fetch(${python(body)})
if result.ok:
    print(result.data)
else:
    print(result.error_code, result.next_action)` },
  ];
}

const isJson = (operation: (typeof contractOperations)[number]) =>
  Object.values(operation.responses).some(response => 'content' in response && !!response.content?.['application/json'] && 'schema' in response.content['application/json']);

function operationSection(operation: (typeof contractOperations)[number]): DocSection {
  const blocks: DocBlock[] = [{ kind: 'text', text: '`' + operation.method + ' ' + operation.path + '` · '
    + (operation.scope === 'any' ? 'any valid API key.' : operation.scope ? 'key scope `' + operation.scope + '`.' : 'no API key needed.') }];
  if (operation.description) blocks.push({ kind: 'text', text: operation.description });
  const parameters = parameterRows(operation);
  if (parameters.length) blocks.push({ kind: 'table', headers: ['Parameter', 'In', 'Type', 'Required', 'Description'], rows: parameters });
  if (bodyTables.has(operation.operationId)) blocks.push({ kind: 'table', headers: ['Body field', 'Type', 'Required', 'Description'], rows: requestRows(operation) });
  if (operation.method !== 'DELETE' && isJson(operation) && operation.responses['200'] && 'content' in operation.responses['200']
    && operation.responses['200'].content?.['application/json']) {
    blocks.push({ kind: 'table', headers: ['Response field', 'Type', 'Description'], rows: responseRows(operation) });
  }
  blocks.push({ kind: 'table', headers: ['HTTP status', 'Meaning'], rows: statusRows(operation) });
  return { id: operation.operationId, title: operation.summary, blocks };
}

const scopeRows = ['fetch:write', 'fetch:read', 'usage:read'].map(scope => [
  '`' + scope + '`',
  contractOperations.filter(operation => operation.scope === scope).map(operation => '`' + operation.method + ' ' + operation.path + '`').join(', '),
]);

const ladderRows = [
  ['1', 'HTTP, direct', '1'],
  ['2', 'HTTP, datacenter proxy', '1'],
  ['3', 'HTTP, residential IP (a fresh IP after each 429)', '5'],
  ['4', 'Browser (Camoufox), datacenter proxy, on a site that has never blocked FetchX (on one that has, this step comes last)', '10'],
  ['5', 'Browser, residential IP', '25'],
  ['6', 'Browser, another residential IP', '25'],
];

const requestErrorRows = [
  ['400', '`invalid_request`', 'A field is missing or wrong. `error.details.field` names it.'],
  ['400', '`url_not_allowed`', 'FetchX may not fetch this URL. `error.details.reason` says why: not a valid URL, not http or https, a user name or password in it, a port other than 80, 443, 8080 or 8443, a private or reserved IP address, a reserved or local name (localhost, `.local`, `.internal`, `.test`, `.example` and the like, which never resolve on the internet), a FetchX site, a FetchX key in the URL, or a host this FetchX is set not to fetch or whose name points to a private or reserved address. A real name that does not exist is not refused: the request fails with `unreachable`.'],
  ['401', '`unauthorized`', 'The API key is missing, wrong or revoked.'],
  ['401', '`api_key_expired`', 'The API key passed its expiry (`error.details.expired_at`). Change its expiry in the console or make a new key.'],
  ['402', '`insufficient_credits`', 'The balance is below the cheapest step this request could take. `error.details` has the balance and what is needed.'],
  ['402', '`max_credits_too_low`', '`max_credits` is below the cheapest step. Raise it to at least `error.details.min_credits`.'],
  ['402', '`payment_hold`', 'Spending is paused while a payment issue is resolved.'],
  ['402', '`key_limit_reached`', 'The API key’s own credit limit for the day or month has less left than the cheapest step. `error.details` names the limit (`credits_per_day` or `credits_per_month`) and `resets_at`. Nothing was sent or charged.'],
  ['403', '`api_key_scope_forbidden`', 'The key does not have the scope this endpoint needs.'],
  ['404', '`not_found`', 'No request with that id in this project.'],
  ['404', '`capture_not_found`', 'The request was made without `capture`, so it has no network calls to read.'],
  ['404', '`route_not_found`', 'No such route. `error.details` links the docs, the changelog and the status page.'],
  ['409', '`idempotency_conflict`', 'The `idempotency_key` was used before with a different body. Use a new key.'],
  ['409', '`no_next_page`', 'A next page was asked for a request that has none. `error.details.reason` is `failed`, `none_found`, `limit` (the list is too deep to reach again) or `url_not_allowed`.'],
  ['409', '`pending`', 'The request is still running. Wait for it to finish.'],
  ['410', '`route_retired`', 'The route was retired. `error.details.replacement` says what to use, and `retired_in` the version that removed it.'],
  ['410', '`content_expired`', 'The request\'s content expired (7 days) or was deleted, so its body or its next page can no longer be read. Fetch it again.'],
  ['413', '`request_too_large`', 'The request body is over 1 MB.'],
  ['429', '`too_many_requests`', 'The project has too many requests running, or as many browser sessions open as it may: `error.details.limit` is `requests` or `browser_sessions`, with `max` and `running` (see `concurrency` in `GET /v1/me`). Wait `retry_after_seconds`.'],
  ['503', '`unavailable`', 'FetchX cannot take work right now. Wait for `Retry-After` (also `retry_after_seconds`) and resend with the same key.'],
  ['503', '`extract_unavailable`', 'The request asks for `extract`, and FetchX cannot read pages into JSON right now. Nothing was fetched or charged. Wait `retry_after_seconds`, or send it without `extract`.'],
  ['503', '`maintenance`', 'Planned maintenance has paused the API. Nothing was run or charged. Wait for `Retry-After` and resend with the same key; `error.details.status_url` shows progress.'],
  ['400', '`secret_not_allowed_here`', 'The request carries `secrets` together with an option that cannot take them: a screenshot, `extract`, `capture.unmask`, `webhook_url`, or a batch. `error.details.field` names it.'],
  ['409', '`login_exists`', 'The project already has a saved login for that username on that site. `error.details.id` names it: change it with `PATCH /v1/logins/{id}` instead.'],
  ['409', '`login_limit`', 'The project has as many saved logins as it may (`error.details.max`).'],
  ['410', '`not_stored`', 'The request was made with `store: false` (or with `secrets`), so its content was returned once and not kept: it was read already, or 15 minutes went by.'],
  ['404', '`browser_session_not_found`', 'No browser session with that id in this project.'],
  ['410', '`browser_session_closed`', 'The browser session has ended. `GET /v1/browser-sessions/{id}` returns its receipt.'],
  ['404', '`secret_not_found`', 'A fill named a secret the session does not have (`error.details.secret`).'],
  ['403', '`secret_origin_mismatch`', 'The frame a fill would type into is not at one of the origins the secret may be typed into.'],
  ['403', '`secret_insecure`', 'Secrets are typed only into https pages.'],
  ['400', '`secret_request_invalid`', 'The fill was refused; `error.details` says why.'],
  ['400', '`fill_invalid`', 'A fill field is missing or wrong; `error.details.field` names it.'],
  ['409', '`fill_frame_not_found`', 'No frame of the session matches `frame_url`.'],
  ['409', '`fill_failed`', 'The field could not be filled; `error.details.reason` says why.'],
  ['503', '`command_timeout`', 'The session’s browser did not answer in time, so it may not have typed. Retry the fill, or check the page.'],
  ['503', '`browser_worker_unavailable`', 'The machine running the session’s browser cannot be reached, so it may not have typed. Retry the fill, or check the page.'],
].sort((a, b) => Number(a[0]) - Number(b[0]));
const fetchErrorRows = [
  ['`blocked`', 'The site refused every route FetchX was allowed to try: a 403, a challenge page, or a captcha that could not be solved.', '`retry_later` (900 s, or the site’s own wait). With `route` set: `use_auto`.', 'Yes, after the wait. With `use_auto`: no, remove `route` first.'],
  ['`rate_limited`', 'The site returned 429, even after fresh residential IPs.', '`retry_after`, with the site’s own wait (60 s when it gives none)', 'Yes, after the wait'],
  ['`content_missing`', 'The page loaded on every route tried, but without what `expect` asked for, or without a required `extract` field. `data` shows what came back; `data.extract_report` names the fields. Also when every page that came back was empty (no body at all): `attempts[].missing` is `["body"]` and the action is `retry_later`.', '`check_expect` (300 s); empty pages: `retry_later` (300 s)', 'Yes, after the wait, if `expect` and `required` are right for this page. Otherwise fix them first.'],
  ['`login_required`', 'The site asked for a sign-in (a sign-in form, or a 401), and the project has no saved login for it, or the saved login does not cover the host that asked (`error.message` names it). When it asked late, with too little of the request’s time left to sign in, nothing was typed and the action is `retry_later` (5 s).', '`provide_credentials`: save a login with `POST /v1/logins`, or send the site’s cookie or Authorization header. Host not covered: `update_login`, add it to the login’s `other_sites`. Asked late: `retry_later`.', 'No: add a login, credentials or the host first. Asked late: yes, with a higher `timeout_ms` (150000 or more).'],
  ['`login_failed`', 'FetchX sent the saved login and the site did not accept it: its sign-in form came back (`attempts[].sign_in` `rejected`) or it asked for a one-time code (`code_required`). Or the sign-in got no clear answer (`failed`), the site had not answered it by the end of the request’s time (`unanswered`), or the password was never sent (`not_sent`): the form’s button never enabled, or no password form followed the username.', '`update_login` (rejected or code required: FetchX will not type it again until you update it), `check_origins` (the sign-in went on to a host `allow_hosts` leaves out), or `retry_later`', 'With `check_origins`: no, add the host to `allow_hosts` first. With `update_login`: no, check the login by signing in yourself, then `PATCH /v1/logins/{id}`. With `retry_later`: yes, after the wait.'],
  ['`site_error`', 'The site returned a 5xx error.', '`retry_later` (300 s)', 'Yes, after the wait'],
  ['`unreachable`', 'DNS, connection or TLS failed on every route.', '`check_url` (300 s)', 'Yes, once the URL is right, after the wait'],
  ['`url_not_allowed`', 'The site resolves, or redirects, to a private or reserved address.', '`check_url`', 'No: FetchX only fetches public sites'],
  ['`cooling_down`', 'Every route for this site is resting after recent failures, so nothing was sent.', '`retry_after` (300 s, or until the rest ends)', 'Yes, after the wait'],
  ['`route_unavailable`', 'No allowed route can be used, for example `route` names one this service does not have. When FetchX has used its own traffic allowance for that route for now, the action is `retry_later` (3600 s).', '`use_auto`, or `retry_later`', 'With `use_auto`: no, remove `route` or `country` first. With `retry_later`: yes, after the wait.'],
  ['`timeout`', '`timeout_ms` ran out, also when it ran out while one of your `actions` waited (that action’s `data.actions[i].error.code` is `request_timeout`, and `error.details.action_index` names it). `error.details.time_spent_ms` says where the time went, such as `home_page`, `page` and `actions`.', '`raise_timeout`, with `error.next.suggested_timeout_ms`: what this site’s recent successful requests like yours needed, always above the `timeout_ms` that ran out. Or send with `async: true`', 'Yes, with `timeout_ms` at `error.next.suggested_timeout_ms` or more'],
  ['`too_large`', 'The response is over 10 MB, or the rendered page is over 5 MB.', '`render_never` for large files', 'No: send it with `render: never`'],
  ['`uncertain`', 'The outcome is unknown: FetchX restarted while it ran, or the connection dropped after a POST was sent.', 'GET and HEAD: `retry_later` (5 s). Other methods: `recover`.', 'GET and HEAD: yes. Other methods: no, check the site first, because it may have acted on the request.'],
  ['`next_page_missing`', 'A next page reached by clicking or scrolling could not be reached again: when FetchX opened the list, its Next control was gone. The list may have changed.', '`refetch_previous`: fetch the earlier page again, then ask for its next page', 'No: fetch the earlier page again first'],
  ['`extract_unavailable`', 'FetchX could not read the page into JSON: its extraction models or spend allowance were unavailable for now. Not charged.', '`retry_later` (300 s)', 'Yes, after the wait, or without `extract`'],
  ['`secret_egress_blocked`', 'A script, form or redirect would have carried one of the request’s `secrets` to an origin outside its `origins`, so FetchX stopped it and made no further attempt. Not charged.', '`check_origins`', 'No: if that origin should get the secret, add it to the secret’s `origins` (and `allow_hosts`) first'],
  ['`action_failed`', 'One of the request’s `actions` failed (`error.details.action_index`; `data.actions[i].error` says why, such as `selector_not_found` or `timeout`, and `error.message` names the action and what went wrong), or the page did not answer 2xx, so none ran (`page_not_ok`). An action stopped by the request’s own `timeout_ms` fails the request as `timeout` instead. `data` holds the page as it was then. Not charged.', '`fix_actions`', 'No: fix the action first'],
];

export const docPages: DocPage[] = [
  {
    slug: '',
    title: 'Quickstart',
    description: 'Get any public URL with one call. FetchX picks the route and charges only when it gets the data.',
    group: 'Getting started',
    sections: [
      {
        id: 'set-up',
        title: 'Set up',
        blocks: [
          { kind: 'text', text: 'Sign up: your workspace opens with a Default project and trial credits. Create an API key under API keys. The key is shown once: keep it in your server environment.' },
          { kind: 'link', label: 'Create an account', href: '/signup' },
          { kind: 'code', title: 'Environment', snippets: [{ label: 'Shell', language: 'bash', code: `export FETCHX_URL='${hostedApi}'\nexport FETCHX_TOKEN='fxk_...'` }] },
          { kind: 'text', text: 'Any HTTP client works. In Python, the SDK (`pip install fetchx-sdk`) waits for slow pages, resends safely and caps what you spend; in JavaScript, a one-file client does the waiting and resending.' },
          { kind: 'link', label: 'SDKs and clients', href: '/docs/sdks' },
          { kind: 'text', text: 'Working in an AI assistant or coding agent? [Install FetchX Studio](/docs/mcp) to give it FetchX’s tools through MCP, with no code and no key to copy.' },
        ],
      },
      {
        id: 'fetch',
        title: 'Fetch a URL',
        blocks: [
          { kind: 'text', text: 'Only `url` is required. FetchX starts with the cheapest route, moves to a residential IP or a browser when the site blocks it, and remembers what worked for that site so the next request starts there.' },
          { kind: 'code', title: 'POST /v1/fetch', snippets: fetchSnippets(minimal) },
          { kind: 'text', text: '`formats` picks what comes back: the raw `body` (the default when you leave `formats` out), markdown, plain text, links, page metadata, a screenshot, or for a JSON API its `skeleton`: every field with its type, array sizes and a one-element sample, a few KB however large the body. The body is only returned when you list it, so ask for what you will use. For structured data from a page, use `extract`.' },
          { kind: 'code', title: 'Markdown from a page that needs a browser', snippets: fetchSnippets(markdownRequest) },
        ],
      },
      {
        id: 'result',
        title: 'Read the result',
        blocks: [
          { kind: 'text', text: 'A fetch that ran answers HTTP 200 with `status: succeeded` or `status: failed`. `data` holds what the site answered, `attempts` lists every route tried, and `credits.charged` is what it cost: 0 unless it succeeded. `credits.balance` is what the project has left, and `credits.breakdown` shows how the charge was made up.' },
          { kind: 'text', text: '`page_status` says what the page was: `content`, `not_found` (the site’s real 404), `empty`, `challenge`, `login_required` (the site asked for a sign-in) or `error`. `challenge` names any bot wall FetchX met on the way, such as `cloudflare` or `datadome`, and whether it got past it by rotating IPs, solving a captcha or waiting.' },
          { kind: 'text', text: 'Read walls from `page_status` and `challenge`, not from the HTTP status in `data.status_code` or `attempts[].status_code`. A wall can come with any status: a bot check that a site shows after a form is sent often answers 200, while one in front of the page usually answers 403. Each attempt that met one says `blocked` or `rate_limited` in `attempts[].result`, whatever its status.' },
          { kind: 'text', text: 'An attempt whose `result` is `not_admitted` never reached the site, so it is not counted and costs nothing. `attempts[].code` says why: no browser was free (`browser_capacity`), the proxy provider refused the host or the connection (`provider_*`, `proxy_connect_*`), or the request never got out through its exit IP (`source_timeout`: a dead or very slow residential exit, given about 10 seconds). It still takes time, usually 10 to 20 seconds, and FetchX goes on with a fresh exit; leave room for one or two in `timeout_ms`.' },
          { kind: 'text', text: '`warnings` lists things worth changing about a request that still worked, and is empty otherwise. `timeout_tight` means it used at least 80% of its `timeout_ms`, or this site’s requests like it usually do: send `suggested_timeout_ms` or more next time, so the next one does not run out.' },
          { kind: 'code', title: 'Succeeded', snippets: [{ label: 'JSON', language: 'json', code: json(succeeded) }] },
          { kind: 'text', text: 'A failed fetch says what happened and what to do next, in `error.next`. It is never charged.' },
          { kind: 'code', title: 'Failed', snippets: [{ label: 'JSON', language: 'json', code: json(failed) }] },
          { kind: 'link', label: 'All request options', href: '/docs/fetch' },
          { kind: 'link', label: 'Errors and next steps', href: '/docs/errors' },
        ],
      },
      {
        id: 'retries',
        title: 'Retry safely',
        blocks: [
          { kind: 'text', text: 'Send an `idempotency_key` with each request (the SDKs add one for you). If a response is lost, or the call gets 429 or 503, send the same body with the same key: FetchX returns the first result and charges once. The same key with a different body is refused with 409.' },
          { kind: 'text', text: 'A key keeps its first result for 90 days, failures included, and never runs the fetch again. To try a failed fetch again, read `error.next`: when `retry_with_new_key` is true, wait `retry_after_seconds` (when given) and send it with a new key. When it is false, the same request would fail the same way, so change it as `next.action` says first.' },
          { kind: 'link', label: 'Every error and when to retry', href: '/docs/errors' },
        ],
      },
    ],
  },
  {
    slug: codingAgentGuideSlug,
    title: 'FetchX for coding agents',
    description: 'Connect a coding agent to FetchX, through its MCP server or a key from Connect, make one fetch and check the result.',
    group: 'Getting started',
    // Read through for every minor API version: test/docs-coding-agents.test.mjs.
    reviewed: { date: '2026-12-22', apiVersion: '1.34.0' },
    sections: [
      {
        id: 'copy-prompt',
        title: 'Copy the prompt into your coding agent',
        blocks: [
          { kind: 'text', text: 'Paste this into your agent and tell it the URL and what you want back. If your agent already downloaded this guide, start at "Choose how to connect".' },
          { kind: 'text', text: 'To give your assistant FetchX’s tools and Studio’s crawler-building skills instead, without writing code against the API, [install FetchX Studio](/docs/mcp) (MCP server, Codex and Claude Code plugins).' },
          { kind: 'code', title: 'FetchX onboarding prompt', snippets: [{ label: 'Plain text', language: 'text', code: codingAgentPrompt }], omitFromMarkdown: true },
        ],
      },
      {
        id: 'choose',
        title: 'Choose how to connect',
        blocks: [
          { kind: 'text', text: 'Both connections use workspace credits for successful hosted fetches. Studio’s local tools, `account` and `estimate` use no credits.' },
          { kind: 'table', headers: ['When', 'Use'], rows: [
            ['The agent reads pages for the user in its own chat, and supports MCP', 'FetchX Studio’s MCP server at `' + mcpUrl + '`: `fetch_page`, `extract_data`, `fetch_many`, `account` and `estimate` (what a job would cost and whether it fits), plus local crawler-building tools for agents that can run commands. Sign in through FetchX Connect when the client prompts you. Every answer ends with `next_step`: when `next_step.owner` is `agent`, make the call in `next_step.resume`; when it is `user`, tell the user `next_step.tell_user`, ask `next_step.ask_user` with its `next_step.url`, and wait for their answer. If the user chooses to spread a job over several days at a credit limit, read only what the limit leaves each day (`estimate` shows what is left) and carry on after it resets. Claude Code, Codex, Cursor, Gemini CLI, Cline, Claude and ChatGPT connect as the MCP page shows.'],
            ['The agent writes code that calls FetchX (a script, a crawler, an app)', 'The API with a key from Connect: steps 1 to 3 below. In Python, the SDK (`pip install fetchx-sdk`) waits, resends safely and caps spending for you.'],
          ] },
          { kind: 'link', label: 'Install FetchX Studio (MCP)', href: '/docs/mcp' },
          { kind: 'link', label: 'SDKs and clients', href: '/docs/sdks' },
        ],
      },
      {
        id: 'get-a-key',
        title: '1. Get a key',
        blocks: [
          { kind: 'text', text: 'If `FETCHX_URL` and `FETCHX_TOKEN` are already set, go to step 2. Otherwise run the Connect helper (Node.js 24) around the agent command. It shows a link and a short code; the user opens the link, signs in or signs up, checks that the page shows the same code, and approves within 20 minutes. The key goes in a project named after `--client-name` (made the first time), or another project the user picks, and spends the workspace’s credits. The helper then starts the command with `FETCHX_URL` and `FETCHX_TOKEN` set. The key can send and read requests and read usage, up to the credit limits asked for (`--credits-per-day`, `--credits-per-month`, `--expires-in-days`) and approved by the user.' },
          { kind: 'code', title: 'Download the helper and connect', snippets: [
            { label: 'Shell', language: 'bash', code: `curl --fail --silent --show-error --proto '=https' --output connect-client.mjs https://fetchx.ai/connect-client.mjs
node ./connect-client.mjs --client-name Codex --credits-per-day 500 -- codex` },
            { label: 'Python SDK', language: 'bash', code: `pip install fetchx-sdk
python -m fetchx connect --client-name Codex --credits-per-day 500` },
          ] },
          { kind: 'text', text: '`python -m fetchx connect` saves the key in an owner-only file that `FetchX()` reads, instead of starting a command. Without Connect, the user creates a key under API keys and stores it as the secret `FETCHX_TOKEN`, with `FETCHX_URL` set to `' + hostedApi + '`.' },
          { kind: 'note', title: 'Keep the key private', text: 'Share only the Connect link and its short code. Keep the key out of chat, command arguments, files and logs, and send it only to `FETCHX_URL`.' },
        ],
      },
      {
        id: 'fetch',
        title: '2. Fetch once',
        blocks: [
          { kind: 'text', text: 'A fetch can use credits, so confirm the URL with the user first. Send it once with an `idempotency_key` you keep. The call waits up to 60 seconds; a page that takes longer (a browser, a captcha) answers 202 with `status: pending`, so read it with `GET /v1/fetch/{id}` every few seconds until it is `succeeded` or `failed`. The Python SDK does that wait for you.' },
          { kind: 'code', title: 'POST /v1/fetch', snippets: [
            { label: 'Node.js', language: 'javascript', code: `const auth = {Authorization: 'Bearer ' + process.env.FETCHX_TOKEN};
const key = crypto.randomUUID();
let response = await fetch(process.env.FETCHX_URL + '/v1/fetch', {
  method: 'POST',
  headers: {...auth, 'Content-Type': 'application/json'},
  body: JSON.stringify({url: 'https://shop.example.com/p/42', formats: ['markdown'], only_main_content: true, idempotency_key: key}),
  signal: AbortSignal.timeout(90_000),
});
let result = await response.json();
for (let polls = 0; result.status === 'pending' && polls < 60; polls++) {
  await new Promise(resolve => setTimeout(resolve, 5_000));
  response = await fetch(process.env.FETCHX_URL + '/v1/fetch/' + result.id, {headers: auth, signal: AbortSignal.timeout(30_000)});
  result = await response.json();
}
console.log(response.status, result.status, result.error?.next ?? result.data?.markdown?.slice(0, 500));` },
            { label: 'Python SDK', language: 'python', code: `from fetchx import FetchX

fx = FetchX()  # FETCHX_URL and FETCHX_TOKEN, or the key Connect saved
result = fx.fetch(url="https://shop.example.com/p/42", formats=["markdown"], only_main_content=True)
print(result.status, result.next_action if result.failed else result.markdown[:500])` },
          ] },
        ],
      },
      {
        id: 'check',
        title: '3. Check the result and report',
        blocks: [
          { kind: 'text', text: '`status: succeeded` means the site gave its real answer; check `data.markdown` or `data.body` against what the user asked for. Pass `expect` (a selector or text the page must show) and FetchX checks it for you and never charges for a page without it. `status: failed` comes with `error.next.action`: follow it rather than guessing, and retry with a new key only when `error.next.retry_with_new_key` is true. A lost response is resent with the same key and body, which returns the first result and is never charged twice. Report the outcome before doing more work.' },
          { kind: 'text', text: 'When `login_required` comes with `update_login`, the site’s sign-in asked for the password on a host the saved login does not cover, and `error.message` names it. Ask the user whether they know that host as part of the site’s own sign-in. Only when they say yes, add it to the login’s `other_sites` with `PATCH /v1/logins/{id}` (and to `allow_hosts` if you send it). Don’t save a second login or change the password for it. Never ask for a password in chat.' },
          { kind: 'text', text: 'Useful next: `only_main_content` keeps the page’s header, footer and menus out of `data.markdown`; `extract` with a JSON Schema returns fields in `data.extract` instead of a page; `max_credits` caps what one request may cost; `POST /v1/batches` takes many URLs at each site’s pace instead of a loop. `session` keeps a chain of requests that shares cookies, such as a page and then its API, on one IP. A crawler that runs its own HTTP client and meets a reCAPTCHA, Turnstile or text captcha can have FetchX solve just that with `POST /v1/captchas`, charged only when solved. A key made for one task can revoke itself with `DELETE /v1/me` when the work is done.' },
          { kind: 'link', label: 'Errors and next steps', href: '/docs/errors' },
          { kind: 'link', label: 'Every request option', href: '/docs/fetch' },
        ],
      },
    ],
  },
  {
    slug: 'mcp',
    title: 'Connect FetchX Studio to your AI agent',
    description: 'Use FetchX Studio to read a page or extract records as JSON. If your agent can run commands on your computer, it can also build a reusable crawler.',
    navTitle: 'FetchX Studio (MCP)',
    seoTitle: 'FetchX Studio | Web Scraping MCP Server for AI Agents',
    seoDescription: 'Set up FetchX Studio in Codex, Claude Code, ChatGPT or Cursor. Check your MCP connection and see which tools use credits.',
    group: 'Getting started',
    prompt: { ...studioPromptCard, text: studioInstallPrompt },
    sections: [
      {
        id: 'overview',
        title: 'What it does',
        blocks: [
          { kind: 'text', text: 'FetchX Studio is a hosted Model Context Protocol (MCP) server over Streamable HTTP. The Studio kit checks local crawler results against the source page.' },
        ],
      },
      {
        id: 'connect',
        title: 'Connect your agent',
        blocks: [
          { kind: 'link', label: 'Codex', href: '/docs/mcp#codex' },
          { kind: 'link', label: 'Claude Code', href: '/docs/mcp#claude-code' },
          { kind: 'link', label: 'ChatGPT', href: '/docs/mcp#chatgpt' },
          { kind: 'link', label: 'Cursor', href: '/docs/mcp#cursor' },
          { kind: 'link', label: 'Gemini CLI', href: '/docs/mcp#gemini-cli' },
          { kind: 'link', label: 'Other clients', href: '/docs/mcp#other-clients' },
          { kind: 'text', text: '`' + mcpUrl + '` is the full server. It offers nine tools, including `studio_start` and the other crawler-building tools.' },
          { kind: 'text', text: '`' + mcpReadUrl + '` is the reading endpoint. It offers five tools for hosted reads, account details and estimates.' },
          { kind: 'text', text: 'A plugin can bundle skills and configure a server for you. You can also register the remote server directly to use its tools.' },
          { kind: 'text', text: 'In Codex and Claude Code, the FetchX Studio plugin adds three skills that teach the agent to build, repair and use crawlers: `build-crawler`, `fix-crawler` and `read-web-data`. The tools work without them, so check the connection and the skills separately.' },
          { kind: 'note', title: 'For agents installing this', text: 'Check the client’s existing connections and skills first, and reuse one that already points at `' + mcpUrl + '` under any name. Keep unrelated settings, and ask before replacing a connection named fetchx that points somewhere else. Leave sign-in and permission prompts to the user: never ask for a password, API key, access token or OAuth callback in chat, and never paste configuration into it. If a client’s plugin can’t be installed, connect the MCP server alone. Verify as [Check that it works](#verify) says, without fetching a page, running downloaded code or spending credits, and report the connection, the skills and sign-in separately.' },
          { kind: 'note', title: 'Prompt to check your connection without using credits', text: '“List the FetchX tools visible in this client without calling any of them. Is `studio_start` visible? If the list may be filtered, tell me where to check the configured server URL.”' },
          { kind: 'text', text: 'Listing tools fetches no pages. Both endpoints list `extract_data` and `estimate`. If `studio_start` is missing, check the configured server URL before changing your setup. The client may have filtered it out.' },
        ],
      },
      {
        id: 'codex',
        title: 'Codex',
        blocks: [
          { kind: 'text', text: 'Tested with Codex CLI ' + codexCliTested + '. The plugin carries the skills only; the server is added once with `codex mcp add`, so running these steps again never adds a second connection.' },
          { kind: 'code', title: '1. Check what is there', snippets: [{ label: 'Shell', language: 'bash', code: codexCheck }] },
          { kind: 'text', text: 'Reuse a server whose URL is `' + mcpUrl + '`, whatever its name, and skip step 3. If a server named fetchx points somewhere else, keep it and ask before replacing it, or use another name: `codex mcp add` replaces a server of the same name without asking.' },
          { kind: 'code', title: '2. Add the Studio skills', snippets: [{ label: 'Shell', language: 'bash', code: codexSkills }] },
          { kind: 'code', title: '3. Add the MCP server', snippets: [{ label: 'Shell', language: 'bash', code: codexServer(mcpUrl) }] },
          { kind: 'text', text: 'Step 3 alone is the whole setup for tools without the skills. If the marketplace can’t be reached, keep the server and report “MCP connected, Studio skills unavailable”.' },
          { kind: 'code', title: '4. Sign in to FetchX', snippets: [{ label: 'Shell', language: 'bash', code: codexLogin }] },
          { kind: 'text', text: 'It opens FetchX’s Connect page in the browser, where the user reviews the workspace and limits and approves. Add `--no-browser` to the login command on a machine without a browser, and use the server’s own name if it isn’t fetchx. Studio’s tools work before sign-in. Then start a new Codex session, which loads the skills and the server, and check them as [Check that it works](#verify) says: a command that printed success is not proof.' },
          { kind: 'code', title: 'Update', snippets: [{ label: 'Shell', language: 'bash', code: codexUpdate }] },
          { kind: 'code', title: 'Remove', snippets: [{ label: 'Shell', language: 'bash', code: codexRemove }] },
          { kind: 'text', text: 'In order: the skills (your MCP servers stay), the sign-in saved on this computer, the server entry and the marketplace. Each command touches only its own part, so a server you added before stays until you remove it. To end the sign-in on FetchX’s side too, revoke the connection’s key in the console.' },
          { kind: 'link', label: 'The Codex plugin on GitHub', href: 'https://github.com/karthikbala/FetchX/tree/main/plugins/fetchx-studio-codex' },
        ],
      },
      {
        id: 'claude-code',
        title: 'Claude Code',
        blocks: [
          { kind: 'text', text: 'The plugin adds skills for building and fixing crawlers and reading pages, the `route-finder` agent, and the full server as `fetchx-studio`: all nine tools, Studio’s own tools included, so `/mcp` shows nine. The Studio kit comes from the server when a crawler is first built, so it is always the latest. The FetchX Studio plugin in Claude’s directory is a smaller version that uses `' + mcpReadUrl + '` and its five tools.' },
          { kind: 'code', title: 'Install the plugin or add the full server', snippets: [
            { label: 'Plugin', language: 'text', code: claudePluginCommand },
            { label: 'Plugin (shell)', language: 'bash', code: 'claude plugin install fetchx-studio --marketplace karthikbala/FetchX' },
            { label: 'Full server (shell)', language: 'bash', code: 'claude mcp add --transport http fetchx ' + mcpUrl },
          ] },
          { kind: 'text', text: 'The `claude mcp add` command registers the same full server as `fetchx`, without the skills. Use one or the other: with both, every tool appears twice. Check first with `claude mcp list` and `claude plugin list`. To sign in, run `/mcp` and select the server you configured. `claude plugin details fetchx-studio` shows the plugin’s three skills, its agent and its server.' },
          { kind: 'link', label: 'The Claude Code plugin on GitHub', href: 'https://github.com/karthikbala/FetchX/tree/main/plugins/fetchx-studio-direct' },
        ],
      },
      {
        id: 'chatgpt',
        title: 'ChatGPT',
        blocks: [
          { kind: 'text', text: 'If your workspace allows custom MCP servers, open Plugins → + → Add custom MCP server in ChatGPT on the web. Name it FetchX Studio, enter `' + mcpUrl + '` under Connection, and choose OAuth.' },
          { kind: 'text', text: 'Review the requested access and the discovered tools. Look for `studio_start` and confirm the full URL under Connection. Use Connect to sign in when prompted.' },
          { kind: 'text', text: 'ChatGPT gets the tools, not Studio’s skills or a terminal: it reads pages with `extract_data` and `fetch_page` instead of building a crawler on your computer.' },
          { kind: 'link', label: 'Scrape a product table to CSV with ChatGPT', href: '/guides/chatgpt-web-scraping-csv' },
          { kind: 'link', label: 'ChatGPT availability and setup options', href: 'https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt' },
        ],
      },
      {
        id: 'cursor',
        title: 'Cursor',
        blocks: [
          { kind: 'text', text: 'Not verified in Cursor by FetchX yet. Install FetchX Studio from Customize → Marketplace, or add the full server to your project’s `.cursor/mcp.json`. If the file already lists servers, add the `fetchx` entry under `mcpServers`.' },
          { kind: 'code', title: 'Project MCP settings', snippets: [{ label: 'JSON', language: 'json', code: json({ mcpServers: { fetchx: { url: mcpUrl } } }) }] },
          { kind: 'text', text: 'Check that FetchX is enabled in Cursor’s MCP settings and look for `studio_start` in its tools. For a manual setup, confirm the URL in `.cursor/mcp.json`.' },
          { kind: 'text', text: 'FetchX’s sign-in returns only to an https or local (`http://localhost`) address. If your Cursor version signs in through a `cursor://` address, send an API key instead, as [Sign-in and API keys](#credentials) shows.' },
        ],
      },
      {
        id: 'gemini-cli',
        title: 'Gemini CLI',
        blocks: [
          { kind: 'code', title: 'Install the Gemini CLI extension', snippets: [{ label: 'Shell', language: 'bash', code: 'gemini extensions install https://github.com/karthikbala/FetchX' }] },
          { kind: 'text', text: 'Tested with Gemini CLI 0.73.0. The extension adds the server and a short guide to the tools; installing it again leaves the one copy. Check with `gemini extensions list` (fetchx, with the MCP server fetchx), then `/mcp` in a session.' },
        ],
      },
      {
        id: 'other-clients',
        title: 'Other clients',
        blocks: [
          { kind: 'text', text: 'In Claude.ai, Claude Desktop and Cowork, the FetchX Studio connector in the directory uses `' + mcpReadUrl + '`. You can add a custom connector with the full server URL for the Studio tools. Cowork can also use the local Studio kit when it can run commands.' },
          { kind: 'text', text: 'In Cline, add a remote `streamableHttp` server with the full server URL, then sign in when prompted. Other clients with remote MCP connect the same way, with Streamable HTTP and OAuth 2.1; configuration keys differ, so see your client’s MCP help. Cline and other clients are not verified by FetchX yet.' },
          { kind: 'code', title: 'Remote MCP server', snippets: [{ label: 'JSON', language: 'json', code: json({ mcpServers: { fetchx: { type: 'http', url: mcpUrl } } }) }] },
          { kind: 'link', label: 'Install notes for Cline and other agents', href: 'https://github.com/karthikbala/FetchX/blob/main/llms-install.md' },
        ],
      },
      {
        id: 'verify',
        title: 'Check that it works',
        blocks: [
          { kind: 'text', text: 'None of these checks fetches a page or spends credits. Start a new session first (or reload the client’s MCP servers), and report the connection, the skills and sign-in separately: tools can work while the skills are missing.' },
          { kind: 'table', headers: ['Check', 'Expected'], rows: [
            ['Tools at `' + mcpUrl + '`', '9: `studio_start`, `site_blocked`, `coach`, `save_recipe`, `fetch_page`, `extract_data`, `fetch_many`, `account` and `estimate`.'],
            ['Tools at `' + mcpReadUrl + '`', '5: `fetch_page`, `extract_data`, `fetch_many`, `account` and `estimate` (Claude’s plugin and directory listing).'],
            ['Skills (Codex and Claude Code plugins)', '`build-crawler`, `fix-crawler` and `read-web-data` are enabled; in Codex they show as `fetchx-studio:build-crawler` and so on. Listing tools can’t show skills.'],
            ['Studio, optional', 'Call `studio_start` and read the kit version and checksum it returns. Stop there: don’t download or run the kit.'],
            ['Sign-in, optional', 'After the user approves sign-in, `account` shows the balance and this connection’s limits, free. Don’t print balances or tokens in logs.'],
          ] },
          { kind: 'text', text: 'If sign-in was cancelled, the tools are still listed and Studio’s tools still work; FetchX’s tools say sign-in is needed. Report that, rather than success.' },
        ],
      },
      {
        id: 'credentials',
        title: 'Sign-in and API keys',
        blocks: [
          { kind: 'text', text: 'Sign in through FetchX Connect to use the tools that access your workspace. Depending on the client, you can sign in during setup or when a tool first needs your account. OAuth 2.1 clients use PKCE and either Client ID Metadata Documents or dynamic registration.' },
          { kind: 'text', text: 'When you approve the connection in FetchX Connect, you can set daily and monthly credit limits. The console shows requests in the connection’s project. Revoke its key there to disconnect.' },
          { kind: 'text', text: 'A client without OAuth can use a project API key from the FetchX console or Connect. Store the key in `FETCHX_TOKEN` and send it as an Authorization bearer token. Set a daily credit limit on the key and keep it out of chat.' },
          { kind: 'code', title: 'With an API key', snippets: [
            { label: 'Claude Code', language: 'bash', code: 'claude mcp add --transport http fetchx ' + mcpUrl + ' \\\n  --header "Authorization: Bearer $FETCHX_TOKEN"' },
            { label: 'Codex', language: 'bash', code: 'codex mcp add fetchx --url ' + mcpUrl + ' --bearer-token-env-var FETCHX_TOKEN' },
          ] },
        ],
      },
      {
        id: 'tools',
        title: 'Tools',
        blocks: [
          { kind: 'text', text: 'The four Studio tools are free and need no sign-in. Of the tools that need your FetchX account, `account` and `estimate` are free. Hosted reads and extraction use workspace credits for successful fetches.' },
          { kind: 'table', headers: ['Tool', 'Sign-in', 'Cost', 'What it does'], rows: [
            ['`studio_start`', 'None', 'Free', 'Returns a link and checksum for the Studio kit, a Python file you run locally with uv. The kit checks results against the page and writes a crawler that runs without an LLM.'],
            ['`site_blocked`', 'None', 'Free', 'For a site that needs FetchX to get the data: why, the free options left, what FetchX would cost, and what already worked there.'],
            ['`coach`', 'None', 'Free', 'The next step on a site that needs FetchX, after a kit step through FetchX.'],
            ['`save_recipe`', 'None', 'Free', 'Shares a recipe that worked on a site that needs FetchX (without your own values, cookies or secrets) so the next user of that site starts from it.'],
            ['`fetch_page`', 'Required', 'Fetch credits', 'One page as Markdown, text, HTML, links or a screenshot. Read a long result in parts with `fetch_id` and `offset`, or check a pending result with `fetch_id`.'],
            ['`extract_data`', 'Required', 'Fetch + extraction credits', 'Extracts fields into JSON by name, with descriptions, or with a JSON schema. Use `many` for records on a list page. Missing values return null.'],
            ['`fetch_many`', 'Required', 'Fetch credits per page', 'Fetches up to 100 URLs as a batch, paced per site. Read the finished pages with `batch_id` and `cursor`.'],
            ['`account`', 'Required', 'Free', 'Shows the workspace balance, the connection’s credit limits and remaining allowance, and current prices.'],
            ['`estimate`', 'Required', 'Free', 'Estimates the cost of a job, checks it against the balance and credit limits, and suggests a way to collect the pages. It fetches nothing.'],
          ] },
          { kind: 'text', text: 'Extraction adds 10 credits for every 25,000 tokens of page text read, rounded up. Polling or reading existing fetch and batch results is free.' },
          { kind: 'text', text: 'A call resent within 10 minutes with the same arguments returns the first result and is charged once: the repeat says `credits: 0` and `reused: true`, and `fresh: true` asks for a new copy. Failed pages are free and come back with FetchX’s advice in `next`.' },
          { kind: 'text', text: 'Every answer of FetchX’s tools ends with `next_step`: the `action` that comes next and its `owner`. When the owner is `agent`, the agent makes the call in `resume` (a tool and its arguments, or the same call with a `change`) by itself. When it is `user`, the agent tells you `tell_user`, asks you `ask_user` and waits: `url` is the FetchX page to do it on, such as the app’s key with a new daily limit filled in for you to save, or the credits page with the smallest pack that covers the job picked. A sign-in that asks for the password on a host your saved login does not cover is always yours: the agent names the host and asks whether you know it. In ChatGPT and Codex, `url` opens your FetchX account page instead.' },
          { kind: 'text', text: 'For a job over a connection’s credit limit, the question offers the ways on that can work. You can raise the limit, wait for the reset, or, when the job needs more than a whole day’s limit, spread it over several days at the current limit. When its pages come over plain HTTP, a crawler on your computer is offered too. When a page fails under a `max_credits` cap, the question says what the ways above the cap cost at least per page. If you choose to spread a job, the agent reads what the limit leaves each day (`estimate` shows it in `room`) and carries on after the reset.' },
          { kind: 'text', text: 'In Claude and ChatGPT, `extract_data` shows its records as a card in the chat (an MCP App): the records as a table with their cost and the fields the page did not show, links that open in your browser, Copy as CSV, and a button that asks the assistant to build a crawler for the page. The card loads nothing from the network.' },
        ],
      },
      {
        id: 'protocol',
        title: 'Protocol details',
        blocks: [
          { kind: 'text', text: 'Protocol versions 2026-07-28 (with `server/discover`) and 2025-03-26 to 2025-11-25 (with `initialize`). Answers are JSON; there are no sessions or event streams. Connecting, listing tools and Studio’s tools need no token. A FetchX tool called without one answers `401` with `WWW-Authenticate` naming `https://mcp.fetchx.ai/.well-known/oauth-protected-resource/mcp` (`…/mcp/read` at `/mcp/read`), and the authorization server’s metadata is at `https://mcp.fetchx.ai/.well-known/oauth-authorization-server`; ChatGPT, which starts account linking from a tool result, gets an `isError` result whose `_meta[\"mcp/www_authenticate\"]` carries the same challenge. A token that is sent and not valid always gets `401`. Access tokens last an hour and work only at `/mcp` and `/mcp/read`; refresh tokens rotate on each use.' },
          { kind: 'text', text: 'FetchX Studio is listed in the Official MCP Registry as `ai.fetchx/fetchx-studio`, and on Glama.' },
          { kind: 'link', label: 'FetchX Studio on Glama', href: 'https://glama.ai/mcp/connectors/ai.fetchx/fetchx-studio' },
        ],
      },
    ],
  },
  {
    slug: 'sdks',
    title: 'SDKs and clients',
    description: 'The Python SDK on PyPI, the one-file JavaScript client, and what they handle for you.',
    group: 'Getting started',
    sections: [
      {
        id: 'python',
        title: 'Python SDK',
        blocks: [
          { kind: 'text', text: '`fetchx-sdk` is on PyPI for Python 3.9 and newer: a synchronous and an asyncio client (`AsyncFetchX`), typed results, and an in-memory `FakeFetchX` for tests that run without the network. `FetchX()` reads `FETCHX_TOKEN` (and `FETCHX_URL` when set) from the environment, or the key Connect saved.' },
          { kind: 'code', title: 'Install', snippets: [{ label: 'Shell', language: 'bash', code: 'pip install fetchx-sdk' }] },
          { kind: 'code', title: 'Fetch a page', snippets: [
            { label: 'Python', language: 'python', code: `from fetchx import FetchX

fx = FetchX()
result = fx.fetch(url="https://shop.example.com/p/42", formats=["markdown"])
if result.ok:
    print(result.markdown, result.credits, result.step)
else:
    print(result.error_code, result.next_action, result.retry_with_new_key)` },
          ] },
          { kind: 'table', headers: ['What it handles', 'How'], rows: [
            ['Waiting', '`fetch()` and `next()` wait through 202 answers, polling until the result is in (up to 10 minutes unless you set `max_wait`).'],
            ['Safe resends', 'Every request carries an `idempotency_key`, made for you when you give none. After a lost answer, a 429 or a 503, the same body is sent again with the same key, so it runs and is charged once.'],
            ['Failures', 'A refused call raises `FetchXError` with its `code`. A fetch that ran and failed is returned, with `error_code` and `next_action`; `FetchX(retry_failed=2)` retries it with a new key when `retry_with_new_key` says that can help.'],
            ['Pacing', 'Single fetches to the same site take turns, across threads and tasks (`per_site`), while other sites run alongside. Batches are paced by FetchX.'],
            ['Spending', '`FetchX(max_credits=60)` caps each request; `spend_limit` caps what the client may spend in all, and raises `SpendLimitReached` before anything is sent.'],
            ['The rest of the API', 'Next pages, batches (`run_batch`), network capture, estimates, balance, `me()`, prices, feedback, saved logins and browser sessions, with an `on_call` hook after every call.'],
          ] },
          { kind: 'link', label: 'fetchx-sdk on PyPI', href: pypi },
          { kind: 'link', label: 'The Python SDK guide', href: sdkGuide },
        ],
      },
      {
        id: 'connect',
        title: 'Get a key with Connect',
        blocks: [
          { kind: 'text', text: '`connect()` asks the user to approve your tool on fetchx.ai, with the credit limits you ask for, and saves the key in an owner-only file (`~/.config/fetchx/credentials`) that `FetchX()` reads when `FETCHX_TOKEN` is not set. An agent whose tool calls must return quickly uses `connect_start()` and then `connect_finish()`; from a shell, `python -m fetchx connect`.' },
          { kind: 'code', title: 'Connect from Python', snippets: [{ label: 'Python', language: 'python', code: `from fetchx import FetchX, connect

connect(client_name="My crawler", limits={"credits_per_day": 500, "expires_in_days": 30}, save=True)
fx = FetchX()
print(fx.me().project_id)` }] },
          { kind: 'link', label: 'How Connect works', href: '/docs/authentication#connect' },
        ],
      },
      {
        id: 'javascript',
        title: 'JavaScript client',
        blocks: [
          { kind: 'text', text: '`clients/javascript.mjs` is one file with no dependencies, for Node.js and other runtimes with `fetch`: copy it into your project. It waits through 202 answers, resends with the same key after a lost answer, a 429 or a 503, and has a method for every endpoint, batches, saved logins and browser sessions included. `connect-client.mjs` runs a command with a key the user approved (see the coding agent guide).' },
          { kind: 'code', title: 'Fetch with the JavaScript client', snippets: [{ label: 'JavaScript', language: 'javascript', code: `import {FetchXClient} from './clients/javascript.mjs';

const fetchx = new FetchXClient({url: process.env.FETCHX_URL, token: process.env.FETCHX_TOKEN});
const result = await fetchx.fetch({url: 'https://shop.example.com/p/42', formats: ['markdown']});
console.log(result.status, result.error?.next ?? result.data.markdown);` }] },
          { kind: 'link', label: 'The clients on GitHub', href: 'https://github.com/karthikbala/FetchX/tree/main/clients' },
        ],
      },
      {
        id: 'http',
        title: 'Any HTTP client',
        blocks: [
          { kind: 'text', text: 'The API is JSON over HTTPS, so any language works without an SDK. Send `Authorization: Bearer fxk_...`, keep the `idempotency_key` you send so a lost answer can be resent safely, and act on `error.next` when a fetch fails. The OpenAPI contract describes every route and can generate a client.' },
          openApiLink,
        ],
      },
    ],
  },
  {
    slug: 'authentication',
    title: 'Authentication and keys',
    description: 'Project API keys, their scopes, rotation, and the Connect flow for agents.',
    group: 'Getting started',
    sections: [
      {
        id: 'bearer',
        title: 'Send your key',
        blocks: [
          { kind: 'text', text: 'Every API call sends `Authorization: Bearer fxk_...`. A key belongs to one project, and its requests, results and usage are that project’s. Credits are the workspace’s: one balance that every project in it spends. A missing or revoked key returns 401; a key without the endpoint’s scope returns 403.' },
          { kind: 'table', headers: ['Scope', 'Endpoints'], rows: scopeRows },
          { kind: 'text', text: '`GET /v1/me` works with any valid key, whatever its scopes. It says which workspace, project and key are calling and what the key may do, so a tool can check a key before it starts. `project_id` stays the same when a key is rotated or replaced; use it to recognise the customer. `workspace_id` names the balance the key spends.' },
          { kind: 'text', text: '`DELETE /v1/me` revokes the calling key, whatever its scopes: for a key that leaked, or a tool done with the key it was given. It answers `revoked`, `key_id` and `revoked_at`, and the key’s next call is `401`, as after a revoke in the console.' },
        ],
      },
      operationSection(getMe),
      {
        id: 'lifecycle',
        title: 'Create, rotate and revoke',
        blocks: [
          { kind: 'text', text: 'Keys are created in the console under API keys and shown once; FetchX keeps only a hash. Rotating creates a new key and revokes the old one at once. Revoking stops a key immediately. Results stay with the project and can be read with any other key that has `fetch:read`.' },
          { kind: 'text', text: 'Keep keys on your server. Never put one in browser code, a public repository, or a header sent to the site you fetch: FetchX refuses requests that contain its own keys.' },
        ],
      },
      {
        id: 'key-limits',
        title: 'Limit what a key can spend',
        blocks: [
          { kind: 'text', text: 'A key can have its own credit limit per day and per month, and an expiry, so you can hand it to a tool, a scheduler or a teammate without handing over the whole balance. Set them when you create the key, or later with Limits next to it. Days and months are UTC. A key’s spend is what its requests were charged plus what its running requests hold, counted by when each request started; rotating a key keeps its limits and what it has spent.' },
          { kind: 'text', text: 'A request reserves no more than the key’s limit has left. When that is less than the cheapest step the request could take, it is refused before anything is sent: 402 `key_limit_reached`, with `error.details.limit` (`credits_per_day` or `credits_per_month`), `credits`, `used`, `remaining`, `needed` and `resets_at`. A batch whose key reaches its limit pauses with `paused_reason: key_limit_reached` and starts again by itself when the limit resets. After its expiry a key answers 401 `api_key_expired` with `error.details.expired_at`.' },
          { kind: 'text', text: '`GET /v1/me` shows the key’s `limits`: for each of `credits_per_day` and `credits_per_month` the `limit`, `used`, `remaining` and `resets_at` (or `null` for no limit), and `expires_at`.' },
        ],
      },
      {
        id: 'connect',
        title: 'Connect for agents and CLIs',
        blocks: [
          { kind: 'text', text: 'Connect gives a tool a key after the user approves it in the browser, without copying secrets. The tool never receives the key: it works it out from a private device code once the user approves. The JavaScript helper (`connect-client.mjs`) does all of this; see the coding agent guide. Any language can do it in three steps.' },
          { kind: 'table', headers: ['Step', 'What to do'], rows: [
            ['1. Start', '`POST https://fetchx.ai/api/control/connect/start` with `{"client_name": "My tool"}` and, for a capped key, `limits`: `credits_per_day`, `credits_per_month`, and `expires_at` or `expires_in_days`. An app with a web page can add `return_to` (see below). Send no Origin, Cookie or Authorization header. The answer has `request_id`, `device_code` (keep it private), `user_code`, `verification_uri`, `verification_uri_complete`, `expires_in` (seconds, 1,200 today), `interval` (seconds) and the `limits` asked for.'],
            ['2. Show the link', 'Show the user `verification_uri_complete`. It carries the code, so the approval page shows it and the user checks that it matches the `user_code` your tool shows. The user signs in or signs up, may change or remove the limits, and approves for their workspace. The key goes in a project named after `client_name` (made the first time) unless the user picks another of their projects; either way it spends the workspace’s credits.'],
            ['3. Claim', 'Every `interval` seconds, `POST https://fetchx.ai/api/control/connect/claim` with `{"request_id", "device_code"}`. `state` is `pending`, `denied`, `expired` or `connected`; on 429 `connect_slow_down`, wait 5 seconds longer each time. `connected` brings `workspace_id`, `project_id`, `key_id`, `api_base_url` and the key\'s `limits`. The key is `fxk_` followed by the unpadded base64url SHA-256 of `fetchx-connect-key-v1`, a zero byte, and the device code.'],
          ] },
          { kind: 'text', text: 'With a return address the user lands back in your app after deciding, with no code to compare and no tab to switch. Send `return_to` (an `https` URL, or `http` on `localhost`, `127.0.0.1` or `[::1]` at any port, with no user name, password or `#fragment`, up to 2,048 characters) and, optionally, `state` (1 to 512 printable ASCII characters, echoed back so you can match the answer to the request). `verification_uri_complete` then carries no user code and the page asks for none. After approval the browser goes to `return_to` with `code` and `state` added to its query; after a denial, with `error=access_denied` and `state`. Claim with `{"request_id", "device_code", "code"}`: the key needs the `code` that only your return address received, as well as the private device code. A request without `return_to` must not send `code`.' },
          { kind: 'text', text: 'The key has the scopes `fetch:read`, `fetch:write` and `usage:read`, and its name is the `client_name`. The user can change its limits or revoke it in the console; a revoked key answers 401 `unauthorized`, an expired one 401 `api_key_expired`. Store it like a password: in an owner-only file or a secret store, never in a project folder, a command line or a log.' },
          { kind: 'link', label: 'FetchX for coding agents', href: codingAgentGuidePath },
        ],
      },
    ],
  },
  {
    slug: 'fetch',
    title: 'POST /v1/fetch',
    description: 'Every request option, how auto mode picks a route, and the response.',
    group: 'API reference',
    method: createFetch.method,
    endpoint: createFetch.path,
    sections: [
      {
        id: 'options',
        title: 'Request options',
        blocks: [
          { kind: 'text', text: createFetch.description ?? '' },
          { kind: 'table', headers: ['Field', 'Type', 'Required', 'Description'], rows: requestRows(createFetch) },
        ],
      },
      {
        id: 'auto-mode',
        title: 'How auto mode picks a route',
        blocks: [
          { kind: 'text', text: 'Without `route`, FetchX climbs this ladder one step at a time until the site gives its real answer. It starts at the step that worked for this site in the last few days, skips steps that are resting after failures, and never goes past `max_attempts`, `max_credits` or `timeout_ms`. Only the step that got the data is charged, at the price shown.' },
          { kind: 'table', headers: ['Step', 'Route', 'Credits'], rows: ladderRows },
          { kind: 'text', text: 'A page whose content is drawn by JavaScript (next to no text, a page that says it needs JavaScript, or content that arrives as script data) moves straight to a browser. A 429 moves to a fresh residential IP. In a browser, Turnstile, reCAPTCHA (Enterprise too), hCaptcha, MTCaptcha, GeeTest and Lemin challenges, AWS WAF’s CAPTCHA page (and DataDome, where enabled) are solved when they stand in the way, for 10 credits more. HUMAN (PerimeterX)’s Press & Hold check is held down in the browser, as a person holds it, at no extra cost. A captcha in a form that still needs your details, such as a sign-in, is solved only when that form gets filled in: by FetchX with a saved login, or by your own `actions`, right before the click or Enter that sends the form (or earlier with `solve_captcha`), since a token alone cannot get past it. `render: always` (or `wait_for`, or a screenshot) starts at step 4; `render: never` stops at step 3.' },
          { kind: 'text', text: 'Only GET and HEAD climb. Any other method gets one attempt on the first allowed route, never in a browser, and is never resent, because it may change data on the site. That suits an API call. To submit a form the way a person does, send GET for the form’s page with `actions` instead: the browser fills it in and sends its POST itself (see Click, type and run scripts on the page).' },
          { kind: 'text', text: '`fix_headers` (on by default) replaces automation User-Agents such as curl or python-requests with a browser one and adds a missing Accept and Accept-Language. Your own cookies and Authorization header are sent as given.' },
        ],
      },
      {
        id: 'sessions',
        title: 'Keep a chain of requests on one IP',
        blocks: [
          { kind: 'text', text: 'Some sites tie their cookies and tokens to the IP that got them: a page hands out a token, and the API call that uses it is refused from another address. Give each request of such a chain the same `session`, a name of your own (1 to 64 characters from A-Z, a-z, 0-9, `_ . : -`). The first request runs as any request does, and the IP its answer came from becomes the session’s. Later requests in that session go out from that IP first, a POST included (without a session, a POST gets one attempt on the first route of a fresh plan).' },
          { kind: 'code', title: 'A page, then its API on the same IP', snippets: [{ label: 'JSON', language: 'json', code: json({ url: 'https://shop.example.com/schedule', session: 'lookup-42', formats: ['body'] }) + '\n\n' + json({ url: 'https://shop.example.com/api/schedule', method: 'POST', session: 'lookup-42', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': '…', Cookie: 'SESSION=…' }, body: '{"from":"KRPUS","to":"USLAX"}' }) }] },
          { kind: 'text', text: '`data.session.exit` says `kept` when the answer came from the session’s IP, and `new` when it came from another one: the session’s first request, an IP that met a bot wall or could not reach the site, or a session that had ended. The new IP is the session’s from then on, and cookies from earlier answers were set for another address, so a chain that depends on them may need to start again from its first page.' },
          { kind: 'text', text: 'FetchX keeps no cookies for a session: send the cookies (`data.cookies`) and tokens you read from earlier answers in `headers`, as for any request. A session belongs to one project, ends 10 minutes after its last request and at most 110 minutes after it started, and is free. Requests that need no shared IP need no session: auto mode already keeps browsers that got through a site’s bot protection for that site’s next pages.' },
        ],
      },
      {
        id: 'expect',
        title: 'Make sure the page has what you need',
        blocks: [
          { kind: 'text', text: 'Some sites answer 200 with a page that is not the one you asked for: a frame with no prices, a skeleton, or an empty template served to suspected bots. Pass `expect` with a CSS `selector` that must match, `text` that must appear, or a `min_markdown_length`. A page without it is not a success: FetchX tries a browser and fresh residential IPs, and if no route shows it the request fails with `content_missing` and is not charged. A page with nothing in it (an empty body) is never a success either, with or without `expect`.' },
          { kind: 'text', text: 'In a browser, `expect.selector` is also what FetchX waits for (up to 10 seconds) unless you set `wait_for`.' },
          { kind: 'text', text: 'A next page (`POST /v1/fetch/{id}/next`) keeps the earlier request’s `expect`. Pass `expect` there to replace it, or `null` to drop it when later pages of a list show something else.' },
        ],
      },
      {
        id: 'extract',
        title: 'Get JSON in your own shape',
        blocks: [
          { kind: 'text', text: 'Pass `extract` with a small JSON Schema and FetchX reads the page into it. Give each field a `description` of what it is; that is what the models read. A root `object` asks for one record (a product, an article, a hotel). A root `array` of objects, with a `description` of one record such as "each hotel in the results", asks for every record of that kind on a list page.' },
          { kind: 'code', title: 'One record', snippets: [{ label: 'JSON', language: 'json', code: json({ url: 'https://shop.example.com/p/42', extract: { schema: { type: 'object', required: ['price'], properties: { name: { type: 'string', description: 'Product name' }, price: { type: 'number', description: 'Price in the page currency' }, in_stock: { type: 'boolean', description: 'Can be ordered now' } } } } }) }] },
          { kind: 'text', text: 'Fields can be strings (with `format` date, date-time or uri), numbers, integers, booleans, an `enum` of strings, or arrays of strings or numbers, up to 30 per record. `instructions` adds context for every field, such as which of several prices to take.' },
          { kind: 'text', text: 'Every value is checked against the page: one the page does not show comes back `null`, never guessed, and `data.extract_report` says why (`not_found`, `unsure` or `ungrounded`). A field you list in `required` works like `expect`: if the page does not show it, FetchX tries a browser and fresh IPs, and if no route shows it the request fails with `content_missing` and is not charged.' },
          { kind: 'text', text: 'Extraction costs 10 credits per started 25,000 tokens (about 100,000 characters) of page text read, up to 150,000 tokens, on top of the step; most pages are one unit. `credits.breakdown` shows `extract_tokens` and `extract_credits`. Only the page text is sent to the models, never your headers or cookies. If extraction is unavailable, the request is refused with 503 `extract_unavailable` before anything is fetched.' },
        ],
      },
      {
        id: 'cache',
        title: 'Answers from the cache',
        blocks: [
          { kind: 'text', text: 'A page you read a moment ago need not be fetched again. Set `max_age_seconds` and FetchX answers from your project’s own newest result for the same request, if it finished at most that many seconds ago, for 1 credit instead of the step’s price. The answer carries `cached` (`fetch_id`, `fetched_at`, `age_seconds`), has no attempts, and its `credits.breakdown.step` is `cache`. With no fresh result, the page is fetched as usual and becomes the one later requests are answered from.' },
          { kind: 'text', text: 'The earlier request must match in everything that shapes the page: the URL, headers, `render`, `formats`, `only_main_content`, `extract`, `country`, `route`, `login`, `wait_for`, `scroll` and the like. `max_credits`, `timeout_ms`, `max_attempts`, `async`, `webhook_url`, `tags` and `idempotency_key` may differ. Only a GET with no body, actions, capture or secrets, not made with `store: false` and not a next page, is answered from the cache; any other request with `max_age_seconds` is fetched and says so in `warnings` (`not_cached`). Results are kept 7 days, so `max_age_seconds` goes up to 604800. Leave it out (or send 0) to always fetch. Another project never sees your results.' },
          { kind: 'code', title: 'Read a page at most an hour old', snippets: [{ label: 'JSON', language: 'json', code: json({ url: 'https://shop.example.com/category/lamps', formats: ['markdown'], max_age_seconds: 3600 }) }] },
        ],
      },
      {
        id: 'traffic',
        title: 'What a browser downloads',
        blocks: [
          { kind: 'text', text: 'Most of a heavy page’s cost is residential traffic, and a good part of that is images, video and fonts. `block_resources` (on unless you ask for a screenshot) skips the page’s own images, media and fonts, which took a large search page from 14.4 MB to 11.4 MB. Scripts, styles and data still load, so the text and markdown are the same. Frames such as a captcha keep everything they need, and a file the page keeps asking for after it was held back three times loads, so a page that retries it still settles. Set it to `false` if you need the page exactly as a person sees it.' },
          { kind: 'text', text: 'On a site whose bot protection has walled FetchX, a fresh browser first visits the site’s home page and arrives at your page from it (the warm-up), as a visitor would. That costs the home page’s time and traffic, so FetchX learns per site whether it helps: once visits that went straight to the page get through at least as often, that site’s visits skip it, and a browser coming back on a session that got through, with the cookie the site’s bot check gave it, goes straight to the page. `warmup: never` skips it on every attempt and `warmup: always` warms up on every attempt. Leave it on `auto` unless your own runs show that one of them gets through more often on your site: whether a fresh browser gets through depends mostly on its exit IP, so a single visit does not tell. Each attempt’s `warmup` says how its warm-up went, and is absent when there was none.' },
          { kind: 'text', text: 'A browser that got through a site’s bot protection is kept, on the same residential IP, for that site’s next pages: up to 8 per site, each reading one page at a time. Requests you send to the site in parallel share them. On a site where fresh browsers rarely get through, a request that finds every kept browser busy waits up to 30 seconds for one to come free (it shows in `time_spent_ms.waiting` when a request runs out of time) rather than start a fresh one that would likely meet the wall. Sending a few requests at once suits such a site better than a burst.' },
        ],
      },
      {
        id: 'scroll',
        title: 'Scrolling and next pages',
        blocks: [
          { kind: 'text', text: 'In a browser, FetchX waits for a page to fill itself in, then scrolls it like a reader while scrolling loads more, up to 10 screens. `scroll: off` reads it without scrolling; a number from 1 to 50 scrolls that many screens (raise `timeout_ms` for many). Scrolling has no fee of its own, but a scrolled page loads more, and residential traffic beyond the included 5 MB is charged per MB, so `off` is the cheapest choice when the first screen is enough.' },
          { kind: 'text', text: 'A successful result says how the page leads on in `data.next_page`: a `link` to the next page, a Next or Load more button to `click`, or more to `scroll`; `null` when there is none. `data.page` says which page this is and how far it was scrolled.' },
          { kind: 'text', text: 'A page read deeper than 10 screens, and every next page, may load more traffic, so it holds enough credits for it while it runs (up to 150 MB) and is charged only for what it used, and only when it succeeds. Set `max_credits` to hold and spend less.' },
        ],
      },
      operationSection(createNextPage),
      {
        id: 'capture',
        title: 'Read the page’s own API calls',
        blocks: [
          { kind: 'text', text: 'Many pages fill themselves in from a JSON API. Pass `capture: true` and the browser records the calls the page makes while it loads and scrolls: its documents, XHR and fetch requests, with their headers and response bodies. The result’s `network` says how many calls were kept and how many were dropped, and why. Read them with `GET /v1/fetch/{id}/network`, and use `contains` with a value the page shows (a name, a price) to find the call that carries the data. `GET /v1/fetch/{id}/network/{index}` returns one call in full, and `GET /v1/fetch/{id}/network.har` all of them as a HAR file for browser developer tools.' },
          { kind: 'code', title: 'Find the call behind the page', snippets: [{ label: 'cURL', language: 'bash', code: `curl "$FETCHX_URL/v1/fetch" -H "Authorization: Bearer $FETCHX_TOKEN" -H "Content-Type: application/json" \\
  -d '{"url": "https://shop.example.com/search?q=lamp", "capture": true}'
curl -G "$FETCHX_URL/v1/fetch/$ID/network" -H "Authorization: Bearer $FETCHX_TOKEN" \\
  --data-urlencode contains=Lamp --data-urlencode content_type=json` }] },
          { kind: 'text', text: 'Capture adds nothing to the price, but it needs a browser: with `render: auto` it makes the request render, and it is refused with `render: never` or a method other than GET. Pass an object instead of `true` to choose `types` (document, xhr and fetch by default), `max_requests` (200), `max_body_bytes` (2 MB per body), `bodies` (`text`, `none` or `all`) and `first_party_only`. Calls to analytics, advertising, tag manager and consent hosts are dropped unless `include_trackers` is set. Cookies, Authorization and other secret headers are masked as `<masked len=N sha=XXXXXX>`, so two calls can be seen to carry the same value without showing it, unless `unmask` is set.' },
          { kind: 'text', text: 'Each call says on which page and when it was made: `phase` is `warmup` (a visit to the site’s home page first), `load`, `scroll`, `replay` (getting back to the earlier page for a next page) or `actions` (while your actions ran, with `action_index`, the action that set the call off). A next page keeps the earlier request’s `capture` unless you send `capture: null`. The calls are stored encrypted with the rest of the content: 7 days, or until you DELETE the request.' },
        ],
      },
      {
        id: 'actions',
        title: 'Click, type and run scripts on the page',
        blocks: [
          { kind: 'text', text: 'Pass `actions` and a browser carries them out in order once the page has loaded, in one tab: `wait` (a time, or a selector to appear or go), `wait_for_url`, `click`, `hover`, `fill`, `type`, `press`, `select`, `scroll`, `navigate`, `evaluate`, `wait_for_response` and `solve_captcha`. Selectors are CSS and reach into open shadow roots. `frame` acts inside an iframe. `data.actions` has one result per action, and `data.body` is the page as the last action left it.' },
          { kind: 'code', title: 'Search a form and read the results', snippets: [{ label: 'JSON', language: 'json', code: json({ url: 'https://portal.example.com/search', allow_hosts: ['portal.example.com'], actions: [{ type: 'fill', selector: '#ids', value: 'V1,X2' }, { type: 'click', selector: 'button[type=submit]' }, { type: 'wait_for_response', url_contains: '/api/lookup', status_in: [200] }, { type: 'evaluate', mode: 'function', script: 'return document.querySelectorAll("#result tr").length' }] }) }] },
          { kind: 'text', text: 'To submit a form that takes the browser to a new page, such as a search or a tracking form, load the form’s page with GET and let your actions fill it in and click its button. The browser sends the form’s POST itself, with the site’s cookies and the form’s hidden fields. A request’s own `method: POST` is different: FetchX sends it once, as given, without a browser.' },
          { kind: 'code', title: 'Submit a form and read the page it leads to', snippets: [{ label: 'JSON', language: 'json', code: json({ url: 'https://portal.example.com/track', allow_hosts: ['portal.example.com'], actions: [{ type: 'fill', selector: '#container', value: 'MSCU1234567' }, { type: 'click', selector: 'form button[type=submit]' }, { type: 'wait_for_url', url_contains: '/results' }, { type: 'wait', selector: '#results table' }] }) }] },
          { kind: 'text', text: 'When an action starts a new page in the top frame (a form sent, a link followed, `navigate`, or a script that sends the page elsewhere), FetchX waits for that page to arrive and for its HTML to be read (DOMContentLoaded) before the next action, for up to the action’s `navigation_timeout_ms` (30 seconds unless you set it, at most 60; `0` does not wait; a `navigate` with it set still waits, within its `timeout_ms`, for the site’s answer). It does not wait for the load event, so images and late scripts may still be loading. `data.actions[i].navigation` says what came of it: the address, the status of the last page the site sent, `state` (`loaded`, `loading` when the wait ran out, or `failed`) and how long it took. `wait_for_url` is done as soon as the address matches, which happens when the new page arrives. To be sure the new page shows what you need, follow it with `wait` and a selector, as above.' },
          { kind: 'text', text: '`data.body` is the page at the moment your last action ends, and the page is not read further. A `wait_for_url` ends before the new page has drawn its content, so a request that ends with one may come back with the site’s loading spinner still showing. When you need the finished page, end with a `wait` for a selector only it has, or for the spinner’s selector with `state: hidden`.' },
          { kind: 'text', text: '`evaluate` runs your script in the page’s own JavaScript, so it sees the page’s variables, and what one script leaves on `window` is there for the next. By default its completion value comes back, as in a console; with `mode: function` it runs as the body of a function whose one parameter is named `args`, holding the `args` you send, and gives what it returns. Send the body, not a whole function: a script that is itself an arrow function or `function () {...}` would never be called, so it is refused with `invalid_request`. Promises are awaited, and the value comes back as JSON in `data.actions[i].value`. A script that sends the page elsewhere (submits a form, sets `location`) ends with `null` as soon as that navigation starts, and the next action runs on the new page. If the script throws, the action fails with `evaluate_error`, and `data.actions[i].error.message` says what it threw and where, with the line and column in your script (with `mode: function`, line 1 is the first line of the function body), for example `TypeError: box is null (line 2, column 1)`.' },
          { kind: 'code', title: 'Run a script with arguments', snippets: [{ label: 'JSON', language: 'json', code: json({ type: 'evaluate', mode: 'function', args: { selector: '#results tr', limit: 20 }, script: 'return [...document.querySelectorAll(args.selector)].slice(0, args.limit).map(row => row.innerText)' }) }] },
          { kind: 'text', text: '`wait_for_response` waits for the first response to a request that started after the previous action and completes, matched by `url_contains` or `url_regex`, `method` and `status_in`. It returns the exact URL, the real status, the headers and up to 2 MB of body, as the browser’s network layer saw them, in `data.actions[i].response`.' },
          { kind: 'text', text: '`solve_captcha` solves the captcha that stands before your next action, such as a reCAPTCHA, Turnstile, hCaptcha, MTCaptcha, GeeTest or Lemin in a sign-in form, wherever it sits: in the page or in a frame (narrow it with `frame`). It waits up to 10 seconds for the widget to show, solves it, and runs the widget’s callback as a person’s click would. It leaves the form for your next action to send; with `submit: true` it sends the form itself when the widget has no callback. `data.actions[i].value` says which captcha it solved, or `{type: null, outcome: "none"}` when none was waiting. Give it room: a solve takes 15 to 60 seconds, and the action’s `timeout_ms` defaults to 120000. You rarely need it: a click that sends a form (its submit button, or Enter in one of its fields) first solves that form’s captcha when it is shown and not yet verified, and lists it in `data.actions[i].captcha`; if the widget’s own callback sends the form, your click is not made a second time. If an action lands on a wall, or opens a captcha puzzle over the page (an invisible reCAPTCHA on a button), FetchX solves it before the next action and lists it in `data.actions[i].captcha`. A wall is first given time to clear by itself (within `navigation_timeout_ms` when you set it), and `data.actions[i].wall` says how it went. A wall that stays fails the action with `blocked` and skips the rest, and the request fails with `blocked`, not `action_failed`: there is nothing to fix in your actions, so send it again later. A request that solved a captcha is charged the captcha price once, and only if it succeeds.' },
          { kind: 'code', title: 'Sign in through a captcha', snippets: [{ label: 'JSON', language: 'json', code: json({ url: 'https://portal.example.com/login', allow_hosts: ['portal.example.com'], secrets: { password: { value: 'your-password', origins: ['https://portal.example.com'] } }, actions: [{ type: 'fill', selector: '#user', value: 'me@example.com' }, { type: 'fill_secret', selector: '#password', secret: 'password' }, { type: 'solve_captcha' }, { type: 'click', selector: 'button[type=submit]' }, { type: 'wait_for_url', url_contains: '/dashboard' }] }) }] },
          { kind: 'text', text: 'Every action waits up to `timeout_ms` (15 seconds unless `action_timeout_ms` says otherwise). An action that fails stops the rest, unless it is `optional`, and the request fails with `action_failed`, free. If the request’s own `timeout_ms` runs out while an action waits, the request fails with `timeout` instead, and `error.next.suggested_timeout_ms` says what to send. With actions the request may take up to 5 minutes (`timeout_ms` up to 300000). It runs on a browser step only, once on a given `route`, and is never resent on another route after an action has sent something to the site. It is billed as one browser step, with nothing per action.' },
        ],
      },
      {
        id: 'allow-hosts',
        title: 'Keep a request to your hosts',
        blocks: [
          { kind: 'text', text: '`allow_hosts` lists the only hosts a request may reach: exact names, or `*.example.com` for every subdomain. In a browser, every request and connection the page makes to another host is refused before it leaves FetchX and listed in `data.blocked_requests`; over HTTP, a redirect to another host is not followed and comes back as the answer, with `data.location`. `allow_passive_subresources: true` lets the page load scripts, styles, fonts and images from other hosts, without cookies, and lists them in `data.passive_offlist_hosts`. A captcha widget’s own traffic needs no listing: reCAPTCHA, hCaptcha, Turnstile, MTCaptcha, GeeTest and Lemin load and verify from their vendors’ hosts whatever the list says, never with your secrets, and those hosts are listed in `data.challenge_hosts`.' },
        ],
      },
      {
        id: 'sign-in',
        title: 'Pages behind a sign-in',
        blocks: [
          { kind: 'text', text: 'Save a site’s username and password once with `POST /v1/logins`, and a request whose page asks for a sign-in on that site signs in by itself, solving a captcha in the form if one shows, and keeps the session for the project’s later requests. `login` picks a saved login (or `false` for none). For a password you do not want FetchX to keep, send it in `secrets` and type it with a `fill_secret` action. For a flow your own code steers step by step, drive a browser session with Playwright.' },
          { kind: 'link', label: 'Saved logins', href: '/docs/logins' },
          { kind: 'link', label: 'Browser sessions', href: '/docs/browser-sessions' },
        ],
      },
      {
        id: 'response',
        title: 'The response',
        blocks: [
          { kind: 'text', text: 'HTTP 200 when the fetch finished (`succeeded` or `failed`), HTTP 202 when it is still running: after 60 seconds, or at once with `async: true`. Poll `GET /v1/fetch/{id}` or pass `webhook_url`.' },
          { kind: 'table', headers: ['Field', 'Type', 'Description'], rows: responseRows(createFetch, ['data', 'credits', 'error']) },
          { kind: 'code', title: 'Pending', snippets: [{ label: 'JSON', language: 'json', code: json(pending) }] },
          { kind: 'table', headers: ['HTTP status', 'Meaning'], rows: statusRows(createFetch) },
          openApiLink,
        ],
      },
    ],
  },
  {
    slug: 'batches',
    title: 'Batches',
    description: 'Many URLs in one job, run at the pace each site can take, with results by webhook or page by page.',
    group: 'API reference',
    method: createBatch.method,
    endpoint: createBatch.path,
    sections: [
      {
        id: 'how-it-runs',
        title: 'How a batch runs',
        blocks: [
          { kind: 'text', text: 'Send up to 1000 URLs, or `POST /v1/fetch` bodies, in one call. FetchX checks every item first: one bad item refuses the whole batch with 400 and names it (`items[3].formats`, or `defaults.formats` when the default is at fault), and nothing is queued.' },
          { kind: 'text', text: 'FetchX then starts the items itself, at the pace it has learned each site can take. A site that has never refused FetchX gets up to 4 requests at once; a site that has refused or rate-limited it gets 2 at once, 4 seconds apart; a site that rate-limited it in the last 10 minutes gets 1 at a time, 15 seconds apart. Different sites run side by side, and batches waiting on the same site take turns.' },
          { kind: 'text', text: 'Each item is a request of its own, with its own id, run in auto mode like any other: up to `max_attempts` steps, and a fresh residential IP when a site walls one off. It is charged only if it succeeds, at the price of the step that got it. Failed items are free.' },
          { kind: 'text', text: 'While an item runs it holds credits from the workspace balance for the most it could cost, like a single request. Items wait for credits your running requests hold, and a batch always leaves one of your project’s requests-at-once for single requests. When the balance cannot cover the next item, the batch pauses (`status: paused`, with `paused_reason`) and starts again by itself once you add credits. When its items ask for `extract` and FetchX cannot read pages into JSON for a while, it pauses with `paused_reason: extract_unavailable` and tries again by itself every 5 minutes, without charging anything. When the key that submitted it has a credit limit and reaches it, it pauses with `paused_reason: key_limit_reached` until the limit resets.' },
          { kind: 'text', text: 'Canceling stops the items that have not started. Items already running finish, and are charged if they succeed.' },
        ],
      },
      {
        id: 'submit',
        title: 'Submit a batch',
        blocks: [
          { kind: 'table', headers: ['Field', 'Type', 'Required', 'Description'], rows: requestRows(createBatch) },
          { kind: 'code', title: 'POST /v1/batches', snippets: [
            { label: 'cURL', language: 'bash', code: `curl "$FETCHX_URL/v1/batches" \\
  -H "Authorization: Bearer $FETCHX_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(batchRequest)}'` },
            { label: 'JavaScript', language: 'javascript', code: `import {FetchXClient} from './clients/javascript.mjs';

const fetchx = new FetchXClient({url: process.env.FETCHX_URL, token: process.env.FETCHX_TOKEN});
const batch = await fetchx.submitBatch(${JSON.stringify(batchRequest)});
for await (const item of fetchx.batchResults(batch.id)) {
  console.log(item.index, item.status, item.result?.data?.markdown?.slice(0, 200));
}` },
            { label: 'Python', language: 'python', code: `from fetchx import FetchX

fx = FetchX()
batch = fx.submit_batch(${python(batchRequest.items)}, defaults=${python(batchRequest.defaults)})
for item in fx.batch_results(batch.id):
    print(item.index, item.status)` },
          ] },
          { kind: 'code', title: 'Queued', snippets: [{ label: 'JSON', language: 'json', code: json(batchQueued) }] },
        ],
      },
      {
        id: 'results',
        title: 'Get the results',
        blocks: [
          { kind: 'text', text: 'With `webhook_url`, FetchX POSTs each item’s result as it finishes (the result without its body, with `batch: {id, index}`, and the header `X-FetchX-Event: fetch.finished`), then the batch itself when it ends (`batch.finished`) or pauses (`batch.paused`). Deliveries are signed like every webhook.' },
          { kind: 'text', text: 'Without a webhook, read `GET /v1/batches/{id}/items?order=finished` and keep `next_cursor`: each read returns only what finished since the last one, and `next_cursor` is null once the batch is over and everything was read. The default order is the order you sent the items in. An item’s body is at `GET /v1/fetch/{request_id}/content`, kept 7 days like any result.' },
          { kind: 'link', label: 'Webhooks', href: '/docs/webhooks' },
        ],
      },
      ...batchOperations.map(operationSection),
    ],
  },
  {
    slug: 'logins',
    title: 'Saved logins',
    description: 'Save a site’s username and password once; FetchX signs in when a page asks and keeps the session.',
    group: 'API reference',
    method: createLogin.method,
    endpoint: createLogin.path,
    sections: [
      {
        id: 'how-it-works',
        title: 'How FetchX signs in',
        blocks: [
          { kind: 'text', text: 'Save a login with the `site` whose sign-in form gets it (a host such as `login.example.com`), the `username` and the `password`, and an optional `name`. When a page a request reads asks for a sign-in on that site (its host or a subdomain, over https), FetchX fills in the sign-in form in a browser, solves a captcha in the form if one shows, sends it, and keeps the signed-in session for the project’s later requests. Requests use that session first and sign in again only when the site asks, even when it asks late, after `wait_for` or your actions.' },
          { kind: 'text', text: 'Some sites ask for the username on their own page and then send you to another domain for the password, such as the company that signs their users in. Name that host in `other_sites` (up to 5 hosts, each with its subdomains). FetchX types a login on its `site` and `other_sites` only, so a page cannot lead it to type your password anywhere else. When a sign-in asks for the login on a host it does not cover, the request fails with `login_required` and `error.message` names the host: add it with `PATCH /v1/logins/{id}` only if you know it as part of the site’s own sign-in.' },
          { kind: 'text', text: 'The password is stored encrypted. It is never returned or logged, never typed on another host, and taken out of stored pages and network captures. A site that asks for a one-time code after the password cannot be signed in to. Logins are free, up to 50 per project.' },
          { kind: 'code', title: 'Save a login', snippets: [
            { label: 'Python', language: 'python', code: `import os
from fetchx import FetchX

fx = FetchX()
login = fx.save_login(site="login.example.com", username="ops@example.com",
                      password=os.environ["PORTAL_PASSWORD"], name="Portal")
print(login.id, login.status)` },
            { label: 'JSON', language: 'json', code: json(requestExample(createLogin, 'login')) },
          ] },
          { kind: 'note', title: 'Keep the password out of your code', text: 'Read it from your own secret store when you save the login, and never put it in a request’s URL, a command line or a log. Repeated wrong passwords can lock an account: check a login by signing in yourself before you update it.' },
        ],
      },
      {
        id: 'requests',
        title: 'Requests that sign in',
        blocks: [
          { kind: 'text', text: 'A request needs nothing extra: when the project has exactly one login for the request’s registrable domain, it is used (a login for `login.example.com` serves requests to `app.example.com`). Set `login` to a login’s id to pick one, for example when the sign-in is on another domain such as a single sign-on provider, or to `false` to never sign in. A request that sends its own Cookie or Authorization header uses no saved login. Give a request that may have to sign in room: a `timeout_ms` of 150000 or more leaves time for the form and a captcha in it.' },
          { kind: 'code', title: 'Read a page behind a sign-in', snippets: [{ label: 'JSON', language: 'json', code: json({ url: 'https://app.example.com/orders', login: '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b', formats: ['markdown'], timeout_ms: 150000 }) }] },
          { kind: 'text', text: 'Each browser attempt that met a sign-in reports `attempts[].sign_in`: `passed`, `rejected` (the sign-in form came back), `code_required` (the site asked for a one-time code), `failed` (no clear answer), `unanswered` (FetchX sent the form, but the site had not answered by the end of the request’s time, which says nothing about the login), `not_sent` (the password never reached the site: the form’s button never enabled, or no password form followed the username) or `no_login` (the page asked on a host no usable login covers). A sign-in that did not pass also reports what the site’s sign-in page said when its form came back (`attempts[].sign_in_message`, also in `error.details.sign_in_message`), such as “Invalid username or password” or a refused captcha, with the username and password taken out. Once FetchX has sent a login on a page, the request makes no further attempts.' },
        ],
      },
      {
        id: 'failures',
        title: 'When a sign-in does not work',
        blocks: [
          { kind: 'table', headers: ['Error', 'What happened', 'next.action'], rows: [
            ['`login_required`', 'The site asked for a sign-in and the project has no saved login for it.', '`provide_credentials`: save a login, or send the site’s cookie'],
            ['`login_required`', 'The sign-in asked for the login on a host the saved login does not cover, often another domain after the username. The password was not sent; `error.message` names the host.', '`update_login`: add the host to the login’s `other_sites`, and to `allow_hosts` if you send it'],
            ['`login_required`', 'The site asked late, with less than 45 seconds of the request’s time left. Nothing was typed; the saved session was dropped, so the next request signs in from the start.', '`retry_later` (5 s), with a higher `timeout_ms`'],
            ['`login_failed`', 'The site rejected the login, or asked for a one-time code. FetchX will not type it again until you change it with `PATCH /v1/logins/{id}`.', '`update_login`'],
            ['`login_failed`', 'The sign-in got no clear answer, the site had not answered it in time (`unanswered`), or the password was never sent (`not_sent`): the form’s button never enabled, or no password form followed the username. `unanswered` and `not_sent` leave the login’s standing unchanged. After a few unclear sign-ins in a row the login is set aside until you update it.', '`retry_later`'],
            ['`login_failed`', 'After the username, the sign-in went on to a host that `allow_hosts` leaves out (`not_sent`). `error.message` names the host.', '`check_origins`: add the host to `allow_hosts`'],
          ] },
          { kind: 'text', text: 'Neither error is charged, and `page_status` is `login_required` for both. A login’s `status` (`new`, `signed_in`, `signed_out`, `rejected` or `code_required`), `unclear_sign_ins` and `last_sign_in` (with the page’s `message`, kept after you delete the request) say how it last went. `signed_out` means the site took the login before but FetchX holds no session now: the next request that needs one signs in by itself. With `allow_hosts`, a form whose button waits for a script or a call on another host shows that host in `data.blocked_requests`; captcha widgets load whatever the list says.' },
          { kind: 'link', label: 'Errors and next steps', href: '/docs/errors#fetch-errors' },
        ],
      },
      {
        id: 'secrets',
        title: 'A password FetchX does not keep',
        blocks: [
          { kind: 'text', text: 'To use a password without saving it, send it in the request’s `secrets`, by name and with the `origins` it may be typed into, and type it with a `fill_secret` action; over HTTP, `{{secret.<name>}}` in the body or a header is replaced as it is sent. FetchX holds it in memory while the request runs and keeps nothing of the page: the result is returned once and then deleted, as with `store: false`. A request with secrets needs `allow_hosts`, and if a page tries to send a secret to another origin, FetchX stops it and the request fails with `secret_egress_blocked`.' },
          { kind: 'link', label: 'Sign in through a captcha with actions', href: '/docs/fetch#actions' },
        ],
      },
      ...loginOperations.map(operationSection),
    ],
  },
  {
    slug: 'browser-sessions',
    title: 'Browser sessions',
    description: 'A Camoufox browser you drive yourself with Playwright, held to your hosts and billed once per session.',
    group: 'API reference',
    method: createBrowserSession.method,
    endpoint: createBrowserSession.path,
    sections: [
      {
        id: 'overview',
        title: 'Drive a browser yourself',
        blocks: [
          { kind: 'text', text: 'When a flow needs more than a request’s `actions` (many steps, decisions in your own code, uploads or downloads), start a browser session. FetchX starts Camoufox, a hardened Firefox, on its own servers and answers with a `ws_url` that Playwright connects to. You drive `browser.contexts[0]` as if the browser ran on your machine, and it reaches sites through FetchX’s exit: a datacenter IP by default, or a residential one with `route`.' },
          { kind: 'text', text: '`allow_hosts` is required. Every request a page or a frame makes, cross-origin frames included, reaches FetchX’s own handler before any route you add, and one to a host off the list is refused before it leaves FetchX; workers’ requests and WebSockets are held to the list by FetchX’s proxy. What was refused is listed in `blocked_requests`. List a captcha vendor’s hosts too if a page you drive shows one. FetchX never records what the pages show or what is typed.' },
        ],
      },
      {
        id: 'connect',
        title: 'Connect with Playwright',
        blocks: [
          { kind: 'code', title: 'Install the SDK and Playwright 1.62', snippets: [
            { label: 'Python', language: 'bash', code: 'pip install fetchx-sdk "playwright==1.62.*"' },
            { label: 'Node.js', language: 'bash', code: 'npm install playwright@1.62' },
          ] },
          { kind: 'code', title: 'Start a session and drive it', snippets: [
            { label: 'Python', language: 'python', code: `import os
from fetchx import FetchX
from playwright.sync_api import sync_playwright

fx = FetchX()
session = fx.create_browser_session(allow_hosts=["portal.example.com"], ttl_s=300)
with sync_playwright() as p:
    browser = p.firefox.connect(session.ws_url, headers={"Authorization": "Bearer " + os.environ["FETCHX_TOKEN"]})
    page = browser.contexts[0].new_page()
    page.goto("https://portal.example.com/search")
    print(page.title())
receipt = fx.close_browser_session(session)
print(receipt.close_reason, receipt.credits_charged)` },
            { label: 'Node.js', language: 'javascript', code: `import {firefox} from 'playwright';
import {FetchXClient} from './clients/javascript.mjs';

const fetchx = new FetchXClient({url: process.env.FETCHX_URL, token: process.env.FETCHX_TOKEN});
const session = await fetchx.createBrowserSession({allow_hosts: ['portal.example.com'], ttl_s: 300});
const browser = await firefox.connect(session.ws_url, {headers: {Authorization: 'Bearer ' + process.env.FETCHX_TOKEN}});
const page = await browser.contexts()[0].newPage();
await page.goto('https://portal.example.com/search');
console.log(await page.title());
const receipt = await fetchx.closeBrowserSession(session.id);
console.log(receipt.close_reason, receipt.credits.charged);` },
          ] },
          { kind: 'text', text: 'Use the Playwright release in `playwright.version` (any patch of `playwright.client`, 1.62 today); another one is refused with HTTP 428 when it connects. No `playwright install` is needed, since the browser runs on FetchX. Send an API key of the project with `fetch:write` when you connect: the URL alone is useless without it. Up to 4 clients may be connected at once, and a client may disconnect and connect again while the session is open. New contexts, closing the browser, launching browsers, tracing, screencasts, CDP and files on FetchX’s side are refused; upload files from your side and save downloads on your side.' },
        ],
      },
      {
        id: 'secrets',
        title: 'Passwords and saved logins',
        blocks: [
          { kind: 'text', text: 'Give the session `secrets` (by name, with the `origins` each may be typed into) or a saved `login` whose site is on `allow_hosts`; a login’s signed-in cookies are in the browser from the start. Type them with `POST /v1/browser-sessions/{id}/fill`: FetchX types the value into the field itself, so it never reaches your client, and takes it out of everything the session sends you. A page that tries to send a secret to another origin is stopped, and the receipt lists it in `secret_egress`.' },
          { kind: 'code', title: 'Type a password', snippets: [{ label: 'Python', language: 'python', code: `session = fx.create_browser_session(
    allow_hosts=["portal.example.com", "login.example.com"],
    secrets={"password": {"value": os.environ["PORTAL_PASSWORD"], "origins": ["https://login.example.com"]}})
with sync_playwright() as p:
    browser = p.firefox.connect(session.ws_url, headers={"Authorization": "Bearer " + os.environ["FETCHX_TOKEN"]})
    page = browser.contexts[0].new_page()
    page.goto("https://login.example.com/sign-in")
    page.fill("#user", "ops@example.com")
    fx.fill_browser_session(session, secret="password", selector="#password", frame_url="https://login.example.com/")
    page.click("button[type=submit]")` }] },
        ],
      },
      {
        id: 'lifetime',
        title: 'How long it runs and what it costs',
        blocks: [
          { kind: 'text', text: 'A session runs up to `ttl_s` (30 to 900 seconds, 300 by default) and closes sooner when you DELETE it, when your client sends nothing or no client is connected for `idle_ttl_s` (10 to 120 seconds, 60 by default), or when it reaches its traffic limit. `close_reason` says which. `GET /v1/browser-sessions/{id}` returns the session while it is open and its receipt once it has closed, kept for 90 days.' },
          { kind: 'text', text: 'A session costs a flat 10 credits over a datacenter IP, or 25 over a residential IP with 5 MB included and 5 credits per MB after that (`browser_sessions` in `GET /v1/prices`). The price is held when it starts and charged once when it ends, up to `max_credits`, whatever the reason it closed, except when its browser failed (`close_reason` `error`), which costs nothing. A project may have a few sessions open at once (`concurrency.browser_sessions` in `GET /v1/me`), and each also counts as a running request.' },
        ],
      },
      ...sessionOperations.map(operationSection),
    ],
  },
  {
    slug: 'captchas',
    title: 'Captchas',
    description: 'Solve a captcha your own crawler met: send what the page shows, get back the token or text to send the site.',
    group: 'API reference',
    method: createCaptcha.method,
    endpoint: createCaptcha.path,
    sections: [
      {
        id: 'overview',
        title: 'Solve a captcha your crawler met',
        blocks: [
          { kind: 'text', text: 'For a crawler you run yourself, with its own HTTP client or browser. Send what the page shows and FetchX answers with what to send the site: a token for reCAPTCHA v2 or v3 and Cloudflare Turnstile, or the text of a picture. FetchX opens no page and sends nothing to the site. If FetchX fetches the page for you (`POST /v1/fetch`), you don’t need this: it solves the captchas it meets itself.' },
          { kind: 'table', headers: ['type', 'Send', 'You get'], rows: [
            ['`recaptcha_v2`', '`website_url` and `site_key` (the widget’s `data-sitekey`); `invisible: true` for a widget with no checkbox; `enterprise: true` when the page loads `recaptcha/enterprise.js`', '`solution.token`: put it in the form’s `g-recaptcha-response` field'],
            ['`recaptcha_v3`', '`website_url`, `site_key` and the `action` the page passes to `grecaptcha.execute`; `min_score` 0.3, 0.7 (default) or 0.9', '`solution.token`, sent where the page sends its own'],
            ['`turnstile`', '`website_url` and `site_key`; on a Cloudflare challenge page also `action`, `data` (cData) and `page_data` (chlPageData) from `turnstile.render()`', '`solution.token` for `cf-turnstile-response`, and `solution.user_agent` when the token holds only with that User-Agent'],
            ['`image`', '`image`: the picture as base64 (JPEG, PNG or GIF, up to 100 kB), with hints such as `numeric`, `case_sensitive`, `min_length` and `max_length`', '`solution.text`'],
          ] },
        ],
      },
      {
        id: 'solve',
        title: 'Send it and wait for the answer',
        blocks: [
          { kind: 'text', text: 'The call waits up to 60 seconds. Most captchas are ready in 10 to 40 seconds and answer 200 with `status: ready`; one that takes longer answers 202 with `status: pending`, so read `GET /v1/captchas/{id}` every few seconds until it is `ready` or `failed`. Send the token soon: tokens expire within about two minutes. Send an `idempotency_key` you keep, so a lost reply can be sent again without paying twice.' },
          { kind: 'code', title: 'POST /v1/captchas', snippets: [
            { label: 'Python', language: 'python', code: `import os, time, uuid, requests

api, auth = os.environ["FETCHX_URL"], {"Authorization": "Bearer " + os.environ["FETCHX_TOKEN"]}
body = {"type": "recaptcha_v2", "website_url": "https://track.example.com/search",
        "site_key": "6LdKlZEpAAAAAAOQjzC2v_d36tWxCl6dWsozdSy9", "idempotency_key": str(uuid.uuid4())}
captcha = requests.post(api + "/v1/captchas", json=body, headers=auth, timeout=90).json()
while captcha["status"] == "pending":
    time.sleep(5)
    captcha = requests.get(api + "/v1/captchas/" + captcha["id"], headers=auth, timeout=30).json()
if captcha["status"] == "ready":
    token = captcha["solution"]["token"]  # send it as g-recaptcha-response
else:
    print(captcha["error"]["code"], captcha["error"]["message"])` },
            { label: 'Node.js', language: 'javascript', code: `import {readFile} from 'node:fs/promises';
import {FetchXClient} from './clients/javascript.mjs';

const fetchx = new FetchXClient({url: process.env.FETCHX_URL, token: process.env.FETCHX_TOKEN});
const picture = (await readFile('captcha.png')).toString('base64');
const captcha = await fetchx.solveCaptcha({type: 'image', image: picture, numeric: 'digits_and_letters'});
console.log(captcha.status, captcha.solution?.text ?? captcha.error?.message);` },
          ] },
        ],
      },
      {
        id: 'cost',
        title: 'What it costs',
        blocks: [
          { kind: 'text', text: 'A captcha costs ' + 'its price in `captcha_tasks` of `GET /v1/prices` (10 credits), held when it is sent and charged once it is ready. One that fails (`status: failed`, with `error.code` and what to do next in `error.message`) costs nothing. A project may have 20 captchas being solved at once (`concurrency.captchas` in `GET /v1/me`); they do not count as running requests.' },
        ],
      },
      ...captchaOperations.map(operationSection),
    ],
  },
  {
    slug: 'results',
    title: 'Results, files and history',
    description: 'Read a result, download its body or screenshot, list requests and delete stored content.',
    group: 'API reference',
    sections: [
      ...contractOperations.filter(operation => ![createFetch, createNextPage, getUsage, getBalance, createEstimate, getStatus, getPrices, getMe, sendFeedback,
        getFeedback, ...batchOperations, ...loginOperations, ...sessionOperations, ...captchaOperations].includes(operation)).map(operationSection),
      {
        id: 'retention',
        title: 'Retention',
        blocks: [{ kind: 'text', text: 'Everything the site sent (body, headers, cookies, formats, screenshot, and the network calls of a request made with `capture`) is stored encrypted for 7 days, or until you DELETE it. The summary, attempts and credits stay for 90 days. Reading never contacts the site and is never charged.' }],
      },
    ],
  },
  {
    slug: 'errors',
    title: 'Errors and next steps',
    description: 'Refused calls (4xx) and failed fetches, each with a stable code and what to do next.',
    group: 'Guides',
    sections: [
      {
        id: 'request-errors',
        title: 'Refused calls (4xx)',
        blocks: [
          { kind: 'text', text: 'The call itself was wrong, so nothing was sent to the site and nothing was charged. The body is `{error: {code, message, details?}, request_id}`.' },
          { kind: 'text', text: 'Every answer has an `X-Request-Id` header, and every JSON answer from `/v1`, success or error, has the same id as `request_id`. It names that one call; a fetch keeps its own `id`. Log both, and quote `request_id` when you ask about a call: FetchX can find the call, and the fetch it started, from it.' },
          { kind: 'text', text: 'A refused call stores nothing under its `idempotency_key`, so once you have fixed it you can send it with the same key. The exception is 409: that key already belongs to a different request, so use a new one. After a 429 or a 503, resend the same body with the same key.' },
          { kind: 'table', headers: ['HTTP', 'Code', 'Meaning'], rows: requestErrorRows },
        ],
      },
      {
        id: 'fetch-errors',
        title: 'Failed fetches (HTTP 200, status: failed)',
        blocks: [
          { kind: 'text', text: 'The site was tried and did not give its answer. Nothing is charged. `error.next.action` is meant for programs: act on it rather than on the message. `data` holds what the site last answered, such as the block page.' },
          { kind: 'text', text: 'The key you sent now holds this failure: sending the same key again returns it without running anything. `error.next.retry_with_new_key` says whether a retry can help. When it is true, wait `error.next.retry_after_seconds` (when given) and send the request with a new key. When it is false, the same request would fail the same way, so change it first.' },
          { kind: 'table', headers: ['Code', 'What happened', 'next.action', 'Retry with a new key?'], rows: fetchErrorRows },
          { kind: 'text', text: 'With `route` set there is exactly one attempt, so the error is precise about that route and suggests auto mode.' },
        ],
      },
      {
        id: 'feedback',
        title: 'Tell us when FetchX gets a page wrong',
        blocks: [
          { kind: 'text', text: 'When a page fails through FetchX but loads from your own connection, or comes back with the wrong content or wrong extracted fields, send `POST /v1/feedback` with the request\'s `fetch_id` (or the `url`), what you saw as `kind`, and evidence from where it worked if you have it: the status code, a short part of the body, and how you fetched it. FetchX keeps a copy of what it tried for that request, and the team uses the reports to tune routes. `GET /v1/feedback/{id}` shows when it was looked at and the reply.' },
          { kind: 'text', text: 'Reports are free, up to 100 a day per project, and kept 90 days. Sending the same report again while it is open returns the first one. Leave secrets and personal data out of `message` and `evidence`: FetchX staff read them.' },
        ],
      },
      operationSection(sendFeedback),
      operationSection(getFeedback),
    ],
  },
  {
    slug: 'billing',
    title: 'Credits and usage',
    description: 'One balance, charged only when a request succeeds, at the price of the step that worked.',
    group: 'Guides',
    method: getUsage.method,
    endpoint: getUsage.path,
    sections: [
      {
        id: 'charging',
        title: 'How charging works',
        blocks: [
          { kind: 'text', text: 'When a request is admitted, FetchX reserves up to `max_credits` or the price of the most expensive step it might use. If the balance cannot cover the cheapest step, the request is refused with 402 before anything is sent. On success it charges the price of the step that got the data, plus 10 for a solved captcha, plus 5 per MB of residential transfer beyond the first 1 MB (HTTP) or 5 MB (browser), plus 10 per started 25,000 tokens of page text read for `extract`, and releases the rest. A page answered from the cache (`max_age_seconds`) costs 1 credit and nothing else. Failed requests, uncertain ones, pages without what `expect` asked for and every earlier failed step cost nothing.' },
          { kind: 'text', text: 'Every answer carries `credits`: `charged`, `max` (what was reserved), `balance` (what the workspace has left, for all of its projects) and, on success, a `breakdown` of the step price, captcha credits, traffic in MB, the MB included and the traffic credits. A browser page that costs far more than its step is paying for traffic: `block_resources` (on by default) cuts the images, video and fonts out of it.' },
          { kind: 'text', text: 'To read traffic, use `credits.breakdown.traffic_mb`: what the step that got the data moved, the figure a success is charged on. Each attempt’s own traffic, failed ones included, is `attempts[].wire_bytes`. A result has no `usage` field; `GET /v1/usage` gives a project’s totals over a period.' },
          { kind: 'text', text: 'Scrolling within a page has no fee, but what it loads counts as transfer. Each next page (`POST /v1/fetch/{id}/next`) and each item of a batch is a request of its own, charged the same way: only when it succeeds, at the price of the step that got it.' },
          { kind: 'text', text: 'A browser session (`POST /v1/browser-sessions`) is priced per session instead: 10 credits over a datacenter IP or 25 over a residential one (5 MB included, then 5 per MB), held when it starts and charged once when it ends. A session whose browser failed costs nothing. Saved logins, feedback reports, estimates and reading results are free.' },
          { kind: 'text', text: 'Credits belong to your workspace: trial and purchased credits share one balance that every project in the workspace spends. `GET /v1/balance` shows it with its `workspace_id`; `GET /v1/usage` shows what the key’s project used. Purchased credits do not expire.' },
        ],
      },
      {
        id: 'estimates',
        title: 'Estimates before you send',
        blocks: [
          { kind: 'text', text: '`POST /v1/estimate` takes the body you would send to `POST /v1/fetch`, or a batch of up to 1,000 (`{items, defaults}`), and says what it would cost and how long it would take. Nothing is sent to the site, reserved or charged.' },
          { kind: 'text', text: 'Figures come from what recent requests to the same site took, learned by host name only, priced with the table above, your `max_credits` and your balance. `credits.typical` is what one success usually costs, `credits.high` a high-end cost, and `credits.expected` counts only the share that usually succeeds, since failures are free. `notes` say what to change when a request would be refused (`max_credits_too_low`, `insufficient_credits`) or is likely to fail (`likely_needs_more_credits`, `cooling_down`, `low_success_rate`).' },
          { kind: 'code', title: 'Estimate a batch', snippets: [{ label: 'cURL', language: 'bash', code: `curl "$FETCHX_URL/v1/estimate" \\
  -H "Authorization: Bearer $FETCHX_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(requestExample(createEstimate, 'batch'))}'` }, { label: 'Answer', language: 'json', code: json(responseExample(createEstimate, 'batch')) }] },
        ],
      },
      {
        id: 'prices',
        title: 'Prices without a key',
        blocks: [
          { kind: 'text', text: '`GET /v1/prices` needs no API key and any origin may call it, so a tool can quote what a site will cost before the user has an account. It returns the credits each step costs, what a solved captcha, residential traffic and extraction add, and `trial_credits`, what a new account gets once. Read it rather than keeping your own copy of the table.' },
          { kind: 'code', title: 'Read the price table', snippets: [{ label: 'cURL', language: 'bash', code: `curl ${hostedApi}/v1/prices` }, { label: 'Answer', language: 'json', code: json(responseExample(getPrices, 'default')) }] },
        ],
      },
      operationSection(createEstimate),
      operationSection(getPrices),
      operationSection(getBalance),
      operationSection(getUsage),
    ],
  },
  {
    slug: 'status',
    title: 'Status, maintenance and changes',
    description: 'Whether the API is up, what it answers during maintenance, and how changes and retirements are announced.',
    group: 'Guides',
    method: getStatus.method,
    endpoint: getStatus.path,
    sections: [
      {
        id: 'maintenance',
        title: 'Maintenance',
        blocks: [
          { kind: 'text', text: 'Planned maintenance is announced on the status page at https://fetchx.ai/status before it starts. While maintenance pauses the API, every `/v1` route except `GET /v1/status` answers `503` with `error.code` `maintenance`, a `Retry-After` header and `error.details.status_url`. Nothing was run or charged: wait and resend the same body with the same `idempotency_key`. The JavaScript and Python clients do this for `fetch` and `nextPage` up to `retries` times.' },
          { kind: 'text', text: 'The status page is fed by a monitor that runs on Cloudflare, outside FetchX’s servers, so it keeps working, with 90 days of history, when the API does not answer.' },
          { kind: 'link', label: 'Status page', href: '/status' },
        ],
      },
      operationSection(getStatus),
      {
        id: 'changes',
        title: 'Changes, deprecations and retired routes',
        blocks: [
          { kind: 'text', text: 'Every change to the API is in the changelog, newest first. A breaking change is announced there as a deprecation at least 30 days before its sunset. Until the sunset the route still answers, with a `Deprecation` header (RFC 9745), a `Sunset` header (RFC 8594) and `Link: <https://fetchx.ai/changelog>; rel="deprecation"`. Log those headers in your client to hear about a change before it lands.' },
          { kind: 'text', text: 'The same goes for the fields of an answer. FetchX does not remove or rename a documented field, change its type, let it be null or missing where it always had a value, stop sending a value it lists, or change what a value means, without a deprecation in the changelog at least 30 days before. Additions ship without notice and are listed when they ship: new fields, new values, new error codes. Ignore fields you do not know, treat a value you do not know as other, and follow the Atom feed to hear about a deprecation the day it is announced.' },
          { kind: 'text', text: 'After the sunset the route answers `410 Gone` with `error.code` `route_retired` and `error.details.replacement`. An unknown route answers `404` with `error.code` `route_not_found` and links to these docs, the changelog and the status page.' },
          { kind: 'link', label: 'API changelog', href: '/changelog' },
          { kind: 'link', label: 'Changelog as an Atom feed', href: '/changelog.xml' },
        ],
      },
    ],
  },
  {
    slug: 'webhooks',
    title: 'Webhooks',
    description: 'Get the result POSTed to your server when a request finishes.',
    group: 'Guides',
    sections: [
      {
        id: 'deliveries',
        title: 'Deliveries',
        blocks: [
          { kind: 'text', text: 'Pass `webhook_url` (public https) with a request. When it finishes, FetchX POSTs the result object, without the body, to that URL, up to 3 times until it gets a 2xx. Read the body with `GET /v1/fetch/{id}` if you need it.' },
          { kind: 'text', text: 'A batch’s `webhook_url` gets each item’s result the same way, then the batch when it ends or pauses. `X-FetchX-Event` says which: `fetch.finished`, `batch.finished` or `batch.paused`.' },
          { kind: 'text', text: 'Each delivery carries `X-FetchX-Timestamp` and `X-FetchX-Signature: sha256=<hex>`, an HMAC-SHA256 over `<timestamp>.<raw body>` with your project’s webhook secret (in the console). Reject deliveries whose signature does not match or whose timestamp is more than 5 minutes old.' },
          { kind: 'code', title: 'Verify a delivery', snippets: [{ label: 'Node.js', language: 'javascript', code: `import {createHmac, timingSafeEqual} from 'node:crypto';

export function verify(rawBody, headers, secret) {
  const timestamp = headers['x-fetchx-timestamp'];
  const expected = 'sha256=' + createHmac('sha256', secret).update(timestamp + '.' + rawBody).digest('hex');
  const given = String(headers['x-fetchx-signature'] ?? '');
  const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) < 300;
  return fresh && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}` }] },
        ],
      },
    ],
  },
  {
    slug: 'reference',
    title: 'API reference',
    description: 'Every endpoint, its key scope, and the OpenAPI contract.',
    group: 'API reference',
    sections: [
      {
        id: 'endpoints',
        title: 'Endpoints',
        blocks: [
          { kind: 'text', text: '`/v1` is the only version. Every change is in the changelog at https://fetchx.ai/changelog; a breaking change is announced there as a deprecation at least 30 days before the route is retired. `GET /v1/status` and `GET /v1/prices` need no API key.' },
          { kind: 'table', headers: ['Method and path', 'Key scope', 'Purpose'], rows: contractOperations.map(operation => [
            '`' + operation.method + ' ' + operation.path + '`', scopeText(operation.scope), operation.summary]) },
          openApiLink,
          { kind: 'link', label: 'Python SDK and JavaScript client', href: '/docs/sdks' },
        ],
      },
    ],
  },
];

