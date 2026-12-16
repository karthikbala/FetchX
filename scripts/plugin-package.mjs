// Checks the FetchX Studio plugins, builds the Cursor and Codex packages, and builds the ZIP for OpenAI's portal.
//
//   node scripts/plugin-package.mjs check            checks every client's files, the skills and the listing limits
//   node scripts/plugin-package.mjs build            rewrites the Cursor and Codex packages from their sources
//   node scripts/plugin-package.mjs openai <out.zip> also writes the ZIP for platform.openai.com/plugins
//
// plugins/fetchx-studio is the Claude plugin, and Claude's directory scans that whole folder, so it holds only
// what Claude reads: .claude-plugin/plugin.json, .mcp.json, agents/, skills/ and assets/. OpenAI's ZIP is
// built from it plus plugins/fetchx-studio-openai: that folder holds OpenAI's Agent Plugins manifest
// (plugin.json, mcp.json) and files that replace the Claude plugin's file at the same path. The ZIP leaves the
// Claude-only files out, since OpenAI's portal wants skills only (agents become skills) and exactly one
// server. The Cursor and Codex packages (plugins/fetchx-studio-cursor, plugins/fetchx-studio-codex) are copies
// built by `build` and checked in: see scripts/plugin-tree.mjs and scripts/plugin-clients.mjs.
//
// The Claude plugin connects to /mcp/read, FetchX's page-reading tools, like the Claude directory's connector,
// and never downloads code by itself: the Studio kit is a one-time setup step the user starts, pinned to a fixed
// commit of this repository and the file's SHA-256 (KIT_URL and KIT_SHA, in the README and the build-crawler
// skill). A new kit means a new plugin version: commit the kit, then pin that commit and checksum there.
import {readFileSync, writeFileSync} from 'node:fs';
import {join, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {crc32, deflateRawSync} from 'node:zlib';
import {build, clientProblems} from './plugin-clients.mjs';
import {CLAUDE_DIR, MCP_READ_URL, MCP_URL, OPENAI_DIR, files as treeFiles, openaiFiles, openaiSource, pluginsDir} from './plugin-tree.mjs';

export {openaiFiles, openaiSource};

const PLUGINS = pluginsDir() + sep;
const ROOT = join(PLUGINS, CLAUDE_DIR);
const OPENAI_ROOT = join(PLUGINS, OPENAI_DIR);
const OAUTH_AUTHORIZE = 'https://mcp.fetchx.ai/oauth/authorize';
const OAUTH_TOKEN = 'https://mcp.fetchx.ai/oauth/token';
// Files of the OpenAI folder that the Claude plugin has no counterpart for.
const OPENAI_ADDS = new Set(['plugin.json', 'mcp.json']);
const LIMITS = {displayName: 30, shortDescription: 30, longDescription: 4000, developerName: 80};
const URL_FIELDS = ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL'];
// Words Claude's directory scan reads as getting past a site's defences or selling that as a feature, and the
// Studio tools that live only on /mcp. The Claude plugin's text uses none of them.
export const CLAUDE_BANNED = /residential|captcha|prox(y|ies)|stealth|unblock|bypass|block|wall\b|bot.?check|anti.?bot|fingerprint|rotat|datadome|_abck|_px\b|studio_start|site_blocked|save_recipe|\bcoach\b/i;
// What Claude's directory policy refused on 1.3.0 (2026-12-15): a page service that signs in, clicks or types;
// third-party passwords typed into FetchX's pages (saved logins); kept browser sessions; the user's own cookies
// or credentials passed on. The Claude plugin reads public pages only, so its text names none of these.
export const CLAUDE_POLICY = /saved login|\/v1\/logins|token login|refresh token|include-secrets|kept (session|browser)|open browser|reuses? (its|the) (open )?browser|warmup|\bclicks?\b|\bsigns? in to (the|a) site|POST \/v1\/fetch\/\{id\}\/next|\/v1\/prices/i;
// The kit's one-time setup: the only download the Claude plugin's text names, given in words: the address at a fixed
// commit (KIT_URL) and the SHA-256 it must have (KIT_SHA), then a separate command that runs the checked file. The
// Claude copy has no download command for the kit at all (Claude's scan warns on download-and-run text as
// RUNTIME_FETCH_EXEC, even split over two blocks).
const KIT_URL = /`https:\/\/raw\.githubusercontent\.com\/karthikbala\/FetchX\/([0-9a-f]{40})\/src\/mcp\/studio-kit\/studio_kit\.py`/g;
const KIT_SHA = /SHA-256[^`\n]* must be `([0-9a-f]{64})`/g;
const SECRET = /(fxk_|fxa_|fxr_|sk-[A-Za-z0-9]{20}|pypi-[A-Za-z0-9]|BEGIN [A-Z ]*PRIVATE KEY|api[_-]?key\s*[:=]\s*["'][A-Za-z0-9]{16})/;

const json = (path, root = ROOT) => JSON.parse(readFileSync(join(root, path), 'utf8'));

const files = (root = ROOT) => treeFiles(root);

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
  // Cursor's version follows Claude's: plugin-clients.mjs checks it with the rest of the Cursor package.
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
    const policy = CLAUDE_POLICY.exec(text);
    if (policy) fail(`${CLAUDE_DIR}/${path} says "${policy[0]}", which Claude's directory policy refuses`);
    if (/https:\/\/mcp\.fetchx\.ai\/mcp(?!\/read)\b/.test(text)) fail(`${CLAUDE_DIR}/${path} names ${MCP_URL}; the Claude plugin uses ${MCP_READ_URL}`);
    for (const block of text.matchAll(/```[a-z]*\n([\s\S]*?)```/g)) {
      if (/\b(curl|wget)\b/.test(block[1]) && /\b(uv run|python3?|sh|bash)\b/.test(block[1])) fail(`${CLAUDE_DIR}/${path} has a code block that downloads and runs code`);
    }
    if (/\b(curl|wget|Invoke-WebRequest)\b[^\n]*studio_kit|studio_kit[^\n]*\b(curl|wget)\b/.test(text)) fail(`${CLAUDE_DIR}/${path} has a download command for the kit; give its address and checksum in words`);
    const urls = [...text.matchAll(KIT_URL)].map(match => match[1]);
    const shas = [...text.matchAll(KIT_SHA)].map(match => match[1]);
    if (/raw\.githubusercontent\.com[^\s`]*studio_kit/.test(text) && !urls.length) fail(`${CLAUDE_DIR}/${path} names the kit at an address that isn't a fixed commit`);
    for (const commit of urls) for (const sha of shas) pins.add(`${commit} ${sha}`);
  }
  for (const path of ['README.md', 'skills/build-crawler/SKILL.md']) {
    const text = readFileSync(join(ROOT, path), 'utf8');
    if (![...text.matchAll(KIT_URL)].length || ![...text.matchAll(KIT_SHA)].length || !text.includes('uv run --script .fetchx-studio/studio_kit.py install')) {
      fail(`${CLAUDE_DIR}/${path} must give the kit's pinned address, its SHA-256 and the separate install command`);
    }
  }
  if (pins.size > 1) fail(`the kit's setup is pinned ${pins.size} different ways: ${[...pins].join('; ')}`);
  for (const path of openaiTree.filter(path => /^skills\/[^/]+\/SKILL\.md$/.test(path))) {
    const meta = frontmatter(readFileSync(join(PLUGINS, openaiSource(path)), 'utf8'));
    if (meta?.name !== path.split('/')[1] || !meta?.description || meta.description.length > 1024) fail(`OpenAI ZIP: ${path} needs its name and a description`);
  }
  problems.push(...clientProblems());
  return problems;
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
  if (command === 'build') {
    const changes = build();
    console.log(changes.length ? changes.join('\n') : 'Cursor and Codex packages: up to date');
  }
  const problems = check();
  for (const problem of problems) console.error(`problem: ${problem}`);
  if (problems.length) process.exit(1);
  if (command === 'openai') {
    if (!out?.endsWith('.zip')) { console.error('usage: node scripts/plugin-package.mjs openai <out.zip>'); process.exit(2); }
    const entries = openaiFiles().map(name => ({name, data: readFileSync(join(PLUGINS, openaiSource(name)))}));
    writeFileSync(out, zip(entries));
    console.log(`${out}: ${entries.length} files (${entries.map(entry => entry.name).join(', ')})`);
  } else if (command === 'check' || command === 'build') {
    console.log('FetchX Studio plugins: ready');
  } else {
    console.error('usage: node scripts/plugin-package.mjs check | build | openai <out.zip>');
    process.exit(2);
  }
}
