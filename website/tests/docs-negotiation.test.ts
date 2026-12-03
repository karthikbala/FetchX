import {describe, expect, it} from 'vitest';
import {docsMarkdownPath, negotiateDocs, wantsMarkdown} from '../src/server/docs-negotiation';

const markdown = '# POST /v1/fetch\n\nEvery request option.';
function context(path: string, init: RequestInit = {}, host = 'https://fetchx.ai') {
  const assets: string[] = [];
  let nextCalls = 0;
  return {
    assets, nextCalls: () => nextCalls,
    request: new Request(host + path, init),
    next: async () => { nextCalls++; return new Response('<html>page</html>', {headers: {'Content-Type': 'text/html; charset=utf-8'}}); },
    env: {ASSETS: {fetch: async (request: Request) => {
      assets.push(new URL(request.url).pathname);
      return new URL(request.url).pathname === '/docs/missing.md'
        ? new Response('not found', {status: 404})
        : new Response(markdown, {headers: {'Content-Type': 'text/markdown; charset=utf-8', 'X-Robots-Tag': 'noindex'}});
    }}},
  };
}

describe('wantsMarkdown', () => {
  it('accepts text/markdown wherever it is listed, unless its quality is zero', () => {
    expect(wantsMarkdown('text/markdown')).toBe(true);
    expect(wantsMarkdown('text/markdown, text/html;q=0.9, */*;q=0.8')).toBe(true);
    expect(wantsMarkdown('text/html, text/markdown;q=0.5')).toBe(true);
    expect(wantsMarkdown('TEXT/MARKDOWN; charset=utf-8')).toBe(true);
    expect(wantsMarkdown('text/markdown;q=0')).toBe(false);
    expect(wantsMarkdown('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8')).toBe(false);
    expect(wantsMarkdown('*/*')).toBe(false);
    expect(wantsMarkdown(null)).toBe(false);
  });
});

describe('docsMarkdownPath', () => {
  it('maps docs pages to their Markdown export and ignores everything else', () => {
    expect(docsMarkdownPath('/docs')).toBe('/docs/quickstart.md');
    expect(docsMarkdownPath('/docs/')).toBe('/docs/quickstart.md');
    expect(docsMarkdownPath('/docs/fetch')).toBe('/docs/fetch.md');
    expect(docsMarkdownPath('/docs/browser-sessions/')).toBe('/docs/browser-sessions.md');
    expect(docsMarkdownPath('/docs/fetch.md')).toBeNull();
    expect(docsMarkdownPath('/docs/a/b')).toBeNull();
    expect(docsMarkdownPath('/api/status')).toBeNull();
    expect(docsMarkdownPath('/pricing')).toBeNull();
  });
});

describe('negotiateDocs', () => {
  it('answers a docs page in Markdown when the caller asks for it', async () => {
    const ctx = context('/docs/fetch', {headers: {Accept: 'text/markdown, text/html;q=0.9'}});
    const response = await negotiateDocs(ctx);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(markdown);
    expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
    expect(response.headers.get('Content-Location')).toBe('/docs/fetch.md');
    expect(response.headers.get('Link')).toBe('<https://fetchx.ai/docs/fetch>; rel="canonical"');
    expect(response.headers.get('Vary')).toBe('Accept');
    expect(response.headers.get('X-Robots-Tag')).toBeNull();
    expect(ctx.assets).toEqual(['/docs/fetch.md']);
    expect(ctx.nextCalls()).toBe(0);
  });

  it('serves the quickstart export for /docs and keeps preview hosts out of search', async () => {
    const ctx = context('/docs', {headers: {Accept: 'text/markdown'}}, 'https://abc123.fetchx-marketing.pages.dev');
    const response = await negotiateDocs(ctx);
    expect(ctx.assets).toEqual(['/docs/quickstart.md']);
    expect(response.headers.get('Link')).toBe('<https://fetchx.ai/docs>; rel="canonical"');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('answers HEAD without a body', async () => {
    const response = await negotiateDocs(context('/docs/fetch', {method: 'HEAD', headers: {Accept: 'text/markdown'}}));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
    expect(await response.text()).toBe('');
  });

  it('gives browsers the HTML page with a link to the Markdown export', async () => {
    const ctx = context('/docs/fetch', {headers: {Accept: 'text/html,*/*;q=0.8'}});
    const response = await negotiateDocs(ctx);
    expect(await response.text()).toBe('<html>page</html>');
    expect(response.headers.get('Link')).toBe('</docs/fetch.md>; rel="alternate"; type="text/markdown"');
    expect(response.headers.get('Vary')).toBe('Accept');
    expect(ctx.assets).toEqual([]);
  });

  it('falls back to the HTML page when there is no export for the path', async () => {
    const ctx = context('/docs/missing', {headers: {Accept: 'text/markdown'}});
    const response = await negotiateDocs(ctx);
    expect(await response.text()).toBe('<html>page</html>');
    expect(ctx.nextCalls()).toBe(1);
  });

  it('leaves other paths and methods alone', async () => {
    for (const ctx of [context('/api/status', {headers: {Accept: 'text/markdown'}}), context('/docs/fetch.md', {headers: {Accept: 'text/markdown'}}), context('/docs/fetch', {method: 'POST', headers: {Accept: 'text/markdown'}})]) {
      const response = await negotiateDocs(ctx);
      expect(response.headers.get('Vary')).toBeNull();
      expect(response.headers.get('Link')).toBeNull();
      expect(ctx.nextCalls()).toBe(1);
      expect(ctx.assets).toEqual([]);
    }
  });
});
