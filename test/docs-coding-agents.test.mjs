// /docs/coding-agents is the page coding agents download to start using
// FetchX (fetchx.ai/docs/coding-agents.md). It is written by hand, so nothing
// regenerates it when the API changes. These checks keep it honest:
//  - it must be read through again for every minor API version (its
//    `reviewed` stamp, shown on the page, must match docs/openapi.json);
//  - every request field, result path, endpoint, MCP tool and Connect flag it
//    names must still exist;
//  - its code must send only real request fields and wait out a 202.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {docPages} from '../website/src/data/api-docs.ts';
import {NEXT_STEP_SCHEMA} from '../src/mcp/tools.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const contract = JSON.parse(read('docs/openapi.json'));
const changelog = JSON.parse(read('docs/changelog.json'));
const connectHelper = read('clients/connect.mjs');
const pythonConnect = read('clients/python-sdk/src/fetchx/__main__.py');
const mcpSources = read('src/mcp/tools.mjs') + read('src/mcp/studio.mjs');

const guide = docPages.find(page => page.slug === 'coding-agents');
const schemas = contract.components.schemas;
const minor = version => version.split('.').slice(0, 2).join('.');
const newer = (a, b) => {
  const [x, y] = [a, b].map(version => version.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

function deref(schema) {
  while (schema?.$ref) schema = schemas[schema.$ref.split('/').pop()];
  return schema;
}

// The schemas a value may take: through $ref, anyOf/oneOf/allOf and arrays.
function variants(schema) {
  schema = deref(schema);
  if (!schema) return [];
  const nested = [...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])];
  if (nested.length) return nested.flatMap(variants);
  if (schema.items && !schema.properties) return variants(schema.items);
  return [schema];
}

// The schema at a dotted path (data.markdown, error.next.action), or null.
function at(schema, path) {
  let current = [schema];
  for (const name of path.split('.')) {
    current = current.flatMap(variants).map(item => item.properties?.[name]).filter(Boolean);
    if (!current.length) return null;
  }
  return current;
}

const request = schemas.FetchRequest;
const result = schemas.FetchResult;
const isRequestField = name => Object.hasOwn(request.properties, name);
const resultPath = path => at(result, path);
// A saved login's fields (other_sites), as PATCH /v1/logins/{id} takes them.
const loginChange = contract.paths['/v1/logins/{id}'].patch.requestBody.content['application/json'].schema;
const isLoginField = name => at(loginChange, name) !== null;
const operation = (method, path) => contract.paths[path]?.[method.toLowerCase()];
const isMcpTool = name => new RegExp(`name: *'${name}'`).test(mcpSources);
// next_step, which ends every MCP answer, its fields (next_step.owner) and their values (agent, user).
const isNextStep = token => token === 'next_step' || Object.hasOwn(NEXT_STEP_SCHEMA.properties, token.replace(/^next_step\./, ''))
  && token.startsWith('next_step.');
const nextStepValues = new Set(Object.values(NEXT_STEP_SCHEMA.properties).flatMap(schema => schema.enum ?? []));

// Every enum value a request or its result can hold (succeeded, retry_later…).
const enumValues = new Set();
(function collect(schema, seen = new Set()) {
  schema = deref(schema);
  if (!schema || typeof schema !== 'object' || seen.has(schema)) return;
  seen.add(schema);
  for (const value of schema.enum ?? []) if (typeof value === 'string') enumValues.add(value);
  for (const child of [...Object.values(schema.properties ?? {}), schema.items, ...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])]) collect(child, seen);
})({allOf: [request, result]});

function texts(page) {
  return page.sections.flatMap(section => section.blocks.flatMap(block => {
    if (block.kind === 'text' || block.kind === 'note') return [block.text];
    if (block.kind === 'table') return [...block.headers, ...block.rows.flat()];
    return [];
  }));
}

function snippets(page) {
  return page.sections.flatMap(section => section.blocks.flatMap(block => block.kind === 'code' ? block.snippets : []));
}

