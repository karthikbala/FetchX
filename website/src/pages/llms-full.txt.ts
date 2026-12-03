import type { APIRoute } from 'astro';
import { docPages } from '../data/api-docs';
import { docMarkdown } from '../lib/docs-markdown';

// Every docs page in one Markdown file, for AI tools that read a site's whole documentation at once.
const intro = [
  '# FetchX API documentation',
  '',
  '> Send a URL to POST /v1/fetch and FetchX returns the page, moving from plain HTTP to residential IPs and a browser when the site requires it. Only successful requests are charged.',
  '',
  'Overview and links: https://fetchx.ai/llms.txt. OpenAPI contract: https://fetchx.ai/openapi.json. Each page below is also at https://fetchx.ai/docs/<page>.md.',
].join('\n');

export const GET: APIRoute = () => new Response(
  [intro, ...docPages.map(page => docMarkdown(page).trimEnd())].join('\n\n---\n\n') + '\n',
  { headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
);
