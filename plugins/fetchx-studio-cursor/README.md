# FetchX Studio for Cursor

FetchX Studio builds web crawlers from the data you describe: it asks what data you want, finds the cheapest way to get it from the site (often free, from your own connection), checks the records against values you can see on a real page, and writes a crawler that runs again with no AI. FetchX steps in only when a site needs it to get the data.

This plugin connects Cursor to FetchX's MCP server at `https://mcp.fetchx.ai/mcp` (Streamable HTTP, 9 tools) and adds Studio's skills (`build-crawler`, `fix-crawler`, `read-web-data`) and its `route-finder` agent. Studio's own tools work without an account; FetchX's tools (`fetch_page`, `extract_data`, `fetch_many`, `account`, `estimate`) ask you to sign in to FetchX the first time.

Without the plugin, add the server in Cursor's MCP settings (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "fetchx": {
      "url": "https://mcp.fetchx.ai/mcp"
    }
  }
}
```

The full guide, for every client: [fetchx.ai/docs/mcp](https://fetchx.ai/docs/mcp#cursor) ([as Markdown](https://fetchx.ai/docs/mcp.md)).

The skills, agent and assets are copies of [plugins/fetchx-studio-direct](https://github.com/karthikbala/FetchX/tree/main/plugins/fetchx-studio-direct), the full FetchX Studio plugin, written by `node scripts/plugin-package.mjs build`. Don't edit them here.
