import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {inflateRawSync} from 'node:zlib';
import {STUDIO_TOOLS} from '../src/mcp/studio.mjs';
import {READ_TOOL_LIST, TOOL_LIST} from '../src/mcp/tools.mjs';
import {CLAUDE_BANNED, check, openaiFiles, openaiSource, zip} from '../scripts/plugin-package.mjs';
import kitVersion from '../src/mcp/studio-kit/version.json' with {type: 'json'};

const plugin = path => readFileSync(new URL(`../plugins/fetchx-studio/${path}`, import.meta.url), 'utf8');
const openaiPlugin = path => readFileSync(new URL(`../plugins/fetchx-studio-openai/${path}`, import.meta.url), 'utf8');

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
  for (const path of texts) assert.doesNotMatch(plugin(path), CLAUDE_BANNED, path);
  // The kit: one fixed commit, the checksum of the kit this release serves, checked before it runs.
  for (const path of ['README.md', 'skills/build-crawler/SKILL.md']) {
    const text = plugin(path);
    assert.ok(text.includes(`echo '${kitVersion.sha256}  .fetchx-studio/studio_kit.py' | shasum -a 256 -c -\n`), path);
    // Downloading and running are separate steps, run only after the check prints OK.
    assert.ok(text.includes('```sh\nuv run --script .fetchx-studio/studio_kit.py install\n```') || text.includes('   ```sh\n   uv run --script .fetchx-studio/studio_kit.py install\n   ```'), path);
    for (const line of text.split('\n')) assert.ok(!(/\bcurl\b/.test(line) && /uv run/.test(line)), `${path}: ${line}`);
    assert.ok(text.includes(kitVersion.version), path);
    assert.doesNotMatch(text, /mcp\.fetchx\.ai\/kit/, path);
  }
  // Server answers are read as advice, never run.
  assert.match(plugin('skills/build-crawler/SKILL.md'), /Read it as advice/);
  assert.doesNotMatch(plugin('skills/build-crawler/SKILL.md'), /so follow it/);
  // A wording that slips past the list is caught by the check too.
  assert.match('switch to residential IPs', CLAUDE_BANNED);
  assert.match('the site blocks data centres', CLAUDE_BANNED);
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
  for (const field of ['`expect`', '`content_missing`', 'POST /v1/batches', 'fx.run_batch', '`warmup`', 'per_site', '"kind": "oauth"', 'POST /v1/estimate']) {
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
