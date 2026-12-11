# fetchx-sdk

JavaScript and TypeScript client for the [FetchX API](https://fetchx.ai/docs). FetchX gets any public URL with one call: it picks the route (plain HTTP, a real browser, residential exits), solves the captchas it meets, and charges only when it gets the page.

```sh
npm install fetchx-sdk
```

Runs anywhere `fetch` exists: Node.js 20+, Deno, Bun, workers and browsers. Types are generated from the API's OpenAPI contract.

```js
import {FetchXClient} from 'fetchx-sdk';

const fetchx = new FetchXClient({url: 'https://app.fetchx.ai', token: process.env.FETCHX_TOKEN});
const result = await fetchx.fetch({url: 'https://shop.example.com/p/42', formats: ['markdown'], only_main_content: true});
if (result.status === 'succeeded') console.log(result.data.markdown);
else console.log(result.error.code, result.error.next.action, result.error.next.detail);
```

Every POST carries an `idempotency_key` (one is generated when you leave it out), so the client resends safely after a lost response, a 429 or a 503: FetchX returns the first result and never charges twice. Errors are thrown as `FetchXError` with `code`, `status`, `details`, `retryAfterSeconds` and `requestId`.

One method per endpoint: `fetch`, `nextPage`, `get`, `wait`, `list`, `content`, `screenshot`, `network`, `networkCall`, `networkBody`, `networkHar`, `delete`, `submitBatch`, `getBatch`, `listBatches`, `batchItems`, `batchResults`, `cancelBatch`, `estimate`, `balance`, `usage`, `me`, `sendFeedback`, `getFeedback`, `status` and `prices`. The full table, with each method's key scope, is in the [clients guide](https://github.com/karthikbala/FetchX/blob/main/clients/README.md).

## Getting a key

Make a key in the [FetchX console](https://fetchx.ai/app), or let a user approve one for your tool with FetchX Connect:

```js
import {connectFetchX} from 'fetchx-sdk/connect';
import {FetchXClient} from 'fetchx-sdk';

const {token, apiBaseUrl} = await connectFetchX({
  clientName: 'My crawler',
  limits: {credits_per_day: 500, expires_in_days: 30},
  onApproval: ({verificationUriComplete, userCode}) => console.error(`Open ${verificationUriComplete}\nFetchX code: ${userCode}`),
});
const fetchx = new FetchXClient({url: apiBaseUrl, token});
```

MIT licensed. Python: [`fetchx-sdk` on PyPI](https://pypi.org/project/fetchx-sdk/).
