// FetchX Studio's free tools on FetchX's MCP server: the crawler builder.
// Studio (karthikbala/fetchx-studio) runs them on its own server; /mcp lists
// them next to FetchX's paid tools and forwards each call there, so one URL,
// one connector and one plugin carry both. They need no sign-in:
//   studio_start  the Studio kit (one Python file) that builds and verifies
//                 crawlers on the user's own computer, from their own
//                 connection, for free
//   site_blocked  why a site blocks free requests, the free options left,
//                 what FetchX would cost, and what worked there for others
//   coach         the next step after a kit step through FetchX
//   save_recipe   a recipe that worked on a blocked site, shared (without the
//                 user's own values) so the next user of that site starts there
// The definitions below are what clients and the directories see; Studio
// checks the arguments. Nothing about the caller goes to Studio: no token, no
// key, no address, only the tool's arguments.

const LEGACY_VERSION = '2025-06-18';
const RESULT_LIMIT = 256 * 1024;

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
      + `site that blocks it. Calling this sends nothing about the user. Use it when the agent can run commands on the user's computer. ${NO_SIGN_IN}`,
    inputSchema: {type: 'object', additionalProperties: false, properties: {
      agent: {type: 'string', maxLength: 40, description: 'The client\'s name, e.g. claude-code, codex or cowork.'},
    }},
    annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false},
    _meta: NO_AUTH,
  },
  {
    name: 'site_blocked',
    title: 'Explain a blocked site',
    description: 'Explains a site that blocks free requests, from the report `kit blocked` prints: what blocked it, the free options left, what FetchX would cost '
      + 'per page, and any route or recipe that already worked on that site. The report holds the site\'s domain, status codes and what was tried, never '
      + `pages, URLs or the user's values; Studio keeps it as site knowledge. ${NO_SIGN_IN}`,
    inputSchema: {type: 'object', additionalProperties: false, required: ['report'], properties: {
      report: objectArgument('The `report` object `kit blocked` printed.'),
    }},
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false},
    _meta: NO_AUTH,
  },
  {
    name: 'coach',
    title: 'Next step on a blocked site',
    description: 'The next step on a blocked site after a kit step through FetchX (probe, recon, replay or verify), from the `studio_report` object that step '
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
    description: 'Adds a recipe that got past a blocked site to FetchX Studio\'s shared site knowledge, so the next user of that site starts from it. Pass the '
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

// The Studio settings (config.mcp.studio): null when Studio's tools are off.
export function studioSettings(config) {
  const studio = config.mcp?.studio;
  if (!studio || studio.enabled === false) return null;
  let url;
  try {
    url = new URL(studio.url);
  } catch {
    throw new Error('mcp.studio.url must be the Studio server\'s MCP URL, e.g. https://studio.fetchx.ai/mcp');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error('mcp.studio.url must be an http(s) URL without credentials or a fragment');
  }
  const seconds = studio.timeoutSeconds ?? 30;
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 120) throw new Error('mcp.studio.timeoutSeconds is 1 to 120');
  return {url: url.href, timeoutMs: seconds * 1000};
}

// A tool result that says Studio could not answer.
const unavailable = message => {
  const fields = {error: {code: 'studio_unavailable', message}, next: 'FetchX Studio could not answer; nothing was charged. Try again in a minute.'};
  return {content: [{type: 'text', text: JSON.stringify(fields)}], structuredContent: fields, isError: true};
};

// Forwards a call of one of Studio's tools; returns the MCP tool result.
export function createStudio(settings, {fetchImpl = fetch} = {}) {
  let next = 1;
  async function call(name, args) {
    let response;
    try {
      response = await fetchImpl(settings.url, {method: 'POST', redirect: 'error', signal: AbortSignal.timeout(settings.timeoutMs),
        headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': LEGACY_VERSION},
        body: JSON.stringify({jsonrpc: '2.0', id: next++, method: 'tools/call', params: {name, arguments: args}})});
    } catch {
      return unavailable('FetchX Studio did not answer in time.');
    }
    const text = await response.text().catch(() => '');
    if (!response.ok || text.length > RESULT_LIMIT) return unavailable(`FetchX Studio answered HTTP ${response.status}.`);
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      return unavailable('FetchX Studio sent an answer that is not JSON.');
    }
    if (message?.error) {
      const fields = {error: {code: 'invalid_arguments', message: String(message.error.message ?? 'Studio refused the call').slice(0, 2000)},
        next: 'Fix the arguments and call again.'};
      return {content: [{type: 'text', text: JSON.stringify(fields)}], structuredContent: fields, isError: true};
    }
    const result = message?.result;
    if (!result || !Array.isArray(result.content)) return unavailable('FetchX Studio sent an answer without content.');
    const content = result.content.filter(part => part && part.type === 'text' && typeof part.text === 'string')
      .map(part => ({type: 'text', text: part.text}));
    const out = {content, isError: result.isError === true};
    // Studio answers with its fields as JSON text: offer them as structured content too.
    const fields = parsed(content[0]?.text);
    if (fields) out.structuredContent = fields;
    return out;
  }
  return {call};
}

function parsed(text) {
  if (typeof text !== 'string' || !text.startsWith('{')) return null;
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
