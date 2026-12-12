# FetchX Studio for Codex

FetchX Studio's skills for Codex. Tell Codex what data you want and from which site: Studio asks a few questions, finds the most direct way to get the data from your own connection, checks the records against values you can see on a real page, and writes a crawler that runs again with no AI. FetchX is needed only when a site needs it to get the data, and Studio asks before anything is connected.

This package holds the skills only. The tools come from FetchX's MCP server, which you add once. The full guide, for every client: [fetchx.ai/docs/mcp](https://fetchx.ai/docs/mcp#codex) ([as Markdown](https://fetchx.ai/docs/mcp.md)).

Tested with Codex CLI 0.177.3.

## Install

1. Check what is already there. Reuse a server that already points at `https://mcp.fetchx.ai/mcp`, whatever its name. If a server named `fetchx` points somewhere else, keep it and pick another name below: `codex mcp add` replaces a server of the same name without asking.

   ```sh
   codex mcp list --json
   codex plugin list
   ```

2. Add the skills. Running these again changes nothing.

   ```sh
   codex plugin marketplace add karthikbala/FetchX
   codex plugin add fetchx-studio@fetchx
   ```

3. Add the server, unless step 1 found one.

   ```sh
   codex mcp add fetchx --url https://mcp.fetchx.ai/mcp
   ```

4. Start a new Codex session so it loads both.

Studio's own tools (`studio_start`, `site_blocked`, `coach`, `save_recipe`) work without an account. FetchX's tools (`fetch_page`, `extract_data`, `fetch_many`, `account`, `estimate`) need you to sign in once; the first three read pages through FetchX:

```sh
codex mcp login fetchx
```

It opens FetchX's Connect page in your browser, where you pick the workspace and any daily or monthly credit limit and approve. Add `--no-browser` on a machine without a browser. Codex never needs a password, key or token pasted into the chat.

## Check it works

Nothing here fetches a page or spends credits.

- In a new session, the skills `fetchx-studio:build-crawler`, `fetchx-studio:fix-crawler` and `fetchx-studio:read-web-data` are listed, and the server `fetchx` lists 9 tools: `studio_start`, `site_blocked`, `coach`, `save_recipe`, `fetch_page`, `extract_data`, `fetch_many`, `account` and `estimate`.
- Ask Codex to call `studio_start` and report the kit version it returns, without downloading or running the kit.
- After signing in, ask how many FetchX credits are left: `account` is free.

If the skills are missing but the server lists its tools, FetchX works without Studio's method: report "MCP connected, Studio skills unavailable" and try step 2 again later.

## Update

```sh
codex plugin marketplace upgrade fetchx
codex plugin add fetchx-studio@fetchx
```

## Remove

```sh
codex plugin remove fetchx-studio@fetchx
codex mcp logout fetchx
codex mcp remove fetchx
codex plugin marketplace remove fetchx
```

In order: the skills (your MCP servers stay), the sign-in saved on this computer, the server entry and the marketplace. Each command touches only its own part, so a server you added before stays until you remove it.

To end the sign-in on FetchX's side as well, revoke the connection's key in the FetchX console (API keys, in the project named after the app).

## What's inside

- `build-crawler`: the whole method: the Data Contract interview, the cheapest-route ladder (the page's HTML, the site's own JSON request, a browser only as a last resort), recipes, verification against values from a real page, and lessons from real crawls.
- `fix-crawler`: finds what changed when a crawler breaks, and repairs the smallest thing.
- `read-web-data`: one-off reads of pages as markdown, links, a screenshot or JSON records.

These are FetchX Studio's skills for ChatGPT, adapted for Codex and built from [plugins/fetchx-studio-openai](https://github.com/karthikbala/FetchX/tree/main/plugins/fetchx-studio-openai) and [plugins/fetchx-studio](https://github.com/karthikbala/FetchX/tree/main/plugins/fetchx-studio) by `node scripts/plugin-package.mjs build`. Don't edit the copies here.
