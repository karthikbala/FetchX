// The MCP call log (mcp_calls): one row per tool call, so how assistants use
// FetchX outlives the gateway's container log, which every redeploy starts
// afresh. A row holds what the mcp_call log line holds (request id, tool,
// project, key, error code, fetch or batch id, time taken, protocol era) plus
// the endpoint, how the call ended (answered, refused, asked to sign in), the
// page's status, the credits charged, the answer's next_step action, whose
// wording the answer used (profile: direct, claude, openai), the assistant's
// name (its OAuth client name) and product (the first word of its
// User-Agent), and the shape of its arguments: which ones were given, how
// many URLs and fields, and the few settings that are a word from a fixed
// list. Never a URL, a field name, a report, page content or any other value
// the caller sent. Rows go after `days` (the request metadata's 90 by
// default).
const KEY = /^[a-z_]{1,40}$/;
// A tool's name as tools/list gives them; anything else is kept as 'unknown'.
const TOOL = /^[a-z][a-z0-9_]{0,63}$/;
const WORD = /^[a-z]{1,12}$/;
const COUNTRY = /^[A-Za-z]{2}$/;
const MAX_KEYS = 30;
export const OUTCOMES = Object.freeze(['ok', 'error', 'sign_in_asked', 'failed']);

export async function initCallLog(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS mcp_calls (
      id bigserial PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT clock_timestamp(),
      request_id text,
      endpoint text NOT NULL,
      tool text NOT NULL,
      studio boolean NOT NULL DEFAULT false,
      outcome text NOT NULL CHECK (outcome IN ('ok', 'error', 'sign_in_asked', 'failed')),
      error text,
      project text,
      key_id text,
      client text,
      user_agent text,
      era text NOT NULL CHECK (era IN ('modern', 'legacy')),
      fetch_id text,
      batch_id text,
      ms integer,
      args jsonb NOT NULL DEFAULT '{}',
      status text,
      credits integer,
      next_step text,
      profile text
    );
    CREATE INDEX IF NOT EXISTS mcp_calls_at ON mcp_calls (at);
    CREATE INDEX IF NOT EXISTS mcp_calls_tool_at ON mcp_calls (tool, at DESC);
    CREATE INDEX IF NOT EXISTS mcp_calls_project_at ON mcp_calls (project, at DESC) WHERE project IS NOT NULL;
  `);
}

// Printable ASCII, cut to `max` characters; null for anything else.
export function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[^\x20-\x7e]/g, '').trim().slice(0, max);
  return text || null;
}

// The client's product as its User-Agent names it first ("claude-user/1.0",
// "openai-mcp/1.0.0", "python-httpx/0.28.1"): the first word only, so no
// comment, address or device detail that may follow is kept.
export function userAgentProduct(header) {
  return cleanText(String(header ?? '').trim().split(/\s+/)[0], 60);
}

// What a call's arguments looked like, never what they said.
export function argumentShape(args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return {};
  const shape = {given: Object.keys(args).filter(key => KEY.test(key)).sort().slice(0, MAX_KEYS)};
  if (typeof args.url === 'string') shape.urls = 1;
  if (Array.isArray(args.urls)) shape.urls = args.urls.length;
  if (Array.isArray(args.fields)) shape.fields = args.fields.length;
  else if (args.fields !== null && typeof args.fields === 'object') shape.fields = Object.keys(args.fields).length;
  if (args.schema !== null && typeof args.schema === 'object') shape.schema = true;
  if (typeof args.many === 'boolean') shape.many = args.many;
  if (typeof args.fresh === 'boolean') shape.fresh = args.fresh;
  for (const name of ['format', 'render']) if (typeof args[name] === 'string' && WORD.test(args[name])) shape[name] = args[name];
  if (typeof args.country === 'string' && COUNTRY.test(args.country)) shape.country = args.country.toUpperCase();
  if (args.fetch_id !== undefined || args.batch_id !== undefined) shape.read_back = true;
  // studio_start's own word for the client (claude-code, codex, cowork).
  const agent = cleanText(args.agent, 40);
  if (agent) shape.agent = agent;
  return shape;
}

export class McpCallLog {
  constructor(pool, {days = 90} = {}) {
    this.pool = pool;
    this.days = days;
  }

  // Never fails the call it records: a row that can't be written is reported
  // on stderr and dropped.
  async record(call) {
    try {
      await this.pool.query(`INSERT INTO mcp_calls (request_id, endpoint, tool, studio, outcome, error, project, key_id, client, user_agent,
        era, fetch_id, batch_id, ms, args, status, credits, next_step, profile)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [cleanText(call.requestId, 80), call.endpoint, typeof call.tool === 'string' && TOOL.test(call.tool) ? call.tool : 'unknown', call.studio === true,
        OUTCOMES.includes(call.outcome) ? call.outcome : 'failed', cleanText(call.error, 64), cleanText(call.project, 80),
        call.keyId == null ? null : cleanText(String(call.keyId), 80), cleanText(call.client, 80), userAgentProduct(call.userAgent),
        call.modern ? 'modern' : 'legacy', cleanText(call.fetchId, 80), cleanText(call.batchId, 80),
        Number.isSafeInteger(call.ms) ? Math.min(call.ms, 2_147_483_647) : null, JSON.stringify(argumentShape(call.args)),
        typeof call.status === 'string' && WORD.test(call.status) ? call.status : null,
        Number.isSafeInteger(call.credits) && call.credits >= 0 ? Math.min(call.credits, 2_147_483_647) : null,
        typeof call.nextStep === 'string' && KEY.test(call.nextStep) ? call.nextStep : null,
        typeof call.profile === 'string' && WORD.test(call.profile) ? call.profile : null]);
    } catch (error) {
      process.stderr.write(JSON.stringify({event: 'mcp_call_log_failed', name: error?.name ?? null, code: error?.code ?? null}) + '\n');
    }
  }

  async prune() {
    await this.pool.query('DELETE FROM mcp_calls WHERE at < now() - make_interval(days => $1)', [this.days]);
  }
}
