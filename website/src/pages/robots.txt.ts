import type { APIRoute } from 'astro';
import { searchIndexing } from '../lib/site-launch';
const publicRules = 'User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /app\nDisallow: /signup\nDisallow: /login\nSitemap: https://fetchx.ai/sitemap.xml\n';
export const GET: APIRoute = () => new Response(searchIndexing ? publicRules : 'User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
