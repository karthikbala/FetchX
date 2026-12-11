// The npm package fetchx-sdk (clients/js-sdk) is the JavaScript client under
// another name: its build copies the files, and every path the package
// exports must exist after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';

const sdk = new URL('../clients/js-sdk/', import.meta.url);

test('the npm package builds from the client and exports only files it ships', async () => {
  execFileSync(process.execPath, [new URL('../scripts/build-js-sdk.mjs', import.meta.url).pathname], {stdio: 'pipe'});
  const pkg = JSON.parse(readFileSync(new URL('package.json', sdk), 'utf8'));
  assert.equal(pkg.name, 'fetchx-sdk');
  assert.equal(pkg.license, 'MIT');
  const targets = [pkg.main, pkg.types, ...Object.values(pkg.exports).flatMap(entry => (typeof entry === 'string' ? [entry] : Object.values(entry)))];
  for (const target of targets) {
    const file = target.replace(/^\.\//, '');
    assert.ok(existsSync(new URL(file, sdk)), `${target} exists`);
    assert.ok(file === 'package.json' || pkg.files.includes(file), `${target} is in files`);
  }
  for (const [copy, original] of [['index.mjs', 'javascript.mjs'], ['index.d.mts', 'javascript.d.mts'], ['connect.mjs', 'connect.mjs'],
    ['connect.d.mts', 'connect.d.mts'], ['openapi.d.ts', 'openapi.d.ts']]) {
    assert.equal(readFileSync(new URL(copy, sdk), 'utf8'), readFileSync(new URL(`../clients/${original}`, import.meta.url), 'utf8'), copy);
  }
  const {FetchXClient, FetchXError} = await import(new URL('index.mjs', sdk));
  assert.equal(typeof FetchXClient, 'function');
  assert.equal(typeof FetchXError, 'function');
  const {connectFetchX} = await import(new URL('connect.mjs', sdk));
  assert.equal(typeof connectFetchX, 'function');
});
