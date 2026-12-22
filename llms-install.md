# Install FetchX MCP (for AI agents)

FetchX is a **hosted remote** MCP server. Do not clone this repository to run the server, and do not `npm install` or `pip install` an MCP package for it. Point the client at the endpoint below.

- **Full endpoint:** `https://mcp.fetchx.ai/mcp`
- **Transport:** Streamable HTTP
- **Auth:** OAuth 2.1 (preferred) or `Authorization: Bearer fxk_...` via `FETCHX_TOKEN`

Setup guide for every client (Codex, Claude Code, Cursor, ChatGPT, Claude, Gemini CLI, Cline), written for agents: https://fetchx.ai/docs/mcp.md. This file adds Cline's settings.

Before adding anything, list the client's MCP servers. Reuse a server that already points at `https://mcp.fetchx.ai/mcp`, under any name, keep unrelated settings, and ask the user before replacing a server named `fetchx` that points somewhere else.

## Free tools (no sign-in)

These Studio tools work without an account or API key:

- `studio_start`
- `site_blocked`
- `coach`
- `save_recipe`

The `account` and `estimate` tools need OAuth or an API key and are free. The `fetch_page`, `extract_data` and `fetch_many` tools also need authentication and can use workspace credits when they successfully read or extract pages. Failed pages are free.

Every answer ends with `next_step`: when its `owner` is `agent`, the agent makes the call in `resume`; when it is `user`, the agent tells the user `tell_user`, asks `ask_user` with `url`, and waits for their answer.

## Preferred: OAuth 2.1

1. Add the remote server URL `https://mcp.fetchx.ai/mcp` with Streamable HTTP.
2. On the first FetchX tool that needs an account, the client gets a `401` with OAuth discovery.
3. Open the FetchX Connect page the client shows, sign in or sign up, and approve the connection (project + optional credit limits).
4. Continue in the same chat; no secret is stored in the MCP settings file.

## Alternative: API key (`FETCHX_TOKEN`)

1. Create a project API key in the [FetchX console](https://fetchx.ai) (API keys), or approve one through [Connect](https://fetchx.ai/docs/authentication#connect). Keys look like `fxk_...`. Prefer a key with a daily credit limit.
2. Set the environment variable `FETCHX_TOKEN` to that secret (never paste the key into chat or commit it).
3. Send it on every request as `Authorization: Bearer fxk_...` (for example `Authorization: Bearer $FETCHX_TOKEN`).

## Cline (`cline_mcp_settings.json`)

Open Cline → MCP Servers → Configure (or edit `cline_mcp_settings.json`) and merge:

### OAuth / remote (recommended)

```json
{
  "mcpServers": {
    "fetchx": {
      "type": "streamableHttp",
      "url": "https://mcp.fetchx.ai/mcp",
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

Complete FetchX Connect when Cline prompts for authentication.

### With `FETCHX_TOKEN` (Bearer)

```json
{
  "mcpServers": {
    "fetchx": {
      "type": "streamableHttp",
      "url": "https://mcp.fetchx.ai/mcp",
      "headers": {
        "Authorization": "Bearer ${FETCHX_TOKEN}"
      },
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

Ensure `FETCHX_TOKEN` is set in the environment Cline inherits, or replace `${FETCHX_TOKEN}` with the key only if the user explicitly asks you to (prefer the env var).

### If this Cline build has no remote Streamable HTTP

Bridge with `mcp-remote`:

```json
{
  "mcpServers": {
    "fetchx": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://mcp.fetchx.ai/mcp"],
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

With a key:

```json
{
  "mcpServers": {
    "fetchx": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://mcp.fetchx.ai/mcp",
        "--header",
        "Authorization: Bearer ${FETCHX_TOKEN}"
      ],
      "env": {
        "FETCHX_TOKEN": "${FETCHX_TOKEN}"
      },
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

## Verify

None of these steps fetches a page or spends credits.

### Check the connection without running a tool

1. Reload MCP servers if the client asks.
2. Check the server URL in your client's MCP settings.
   - `https://mcp.fetchx.ai/mcp` is the full server. It exposes 9 tools: the four Studio tools (`studio_start`, `site_blocked`, `coach`, `save_recipe`) and all five FetchX tools.
   - `https://mcp.fetchx.ai/mcp/read` exposes `fetch_page`, `extract_data`, `fetch_many`, `account` and `estimate` only.
3. Ask your agent:

   > List the FetchX tools visible in this client without calling any of them. Is `studio_start` visible? If the list may be filtered, tell me where to check the configured server URL.

Both endpoints expose `extract_data` and `estimate`. If a tool is missing from the visible list, check the URL in settings. Clients can filter the list.

The [Claude Code plugin](plugins/fetchx-studio-direct/README.md) from this repository's marketplace bundles Studio's skills and agent and connects to `/mcp`, all nine tools. The FetchX Studio plugin in Claude's directory is a smaller version on `/mcp/read`.

### Run a functional check

1. On the full server, ask: "Call `studio_start` and tell me what it returns." Expect a successful free-tool result with no sign-in, naming the kit's version. Don't download or run the kit.
2. On either endpoint, ask: "How many FetchX credits do I have left?" Expect `account` after OAuth or with a valid Bearer key.

Report the connection and sign-in separately: the free tools work before sign-in.

## Notes for the installer

- Do not attempt a local MCP server process from this repo for marketplace install.
- Logo for marketplace listings: `assets/fetchx-logo-400.png` (400×400 PNG).
- Studio's skills ship as plugins, not through MCP: `plugins/fetchx-studio/` for Claude Code (skills, and FetchX's own tools at `https://mcp.fetchx.ai/mcp/read`), `plugins/fetchx-studio-codex/` for Codex (skills only; add the server with `codex mcp add`). `plugins/fetchx-studio-cursor/` is not verified in Cursor yet.
