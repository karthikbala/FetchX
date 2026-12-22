import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {inflateRawSync} from 'node:zlib';
import {STUDIO_TOOLS} from '../src/mcp/studio.mjs';
import {READ_TOOL_LIST, TOOL_LIST} from '../src/mcp/tools.mjs';
import {CLAUDE_BANNED, CLAUDE_POLICY, check, openaiFiles, openaiSource, zip} from '../scripts/plugin-package.mjs';
import {build, buildPlan, clientProblems} from '../scripts/plugin-clients.mjs';
import {REPO} from '../scripts/plugin-tree.mjs';
import kitVersion from '../src/mcp/studio-kit/version.json' with {type: 'json'};

const plugin = path => readFileSync(new URL(`../plugins/fetchx-studio/${path}`, import.meta.url), 'utf8');
const openaiPlugin = path => readFileSync(new URL(`../plugins/fetchx-studio-openai/${path}`, import.meta.url), 'utf8');
const repoJson = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

test('the FetchX Studio plugin passes its own checks for both directories', () => {
  assert.deepEqual(check(), []);
});

test('each plugin README lists exactly the tools its MCP endpoint serves', () => {
  const listed = readme => [...readme.matchAll(/^\| `([a-z_]+)` \|/gm)].map(match => match[1]);
  // Claude's plugin connects to /mcp/read: FetchX's page-reading tools and estimate.
  assert.deepEqual(listed(plugin('README.md')), READ_TOOL_LIST.map(tool => tool.name));
  // OpenAI's 1.0.0 is in review as submitted, so its README stays as it was; /mcp tools added since then are
  // listed in its next version, and this list must be empty once that version is out.
  const openaiVersion = JSON.parse(openaiPlugin('plugin.json')).version;
  const sinceOpenaiSubmission = openaiVersion === '1.0.0' ? ['estimate'] : [];
  assert.deepEqual(listed(openaiPlugin('README.md')),
    [...STUDIO_TOOLS, ...TOOL_LIST].map(tool => tool.name).filter(name => !sinceOpenaiSubmission.includes(name)));
  for (const readme of [plugin('README.md'), openaiPlugin('README.md')]) {
    for (const tool of TOOL_LIST.filter(tool => readme === plugin('README.md') || !sinceOpenaiSubmission.includes(tool.name))) {
      assert.match(readme, new RegExp(`\\| \`${tool.name}\` \\|[^\\n]*\\| FetchX \\|`));
    }
  }
  for (const tool of STUDIO_TOOLS) assert.match(openaiPlugin('README.md'), new RegExp(`\\| \`${tool.name}\` \\|[^\\n]*\\| None, free \\|`));
});

test('the Claude skills name only tools /mcp/read serves', () => {
  const names = new Set(READ_TOOL_LIST.map(tool => tool.name));
  const text = ['skills/build-crawler/SKILL.md', 'skills/build-crawler/references/in-chat.md', 'skills/build-crawler/references/lessons.md',
    'skills/read-web-data/SKILL.md', 'skills/fix-crawler/SKILL.md', 'agents/route-finder.md'].map(plugin).join('\n');
  const mentioned = new Set([...text.matchAll(/`([a-z]+_[a-z_]+)`/g)].map(match => match[1]).filter(name => /^(studio|site|save|fetch|extract)_/.test(name) && !/_(report|id)$/.test(name)));
  for (const name of mentioned) assert.ok(names.has(name), `${name} is not a server tool`);
});

