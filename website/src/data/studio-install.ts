// Installing FetchX Studio (FetchX's MCP server and Studio's skills) in an AI assistant or coding agent.
// One source for the website, the docs and the README: test/install-docs.test.mjs checks the README repeats
// the same prompt and links.
export const studioInstallPath = '/docs/mcp#connect';
export const studioInstallUrl = `https://fetchx.ai${studioInstallPath}`;
export const studioGuideMarkdownPath = '/docs/mcp.md';
export const studioGuideMarkdownUrl = `https://fetchx.ai${studioGuideMarkdownPath}`;
export const studioInstallLabel = 'Install FetchX Studio';

export const studioInvitation = {
  title: 'Use FetchX Studio in your AI assistant',
  text: 'Build a crawler, fix one that broke, or read a public page. You can check the connection for free. Fetching pages through FetchX requires sign-in and may use credits.',
};

// Pasted into an assistant to install Studio. It never asks for a live fetch: copying it must not authorize one.
export const studioInstallPrompt = `Install FetchX Studio for the AI client I’m using. Read ${studioGuideMarkdownUrl}
and follow the instructions for this client. Check existing connections and skills
first. Reuse a matching setup and preserve unrelated settings. If this client
supports the official Studio plugin, install its skills too. Otherwise connect
the hosted MCP server. Let me handle any sign-in or permission prompts.
Verify the available tools and skills without fetching a page, running downloaded
code or using credits. Report what works and any remaining steps.`;

// The Codex steps, shown on /docs/mcp, in the Codex package's README and run by scripts/codex-install-smoke.mjs.
export const codexCliTested = '0.177.3';
export const codexCheck = 'codex mcp list --json\ncodex plugin list';
export const codexSkills = 'codex plugin marketplace add karthikbala/FetchX\ncodex plugin add fetchx-studio@fetchx';
export const codexServer = (url: string) => `codex mcp add fetchx --url ${url}`;
export const codexLogin = 'codex mcp login fetchx';
export const codexUpdate = 'codex plugin marketplace upgrade fetchx\ncodex plugin add fetchx-studio@fetchx';
// In order: the skills (MCP servers stay), the sign-in saved on this computer, the server entry, the marketplace.
export const codexRemove = [
  'codex plugin remove fetchx-studio@fetchx',
  'codex mcp logout fetchx',
  'codex mcp remove fetchx',
  'codex plugin marketplace remove fetchx',
].join('\n');
export const claudePluginCommand = '/plugin install fetchx-studio --marketplace karthikbala/FetchX';
