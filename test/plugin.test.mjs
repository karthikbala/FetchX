import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {inflateRawSync} from 'node:zlib';
import {STUDIO_TOOLS} from '../src/mcp/studio.mjs';
import {TOOL_LIST} from '../src/mcp/tools.mjs';
import {check, openaiFiles, openaiSource, zip} from '../scripts/plugin-package.mjs';

const plugin = path => readFileSync(new URL(`../plugins/fetchx-studio/${path}`, import.meta.url), 'utf8');
const openaiPlugin = path => readFileSync(new URL(`../plugins/fetchx-studio-openai/${path}`, import.meta.url), 'utf8');

test('the FetchX Studio plugin passes its own checks for both directories', () => {
  assert.deepEqual(check(), []);
});

test('the plugin README lists exactly the tools the MCP server serves', () => {
  for (const readme of [plugin('README.md'), openaiPlugin('README.md')]) {
  const listed = [...readme.matchAll(/^\| `([a-z_]+)` \|/gm)].map(match => match[1]);
  assert.deepEqual(listed, [...STUDIO_TOOLS, ...TOOL_LIST].map(tool => tool.name));
  for (const tool of TOOL_LIST) assert.match(readme, new RegExp(`\\| \`${tool.name}\` \\|[^\\n]*\\| FetchX \\|`));
  for (const tool of STUDIO_TOOLS) assert.match(readme, new RegExp(`\\| \`${tool.name}\` \\|[^\\n]*\\| None, free \\|`));
  }
});

test('the skills name only tools the server has', () => {
  const names = new Set([...STUDIO_TOOLS, ...TOOL_LIST].map(tool => tool.name));
  const text = ['skills/build-crawler/SKILL.md', 'skills/build-crawler/references/in-chat.md', 'skills/read-web-data/SKILL.md',
    'skills/fix-crawler/SKILL.md', 'agents/route-finder.md'].map(plugin).join('\n');
  const mentioned = new Set([...text.matchAll(/`([a-z]+_[a-z_]+)`/g)].map(match => match[1]).filter(name => /^(studio|site|save|fetch|extract)_/.test(name) && !/_(report|id)$/.test(name)));
  for (const name of mentioned) assert.ok(names.has(name), `${name} is not a server tool`);
});

test('the OpenAI ZIP leaves out the Claude-only files and unpacks to the same bytes', () => {
  const names = openaiFiles();
  assert.ok(names.includes('plugin.json') && names.includes('mcp.json') && names.includes('skills/build-crawler/SKILL.md'));
  assert.ok(!names.some(name => name.startsWith('.claude-plugin/') || name === '.mcp.json' || name.startsWith('agents/')));
  // OpenAI's copy of the skills leaves out the advice on getting past bot checks; Claude's keeps it.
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
