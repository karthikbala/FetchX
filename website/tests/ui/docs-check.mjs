import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { docPages } from '../../src/data/api-docs.ts';
import contract from '../../../docs/openapi.json' with { type: 'json' };

const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:4328';
const studioPath = '/docs/mcp';
const studioHeading = 'Connect FetchX Studio to your AI agent';
const studioTitle = 'FetchX Studio | Web Scraping MCP Server for AI Agents';
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  await page.goto(base + '/docs');
  await page.keyboard.press('/');
  const search = page.getByRole('searchbox', { name: 'Search docs' });
  assert.ok(await search.evaluate(input => document.activeElement === input));
  await search.fill('/v1/fetch');
  const fetchResult = page.locator('[data-doc-search-results] a[href="/docs/fetch"]');
  assert.ok(await fetchResult.isVisible());
  await search.fill('FetchX Studio');
  const studioResult = page.locator(`[data-doc-search-results] a[href="${studioPath}"]`);
  assert.ok(await studioResult.isVisible());
  assert.match(await studioResult.innerText(), /FetchX Studio/);
  await search.fill('zzunmatchedzz');
  assert.match(await page.locator('[data-doc-search-status]').innerText(), /no matching/i);
  await search.press('Escape');
  assert.ok(await page.getByRole('navigation', { name: 'API documentation' }).isVisible());

  const specification = await context.request.get(base + '/openapi.json');
  assert.equal(specification.status(), 200);
  assert.match(specification.headers()['content-type'], /^application\/json\b/);
  assert.deepEqual(await specification.json(), contract);

  const fetchPage = await context.newPage();
  await fetchPage.goto(base + '/docs/fetch');
  assert.match(await fetchPage.locator('.docs-endpoint').innerText(), /POST\s+\/v1\/fetch/);
  assert.match(await fetchPage.locator('#options tr').filter({ has: fetchPage.getByRole('cell', { name: 'max_attempts', exact: true }) }).innerText(), /Maximum 5/);
  assert.match(await fetchPage.locator('#options tr').filter({ hasText: 'route.class' }).innerText(), /direct.*datacenter.*residential/);
  assert.match(await fetchPage.locator('#auto-mode').innerText(), /Only GET and HEAD climb/);
  const pending = contract.paths['/v1/fetch'].post.responses['202'].content['application/json'].examples.pending.value;
  assert.deepEqual(JSON.parse(await fetchPage.locator('#response [data-doc-code] code').first().textContent()), pending);
  await fetchPage.goto(base + '/docs/reference');
  assert.ok(await fetchPage.locator('#endpoints a[href="/openapi.json"]').isVisible());
  assert.match(await fetchPage.locator('#endpoints tr').filter({ has: fetchPage.getByRole('cell', { name: 'POST /v1/fetch', exact: true }) }).innerText(), /fetch:write/);
  await fetchPage.goto(base + '/docs/results');
  const limit = fetchPage.locator('#listFetches').getByRole('row').filter({
    has: fetchPage.getByRole('cell', { name: 'limit', exact: true }),
  }).filter({
    has: fetchPage.getByRole('cell', { name: 'query', exact: true }),
  });
  assert.match(await limit.innerText(), /Default is 25.*Minimum 1.*Maximum 100/s);
  const fetchMarkdown = await context.request.get(base + '/docs/fetch.md');
  assert.equal(fetchMarkdown.status(), 200);
  const markdown = await fetchMarkdown.text();
  assert.match(markdown, /`POST \/v1\/fetch`|POST \/v1\/fetch/);
  assert.ok(markdown.includes(JSON.stringify(pending, null, 2)));
  await fetchPage.close();

  const example = page.locator('[data-doc-code]').filter({ has: page.getByRole('tablist') }).first();
  const tabs = example.getByRole('tab');
  assert.ok(await tabs.count() >= 3);
  const panels = example.getByRole('tabpanel');
  for (let index = 0; index < await tabs.count(); index++) {
    const tab = tabs.nth(index);
    if (index === 0) await tab.focus();
    else await page.keyboard.press('ArrowRight');
    assert.equal(await tab.getAttribute('aria-selected'), 'true');
    const expected = await panels.locator('code').textContent();
    await example.getByRole('button', { name: /^Copy / }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected);
    await tab.focus();
  }

  await page.setViewportSize({ width: 360, height: 800 });
  const menu = page.locator('[data-doc-menu]');
  await menu.locator('summary').click();
  // A click can finish at navigation commit while the new HTML is still parsing.
  await Promise.all([
    page.waitForURL(base + '/docs/fetch', { waitUntil: 'domcontentloaded' }),
    menu.locator('nav a[href="/docs/fetch"]').click(),
  ]);
  assert.equal(new URL(page.url()).pathname, '/docs/fetch');
  await page.locator('article h1').waitFor({ state: 'visible' });
  assert.ok(await page.locator('article h1').isVisible());

  const staticPage = await browser.newPage({ javaScriptEnabled: false, reducedMotion: 'reduce' });
  const origin = new URL(base).origin;
  await staticPage.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  for (const doc of docPages) {
    const route = doc.slug ? '/docs/' + doc.slug : '/docs';
    await staticPage.goto(base + route);
    assert.equal(await staticPage.locator('h1').innerText(), doc.title);
    if (route !== studioPath) {
      assert.equal(await staticPage.title(), `${doc.title} — FetchX API docs`, route);
      assert.equal(await staticPage.locator('meta[name="description"]').getAttribute('content'), doc.description, route);
    }
    for (const section of doc.sections) {
      assert.ok(await staticPage.locator('article section').evaluateAll(
        (sections, id) => sections.some(item => item.id === id), section.id
      ), 'Missing section ' + route + '#' + section.id);
    }
  }
  const studio = docPages.find(doc => doc.slug === 'mcp');
  const canonical = 'https://fetchx.ai' + studioPath;
  await staticPage.goto(base + studioPath);
  assert.equal(await staticPage.locator('head title').count(), 1);
  assert.equal(await staticPage.title(), studioTitle);
  assert.equal(await staticPage.locator('h1').innerText(), studioHeading);
  assert.equal(await staticPage.locator('link[rel="canonical"]').getAttribute('href'), canonical);
  assert.equal(await staticPage.locator('meta[property="og:url"]').getAttribute('content'), canonical);
  const description = await staticPage.locator('meta[name="description"]').getAttribute('content');
  assert.ok(description && description !== studio.description);
  assert.equal(description, studio.seoDescription);
  assert.equal(await staticPage.locator('.docs-description').innerText(), studio.description);
  for (const [attribute, prefix] of [['property', 'og'], ['name', 'twitter']]) {
    assert.equal(await staticPage.locator(`meta[${attribute}="${prefix}:title"]`).getAttribute('content'), studioTitle);
    assert.equal(await staticPage.locator(`meta[${attribute}="${prefix}:description"]`).getAttribute('content'), description);
  }
  const studioNav = staticPage.getByRole('navigation', { name: 'API documentation' });
  assert.match(await studioNav.locator(`a[href="${studioPath}"][aria-current="page"]`).innerText(), /FetchX Studio/);
  assert.match(await staticPage.locator('.docs-breadcrumb').innerText(), /FetchX Studio/);
  for (const id of ['overview', 'connect', 'tools', 'protocol']) {
    assert.equal(await staticPage.locator(`article section#${id}`).count(), 1, `Missing Studio anchor #${id}`);
  }

  const landingPages = [
    ['/', '#agent-quickstart', ['/docs/coding-agents', '/docs/coding-agents.md']],
    ['/developers', '.mkt-developer-intro', ['/docs', '/docs/coding-agents', '/docs/reference']],
    ['/use-cases/ai-agents', '.content-integration', ['/docs/fetch', '/docs/coding-agents', '/docs/errors']],
    ['/guides/web-data-for-ai', '.content-article-next', ['/docs/fetch', '/docs/coding-agents']],
  ];
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 1000 }]) {
    await staticPage.setViewportSize(viewport);
    for (const [route, selector, existingLinks] of landingPages) {
      await staticPage.goto(base + route);
      const section = staticPage.locator(selector);
      for (const href of existingLinks) {
        assert.ok(await section.locator(`a[href="${href}"]`).isVisible(), `Missing ${href} on ${route}`);
      }
      if (route === '/developers') {
        assert.ok(await staticPage.locator('.mkt-developer-paths a[href="/docs/coding-agents"]').isVisible());
      }
      const link = section.locator(`a[href="${studioPath}"]`);
      assert.ok(await link.isVisible(), `Missing Studio link on ${route} at ${viewport.width}px`);
      await Promise.all([
        staticPage.waitForURL(base + studioPath, { waitUntil: 'domcontentloaded' }),
        link.click(),
      ]);
      assert.equal(await staticPage.locator('h1').innerText(), studioHeading);
    }

    for (const id of ['codex', 'claude-code', 'chatgpt', 'cursor']) {
      await staticPage.goto(base + studioPath + '#connect');
      const link = staticPage.locator(`#connect a[href="#${id}"], #connect a[href="${studioPath}#${id}"]`);
      await link.click();
      await staticPage.waitForURL(`${base}${studioPath}#${id}`);
      const target = staticPage.locator(`article section#${id} h2`);
      assert.ok(await target.evaluate(heading => {
        const bounds = heading.getBoundingClientRect();
        return bounds.top >= 0 && bounds.bottom <= innerHeight;
      }), `Studio #${id} heading is out of view at ${viewport.width}px`);
    }

    const toolsWrap = staticPage.locator('#tools .docs-table-wrap');
    const toolsTable = toolsWrap.getByRole('table');
    assert.ok(await toolsTable.isVisible(), `Studio tools table is hidden at ${viewport.width}px`);
    assert.equal(await toolsTable.locator('tbody tr:visible').count(), 9, `Studio tools table must show nine rows at ${viewport.width}px`);
    const columns = await toolsTable.locator('thead th').allTextContents();
    assert.ok(columns.some(label => /\b(?:credentials|sign[ -]in)\b/i.test(label)), 'Studio tools table needs a credentials or sign-in column');
    assert.ok(columns.some(label => /\bcost\b/i.test(label)), 'Studio tools table needs a cost column');
    await staticPage.evaluate(() => document.fonts.ready);
    const { clientWidth, scrollWidth } = await toolsWrap.evaluate(el => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    assert.ok(scrollWidth <= clientWidth + 1, `Studio tools table is ${scrollWidth}px wide inside a ${clientWidth}px container at ${viewport.width}px`);
  }

  await staticPage.goto(base + '/docs/coding-agents#choose');
  assert.ok(await staticPage.locator(`#choose a[href="${studioPath}"]`).isVisible());
  console.log('Docs search, keyboard tabs, clipboard, mobile navigation, OpenAPI, Markdown, Studio metadata and Studio links passed.');
} finally {
  await browser.close();
}
