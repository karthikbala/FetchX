# FetchX

FetchX (https://fetchx.ai) is a web scraping API and web unblocker. This extension connects Gemini CLI to FetchX's hosted MCP server at `https://mcp.fetchx.ai/mcp` (Streamable HTTP).

- Free, no sign-in: `studio_start`, `site_blocked`, `coach`, `save_recipe` (FetchX Studio builds web crawlers from the data the user describes).
- Needs a FetchX account: `fetch_page`, `extract_data`, `fetch_many`, `account`, `estimate`. The first call that needs an account asks the user to sign in to FetchX. These tools spend workspace credits; failed pages are free.
- To read a web page, use `fetch_page` for the page content (HTML, markdown, text, links or a screenshot) and `extract_data` to get JSON fields from it. Use `fetch_many` for up to 100 URLs at once.
- Every FetchX answer ends with `next_step`. When its `owner` is `agent`, make the call in its `resume` now. When it is `user`, tell the user its `tell_user`, ask its `ask_user` with its `url`, and wait for their answer before calling FetchX again for that job.
- Before collecting more than about 10 pages, call `estimate` (free, nothing is fetched), show the user its `summary` and follow its `suggested_path`.
- If sign-in isn't possible, the user can add a FetchX API key (`fxk_...`) as a Bearer header in their own `settings.json`, or set it in the environment and reference it there:

  ```json
  {
    "mcpServers": {
      "fetchx": {
        "type": "http",
        "url": "https://mcp.fetchx.ai/mcp",
        "headers": { "Authorization": "Bearer ${FETCHX_TOKEN}" }
      }
    }
  }
  ```

  A server named `fetchx` in `settings.json` replaces the one from this extension. Never ask the user to paste an API key into the chat.
- Only fetch pages the user asked for or that their task needs.

Setup and a free check for every client: https://fetchx.ai/docs/mcp.md. Help: hello@fetchx.ai
