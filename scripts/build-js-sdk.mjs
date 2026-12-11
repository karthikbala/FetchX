// Copies the JavaScript client into clients/js-sdk for the npm package
// fetchx-sdk (`npm pack` / `npm publish` there run this first). The client
// stays one file in clients/, as the README and the tests use it; the package
// only renames it. The copies are not committed (clients/js-sdk/.gitignore).
import {copyFile, readFile, writeFile} from 'node:fs/promises';

const clients = new URL('../clients/', import.meta.url);
const sdk = new URL('js-sdk/', clients);
await copyFile(new URL('javascript.mjs', clients), new URL('index.mjs', sdk));
await copyFile(new URL('openapi.d.ts', clients), new URL('openapi.d.ts', sdk));
await copyFile(new URL('connect.mjs', clients), new URL('connect.mjs', sdk));
await copyFile(new URL('connect.d.mts', clients), new URL('connect.d.mts', sdk));
const types = await readFile(new URL('javascript.d.mts', clients), 'utf8');
if (!types.includes("from './openapi.js'")) throw new Error('javascript.d.mts no longer imports ./openapi.js; update build-js-sdk.mjs');
await writeFile(new URL('index.d.mts', sdk), types);
console.log('clients/js-sdk: index.mjs, index.d.mts, openapi.d.ts, connect.mjs, connect.d.mts');
