import type { APIRoute } from 'astro';
import { publicPages } from '../data/site-pages';
import { changelog } from '../lib/changelog';

// Update a route's date when its page content or links change substantially.
// Omit routes without a verified modification date.
const lastModifiedByPath: Readonly<Partial<Record<string, string>>> = {
  '/': '2026-12-14',
  '/developers': '2026-12-14',
  '/docs/mcp': '2026-12-14',
  '/use-cases/ai-agents': '2026-12-14',
  '/guides/web-data-for-ai': '2026-12-14',
  '/resources': '2026-12-14',
  '/guides/chatgpt-web-scraping-csv': '2026-12-14',
  '/changelog': changelog.releases[0]?.date,
};

export const GET: APIRoute = () => new Response(
  '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  publicPages.map(({ path }) => {
    const date = lastModifiedByPath[path];
    const lastModified = date ? `<lastmod>${date}</lastmod>` : '';
    return `<url><loc>https://fetchx.ai${path}</loc>${lastModified}</url>`;
  }).join('') +
  '</urlset>',
  { headers: { 'Content-Type': 'application/xml; charset=utf-8' } }
);
