# FetchX Studio

Build web crawlers the easy way. Tell FetchX Studio what data you want and from which site. It asks a few questions, finds the cheapest way to get that data, checks the records against values you can see on a real page, and writes a crawler that runs again with no AI in the loop.

Most sites need nothing but your own connection, so building and running the crawler is free. FetchX ([fetchx.ai](https://fetchx.ai)) steps in only for a site that needs it, and Studio tells you what it would cost before anything is connected.

## Install

| Where | How |
| --- | --- |
| Claude Code | `/plugin install fetchx-studio --marketplace karthikbala/FetchX` (or `/plugin marketplace add karthikbala/FetchX`, then `/plugin install fetchx-studio@fetchx`) |
| Claude (claude.ai, desktop, Cowork) | Add the FetchX Studio connector from the Connectors directory, or add a custom connector with the URL `https://mcp.fetchx.ai/mcp` |
| ChatGPT and Codex | Add FetchX Studio from the plugin directory, or add the MCP server `https://mcp.fetchx.ai/mcp` |
| Any other MCP client | Streamable HTTP at `https://mcp.fetchx.ai/mcp` |

Then ask, for example: "Build a crawler that collects every product name, price and link from this store's category pages."

## What's inside

**Skills**

- `build-crawler`: the whole method. It covers the Data Contract interview, the cheapest-route ladder (page HTML, the site's own JSON request, a browser only as a last resort), recipes, verification against ground-truth values, sites that need FetchX, and the chat path for apps with no computer. Its lessons file collects what real crawls taught about crawlers that read pages through FetchX: checks that keep wrong pages free, not-found lookups, batches, browser reuse, fast repeat lookups and saved logins.
- `fix-crawler`: finds what changed when a crawler breaks, and repairs the smallest thing.
- `read-web-data`: one-off reads of pages as markdown, links, a screenshot or JSON records.

**Agent** (Claude Code): `route-finder` runs the probe, replay and verify steps for a contract the user has agreed.

**MCP server** `https://mcp.fetchx.ai/mcp`:

| Tool | What it does | Sign-in |
| --- | --- | --- |
| `studio_start` | Returns the download link and checksum of the Studio kit | None, free |
| `site_blocked` | Explains why a site needs FetchX, the free options left and what FetchX would cost | None, free |
| `coach` | The next step on a site that needs FetchX, after a step through FetchX | None, free |
| `save_recipe` | Shares a route that worked through FetchX, so the next user of that site starts from it | None, free |
| `fetch_page` | Reads a page as markdown, text, html, links or a screenshot | FetchX |
| `extract_data` | Reads a page into JSON with the fields you name | FetchX |
| `fetch_many` | Fetches up to 100 pages as one batch | FetchX |
| `account` | Your FetchX balance, this connection's limits and the prices | FetchX |

The first call to a FetchX tool asks you to sign in to FetchX (your app shows the sign-in). New accounts get free trial credits. FetchX charges only for pages it gets: failed pages are free.

In Claude and ChatGPT, `extract_data` shows its records as a card in the chat: a table with the cost and the fields the page did not show, Copy as CSV, and a button that asks to build a crawler for the page. The card is served by the MCP server itself and loads nothing from the network.

## What runs on your computer

Only in apps that can run commands (Claude Code, Cowork, Codex):

- **The Studio kit.** `studio_start` gives a link to one Python file served from mcp.fetchx.ai, with its SHA-256. The install command downloads it into `.fetchx-studio/` in your project, checks the hash and runs it with [uv](https://docs.astral.sh/uv/), which installs its Python packages. The kit's source is readable in that file.
- **Requests to the site** go from your own connection, like a browser visit.
- **Files** the kit writes: `.fetchx-studio/` (its state, git-ignored) and `crawlers/<name>/` (the crawler, its README and its output).
- **A FetchX key**, only if you approve one on fetchx.ai for a site that needs FetchX. It is saved owner-only in `~/.config/fetchx/credentials` with the limit you approved (500 credits a day unless you change it), and never sent to FetchX Studio's tools.

## What is sent, and to whom

- **To FetchX Studio** (the free tools):
  - `studio_start`: the name of your agent, if it gives one.
  - `site_blocked`: a report with the site's domain, the HTTP statuses and what the site sent back, the names of your fields and which steps were tried. It never holds a page, a URL path, a cookie or a value you gave.
  - `coach`: the same kind of summary for one step.
  - `save_recipe`: the working route, with cookies, authorization, tokens and your own values (search terms, IDs and the values you read off a page) removed, on your computer and again on the server, along with any notes. A route that needs a login is never handed to another user.
- **To FetchX** (after you sign in): the URLs and options of each fetch. FetchX fetches the page and keeps the result for its retention period. When you ask for JSON, the page text is sent through OpenRouter to the AI model that reads it, with data collection denied. Your headers, cookies and keys are never sent there.
- **Your own cookies or Authorization header** are sent only when you say yes. Clearance cookies and personal logins are never used for a route.

Privacy policy: <https://fetchx.ai/privacy>. Terms: <https://fetchx.ai/terms>. Support: <https://fetchx.ai/contact> or hello@fetchx.ai.

## License

MIT. See [LICENSE](LICENSE).
