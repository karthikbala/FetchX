// "Install FetchX Studio": the setup an agent follows from fetchx.ai/docs/mcp.md, the prompt a visitor copies,
// and the README and Codex plugin README that repeat them. The copy and commands live once in
// website/src/data/studio-install.ts; these checks keep the other places in step with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {docPages, mcpReadUrl, mcpUrl} from '../website/src/data/api-docs.ts';
import {docMarkdown} from '../website/src/lib/docs-markdown.ts';
import * as install from '../website/src/data/studio-install.ts';
import {READ_TOOL_LIST, TOOL_LIST} from '../src/mcp/tools.mjs';
import {STUDIO_TOOLS} from '../src/mcp/studio.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const lines = text => text.split('\n').map(line => line.trim()).join('\n');
const mcpPage = docPages.find(page => page.slug === 'mcp');
const markdown = docMarkdown(mcpPage);

test('the MCP guide puts choosing a client and checking it before the protocol details', () => {
  const ids = mcpPage.sections.map(section => section.id);
  // A one-line overview, then the client choice, one section per client, and the free check.
  const order = ['overview', 'connect', 'codex', 'claude-code', 'chatgpt', 'cursor', 'gemini-cli', 'other-clients', 'verify'];
  assert.deepEqual(ids.slice(0, order.length), order);
  assert.equal(mcpPage.sections[0].blocks.length, 1, 'the overview stays one line');
  for (const later of ['credentials', 'tools', 'protocol']) assert.ok(ids.indexOf(later) > ids.indexOf('verify'), later);
  // The client choice links every client section.
  const choice = mcpPage.sections[1].blocks.filter(block => block.kind === 'link').map(block => block.href);
  assert.deepEqual(choice, order.slice(2, -1).map(id => '/docs/mcp#' + id));
  assert.equal(new Set(ids).size, ids.length, 'section ids are unique');
  // Links inside the page point at its own sections.
  const text = JSON.stringify(mcpPage.sections);
  for (const [, anchor] of text.matchAll(/\]\(#([a-z-]+)\)/g)) assert.ok(ids.includes(anchor), `#${anchor}`);
  assert.equal(install.studioInstallPath, '/docs/mcp');
});

test('the Markdown an agent reads has every step, absolute links and no copy prompt', () => {
  for (const command of [install.codexCheck, install.codexSkills, install.codexServer(mcpUrl), install.codexLogin,
    install.codexUpdate, install.codexRemove, install.claudePluginCommand]) {
    assert.ok(markdown.includes(command), command);
  }
  assert.ok(markdown.includes(`Tested with Codex CLI ${install.codexCliTested}`));
  // The free check: tool counts per endpoint and the three skills.
  const all = [...STUDIO_TOOLS, ...TOOL_LIST].map(tool => tool.name);
  const read = READ_TOOL_LIST.map(tool => tool.name);
  const verify = markdown.slice(markdown.indexOf('## Check that it works'));
  const row = url => verify.split('\n').find(line => line.startsWith('| Tools at `' + url + '` |')) ?? '';
  // Each endpoint's row gives its count and names every tool the server code lists for it, and no other.
  for (const [url, names] of [[mcpUrl, all], [mcpReadUrl, read]]) {
    assert.ok(row(url).includes(`| ${names.length}: `), url);
    assert.deepEqual([...row(url).matchAll(/`([a-z_]+)`/g)].map(match => match[1]).sort(), [...names].sort(), url);
  }
  for (const skill of ['build-crawler', 'fix-crawler', 'read-web-data']) assert.ok(verify.includes('`' + skill + '`'), skill);
  assert.match(verify, /None of these checks fetches a page or spends credits/);
  // An agent already following the guide doesn't need the prompt that sent it here.
  assert.ok(!markdown.includes(install.studioInstallPrompt.split('\n')[0]));
  assert.doesNotMatch(markdown, /\]\(\/(?!\/)/, 'site links are absolute');
  // Unverified paths say so; nothing claims a marketplace listing.
  for (const id of ['cursor', 'other-clients']) {
    assert.match(JSON.stringify(mcpPage.sections.find(item => item.id === id)), /not verified/i, id);
  }
  assert.doesNotMatch(markdown, /\b(listed|available) (in|on) (the )?(Cursor|Codex|Cline) (marketplace|directory)/i);
});

test('the copy prompt is one short line that only sets Studio up: no fetch, no credits, sign-in left to the user', () => {
  const prompt = install.studioInstallPrompt;
  // Short enough to read at a glance and paste into any chat box: one line, no more than about 45 words.
  assert.ok(!prompt.includes('\n'), 'one line');
  assert.ok(prompt.split(/\s+/).length <= 45, `${prompt.split(/\s+/).length} words`);
  assert.ok(prompt.includes(install.studioGuideMarkdownUrl));
  assert.match(prompt, /Reuse any FetchX setup already here/);
  assert.match(prompt, /leave sign-in to me/);
  assert.match(prompt, /do not spend FetchX credits/);
  assert.match(prompt, /tell me what works and what I still need to do/);
  // The rest of what the prompt used to say is in the guide the agent reads.
  const forAgents = mcpPage.sections.find(section => section.id === 'connect').blocks.find(block => block.title === 'For agents installing this');
  for (const rule of [/existing connections and skills first/, /Keep unrelated settings/, /Leave sign-in and permission prompts to the user/,
    /connect the MCP server alone/, /without fetching a page, running downloaded code or spending credits/]) assert.match(forAgents.text, rule);
  // The first-API-request prompt is a separate thing.
  assert.ok(!prompt.includes('/docs/coding-agents'));
});

test('the MCP guide opens with the copy prompt, once', () => {
  assert.equal(mcpPage.prompt.text, install.studioInstallPrompt);
  assert.equal(mcpPage.prompt.button, 'Copy prompt');
  assert.match(mcpPage.prompt.caption, /\]\(#connect\)/, 'the caption points to the steps by hand');
  assert.ok(!JSON.stringify(mcpPage.sections).includes(install.studioInstallPrompt), 'no second copy further down the page');
});

test('the README invites to Studio above the API example with the same prompt and links', () => {
  const readme = read('README.md');
  const invite = readme.indexOf(`## ${install.studioInvitation.title}`);
  assert.ok(invite > 0 && invite < readme.indexOf('curl https://app.fetchx.ai/v1/fetch'));
  assert.ok(readme.includes(install.studioInvitation.text));
  assert.ok(readme.includes('```text\n' + install.studioInstallPrompt + '\n```'));
  assert.ok(readme.includes(`[${install.studioInstallLabel}](${install.studioInstallUrl})`));
  assert.ok(readme.includes(install.studioGuideMarkdownUrl));
  assert.ok(readme.includes(install.claudePluginCommand));
  for (const command of [...install.codexSkills.split('\n'), install.codexServer(mcpUrl), install.codexLogin]) assert.ok(readme.includes('`' + command + '`'), command);
});

test('the Codex plugin README carries the same steps as the guide', () => {
  const readme = lines(read('plugins/fetchx-studio-codex/README.md'));
  for (const command of [install.codexCheck, install.codexSkills, install.codexServer(mcpUrl), install.codexLogin, install.codexUpdate, install.codexRemove]) {
    assert.ok(readme.includes(lines(command)), command);
  }
  assert.ok(readme.includes(`Tested with Codex CLI ${install.codexCliTested}.`));
  assert.ok(readme.includes('https://fetchx.ai/docs/mcp.md'));
});

test('agent entry points name the Markdown guide', () => {
  for (const path of ['llms-install.md', 'GEMINI.md', 'website/src/pages/llms.txt.ts']) {
    const text = read(path);
    assert.ok(text.includes(install.studioGuideMarkdownUrl) || text.includes('studioGuideMarkdownUrl'), path);
  }
  // llms.txt points to the guide before anything else.
  const llms = read('website/src/pages/llms.txt.ts');
  assert.ok(llms.indexOf('studioGuideMarkdownUrl}') < llms.indexOf('## Product and resources'));
});
