# FetchX

**Get any public URL with one API call.** FetchX picks the cheapest route that gets the site's real answer, uses a browser and solves captchas when it must, remembers what worked per site, and charges only when it gets the data.

## Use FetchX Studio in your AI assistant

Build a crawler, fix one that broke, or read a public page. You can check the connection for free. Fetching pages through FetchX requires sign-in and may use credits.

**[Install FetchX Studio](https://fetchx.ai/docs/mcp)** · [Setup guide for agents (Markdown)](https://fetchx.ai/docs/mcp.md)

Copy prompt for my agent:

```text
Install FetchX Studio for the AI client I’m using. Read https://fetchx.ai/docs/mcp.md
and follow the instructions for this client. Check existing connections and skills
first. Reuse a matching setup and preserve unrelated settings. If this client
supports the official Studio plugin, install its skills too. Otherwise connect
the hosted MCP server. Let me handle any sign-in or permission prompts.
Verify the available tools and skills without fetching a page, running downloaded
code or using credits. Report what works and any remaining steps.
```

## Call the API

```sh
curl https://app.fetchx.ai/v1/fetch \
  -H "Authorization: Bearer $FETCHX_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"url": "https://example.com/", "formats": ["markdown"]}'
```

## Use FetchX as an MCP server

Full hosted endpoint (Streamable HTTP): **`https://mcp.fetchx.ai/mcp`**

| Client | Quick install |
| --- | --- |
| **Codex** | Server and Studio skills: `codex plugin marketplace add karthikbala/FetchX`, `codex plugin add fetchx-studio@fetchx`, `codex mcp add fetchx --url https://mcp.fetchx.ai/mcp`, then `codex mcp login fetchx` to sign in. Check `codex mcp list` first and reuse a server already at that URL ([steps](https://fetchx.ai/docs/mcp#codex)). |
| **Claude** | Claude Code: `/plugin install fetchx-studio --marketplace karthikbala/FetchX` (Studio skills and agent, with all nine tools at `https://mcp.fetchx.ai/mcp`), or `claude mcp add --transport http fetchx https://mcp.fetchx.ai/mcp` for the tools alone. Claude.ai / desktop: add a custom connector with `https://mcp.fetchx.ai/mcp`. |
| **ChatGPT** | If your workspace allows custom MCP servers: Plugins → + → Add custom MCP server, with `https://mcp.fetchx.ai/mcp` and OAuth. |
| **Gemini CLI** | `gemini extensions install https://github.com/karthikbala/FetchX` (manifest: `gemini-extension.json`). |
| **Cursor** | Add an MCP server with URL `https://mcp.fetchx.ai/mcp` (not verified by FetchX yet). The repository's Cursor plugin, `plugins/fetchx-studio-cursor/`, is not verified yet either. |
| **Cline** | Follow [`llms-install.md`](llms-install.md): add a remote `streamableHttp` server pointing at that URL (OAuth, or `Authorization: Bearer $FETCHX_TOKEN`). Not verified by FetchX. |

Auth: OAuth 2.1 via FetchX Connect (preferred), or an API key from the [console](https://fetchx.ai) / Connect as `Authorization: Bearer fxk_...`.

The Studio tools `studio_start`, `site_blocked`, `coach` and `save_recipe` are free and require no sign-in. `account` and `estimate` require authentication and are free. `fetch_page`, `extract_data` and `fetch_many` require authentication and can use workspace credits when they successfully read or extract pages. Failed pages are free. Every answer ends with `next_step`, which says what comes next and whether the agent does it or asks the user.

To check setup, [verify the endpoint and visible tools without calling any of them](llms-install.md#verify). See the [FetchX Studio setup guide](https://fetchx.ai/docs/mcp) for client-specific instructions.

## FetchX Studio for Claude, ChatGPT and Codex

[FetchX Studio](plugins/fetchx-studio-direct/README.md) is a plugin that builds web crawlers from a conversation: it asks what data you want, finds the cheapest way to get it (often free, from your own connection), checks it against values you can see on the page, and writes a crawler that runs with no AI. FetchX steps in only when a site needs FetchX to get the data. In Claude Code:

```
/plugin install fetchx-studio --marketplace karthikbala/FetchX
```

There are three versions. The one you install yourself (`plugins/fetchx-studio-direct/`, offered by this repo's marketplace) is the full Studio: the skills, the `route-finder` agent and all nine tools at `https://mcp.fetchx.ai/mcp`, with the Studio kit served by the server. The directory versions are smaller: Claude's directory plugin (`plugins/fetchx-studio/`) reads pages through `https://mcp.fetchx.ai/mcp/read` and has the kit as a one-time setup in its README, and ChatGPT's plugin (`plugins/fetchx-studio-openai/`) is the version in OpenAI's review. In Codex, [the plugin](plugins/fetchx-studio-codex/README.md) (listed in `.agents/plugins/marketplace.json`) carries the skills only, and the server is added once with `codex mcp add`, as above. The Codex and Cursor folders are built from the direct one: after changing a skill, run `node scripts/plugin-package.mjs build`.

## Two repositories

FetchX is two services:

- **This repository, the platform:** the public API at `/v1`, accounts, projects and keys, credits and payments, customer webhooks, the console API behind fetchx.ai, the admin portal, and the website.
- **[fetchx-engine](https://github.com/karthikbala/fetchx-engine) (private), the engine:** fetching. Proxies, residential IPs, Camoufox, captcha solving, provider rules and site knowledge, and the results it stores.

The platform calls the engine over a private network with a service token ([the engine contract](docs/engine-api.json), pinned here). The engine never sees prices, credits or users: each job carries the project id as an opaque tenant and the cost tiers the credits of the project's workspace cover. When a job finishes the engine sends a signed `job.finished` event, and the platform charges or releases the reservation exactly once.

## How it works

- **One endpoint.** `POST /v1/fetch` takes a URL and returns the body as received, plus markdown, text, links, metadata, parsed JSON or a screenshot on request. `POST /v1/fetch/{id}/next` gets the page after one, on the same browser session where it can. Six more endpoints read results, download files, list, delete and report usage. See the [API guide](docs/api.md) and the [OpenAPI contract](docs/openapi.json).
- **Auto mode** (in the engine). Requests climb from plain HTTP through datacenter and residential routes to a Camoufox browser until the site answers, solving captchas on the way.
- **Budgets.** Every spend limit can be changed in the admin portal without a redeploy, within hard bounds in code, with each change audited. The platform keeps its own (credits per request, requests at once per project, trial credits); provider spend (2Captcha, residential traffic, worker VMs, attempts) is capped by the engine's budgets, shown in the same list. See [budgets](docs/budgets.md).
- **Success-only billing.** A request reserves credits up front and is charged only if it succeeds, at the price of the step that worked. See [billing](docs/billing.md).
- **Safe by default.** The engine fetches only public addresses, checked after DNS and on every redirect; the platform does the same for customer webhooks.

## Repository

| Path | What it is |
| --- | --- |
| `src/server.mjs` | The platform: wires the services and serves the API, the console API, the Stripe webhook and the private engine-events listener |
| `src/engine/` | The engine client and the signed-event listener |
| `src/fetch/front.mjs` | Admission, reservations, settlement and the reconciler for fetches |
| `src/fetch/webhooks.mjs` | Customer webhook delivery |
| `src/billing/` | The credit ledger, purchases and trial grants |
| `src/budgets.mjs` | The platform's budgets, adjustable in the admin portal ([budgets](docs/budgets.md)) |
| `src/api/v1.mjs` | The public API routes and error format |
| `src/control*.mjs` | Console accounts, projects, keys, Connect, Stripe and the admin portal (forwarded to the engine) |
| `src/mcp/` | The MCP server at mcp.fetchx.ai (FetchX Studio): FetchX's tools, Studio's free crawler-building tools and their shared site knowledge, and the Studio kit download |
| `plugins/fetchx-studio-direct/` | The full FetchX Studio plugin people install themselves (Claude Code, Cowork); the Cursor and Codex packages copy its skills |
| `plugins/fetchx-studio/` | The FetchX Studio plugin for Claude's directory, on `/mcp/read` (ChatGPT's files that differ are in `plugins/fetchx-studio-openai/`) |
| `clients/` | JavaScript and Python clients, the Python SDK (`clients/python-sdk/`), and the Connect helper for agents |
| `website/` | fetchx.ai: marketing pages, docs and the console (Astro on Cloudflare Pages) |

## Run it locally

Requires Node.js 24, PostgreSQL 16, Docker Compose, and the engine running from its own repository.

```sh
# In fetchx-engine: writes local/secrets/platform-link.json with the service token and event key.
node scripts/init-config.mjs ./local
docker network create fetchx-internal
docker compose --env-file ./local/compose.env up -d --build

# Here:
npm ci --ignore-scripts
node scripts/init-config.mjs ./local ../fetchx-engine/local/secrets/platform-link.json
docker compose --env-file ./local/compose.env up -d --build
curl http://localhost:8788/v1/fetch -H "Authorization: Bearer $(cat local/secrets/client.token)" \
  -H 'Content-Type: application/json' -d '{"url": "https://example.com/"}'
```

`init-config.mjs` writes `local/secrets/platform.json` with one unmetered project token and the engine link ([configuration](docs/configuration.md)). For the console alone, `node scripts/control-preview.mjs --fixture --database-url postgresql://…/gateway_test_preview` runs the platform with an in-process fake engine; see [console](docs/console.md).

## Test

```sh
createdb gateway_test_fetchx
TEST_DATABASE_URL=postgresql:///gateway_test_fetchx npm test
```

Tests run serially against a database whose name starts with `gateway_test_`; they never touch the network, a paid service or a real engine. Platform tests use the fake engine in `test/fake-engine.mjs`, which `test/engine-contract.test.mjs` holds to the pinned contract. `npm run api:check` keeps the TypeScript client types in step with the public contract. The Python clients' tests run offline with `python -m unittest discover -s test -p '*_test.py'` (they need `httpx`); `test/python_sdk_contract_test.py` holds the Python SDK's requests and its fake to the contract. The website has its own `npm run check`, `npm test` and `npm run test:browser` in `website/`.

## Operating

[Operations](docs/operations.md) covers deploying, retention, backups, rollback and incidents. [The split migration](docs/split-migration.md) is the one-time runbook for moving production from the single gateway to the platform and the engine.
