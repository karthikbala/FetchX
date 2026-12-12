import type { APIRoute } from 'astro';
import { publicPages } from '../data/site-pages';
import { docPages, mcpReadUrl, mcpUrl } from '../data/api-docs';
import { studioGuideMarkdownUrl } from '../data/studio-install';

export const GET: APIRoute = () => new Response([
  '# FetchX', '',
  '> Web scraping and public web access infrastructure for developers, data teams and AI applications.', '',
  `To install FetchX Studio (FetchX's hosted MCP server, plus Studio's skills where the client has a plugin) in an AI assistant or coding agent, read ${studioGuideMarkdownUrl} and follow the steps for your client.`, '',
  'Send a URL to POST /v1/fetch and FetchX returns the page: it starts with plain HTTP, moves to datacenter and residential IPs and a Camoufox browser when the site requires it, solves Turnstile, reCAPTCHA, hCaptcha, MTCaptcha, GeeTest, Lemin and AWS WAF captchas in the browser, and remembers what worked per site. Responses can include markdown, text, links, metadata, parsed JSON or a screenshot, and extract reads a page into JSON in your own shape (a JSON Schema). A request can also click, type and run scripts before the page is read (actions), sign in with a saved site login, record the page’s own API calls (capture), and follow next pages; batches run up to 1,000 URLs at each site’s pace, and browser sessions give you a Camoufox browser to drive with Playwright. A Python SDK is on PyPI (pip install fetchx-sdk). Only successful requests are charged, at the price of the step that got the data; every account gets 1,000 trial credits once, and credit packs are sold through Stripe. A failed request returns a stable error code and a next action.', '',
  '## Product and resources', '',
  ...publicPages.filter(page => !page.path.startsWith('/docs')).map(page => `- [${page.title}](https://fetchx.ai${page.path}): ${page.description}`), '',
  '## MCP', '',
  `- [FetchX MCP server](${mcpUrl}): Streamable HTTP. Sign in with OAuth (FetchX's own; the user approves on its Connect page) or send an API key as the bearer token. Tools: fetch_page, extract_data, fetch_many, account, estimate (free: what a job would cost and whether it fits); and, free without sign-in, FetchX Studio's crawler-building tools studio_start, site_blocked, coach, save_recipe. ${mcpReadUrl} serves only FetchX's own tools. Every answer ends with next_step: owner agent means make the call in resume; owner user means tell the user tell_user, ask ask_user with url, and wait. How to install and check it (Codex, Claude Code, Cursor, ChatGPT, Claude, Gemini CLI, Cline): ${studioGuideMarkdownUrl}`, '',
  '## API documentation', '',
  '- [FetchX OpenAPI contract](https://fetchx.ai/openapi.json): The /v1 endpoints, schemas and examples.',
  '- [All docs in one file](https://fetchx.ai/llms-full.txt): Every page below as one Markdown file.',
  '- [API catalog](https://fetchx.ai/.well-known/api-catalog): Machine-readable links to the API, its contract, docs and status (RFC 9727).',
  ...docPages.map(page => `- [${page.title}](https://fetchx.ai/docs/${page.slug || 'quickstart'}.md): ${page.description}`), '',
  'Docs pages also answer in Markdown at their own URL when the request sends Accept: text/markdown. Authenticate with a project API key (Bearer fxk_...). Send an idempotency_key so a resend after a lost response returns the first result and is charged once. Methods other than GET and HEAD get exactly one attempt.', '',
].join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