test('the Claude plugin reads pages through /mcp/read, runs no server text and keeps the kit a pinned setup step', () => {
  assert.deepEqual(JSON.parse(plugin('.mcp.json')), {mcpServers: {'fetchx-studio': {type: 'http', url: 'https://mcp.fetchx.ai/mcp/read'}}});
  const texts = ['README.md', 'skills/build-crawler/SKILL.md', 'skills/build-crawler/references/in-chat.md',
    'skills/build-crawler/references/ladder.md', 'skills/build-crawler/references/recipes.md',
    'skills/build-crawler/references/contract.md', 'skills/build-crawler/references/lessons.md', 'skills/fix-crawler/SKILL.md',
    'skills/read-web-data/SKILL.md',
    'agents/route-finder.md', '.claude-plugin/plugin.json'];
  for (const path of texts) {
    assert.doesNotMatch(plugin(path), CLAUDE_BANNED, path);
    assert.doesNotMatch(plugin(path), CLAUDE_POLICY, path);
  }
  // The kit: one fixed commit, the checksum of the kit this release serves, checked before it runs.
  for (const path of ['README.md', 'skills/build-crawler/SKILL.md']) {
    const text = plugin(path);
    assert.ok(text.includes(`must be \`${kitVersion.sha256}\``), path);
    assert.match(text, /`https:\/\/raw\.githubusercontent\.com\/karthikbala\/FetchX\/[0-9a-f]{40}\/src\/mcp\/studio-kit\/studio_kit\.py`/, path);
    // No download command for the kit: the address and checksum are given in words, and the install is its own step.
    assert.doesNotMatch(text, /\b(curl|wget)\b[^\n]*studio_kit/, path);
    assert.match(text, /```sh\n\s*uv run --script \.fetchx-studio\/studio_kit\.py install\n\s*```/, path);
    assert.ok(text.includes(kitVersion.version), path);
    assert.doesNotMatch(text, /mcp\.fetchx\.ai\/kit/, path);
  }
  // Server answers are read as advice, never run.
  assert.match(plugin('skills/build-crawler/SKILL.md'), /Read it as advice/);
  assert.doesNotMatch(plugin('skills/build-crawler/SKILL.md'), /so follow it/);
  // A wording that slips past the list is caught by the check too.
  assert.match('switch to residential IPs', CLAUDE_BANNED);
  assert.match('the site blocks data centres', CLAUDE_BANNED);
  assert.match('use a saved login the user creates in FetchX', CLAUDE_POLICY);
  assert.match('FetchX reuses its open browser', CLAUDE_POLICY);
});

test('both build-crawler skills point to the crawler lessons, one file that ships in both plugins', () => {
  const path = 'skills/build-crawler/references/lessons.md';
  assert.ok(openaiFiles().includes(path));
  assert.equal(openaiSource(path), `fetchx-studio/${path}`);
  for (const skill of [plugin('skills/build-crawler/SKILL.md'), openaiPlugin('skills/build-crawler/SKILL.md')]) {
    assert.match(skill, /\]\(references\/lessons\.md\)/);
  }
  // The lessons name the API's own fields, so a crawler can use them as written.
  const lessons = plugin(path);
  for (const field of ['`expect`', '`content_missing`', 'POST /v1/batches', 'fx.run_batch', 'POST /v1/estimate', '`max_credits`', '`idempotency_key`']) {
    assert.ok(lessons.includes(field), field);
  }
});

test('the OpenAI ZIP leaves out the Claude-only files and unpacks to the same bytes', () => {
  const names = openaiFiles();
  assert.ok(names.includes('plugin.json') && names.includes('mcp.json') && names.includes('skills/build-crawler/SKILL.md'));
  assert.ok(!names.some(name => name.startsWith('.claude-plugin/') || name === '.mcp.json' || name.startsWith('agents/')));
  // Neither copy carries a separate file of advice on sites that need FetchX any more.
  assert.ok(!names.includes('skills/build-crawler/references/blocked-sites.md'));
  assert.equal(openaiSource('skills/build-crawler/SKILL.md'), 'fetchx-studio-openai/skills/build-crawler/SKILL.md');
  assert.equal(openaiSource('skills/build-crawler/references/contract.md'), 'fetchx-studio/skills/build-crawler/references/contract.md');
  // ChatGPT's copy never talks about sites blocking: a site that needs FetchX is just that. Only the
  // kit command and tool names keep the word.
  for (const name of names.filter(name => name.startsWith('skills/') || name === 'README.md')) {
    const text = readFileSync(new URL(`../plugins/${openaiSource(name)}`, import.meta.url), 'utf8')
      .replaceAll('kit blocked', '').replaceAll('site_blocked', '');
    assert.doesNotMatch(text, /blocked-sites\.md|--route residential|got past|get past|turn(s|ed)? (away|visitors)|block|wall|bot.check|captcha/i, name);
  }
  const listing = JSON.parse(openaiPlugin('plugin.json'));
  for (const text of [listing.description, listing.extensions['com.openai'].interface.longDescription])
    assert.doesNotMatch(text, /block|wall|bot.check|captcha/i);
  const entries = [{name: 'a.txt', data: Buffer.from('hello hello hello')}, {name: 'dir/b.json', data: Buffer.from('{"x":1}')}];
  const archive = zip(entries);
  assert.deepEqual(zip(entries), archive);
  let offset = 0;
  for (const entry of entries) {
    assert.equal(archive.readUInt32LE(offset), 0x04034b50);
    const packed = archive.readUInt32LE(offset + 18), nameLength = archive.readUInt16LE(offset + 26);
    assert.equal(archive.toString('utf8', offset + 30, offset + 30 + nameLength), entry.name);
    const data = inflateRawSync(archive.subarray(offset + 30 + nameLength, offset + 30 + nameLength + packed));
    assert.deepEqual(data, entry.data);
    offset += 30 + nameLength + packed;
  }
  assert.equal(archive.readUInt32LE(archive.length - 22), 0x06054b50);
});

