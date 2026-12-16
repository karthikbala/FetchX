// Where FetchX Studio's plugin files live, and which file of which folder each client ships.
//
//   plugins/fetchx-studio          Claude's directory plugin (claude.ai/directory): /mcp/read and the skills
//                                  written for it. Claude's directory scans this whole folder, so it holds only
//                                  what Claude reads.
//   plugins/fetchx-studio-direct   The plugin people add themselves from fetchx.ai (Claude Code and Cowork, via
//                                  this repo's marketplace): the full server at /mcp, Studio's tools and the
//                                  full skills. The Cursor and Codex packages copy its skills.
//   plugins/fetchx-studio-openai   OpenAI's Agent Plugins manifest and the files that replace the Claude
//                                  plugin's file at the same path in OpenAI's ZIP (ChatGPT's directory).
//   plugins/fetchx-studio-cursor   Cursor's plugin: its own manifest and server, plus copies of the direct
//                                  plugin's skills, agent, assets and license.
//   plugins/fetchx-studio-codex    Codex's plugin, skills only: its own manifest and README, plus copies of the
//                                  direct plugin's skills and assets.
//
// The Cursor and Codex folders are built by `node scripts/plugin-package.mjs build` and checked in, so a
// client installs them straight from GitHub; the check fails when a copy differs from its source.
import {readdirSync, statSync} from 'node:fs';
import {join, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

export const REPO = fileURLToPath(new URL('../', import.meta.url));
export const CLAUDE_DIR = 'fetchx-studio';
export const DIRECT_DIR = 'fetchx-studio-direct';
export const OPENAI_DIR = 'fetchx-studio-openai';
export const CURSOR_DIR = 'fetchx-studio-cursor';
export const CODEX_DIR = 'fetchx-studio-codex';
export const MCP_URL = 'https://mcp.fetchx.ai/mcp';
export const MCP_READ_URL = 'https://mcp.fetchx.ai/mcp/read';
// Files of the Claude plugin that only Claude reads, and so stay out of OpenAI's ZIP.
const CLAUDE_ONLY = new Set(['.claude-plugin', '.mcp.json', 'agents']);
const OPENAI_OMIT = new Set([]);

export const pluginsDir = (repo = REPO) => join(repo, 'plugins');

// Every file under dir, relative to root, with / separators, sorted.
export function files(root, dir = root) {
  return readdirSync(dir).sort().flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(root, path) : [relative(root, path).split(sep).join('/')];
  });
}

// The files OpenAI's ZIP holds: the Claude plugin's files but the Claude-only ones and OPENAI_OMIT, plus the
// OpenAI folder's own.
export function openaiFiles(repo = REPO) {
  const base = files(join(pluginsDir(repo), CLAUDE_DIR)).filter(path => !CLAUDE_ONLY.has(path.split('/')[0]) && !OPENAI_OMIT.has(path));
  return [...new Set([...base, ...files(join(pluginsDir(repo), OPENAI_DIR))])].sort();
}

// Where a file of OpenAI's ZIP comes from, relative to plugins/: the OpenAI folder's copy if there is one.
export function openaiSource(name, repo = REPO) {
  return files(join(pluginsDir(repo), OPENAI_DIR)).includes(name) ? `${OPENAI_DIR}/${name}` : `${CLAUDE_DIR}/${name}`;
}
