// FetchX Studio's Cursor and Codex packages: what each ships, how they are built from the direct plugin (the
// one people add from fetchx.ai), and the checks that keep each client's files its own.
//
// Each package has its own files (its manifest, and for Cursor its MCP server file) and copies of shared files.
// `build` writes the copies; `clientProblems` fails when a copy differs from its source, when a package holds a
// file it shouldn't (another client's manifest or server, or a stale copy), or when a manifest or marketplace
// entry is wrong. Endpoints: Claude's directory plugin reads through /mcp/read; the direct, Cursor and OpenAI
// plugins use /mcp; Codex's
// package bundles no server: the user registers /mcp once with `codex mcp add`, so one component owns the
// connection and a second install never adds a second one.
import {existsSync, mkdirSync, readFileSync, rmSync, readdirSync, rmdirSync, writeFileSync} from 'node:fs';
import {dirname, join, relative, sep} from 'node:path';
import {CLAUDE_DIR, CODEX_DIR, CURSOR_DIR, DIRECT_DIR, MCP_URL, OPENAI_DIR, REPO, files, pluginsDir} from './plugin-tree.mjs';

const SECRET = /(fxk_|fxa_|fxr_|sk-[A-Za-z0-9]{20}|pypi-[A-Za-z0-9]|BEGIN [A-Z ]*PRIVATE KEY|api[_-]?key\s*[:=]\s*["'][A-Za-z0-9]{16})/;
const SEMVER = /^\d+\.\d+\.\d+$/;
// Manifests and server files of every client. A plugin folder holds only its own client's.
const CLIENT_FILES = [
  {client: 'Claude', test: path => path.startsWith('.claude-plugin/') || path === '.mcp.json'},
  {client: 'Cursor', test: path => path.startsWith('.cursor-plugin/')},
  {client: 'Codex', test: path => path.startsWith('.codex-plugin/') || path === '.app.json'},
  {client: 'OpenAI', test: path => path === 'plugin.json'},
  {client: 'a bundled server', test: path => path === 'mcp.json'},
];
const ALLOWED = {
  [CLAUDE_DIR]: new Set(['Claude']),
  [DIRECT_DIR]: new Set(['Claude']),
  [OPENAI_DIR]: new Set(['OpenAI', 'a bundled server']),
  [CURSOR_DIR]: new Set(['Cursor', 'a bundled server']),
  [CODEX_DIR]: new Set(['Codex']),
};

// The packages built here. `shared` maps each copied path to its source, relative to plugins/.
export const CLIENTS = [
  {
    label: 'Cursor', dir: CURSOR_DIR, marketplace: '.cursor-plugin/marketplace.json',
    own: ['.cursor-plugin/plugin.json', 'mcp.json', 'README.md'],
    // The direct plugin's skills, agent, assets and license: the same method and the same full server.
    shared: repo => files(join(pluginsDir(repo), DIRECT_DIR))
      .filter(path => /^(skills|agents|assets)\//.test(path) || path === 'LICENSE')
      .map(path => [path, `${DIRECT_DIR}/${path}`]),
  },
  {
    label: 'Codex', dir: CODEX_DIR, marketplace: '.agents/plugins/marketplace.json',
    own: ['.codex-plugin/plugin.json', 'README.md'],
    // The direct plugin's skills and assets (written for /mcp and Studio's tools), and its license. No agent:
    // Codex's package is skills only.
    shared: repo => files(join(pluginsDir(repo), DIRECT_DIR))
      .filter(path => /^(skills|assets)\//.test(path) || path === 'LICENSE')
      .map(path => [path, `${DIRECT_DIR}/${path}`]),
  },
];

// A shared file's bytes in the package: its source, with the client's edits applied. `missing` lists the edits
// whose text is no longer in the source.
function packaged(client, path, data) {
  const edits = (client.edits ?? []).filter(([target]) => target === path);
  if (!edits.length) return {data, missing: []};
  let text = data.toString('utf8');
  const missing = [];
  for (const [, from, to] of edits) {
    if (text.includes(from)) text = text.replace(from, to);
    else missing.push(from.trim());
  }
  return {data: Buffer.from(text), missing};
}

const readJson = (repo, path, fail) => {
  try { return JSON.parse(readFileSync(join(repo, path), 'utf8')); } catch (error) { fail(`${path} is missing or not JSON (${error.code ?? error.message})`); return null; }
};

// What `build` would change: copies to write, files to delete, and Cursor's version to follow the direct plugin's.
export function buildPlan(repo = REPO) {
  const plans = [];
  const directVersion = JSON.parse(readFileSync(join(pluginsDir(repo), DIRECT_DIR, '.claude-plugin/plugin.json'), 'utf8')).version;
  for (const client of CLIENTS) {
    const root = join(pluginsDir(repo), client.dir);
    const shared = new Map(client.shared(repo));
    const present = existsSync(root) ? files(root) : [];
    for (const [path, source] of shared) {
      const {data, missing} = packaged(client, path, readFileSync(join(pluginsDir(repo), source)));
      for (const text of missing) plans.push({action: 'edit-gone', path: `${client.dir}/${path}`, text});
      if (!present.includes(path) || !readFileSync(join(root, path)).equals(data)) plans.push({action: 'write', path: `${client.dir}/${path}`, data});
    }
    for (const path of present) {
      if (!shared.has(path) && !client.own.includes(path)) plans.push({action: 'delete', path: `${client.dir}/${path}`});
    }
    if (client.dir === CURSOR_DIR && present.includes('.cursor-plugin/plugin.json')) {
      const manifestPath = join(root, '.cursor-plugin/plugin.json');
      const text = readFileSync(manifestPath, 'utf8');
      const manifest = JSON.parse(text);
      if (manifest.version !== directVersion) {
        plans.push({action: 'write', path: `${client.dir}/.cursor-plugin/plugin.json`, data: Buffer.from(JSON.stringify({...manifest, version: directVersion}, null, 2) + '\n')});
      }
    }
  }
  return plans;
}

// Brings the Cursor and Codex folders up to date. Returns the changes made.
export function build(repo = REPO) {
  const plans = buildPlan(repo);
  for (const plan of plans) {
    const path = join(pluginsDir(repo), plan.path);
    if (plan.action === 'write') {
      mkdirSync(dirname(path), {recursive: true});
      writeFileSync(path, plan.data);
    } else if (plan.action === 'delete') {
      rmSync(path);
      for (let dir = dirname(path); dir.startsWith(pluginsDir(repo) + sep) && !readdirSync(dir).length; dir = dirname(dir)) rmdirSync(dir);
    }
  }
  return plans.filter(plan => plan.action !== 'edit-gone').map(plan => `${plan.action} plugins/${plan.path}`);
}

// Every problem with the client packages and marketplaces, as plain sentences.
export function clientProblems(repo = REPO) {
  const problems = [];
  const fail = message => problems.push(message);
  const plugins = pluginsDir(repo);

  // No folder carries another client's manifest or server.
  for (const [dir, allowed] of Object.entries(ALLOWED)) {
    if (!existsSync(join(plugins, dir))) { fail(`plugins/${dir} is missing`); continue; }
    for (const path of files(join(plugins, dir))) {
      const owner = CLIENT_FILES.find(item => item.test(path));
      if (owner && !allowed.has(owner.client)) fail(`plugins/${dir}/${path} is ${owner.client === 'a bundled server' ? 'a bundled server' : `${owner.client}'s file`}, which this folder must not ship`);
    }
  }

  for (const plan of buildPlan(repo)) {
    if (plan.action === 'edit-gone') fail(`plugins/${plan.path}: its source no longer has "${plan.text}"; delete that edit in scripts/plugin-clients.mjs`);
    else fail(`plugins/${plan.path} ${plan.action === 'write' ? 'is missing or differs from its source' : 'is not part of the package'}: run node scripts/plugin-package.mjs build`);
  }

  // The direct plugin, then each built package: their own files, no secrets or local paths, links that resolve.
  const direct = {label: 'direct', dir: DIRECT_DIR, own: ['.claude-plugin/plugin.json', '.mcp.json', 'README.md', 'LICENSE']};
  for (const client of [direct, ...CLIENTS]) {
    const root = join(plugins, client.dir);
    if (!existsSync(root)) continue;
    const tree = files(root);
    for (const path of client.own) if (!tree.includes(path)) fail(`plugins/${client.dir}/${path} is missing`);
    for (const path of tree.filter(path => /\.(md|json|svg)$/.test(path))) {
      const text = readFileSync(join(root, path), 'utf8');
      if (SECRET.test(text)) fail(`plugins/${client.dir}/${path} looks like it holds a key or secret`);
      if (/\/(Users|home)\/[a-z]/i.test(text)) fail(`plugins/${client.dir}/${path} names a local path`);
      for (const [, link] of text.matchAll(/\]\(((?!https?:|#|mailto:)[^)\s]+)\)/g)) {
        const target = relative(root, join(root, path, '..', link.split('#')[0])).split(sep).join('/');
        if (target.startsWith('..') || !tree.includes(target)) fail(`plugins/${client.dir}/${path} links to a file the ${client.label} package doesn't ship: ${link}`);
      }
    }
    for (const path of tree.filter(path => /^skills\/[^/]+\/SKILL\.md$/.test(path))) {
      const head = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(join(root, path), 'utf8'))?.[1] ?? '';
      if (!new RegExp(`^name: ${path.split('/')[1]}$`, 'm').test(head) || !/^description: \S/m.test(head)) fail(`plugins/${client.dir}/${path} needs its name and a description`);
    }
  }

  // The direct plugin: the one people add themselves from fetchx.ai, with the full server and Studio's tools.
  const directManifest = readJson(repo, `plugins/${DIRECT_DIR}/.claude-plugin/plugin.json`, fail);
  if (directManifest) {
    if (directManifest.name !== 'fetchx-studio') fail('direct plugin name must be fetchx-studio');
    if (!SEMVER.test(directManifest.version ?? '')) fail('direct plugin version must be MAJOR.MINOR.PATCH');
  }
  const directMcp = readJson(repo, `plugins/${DIRECT_DIR}/.mcp.json`, fail);
  if (directMcp) {
    const servers = Object.values(directMcp.mcpServers ?? {});
    if (servers.length !== 1 || servers[0].type !== 'http' || servers[0].url !== MCP_URL) fail(`the direct plugin's .mcp.json must declare one http server at ${MCP_URL}`);
    if (servers.some(server => server.headers)) fail("the direct plugin's .mcp.json must not carry headers");
  }

  // Cursor: the direct plugin's skills with the same full server.
  const cursor = readJson(repo, `plugins/${CURSOR_DIR}/.cursor-plugin/plugin.json`, fail);
  if (cursor) {
    if (cursor.name !== 'fetchx-studio') fail('Cursor plugin name must be fetchx-studio');
    if (directManifest && cursor.version !== directManifest.version) fail(`Cursor plugin version ${cursor.version} must follow the direct plugin's ${directManifest.version} (it ships the same skills): run node scripts/plugin-package.mjs build`);
    if (cursor.mcpServers !== './mcp.json') fail('Cursor plugin.json must point mcpServers at ./mcp.json');
    if (!cursor.logo || !existsSync(join(plugins, CURSOR_DIR, cursor.logo))) fail('Cursor plugin.json logo must name a file it ships');
  }
  const cursorMcp = readJson(repo, `plugins/${CURSOR_DIR}/mcp.json`, fail);
  if (cursorMcp) {
    const servers = Object.values(cursorMcp.mcpServers ?? {});
    if (servers.length !== 1 || servers[0].type !== 'http' || servers[0].url !== MCP_URL) fail(`Cursor's mcp.json must declare one http server at ${MCP_URL}`);
    if (servers.some(server => server.headers)) fail("Cursor's mcp.json must not carry headers");
  }

  // Codex: skills only. The guide registers the server with `codex mcp add`.
  const codex = readJson(repo, `plugins/${CODEX_DIR}/.codex-plugin/plugin.json`, fail);
  if (codex) {
    if (codex.name !== 'fetchx-studio') fail('Codex plugin name must be fetchx-studio');
    if (!SEMVER.test(codex.version ?? '')) fail('Codex plugin version must be MAJOR.MINOR.PATCH');
    if (codex.skills !== './skills/') fail('Codex plugin.json must point skills at ./skills/');
    for (const key of ['mcpServers', 'apps', 'hooks', 'extensions']) if (key in codex) fail(`Codex plugin.json must not declare ${key}: the package is skills only`);
    const ui = codex.interface ?? {};
    for (const [field, limit] of Object.entries({displayName: 30, shortDescription: 30, longDescription: 4000, developerName: 80})) {
      if (!ui[field] || ui[field].length > limit) fail(`Codex interface.${field} is missing or over ${limit} characters`);
    }
    for (const field of ['logo', 'composerIcon']) {
      if (!ui[field]?.startsWith('./assets/') || !existsSync(join(plugins, CODEX_DIR, ui[field]))) fail(`Codex interface.${field} must name a file under ./assets/`);
    }
  }

  // Each marketplace offers its own client's folder.
  const entry = (path, source) => {
    const marketplace = readJson(repo, path, fail);
    if (!marketplace) return;
    if (marketplace.name !== 'fetchx') fail(`${path} must be the fetchx marketplace`);
    const entries = marketplace.plugins ?? [];
    const studio = entries.find(item => item.name === 'fetchx-studio');
    const where = typeof studio?.source === 'string' ? studio.source : studio?.source?.source === 'local' ? studio.source.path : null;
    if (entries.length !== 1 || where !== source) fail(`${path} must offer one plugin, fetchx-studio, from ${source}`);
    return studio;
  };
  // Claude Code's marketplace in this repo is what fetchx.ai's install steps use, so it offers the direct plugin.
  // Claude's directory takes plugins/fetchx-studio by its path, not from this file.
  entry('.claude-plugin/marketplace.json', `./plugins/${DIRECT_DIR}`);
  entry('.cursor-plugin/marketplace.json', `./plugins/${CURSOR_DIR}`);
  const codexEntry = entry('.agents/plugins/marketplace.json', `./plugins/${CODEX_DIR}`);
  if (codexEntry && (codexEntry.policy?.installation !== 'AVAILABLE' || !codexEntry.policy?.authentication || !codexEntry.category)) {
    fail('.agents/plugins/marketplace.json needs policy.installation AVAILABLE, policy.authentication and a category');
  }
  return problems;
}