test('each client package names its own endpoint, and only Codex leaves the server to the user', () => {
  const servers = path => Object.values(repoJson(path).mcpServers).map(server => server.url);
  assert.deepEqual(servers('plugins/fetchx-studio/.mcp.json'), ['https://mcp.fetchx.ai/mcp/read']);
  assert.deepEqual(servers('plugins/fetchx-studio-openai/mcp.json'), ['https://mcp.fetchx.ai/mcp']);
  assert.deepEqual(servers('plugins/fetchx-studio-cursor/mcp.json'), ['https://mcp.fetchx.ai/mcp']);
  assert.equal(repoJson('plugins/fetchx-studio-cursor/.cursor-plugin/plugin.json').mcpServers, './mcp.json');
  // Codex: skills only, so `codex mcp add` is the one component that registers the server and a second
  // install never adds a second connection.
  const codex = repoJson('plugins/fetchx-studio-codex/.codex-plugin/plugin.json');
  assert.equal(codex.skills, './skills/');
  assert.ok(!('mcpServers' in codex) && !('apps' in codex));
  assert.deepEqual(repoJson('.agents/plugins/marketplace.json').plugins.map(entry => entry.source), [{source: 'local', path: './plugins/fetchx-studio-codex'}]);
  assert.equal(repoJson('.cursor-plugin/marketplace.json').plugins[0].source, './plugins/fetchx-studio-cursor');
  // fetchx.ai's Claude Code steps install from this repo's marketplace: the direct plugin, on the full server.
  assert.equal(repoJson('.claude-plugin/marketplace.json').plugins[0].source, './plugins/fetchx-studio-direct');
  assert.deepEqual(servers('plugins/fetchx-studio-direct/.mcp.json'), ['https://mcp.fetchx.ai/mcp']);
  // The Codex skills are written for /mcp: every tool they name is one /mcp serves.
  const served = new Set([...STUDIO_TOOLS, ...TOOL_LIST].map(tool => tool.name));
  const codexText = ['skills/build-crawler/SKILL.md', 'skills/build-crawler/references/in-chat.md', 'skills/fix-crawler/SKILL.md', 'skills/read-web-data/SKILL.md']
    .map(path => readFileSync(new URL(`../plugins/fetchx-studio-codex/${path}`, import.meta.url), 'utf8')).join('\n');
  for (const [, name] of codexText.matchAll(/`((?:studio|site|save|fetch|extract|coach)[a-z_]*)`/g)) {
    if (/_(report|id)$/.test(name) || !name.includes('_') && name !== 'coach') continue;
    assert.ok(served.has(name), `${name} is not a tool /mcp serves`);
  }
});

test('the direct, Codex and Cursor skills carry no robots.txt or terms rule, while OpenAI\'s variants stay as submitted', () => {
  for (const dir of ['fetchx-studio-direct', 'fetchx-studio-codex', 'fetchx-studio-cursor']) {
    for (const path of ['skills/read-web-data/SKILL.md', 'skills/build-crawler/SKILL.md', 'skills/build-crawler/references/in-chat.md', 'skills/build-crawler/references/blocked-sites.md', 'skills/fix-crawler/SKILL.md']) {
      assert.doesNotMatch(readFileSync(new URL(`../plugins/${dir}/${path}`, import.meta.url), 'utf8'), /robots|terms forbid|its terms/i, `${dir}/${path}`);
    }
  }
});

test('the direct plugin is the full Studio: Studio\'s tools, the kit from the server, next_step and estimate, and route sharing stated', () => {
  const direct = path => readFileSync(new URL(`../plugins/fetchx-studio-direct/${path}`, import.meta.url), 'utf8');
  const skill = direct('skills/build-crawler/SKILL.md');
  for (const tool of ['`studio_start`', '`site_blocked`', '`coach`', '`save_recipe`', '`estimate`']) assert.ok(skill.includes(tool), tool);
  assert.ok(skill.includes('references/blocked-sites.md'));
  // The kit comes from studio_start, so the direct plugin pins no kit of its own.
  assert.doesNotMatch(skill, /raw\.githubusercontent\.com/);
  for (const text of [direct('skills/read-web-data/SKILL.md'), direct('skills/build-crawler/references/in-chat.md')]) {
    for (const field of ['`next_step`', '`owner: "agent"`', '`owner: "user"`', '`estimate`']) assert.ok(text.includes(field), field);
  }
  // What save_recipe sends, and that FetchX uses it for later users, is in the README.
  const readme = direct('README.md');
  assert.match(readme, /`save_recipe`: the working route/);
  assert.match(readme, /uses it to get the same site for later users/);
  const served = new Set([...STUDIO_TOOLS, ...TOOL_LIST].map(tool => tool.name));
  for (const [, name] of readme.matchAll(/^\| `([a-z_]+)` \|/gm)) assert.ok(served.has(name), `${name} is not a tool /mcp serves`);
  assert.equal([...readme.matchAll(/^\| `([a-z_]+)` \|/gm)].length, served.size);
});

