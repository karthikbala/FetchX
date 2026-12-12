// Checks the FetchX Studio plugin and builds the ZIP for OpenAI's plugin portal.
//
//   node scripts/plugin-package.mjs check            checks both manifests, the skills and the listing limits
//   node scripts/plugin-package.mjs openai <out.zip> also writes the ZIP for platform.openai.com/plugins
//
// plugins/fetchx-studio is the Claude plugin, and Claude's directory scans that whole folder, so it holds only
// what Claude reads: .claude-plugin/plugin.json, .mcp.json, agents/, skills/ and assets/. OpenAI's ZIP is
// built from it plus plugins/fetchx-studio-openai: that folder holds OpenAI's Agent Plugins manifest
// (plugin.json, mcp.json) and files that replace the Claude plugin's file at the same path. The ZIP leaves the
// Claude-only files out, since OpenAI's portal wants skills only (agents become skills) and exactly one
// server.
//
// The Claude plugin (1.1.x) connects to /mcp/read, FetchX's four page-reading tools, like the Claude directory's
// connector, and never downloads code by itself: the Studio kit is a one-time setup step the user starts, pinned
// to a fixed commit of this repository and the file's SHA-256 (KIT_SETUP, in the README and the build-crawler
// skill). A new kit means a new plugin version: commit the kit, then pin that commit and checksum here.
import {readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {join, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {crc32, deflateRawSync} from 'node:zlib';

const PLUGINS = fileURLToPath(new URL('../plugins/', import.meta.url));
const CLAUDE_DIR = 'fetchx-studio';
const OPENAI_DIR = 'fetchx-studio-openai';
const ROOT = join(PLUGINS, CLAUDE_DIR);
const OPENAI_ROOT = join(PLUGINS, OPENAI_DIR);
const MCP_URL = 'https://mcp.fetchx.ai/mcp';
const MCP_READ_URL = 'https://mcp.fetchx.ai/mcp/read';
const OAUTH_AUTHORIZE = 'https://mcp.fetchx.ai/oauth/authorize';
const OAUTH_TOKEN = 'https://mcp.fetchx.ai/oauth/token';
const CLAUDE_ONLY = new Set(['.claude-plugin', '.mcp.json', 'agents']);
// Cursor's listing: its manifest and an mcp.json that connects the full /mcp server. Claude reads neither, and
// OpenAI's ZIP carries neither (its own mcp.json takes that path).
const CURSOR_ONLY = new Set(['.cursor-plugin', 'mcp.json']);
// Files of the OpenAI folder that the Claude plugin has no counterpart for.
const OPENAI_ADDS = new Set(['plugin.json', 'mcp.json']);
const OPENAI_OMIT = new Set([]);
const LIMITS = {displayName: 30, shortDescription: 30, longDescription: 4000, developerName: 80};
const URL_FIELDS = ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL'];
// Words Claude's directory scan reads as getting past a site's defences or selling that as a feature, and the
// Studio tools that live only on /mcp. The Claude plugin's text uses none of them.
export const CLAUDE_BANNED = /residential|captcha|prox(y|ies)|stealth|unblock|bypass|block|wall\b|bot.?check|anti.?bot|fingerprint|rotat|datadome|_abck|_px\b|studio_start|site_blocked|save_recipe|\bcoach\b/i;
// The kit's one-time setup: the only download the Claude plugin's text names. Step 1 saves the file from a fixed
// commit and checks its SHA-256; step 2, a separate command, runs it. No command both downloads and runs code
// (Claude's scan warns on that as RUNTIME_FETCH_EXEC).
const KIT_SETUP = /curl -fsSL -o \.fetchx-studio\/studio_kit\.py 'https:\/\/raw\.githubusercontent\.com\/karthikbala\/FetchX\/([0-9a-f]{40})\/src\/mcp\/studio-kit\/studio_kit\.py'\n\s*echo '([0-9a-f]{64})  \.fetchx-studio\/studio_kit\.py' \| shasum -a 256 -c -\n\s*```/g;
const SECRET = /(fxk_|fxa_|fxr_|sk-[A-Za-z0-9]{20}|pypi-[A-Za-z0-9]|BEGIN [A-Z ]*PRIVATE KEY|api[_-]?key\s*[:=]\s*["'][A-Za-z0-9]{16})/;

const json = (path, root = ROOT) => JSON.parse(readFileSync(join(root, path), 'utf8'));

function files(root = ROOT, dir = root) {
  return readdirSync(dir).sort().flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(root, path) : [relative(root, path).split(sep).join('/')];
  });
}

// The frontmatter's name and description, or null.
export function frontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) return null;
  const out = {};
  for (const line of match[1].split('\n')) {
    const field = /^([a-z-]+):\s*(.*)$/.exec(line);
    if (field) out[field[1]] = field[2].trim();
  }
  return out;
}

// Every problem found, as plain sentences; an empty list means the plugin is ready to submit.
export function check() {
  const problems = [];
  const fail = message => problems.push(message);
  const claude = json('.claude-plugin/plugin.json');
  const openai = json('plugin.json', OPENAI_ROOT);
  const claudeMcp = json('.mcp.json');
  const openaiMcp = json('mcp.json', OPENAI_ROOT);

  if (claude.name !== openai.name) fail(`plugin names differ: ${claude.name} and ${openai.name}`);
  // The two plugins ship on their own: Claude's 1.1.x reads pages through /mcp/read, OpenAI's keeps Studio's tools.
  for (const [label, version] of [['Claude', claude.version], ['OpenAI', openai.version]]) {
    if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) fail(`${label} plugin version must be MAJOR.MINOR.PATCH`);
  }
  // Cursor's listing ships the same skills, so it moves with Claude's version.
  const cursor = json('.cursor-plugin/plugin.json');
  if (cursor.version !== claude.version) fail(`Cursor plugin version ${cursor.version} differs from Claude's ${claude.version}; both ship these skills`);
  if (!/^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(openai.name) || openai.name.length > 64) fail('plugin.json name is not a valid Agent Plugins name');
  if (!openai.description || openai.description.length > 4000) fail('plugin.json description is missing or over 4000 characters');
  if ((openai.keywords ?? []).length > 25) fail('plugin.json has more than 25 keywords');

  const servers = Object.values(openaiMcp.mcpServers ?? {});
  if (servers.length !== 1) fail('mcp.json must declare exactly one server');
  const [server] = servers;
  if (server?.type !== 'streamable-http' || server?.url !== MCP_URL) fail(`mcp.json server must be streamable-http at ${MCP_URL}`);
  if (server?.headers && Object.keys(server.headers).length) fail('mcp.json server must not carry headers');
  const auth = server?.extensions?.['com.openai']?.auth;
  if (auth?.type !== 'mixed') fail('mcp.json auth must be mixed (free Studio tools, sign-in for FetchX tools)');
  // OpenAI's upload check refuses OAuth (and mixed) auth that doesn't name both endpoints.
  if (auth?.authorizationUrl !== OAUTH_AUTHORIZE || auth?.tokenUrl !== OAUTH_TOKEN) fail(`mcp.json auth must declare authorizationUrl ${OAUTH_AUTHORIZE} and tokenUrl ${OAUTH_TOKEN}`);
  if (!['cimd', 'dcr', 'provided'].includes(auth?.client?.mode)) fail('mcp.json auth.client.mode must be cimd, dcr or provided');
  const claudeServers = Object.values(claudeMcp.mcpServers ?? {});
  if (claudeServers.length !== 1 || claudeServers[0].type !== 'http' || claudeServers[0].url !== MCP_READ_URL) fail(`.mcp.json must declare one http server at ${MCP_READ_URL}`);

  const ui = openai.extensions?.['com.openai']?.interface ?? {};
  for (const [field, limit] of Object.entries(LIMITS)) {
    if (!ui[field] || ui[field].length > limit) fail(`interface.${field} is missing or over ${limit} characters`);
  }
  for (const field of URL_FIELDS) {
    if (!/^https:\/\/[^\s@]+$/.test(ui[field] ?? '') || ui[field].length > 1024) fail(`interface.${field} must be an https URL`);
  }
  if (!ui.category) fail('interface.category is required');
  if (!Array.isArray(ui.capabilities)) fail('interface.capabilities must be a list');
  const prompts = ui.defaultPrompt ?? [];
  if (prompts.length > 3 || new Set(prompts).size !== prompts.length || prompts.some(p => p.length > 128 || p.includes('@'))) {
    fail('interface.defaultPrompt takes up to 3 unique prompts of 128 characters, with no @mentions');
  }
  // OpenAI's first MCP review takes exactly five positive and three negative test cases from the ZIP.
  const cases = openai.extensions?.['com.openai']?.review?.test_cases ?? {};
  const filled = (item, fields) => fields.every(field => typeof item?.[field] === 'string' && item[field].trim());
  if (!Array.isArray(cases.positive) || cases.positive.length !== 5 || !cases.positive.every(item => filled(item, ['description', 'prompt', 'tools_triggered', 'expected_behavior']))) {
    fail('review.test_cases.positive needs exactly 5 cases, each with description, prompt, tools_triggered and expected_behavior');
  }
  if (!Array.isArray(cases.negative) || cases.negative.length !== 3 || !cases.negative.every(item => filled(item, ['description', 'prompt']))) {
    fail('review.test_cases.negative needs exactly 3 cases, each with description and prompt');
  }
  if (!openai.extensions?.['com.openai']?.publication?.release_notes) fail('publication.release_notes is required');
  for (const field of ['brandColor', 'brandColorDark']) {
    if (ui[field] && !/^#[0-9A-Fa-f]{6}$/.test(ui[field])) fail(`interface.${field} must be #RRGGBB`);
  }
  const all = files();
  const openaiTree = openaiFiles();
  for (const field of ['logo', 'composerIcon']) {
    const path = ui[field] ?? '';
    if (!path.startsWith('./assets/') || !openaiTree.includes(path.slice(2))) fail(`interface.${field} must name a file under ./assets/`);
  }
  if (claude.icon && !all.includes(claude.icon.replace(/^\.\//, ''))) fail('.claude-plugin/plugin.json icon is missing');

  const skills = all.filter(path => /^skills\/[^/]+\/SKILL\.md$/.test(path));
  if (!skills.length) fail('no skills found');
  for (const path of skills) {
    const meta = frontmatter(readFileSync(join(ROOT, path), 'utf8'));
    const folder = path.split('/')[1];
    if (!meta?.name || meta.name !== folder) fail(`${path}: frontmatter name must be ${folder}`);
    if (!meta?.description || meta.description.length > 1024) fail(`${path}: frontmatter needs a description of at most 1024 characters`);
  }
  // Links are checked in each directory's own tree: the Claude plugin folder and OpenAI's ZIP.
  const linkCheck = (tree, source, label) => {
    for (const path of tree) {
      if (!/\.(md|json|svg)$/.test(path)) continue;
      const text = readFileSync(join(PLUGINS, source(path)), 'utf8');
      if (SECRET.test(text)) fail(`${source(path)} looks like it holds a key or secret`);
      for (const [, link] of text.matchAll(/\]\(((?!https?:|#|mailto:)[^)\s]+)\)/g)) {
        const target = relative(ROOT, join(ROOT, path, '..', link.split('#')[0])).split(sep).join('/');
        if (!target.startsWith('..') && !tree.includes(target)) fail(`${label}${path} links to a missing file: ${link}`);
      }
    }
  };
  linkCheck(all, path => `${CLAUDE_DIR}/${path}`, '');
  linkCheck(openaiTree, openaiSource, 'OpenAI ZIP: ');
  for (const path of files(OPENAI_ROOT)) {
    if (!OPENAI_ADDS.has(path) && !all.includes(path)) fail(`${OPENAI_DIR}/${path} replaces nothing in ${CLAUDE_DIR}`);
  }
  // Claude's copy: no words about getting past a site's defences, no Studio-only tools, and the kit's setup
  // written out the same way, with one commit and one checksum, wherever it appears.
  const pins = new Set();
  for (const path of all.filter(path => /\.(md|json)$/.test(path))) {
    const text = readFileSync(join(ROOT, path), 'utf8');
    const banned = CLAUDE_BANNED.exec(text);
    if (banned) fail(`${CLAUDE_DIR}/${path} says "${banned[0]}", which Claude's directory scan refuses`);
    if (!CURSOR_ONLY.has(path.split('/')[0]) && /https:\/\/mcp\.fetchx\.ai\/mcp(?!\/read)\b/.test(text)) fail(`${CLAUDE_DIR}/${path} names ${MCP_URL}; the Claude plugin uses ${MCP_READ_URL}`);
    for (const block of text.matchAll(/```[a-z]*\n([\s\S]*?)```/g)) {
      if (/\b(curl|wget)\b/.test(block[1]) && /\b(uv run|python3?|sh|bash)\b/.test(block[1])) fail(`${CLAUDE_DIR}/${path} has a code block that downloads and runs code`);
    }
    if (/studio_kit\.py/.test(text) && /\bcurl\b/.test(text)) {
      const setups = [...text.matchAll(KIT_SETUP)];
      if (!setups.length) fail(`${CLAUDE_DIR}/${path} downloads the kit some other way than the pinned setup`);
      for (const [, commit, sha] of setups) pins.add(`${commit} ${sha}`);
    }
  }
  for (const path of ['README.md', 'skills/build-crawler/SKILL.md']) {
    if (![...readFileSync(join(ROOT, path), 'utf8').matchAll(KIT_SETUP)].length) fail(`${CLAUDE_DIR}/${path} must give the kit's pinned setup`);
  }
  if (pins.size > 1) fail(`the kit's setup is pinned ${pins.size} different ways: ${[...pins].join('; ')}`);
  for (const path of openaiTree.filter(path => /^skills\/[^/]+\/SKILL\.md$/.test(path))) {
    const meta = frontmatter(readFileSync(join(PLUGINS, openaiSource(path)), 'utf8'));
    if (meta?.name !== path.split('/')[1] || !meta?.description || meta.description.length > 1024) fail(`OpenAI ZIP: ${path} needs its name and a description`);
  }
  return problems;
}

// The files OpenAI's ZIP holds: the Claude plugin's files but the Claude-only ones and OPENAI_OMIT, plus the
// OpenAI folder's own.
export function openaiFiles() {
  const base = files().filter(path => !CLAUDE_ONLY.has(path.split('/')[0]) && !CURSOR_ONLY.has(path.split('/')[0]) && !OPENAI_OMIT.has(path));
  return [...new Set([...base, ...files(OPENAI_ROOT)])].sort();
}

// Where a file of OpenAI's ZIP comes from, relative to plugins/: the OpenAI folder's copy if there is one.
export function openaiSource(name) {
  return files(OPENAI_ROOT).includes(name) ? `${OPENAI_DIR}/${name}` : `${CLAUDE_DIR}/${name}`;
}

// A plain ZIP (deflate), with fixed timestamps so the same tree gives the same bytes.
export function zip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const {name, data} of entries) {
    const packed = deflateRawSync(data, {level: 9});
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x5a21, 12); head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(nameBytes.length, 26);
    locals.push(head, nameBytes, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(0x0314, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10); central.writeUInt16LE(0, 12); central.writeUInt16LE(0x5a21, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, out] = process.argv.slice(2);
  const problems = check();
  for (const problem of problems) console.error(`problem: ${problem}`);
  if (problems.length) process.exit(1);
  if (command === 'openai') {
    if (!out?.endsWith('.zip')) { console.error('usage: node scripts/plugin-package.mjs openai <out.zip>'); process.exit(2); }
    const entries = openaiFiles().map(name => ({name, data: readFileSync(join(PLUGINS, openaiSource(name)))}));
    writeFileSync(out, zip(entries));
    console.log(`${out}: ${entries.length} files (${entries.map(entry => entry.name).join(', ')})`);
  } else if (command === 'check') {
    console.log('FetchX Studio plugin: ready');
  } else {
    console.error('usage: node scripts/plugin-package.mjs check | openai <out.zip>');
    process.exit(2);
  }
}
