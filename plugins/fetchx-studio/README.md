# FetchX Studio

Build web crawlers the easy way. Tell FetchX Studio what data you want and from which site. It asks a few questions, finds the cheapest way to get that data, checks the records against values you can see on a real page, and writes a crawler that runs again with no AI in the loop.

Most sites need nothing but your own connection, so building and running the crawler is free. When a site needs FetchX ([fetchx.ai](https://fetchx.ai)) to get the data, Studio says so and what it would cost before anything is connected.

## Install

| Where | How |
| --- | --- |
| Claude Code | `/plugin install fetchx-studio --marketplace karthikbala/FetchX` (or `/plugin marketplace add karthikbala/FetchX`, then `/plugin install fetchx-studio@fetchx`) |
| Claude (claude.ai, desktop, Cowork) | Add the FetchX Studio connector from the Connectors directory, or add a custom connector with the URL `https://mcp.fetchx.ai/mcp/read` |

Then ask, for example: "Build a crawler that collects every product name, price and link from this store's category pages."

## What's inside

**Skills**

- `build-crawler`: the whole method. It covers the Data Contract interview, the cheapest-route ladder (page HTML, the site's own JSON request, a browser only as a last resort), recipes, verification against ground-truth values, sites that need FetchX, and the chat path for apps with no computer. Its lessons file collects what real crawls taught about crawlers that read pages through FetchX: checks that keep wrong pages free, not-found lookups, batches, browser reuse, fast repeat lookups and saved logins.
- `fix-crawler`: finds what changed when a crawler breaks, and repairs the smallest thing.
- `read-web-data`: one-off reads of pages as markdown, links, a screenshot or JSON records.

**Agent** (Claude Code): `route-finder` runs the probe, replay and verify steps for a contract the user has agreed.

**MCP server** `https://mcp.fetchx.ai/mcp/read`:

| Tool | What it does | Sign-in |
| --- | --- | --- |
| `fetch_page` | Reads a page as markdown, text, html, links or a screenshot | FetchX |
| `extract_data` | Reads a page into JSON with the fields you name | FetchX |
| `fetch_many` | Fetches up to 100 pages as one batch | FetchX |
| `account` | Your FetchX balance, this connection's limits and the prices | FetchX |
| `estimate` | What a job of many pages would cost, whether it fits, and the cheapest way to run it, without fetching | FetchX |

The first call to a FetchX tool asks you to sign in to FetchX (your app shows the sign-in). New accounts get free trial credits. FetchX charges only for pages it gets: failed pages are free.

Every FetchX answer ends with `next_step`: what happens next, and whether Claude does it or asks you first. When something is yours to decide, such as raising this connection's daily limit, Claude tells you why and gives you the FetchX page to do it on, then waits for your answer.

In Claude, `extract_data` shows its records as a card in the chat: a table with the cost and the fields the page did not show, Copy as CSV, and a button that asks to build a crawler for the page. The card is served by the MCP server itself and loads nothing from the network.

## One-time setup: the Studio kit (Claude Code and Cowork)

Building a crawler on your computer uses the Studio kit, one Python file. The plugin doesn't download it by itself: you run this setup once per project, or tell Claude to run it for you. It needs [uv](https://docs.astral.sh/uv/) (`brew install uv`, or the installer on that page).

- **Version:** Studio kit 0.6.0+02cf0d25c3
- **Source:** `src/mcp/studio-kit/studio_kit.py` at commit 0d07936ef0a3c113d40a8dfcd695ab02b2c3eec3 of [karthikbala/FetchX](https://github.com/karthikbala/FetchX), a fixed address whose bytes can't change
- **SHA-256:** `b19134fadf19612793799f3d6cefac72d7af48aff1556dffe4d264075978c1b1` (201,798 bytes), checked before anything runs

Step 1 saves the file and checks it. Nothing runs yet:

```sh
mkdir -p .fetchx-studio
curl -fsSL -o .fetchx-studio/studio_kit.py 'https://raw.githubusercontent.com/karthikbala/FetchX/0d07936ef0a3c113d40a8dfcd695ab02b2c3eec3/src/mcp/studio-kit/studio_kit.py'
echo 'b19134fadf19612793799f3d6cefac72d7af48aff1556dffe4d264075978c1b1  .fetchx-studio/studio_kit.py' | shasum -a 256 -c -
```

The last line must print `.fetchx-studio/studio_kit.py: OK`. If it prints anything else, delete the file and stop. On Linux without `shasum`, use `sha256sum -c -` in its place.

Step 2, only after that OK, sets the kit up:

```sh
uv run --script .fetchx-studio/studio_kit.py install
```

It writes `.fetchx-studio/kit`, the command the skills run. uv installs the kit's Python packages from PyPI, as the file's header lists them: httpx 0.27 or later, pydantic 2.8 or later, sqlalchemy 2.0 or later, jmespath 1.0 or later, beautifulsoup4 4.12 or later and lxml 5.0 or later. The kit's source, with the FetchX Python SDK, is packed inside that file and unpacked next to it on first use. A new kit version comes with a new version of this plugin, with its own address and checksum here.

## What runs on your computer

Only in apps that can run commands (Claude Code, Cowork):

- **The Studio kit**, after the setup above.
- **Requests to the site** go from your own connection, like a browser visit.
- **Files** the kit writes: `.fetchx-studio/` (its state, git-ignored) and `crawlers/<name>/` (the crawler, its README and its output).
- **A FetchX key**, only if you approve one on fetchx.ai for a site that needs FetchX. It is saved owner-only in `~/.config/fetchx/credentials` with the limit you approved (500 credits a day unless you change it).
- **A crawler written in chat** (`crawl.py`) installs one package from PyPI when you run it: fetchx-sdk 0.4.0, FetchX's Python SDK.

## What is sent, and to whom

- **To FetchX** (after you sign in, or with the key you approved): the URLs and options of each fetch. FetchX fetches the page and keeps the result for its retention period. When you ask for JSON, the page text is sent through OpenRouter to the AI model that reads it, with data collection denied. Your headers, cookies and keys are never sent there.
- **To the sites you crawl:** the requests the crawler makes, from your connection or through FetchX.
- **Your own cookies or Authorization header** are sent only when you say yes. Clearance cookies and personal logins are never used for a route.

Privacy policy: <https://fetchx.ai/privacy>. Terms: <https://fetchx.ai/terms>. Support: <https://fetchx.ai/contact> or hello@fetchx.ai.

## License

MIT. See [LICENSE](LICENSE).
