// Release smoke check of FetchX Studio's Codex install, on a fresh Codex profile. It follows /docs/mcp#codex
// the way an agent would, twice, and reads Codex's own runtime inventory (its app server) to report what a new
// session gets: the server's tools, the skills, and the sign-in status. Nothing is fetched, no model is called
// and no credits are spent. Not part of `npm test`: it needs the codex CLI and the network.
//
//   node scripts/codex-install-smoke.mjs [--marketplace karthikbala/FetchX] [--ref <branch>]
//        [--mcp-url https://mcp.fetchx.ai/mcp] [--collision]
//
// The expected tools come from this checkout's server code: all of them at /mcp, FetchX's own at /mcp/read.
//
// --collision starts from a profile where a server named fetchx already points somewhere else: the check then
// proves the guide leaves it alone and registers FetchX under another name. Every run also starts with an
// unrelated server that must survive unchanged. Exit code 0 means every check passed.
import {execFileSync, spawn} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {parseArgs} from 'node:util';
import {STUDIO_TOOLS} from '../src/mcp/studio.mjs';
import {READ_TOOL_LIST, TOOL_LIST} from '../src/mcp/tools.mjs';

const {values: options} = parseArgs({options: {
  marketplace: {type: 'string', default: 'karthikbala/FetchX'},
  ref: {type: 'string'},
  'mcp-url': {type: 'string', default: 'https://mcp.fetchx.ai/mcp'},
  collision: {type: 'boolean', default: false},
  codex: {type: 'string', default: process.env.CODEX_BIN || 'codex'},
  keep: {type: 'boolean', default: false},
}});
const EXPECTED_TOOLS = (options['mcp-url'].replace(/\/$/, '').endsWith('/mcp/read') ? READ_TOOL_LIST : [...STUDIO_TOOLS, ...TOOL_LIST])
  .map(tool => tool.name).sort();
const SKILLS = ['fetchx-studio:build-crawler', 'fetchx-studio:fix-crawler', 'fetchx-studio:read-web-data'];
const home = mkdtempSync(join(tmpdir(), 'fetchx-codex-smoke-'));
const env = {...process.env, CODEX_HOME: home};
const codex = (...args) => execFileSync(options.codex, args, {env, cwd: home, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
const results = [];
const check = (name, ok, detail = '') => { results.push({name, ok: Boolean(ok), detail}); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
const servers = () => JSON.parse(codex('mcp', 'list', '--json'));

// The guide's Codex steps: reuse a server at the URL under any name; never replace a fetchx that points elsewhere.
function install() {
  const existing = servers();
  const same = existing.find(server => server.transport?.url === options['mcp-url']);
  const taken = existing.some(server => server.name === 'fetchx');
  codex('plugin', 'marketplace', 'add', options.marketplace, ...(options.ref ? ['--ref', options.ref] : []));
  codex('plugin', 'add', 'fetchx-studio@fetchx');
  if (same) return same.name;
  const name = taken ? 'fetchx-studio' : 'fetchx';
  codex('mcp', 'add', name, '--url', options['mcp-url']);
  return name;
}

// Codex's runtime inventory, as a new session sees it.
async function inventory() {
  const child = spawn(options.codex, ['app-server'], {env, cwd: home, stdio: ['pipe', 'pipe', 'ignore']});
  const waiting = new Map();
  let next = 1;
  createInterface({input: child.stdout}).on('line', line => {
    try { const message = JSON.parse(line); waiting.get(message.id)?.(message); } catch { /* not JSON */ }
  });
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = next++;
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 60_000);
    waiting.set(id, message => { clearTimeout(timer); message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result); });
    child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
  });
  try {
    await call('initialize', {clientInfo: {name: 'fetchx-install-smoke', version: '1'}});
    child.stdin.write(JSON.stringify({jsonrpc: '2.0', method: 'initialized'}) + '\n');
    const mcp = await call('mcpServerStatus/list', {});
    const skills = await call('skills/list', {forceReload: true});
    return {mcp: mcp.data, skills: skills.data.flatMap(entry => entry.skills)};
  } finally {
    child.kill();
  }
}

try {
  const version = codex('--version').trim();
  console.log(`${version}; marketplace ${options.marketplace}${options.ref ? ` @ ${options.ref}` : ''}; server ${options['mcp-url']}`);
  codex('mcp', 'add', 'unrelated-server', '--url', 'http://127.0.0.1:9/unrelated');
  if (options.collision) codex('mcp', 'add', 'fetchx', '--url', 'http://127.0.0.1:9/other');
  const before = servers();

  const name = install();
  const config = readFileSync(join(home, 'config.toml'), 'utf8');
  const again = install();
  check('a second run changes nothing', again === name && readFileSync(join(home, 'config.toml'), 'utf8') === config);

  const after = servers();
  const pointing = after.filter(server => server.transport?.url === options['mcp-url']);
  check('exactly one server points at FetchX', pointing.length === 1, pointing.map(server => server.name).join(', '));
  for (const server of before) {
    const now = after.find(item => item.name === server.name);
    check(`existing server ${server.name} is unchanged`, JSON.stringify(now) === JSON.stringify(server));
  }
  const plugins = JSON.parse(codex('plugin', 'list', '--json')).installed.filter(plugin => plugin.pluginId === 'fetchx-studio@fetchx');
  check('the Studio plugin is installed once and enabled', plugins.length === 1 && plugins[0].enabled, plugins.map(plugin => plugin.version).join(', '));

  const {mcp, skills} = await inventory();
  const server = mcp.find(item => item.name === name);
  const tools = Object.values(server?.tools ?? {}).map(tool => tool.name).sort();
  check(`server ${name} lists the ${EXPECTED_TOOLS.length} tools this endpoint serves`, tools.join() === EXPECTED_TOOLS.join(), tools.join(', ') || server?.toolsError);
  check('the plugin bundles no server of its own', !mcp.some(item => item.pluginId === 'fetchx-studio@fetchx'));
  check('sign-in status is reported', Boolean(server?.authStatus), server?.authStatus);
  const studio = skills.filter(skill => skill.pluginId === 'fetchx-studio@fetchx' && skill.enabled).map(skill => skill.name).sort();
  check('the three Studio skills are enabled', JSON.stringify(studio) === JSON.stringify(SKILLS), studio.join(', '));

  codex('plugin', 'remove', 'fetchx-studio@fetchx');
  const removed = servers();
  check('removing the plugin keeps every server', JSON.stringify(removed) === JSON.stringify(after));
} catch (error) {
  check('the run finished', false, error.stderr?.toString() || error.message);
} finally {
  if (!options.keep) rmSync(home, {recursive: true, force: true});
}
const failed = results.filter(result => !result.ok).length;
console.log(failed ? `${failed} of ${results.length} checks failed` : `all ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