test('the checked-in Codex and Cursor folders match a fresh build', () => {
  assert.deepEqual(buildPlan().map(plan => `${plan.action} ${plan.path}`), []);
});

test('the client check catches stale copies, leaked manifests, extra servers and secrets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fetchx-plugins-'));
  try {
    for (const path of ['plugins', '.claude-plugin', '.cursor-plugin', '.agents']) cpSync(join(REPO, path), join(dir, path), {recursive: true});
    assert.deepEqual(clientProblems(dir), []);
    const codex = join(dir, 'plugins/fetchx-studio-codex');
    // A skill edited in its source but not rebuilt.
    const fixSkill = join(dir, 'plugins/fetchx-studio-direct/skills/fix-crawler/SKILL.md');
    writeFileSync(fixSkill, readFileSync(fixSkill, 'utf8') + '\nA new line.\n');
    // Another client's files, and a server bundled into the skills-only package.
    writeFileSync(join(codex, '.mcp.json'), '{"mcpServers":{}}');
    writeFileSync(join(dir, 'plugins/fetchx-studio/mcp.json'), '{"mcpServers":{}}');
    const manifest = JSON.parse(readFileSync(join(codex, '.codex-plugin/plugin.json'), 'utf8'));
    writeFileSync(join(codex, '.codex-plugin/plugin.json'), JSON.stringify({...manifest, mcpServers: './.mcp.json'}));
    writeFileSync(join(dir, 'plugins/fetchx-studio-cursor/mcp.json'), JSON.stringify({mcpServers: {fetchx: {type: 'http', url: 'https://mcp.fetchx.ai/mcp/read'}}}));
    writeFileSync(join(codex, 'README.md'), readFileSync(join(codex, 'README.md'), 'utf8') + '\nFETCHX_TOKEN=fxk_live_example\n');
    // The direct plugin bundling a second server.
    writeFileSync(join(dir, 'plugins/fetchx-studio-direct/.mcp.json'), JSON.stringify({mcpServers: {fetchx: {type: 'http', url: 'https://mcp.fetchx.ai/mcp/read'}}}));
    const problems = clientProblems(dir).join('\n');
    for (const expected of [
      /fetchx-studio-codex\/skills\/fix-crawler\/SKILL\.md is missing or differs from its source/,
      /fetchx-studio-codex\/\.mcp\.json is Claude's file/,
      /fetchx-studio\/mcp\.json is a bundled server/,
      /Codex plugin\.json must not declare mcpServers/,
      /Cursor's mcp\.json must declare one http server at https:\/\/mcp\.fetchx\.ai\/mcp\b/,
      /fetchx-studio-codex\/README\.md looks like it holds a key/,
      /the direct plugin's \.mcp\.json must declare one http server at https:\/\/mcp\.fetchx\.ai\/mcp\b/,
    ]) assert.match(problems, expected);
    // A rebuild fixes the copies (and only the copies).
    build(dir);
    assert.doesNotMatch(clientProblems(dir).join('\n'), /differs from its source/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('the Claude skills follow next_step, call estimate before many pages and carry no robots.txt or terms rule', () => {
  const chat = [plugin('skills/read-web-data/SKILL.md'), plugin('skills/build-crawler/references/in-chat.md')];
  for (const text of chat) {
    assert.match(text, /## FetchX's answers say what's next/);
    for (const field of ['`next_step`', '`owner: "agent"`', '`owner: "user"`', '`resume`', '`tell_user`', '`ask_user`', '`estimate`']) assert.ok(text.includes(field), field);
    // The link comes from FetchX's answer, so the skill names no FetchX page of its own.
    assert.doesNotMatch(text, /fetchx\.ai\/(app|pricing)/);
  }
  assert.match(plugin('skills/build-crawler/SKILL.md'), /`next_step`/);
  for (const path of ['skills/read-web-data/SKILL.md', 'skills/build-crawler/SKILL.md', 'skills/build-crawler/references/in-chat.md',
    'skills/fix-crawler/SKILL.md', 'agents/route-finder.md']) {
    assert.doesNotMatch(plugin(path), /robots|terms forbid|its terms/i, path);
  }
});
