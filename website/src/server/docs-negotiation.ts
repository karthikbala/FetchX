// A docs page answers in Markdown when the caller asks for it (Accept: text/markdown), the way
// coding agents and AI tools do. Everyone else gets the HTML page, with a Link header that
// points at the Markdown export.

type DocsContext = {
  request: Request;
  next: () => Promise<Response>;
  env: { ASSETS: { fetch: (request: Request) => Promise<Response> } };
};

// True when the Accept header lists text/markdown with a quality above zero.
export function wantsMarkdown(accept: string | null): boolean {
  if (!accept) return false;
  return accept.split(',').some(part => {
    const [type = '', ...params] = part.split(';').map(value => value.trim().toLowerCase());
    if (type !== 'text/markdown' && type !== 'text/x-markdown') return false;
    const quality = params.find(param => param.startsWith('q='));
    return !quality || Number(quality.slice(2)) > 0;
  });
}

// The Markdown export for a docs page path, or null when the path is not a docs page.
export function docsMarkdownPath(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, '');
  if (path === '/docs') return '/docs/quickstart.md';
  const match = /^\/docs\/([a-z0-9-]+)$/.exec(path);
  return match ? '/docs/' + match[1] + '.md' : null;
}

function addVary(headers: Headers) {
  const vary = headers.get('Vary');
  if (!vary) headers.set('Vary', 'Accept');
  else if (!vary.split(',').some(value => value.trim().toLowerCase() === 'accept')) headers.set('Vary', vary + ', Accept');
}

export async function negotiateDocs(context: DocsContext): Promise<Response> {
  const { request } = context;
  const url = new URL(request.url);
  const markdownPath = docsMarkdownPath(url.pathname);
  if (!markdownPath || (request.method !== 'GET' && request.method !== 'HEAD')) return context.next();

  if (wantsMarkdown(request.headers.get('Accept'))) {
    const asset = await context.env.ASSETS.fetch(new Request(new URL(markdownPath, url.origin), { method: request.method }));
    if (asset.ok) {
      const headers = new Headers(asset.headers);
      headers.set('Content-Type', 'text/markdown; charset=utf-8');
      headers.set('Content-Location', markdownPath);
      headers.set('Link', '<https://fetchx.ai' + (url.pathname.replace(/\/+$/, '') || '/docs') + '>; rel="canonical"');
      // The export itself is noindex; this answer lives at the page's own URL, so it must not
      // carry that, except on preview hosts, which are never indexed.
      if (url.hostname.endsWith('.pages.dev')) headers.set('X-Robots-Tag', 'noindex, nofollow');
      else headers.delete('X-Robots-Tag');
      addVary(headers);
      return new Response(request.method === 'HEAD' ? null : asset.body, { status: 200, headers });
    }
  }

  const response = await context.next();
  const headers = new Headers(response.headers);
  addVary(headers);
  if (response.ok) headers.append('Link', '<' + markdownPath + '>; rel="alternate"; type="text/markdown"');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