test('the coding agents guide was read through for this minor API version', () => {
  assert.ok(guide, 'docs page coding-agents exists');
  const {reviewed} = guide;
  assert.ok(reviewed, 'the coding-agents page carries reviewed: {date, apiVersion}');
  assert.match(reviewed.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(reviewed.apiVersion, /^\d+\.\d+\.\d+$/);
  const current = contract.info.version;
  assert.ok(!newer(reviewed.apiVersion, current), `reviewed.apiVersion ${reviewed.apiVersion} is newer than the API (${current})`);
  const missed = changelog.releases.filter(release => newer(release.version, reviewed.apiVersion)).map(release => `  ${release.version} ${release.title}`);
  assert.equal(minor(reviewed.apiVersion), minor(current),
    `The API is ${current}, but /docs/coding-agents was last reviewed for ${reviewed.apiVersion}. Read the page ` +
    '(website/src/data/api-docs.ts) against what changed since then, update it where a coding agent would now ' +
    `do something differently, and set reviewed to {date: today, apiVersion: '${current}'}. Changed since:\n${missed.join('\n')}`);
  const release = changelog.releases.find(item => item.version === reviewed.apiVersion);
  if (release) assert.ok(reviewed.date >= release.date, `reviewed.date ${reviewed.date} is before API ${reviewed.apiVersion} came out (${release.date})`);
});

test('every API name the coding agents guide uses still exists', () => {
  const unknown = [];
  for (const text of texts(guide)) {
    for (const [, token] of text.matchAll(/`([^`]+)`/g)) {
      const endpoint = token.match(/^(GET|POST|PATCH|DELETE) (\/v1\/\S+)$/);
      if (endpoint) {
        if (!operation(endpoint[1], endpoint[2])) unknown.push(token);
        continue;
      }
      if (token.startsWith('--')) {
        if (!connectHelper.includes(`'${token}'`)) unknown.push(token + ' (not a Connect helper flag)');
        continue;
      }
      const valued = token.match(/^([a-z_]+(?:\.[a-z_]+)*): ([a-z_]+)$/);
      if (valued) {
        const found = resultPath(valued[1]);
        if (!found || !found.flatMap(variants).some(schema => schema.enum?.includes(valued[2]))) unknown.push(token);
        continue;
      }
      if (!/^[a-z][a-z_]*(?:\.[a-z_]+)*$/.test(token)) continue; // commands, URLs, env names, code
      if (isRequestField(token) || isLoginField(token) || resultPath(token) || isMcpTool(token) || enumValues.has(token)) continue;
      if (isNextStep(token) || nextStepValues.has(token)) continue;
      unknown.push(token);
    }
  }
  assert.deepEqual(unknown, [], 'names in /docs/coding-agents that the API, MCP server or Connect helper no longer has');
});

test('the coding agents guide links only to docs pages that exist', () => {
  const slugs = new Set(docPages.map(page => page.slug));
  for (const block of guide.sections.flatMap(section => section.blocks)) {
    if (block.kind !== 'link' || !block.href.startsWith('/docs')) continue;
    assert.ok(slugs.has(block.href.replace(/^\/docs\/?/, '').split('#')[0]), block.href);
  }
});

test('the coding agents guide code sends real fields and waits out a 202', () => {
  const code = snippets(guide);
  const node = code.find(snippet => snippet.language === 'javascript');
  assert.ok(node, 'a Node.js example');
  const body = node.code.match(/JSON\.stringify\(\{([^}]*)\}\)/)?.[1];
  assert.ok(body, 'the Node.js example sends a JSON body');
  for (const [, name] of body.matchAll(/(?:^|,)\s*([a-z_]+)\s*:/g)) assert.ok(isRequestField(name), `${name} is a POST /v1/fetch field`);
  if (contract.paths['/v1/fetch'].post.responses['202']) {
    assert.match(node.code, /'pending'/, 'the Node.js example keeps reading a pending (202) result');
    assert.ok(operation('GET', '/v1/fetch/{id}'), 'GET /v1/fetch/{id} exists');
    assert.match(node.code, /'\/v1\/fetch\/' \+ result\.id/);
  }
  const python = code.find(snippet => snippet.language === 'python');
  if (python) {
    const call = python.code.match(/fx\.fetch\(([^)]*)\)/)?.[1] ?? '';
    for (const [, name] of call.matchAll(/([a-z_]+)=/g)) assert.ok(isRequestField(name), `${name} is a POST /v1/fetch field`);
  }
  for (const snippet of code.filter(item => item.language === 'bash')) {
    for (const line of snippet.code.split('\n')) {
      const helper = line.includes('connect-client.mjs') ? connectHelper : line.includes('python -m fetchx connect') ? pythonConnect : null;
      if (!helper || line.startsWith('curl')) continue;
      for (const [flag] of line.matchAll(/--[a-z-]+/g)) assert.ok(helper.includes(flag), `${flag} is a flag of: ${line}`);
    }
  }
});
