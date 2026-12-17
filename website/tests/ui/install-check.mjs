// "Install FetchX Studio": one click from every page, the prompt a visitor copies, the commands the MCP guide
// copies, and the guide readable with no JavaScript and as Markdown. The API quickstart prompt is the control:
// it must keep working beside the new one.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { docPages, mcpUrl } from '../../src/data/api-docs.ts';
import { codingAgentPrompt } from '../../src/data/coding-agent.ts';
import * as install from '../../src/data/studio-install.ts';

const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:4328';
const link = `a[href="${install.studioInstallPath}"]`;
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'], viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  // Desktop navigation and footer on every kind of page, on one line down to the narrowest desktop width.
  for (const route of ['/', '/developers', '/pricing', '/docs', '/docs/mcp', '/use-cases/ai-agents']) {
    await page.goto(base + route);
    const navLink = page.locator(`#navigation ${link}`);
    assert.equal((await navLink.innerText()).trim(), install.studioInstallLabel, route);
    assert.ok(await navLink.isVisible(), route + ' nav');
    assert.equal(await page.locator(`footer ${link}`).count(), 1, route + ' footer');
  }
  for (const width of [1024, 961]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base + '/');
    const box = await page.locator(`#navigation ${link}`).boundingBox();
    assert.ok(box && box.height < 26, `nav link wraps at ${width}px`);
    assert.ok(await page.evaluate(() => document.querySelector('.fx-nav-shell').scrollWidth <= document.querySelector('.fx-nav-shell').clientWidth), `nav overflows at ${width}px`);
  }

  // Mobile menu: the link is there and lands on the guide, with the client choice on the first screen.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(base + '/');
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await Promise.all([page.waitForURL(base + install.studioInstallPath), page.locator(`#navigation ${link}`).click()]);
  assert.equal(await page.locator('article h1').innerText(), docPages.find(doc => doc.slug === 'mcp').title);
  assert.ok(await page.locator('section#connect h2').isVisible());
  for (const route of ['/', '/docs/mcp', '/developers']) {
    await page.goto(base + route);
    // The page can't be scrolled sideways (the body clips decorations that reach past the edge).
    assert.equal(await page.evaluate(() => { scrollTo(1000, 0); return scrollX; }), 0, route + ' scrolls sideways at 360px');
    for (const box of await page.locator(`#studio-install, section#connect`).evaluateAll(items => items.map(item => item.getBoundingClientRect().right))) {
      assert.ok(box <= 361, route + ' install section is wider than the screen');
    }
  }

  // Homepage: hero link, the Studio invitation with its own prompt, and the API prompt as before.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base + '/');
  assert.ok(await page.locator(`.mkt-hero ${link}`).isVisible());
  const studio = page.locator('#studio-install');
  assert.equal(await studio.locator('h2').innerText(), install.studioInvitation.title);
  assert.equal(await studio.locator('[data-prompt-text]').textContent(), install.studioInstallPrompt);
  await studio.getByRole('button', { name: 'Copy prompt for my agent' }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), install.studioInstallPrompt);
  assert.match(await studio.locator('[data-prompt-copy-status]').innerText(), /Copied/);
  assert.ok(await studio.locator(link).isVisible());
  assert.ok(await studio.locator(`a[href="${install.studioGuideMarkdownPath}"]`).isVisible());
  const api = page.locator('#agent-quickstart');
  await api.getByRole('button', { name: 'Copy prompt', exact: true }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), codingAgentPrompt);
  assert.notEqual(codingAgentPrompt, install.studioInstallPrompt);

  // Developers page, AI agents use case and the docs quickstart link to the guide.
  await page.goto(base + '/developers');
  assert.ok(await page.locator('#studio-install [data-prompt-text]').isVisible());
  await page.goto(base + '/use-cases/ai-agents');
  assert.ok(await page.locator(`main ${link}`).first().isVisible());
  await page.goto(base + '/docs');
  assert.ok(await page.locator(`article ${link}`).first().isVisible());

  // The guide's copy buttons copy the exact commands.
  await page.goto(base + '/docs/mcp');
  for (const [title, command] of [['1. Check what is there', install.codexCheck], ['2. Add the Studio skills', install.codexSkills],
    ['3. Add the MCP server', install.codexServer(mcpUrl)], ['4. Sign in to FetchX', install.codexLogin], ['Remove', install.codexRemove]]) {
    await page.locator('#codex').getByRole('button', { name: 'Copy ' + title, exact: true }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command, title);
  }
  // The prompt card opens the guide: on the first screen on desktop and on a phone, and one tap copies it.
  const mcpDoc = docPages.find(doc => doc.slug === 'mcp');
  for (const [width, height] of [[1440, 1000], [1024, 768], [360, 800]]) {
    await page.setViewportSize({ width, height });
    await page.goto(base + '/docs/mcp');
    const card = page.locator('article header [data-doc-prompt]');
    assert.equal((await card.locator('[data-doc-prompt-text]').textContent()).trim(), install.studioInstallPrompt);
    const button = card.getByRole('button', { name: mcpDoc.prompt.button, exact: true });
    const box = await button.boundingBox();
    assert.ok(box && box.y + box.height <= height, `copy button below the first screen at ${width}x${height}`);
    assert.ok(await card.evaluate(item => item.getBoundingClientRect().right <= innerWidth), `prompt card wider than the screen at ${width}px`);
    await button.click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), install.studioInstallPrompt);
    assert.match(await card.locator('[data-doc-prompt-status]').innerText(), /Copied/);
    assert.equal(await page.locator('section#connect pre').filter({ hasText: 'Install FetchX Studio in this agent' }).count(), 0, 'one copy of the prompt');
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  assert.deepEqual(errors, []);

  // Without JavaScript: every section, the prompt and the commands are on the page.
  const mcp = docPages.find(doc => doc.slug === 'mcp');
  const staticPage = await browser.newPage({ javaScriptEnabled: false });
  await staticPage.goto(base + '/docs/mcp');
  for (const section of mcp.sections) assert.ok(await staticPage.locator(`section#${section.id}`).isVisible(), section.id);
  const text = await staticPage.locator('article').innerText();
  for (const command of [install.codexServer(mcpUrl), install.codexLogin, install.claudePluginCommand]) assert.ok(text.includes(command), command);
  assert.ok(text.replace(/\s+/g, ' ').includes(install.studioInstallPrompt.replace(/\s+/g, ' ')));
  await staticPage.goto(base + '/');
  assert.ok(await staticPage.locator('#studio-install [data-prompt-text]').isVisible());

  // The Markdown agents read: all steps, nothing hidden.
  const markdown = await (await context.request.get(base + install.studioGuideMarkdownPath)).text();
  for (const section of mcp.sections) assert.ok(markdown.includes('## ' + section.title), section.title);
  for (const command of [install.codexCheck, install.codexSkills, install.codexServer(mcpUrl), install.codexLogin]) assert.ok(markdown.includes(command), command);
  assert.doesNotMatch(markdown, /<!--|<details|display:\s*none|[​-‏⁠﻿]/, 'no hidden text in the Markdown');
  assert.doesNotMatch(markdown, /\]\(\/(?!\/)/, 'links are absolute');
  const llms = await (await context.request.get(base + '/llms.txt')).text();
  assert.ok(llms.split('\n').slice(0, 6).join('\n').includes(install.studioGuideMarkdownUrl), 'llms.txt names the guide near the top');

  console.log('Install FetchX Studio: nav, footer, homepage, developers, AI agents, quickstart, copy buttons, no-JS page and Markdown passed.');
} finally {
  await browser.close();
}
