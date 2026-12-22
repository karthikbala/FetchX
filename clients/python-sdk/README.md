# FetchX Python SDK

A Python package for the [FetchX API](https://github.com/karthikbala/FetchX/blob/main/docs/openapi.json), with a synchronous and an asyncio client, typed results, and an in-memory FetchX for tests. It follows FetchX's rules for you: it waits through 202s, resends safely with the same idempotency key, caps what you spend, and sends one request at a time to each site. It needs Python 3.9 or newer and `httpx`.

```sh
pip install fetchx-sdk
```

```python
from fetchx import FetchX

fx = FetchX()  # FETCHX_TOKEN (an fxk_ key) from the environment; FETCHX_URL when set
result = fx.fetch(url="https://shop.example.com/p/42", formats=["markdown"])
if result.ok:
    print(result.markdown, result.credits, result.step)
else:
    print(result.error_code, result.next_action, result.retry_with_new_key)
```

`FetchX(base_url, token)` takes them directly too. `FETCHX_API_KEY` works in place of `FETCHX_TOKEN`, and `node clients/connect.mjs -- python my_crawler.py` sets both variables after a user approves a project (see [the clients guide](https://github.com/karthikbala/FetchX/blob/main/clients/README.md)). With neither set, `FetchX()` uses the key Connect saved (below).

## Getting a key with Connect

Connect gets a key for your tool after the user approves it on fetchx.ai, so they never copy a key by hand. A user with no project creates one on the same page. The tool never receives the key: FetchX gives it a private device code, and the key is worked out from that code once the user approves.

```python
from fetchx import FetchX, connect

creds = connect(client_name="My crawler", limits={"credits_per_day": 500, "expires_in_days": 30}, save=True)
fx = FetchX()  # reads the saved key
```

`connect()` prints a link (it carries the code, which the page shows for the user to check) and waits until the user approves, denies, or the request ends after 20 minutes. `limits` asks for a capped key: `credits_per_day`, `credits_per_month`, and `expires_in_days` or `expires_at`. The user sees them and may change them before approving; `creds.limits` has what they approved. `on_approval=` replaces the printed line with your own, and `timeout=` stops waiting sooner (`connect_timeout`).

For an agent whose tool calls must end within a minute, start and finish in separate calls:

```python
from fetchx import connect_finish, connect_start

request = connect_start(client_name="My crawler", save=True)
print(request.verification_uri_complete, request.user_code)   # show these to the user
...
creds = connect_finish(timeout=50, save=True)                  # None until the user approves; call it again
```

From a shell, `python -m fetchx connect --credits-per-day 500` (or `fetchx-connect`) does the same and saves the key.

**Where the key is kept.** `save=True` writes `~/.config/fetchx/credentials` (`$XDG_CONFIG_HOME/fetchx/credentials` when that is set, `%APPDATA%\fetchx\credentials` on Windows, or the path in `FETCHX_CREDENTIALS_FILE`). The folder is owner-only (0700) and the file too (0600), and the SDK refuses a credentials file that other users can read. The file is JSON: `token`, `api_base_url`, `project_id`, `key_id`, `client_name` and `limits`. `FETCHX_TOKEN` (or `FETCHX_API_KEY`) wins over the file. `load_credentials()`, `save_credentials()` and `forget_credentials()` read, write and delete it; revoke the key in the console too. Keep the key out of project folders and crawler code, and don't keep the device code once connected: it works out the same key. When the key is revoked or expires, FetchX answers 401 (`unauthorized` or `api_key_expired`): connect again then.

A failed Connect raises `ConnectError` (a `FetchXError`) with `code` `connect_denied`, `connect_expired`, `connect_timeout`, `connect_rate_limited`, `connect_unavailable`, `connect_invalid_limits` or `connect_network_error`. The Node.js helper `clients/connect.mjs` speaks the same protocol (see [the clients guide](https://github.com/karthikbala/FetchX/blob/main/clients/README.md)).

## Requests and results

A request is a `POST /v1/fetch` body, given as a dict, as keyword fields, or both: `fx.fetch({"url": url}, max_credits=60)`. Use `async_=True` for the `async` field. Every field in the [API guide](https://fetchx.ai/docs) works: `formats`, `expect`, `extract`, `scroll`, `render`, `actions`, `warmup`, `country`, `tags` and the rest.

`fetch()` returns a `FetchResult` whether the request succeeded or failed:

| Property | What it is |
| --- | --- |
| `ok`, `failed`, `pending`, `status` | The outcome |
| `page_status` | `content`, `not_found`, `empty`, `challenge` or `error` |
| `markdown`, `text`, `links`, `metadata`, `skeleton`, `extract`, `screenshot` | What `formats` and `extract` asked for (`skeleton`: the shape of a JSON body, or None) |
| `body`, `content` | The site's body as text and as bytes, when it was asked for (see below) |
| `source_status`, `final_url`, `content_type`, `headers`, `cookies`, `rendered` | What the site answered |
| `next_page`, `page` | How the page leads on, and where it sits in a list |
| `network` | With `capture`: calls kept and dropped, and where to read them |
| `credits`, `credits_max`, `balance`, `breakdown`, `step` | What it cost and which step got it |
| `error`, `error_code`, `next_action`, `retry_with_new_key`, `retry_after_seconds` | Why it failed and what to do: `error.details` (for a timeout `time_spent_ms`, where the time went) and `error.next.suggested_timeout_ms` with `raise_timeout` |
| `challenge`, `attempts`, `skipped`, `fixes` | The walls it met and the route it took |
| `actions` | With `actions`: one result per action. One that started a new page has `navigation` (`url`, `status`, `state` loaded, loading or failed) and one that led to a bot wall has `wall` (`challenge`, `outcome` cleared, solved or stayed) |
| `warnings` | Things worth changing about a request that still worked (`code`, `message`), such as `timeout_tight`; empty when there are none |
| `id`, `idempotency_key`, `url`, `tags`, `created_at`, `finished_at` | The request |
| `request_id` | FetchX's id for the call that returned the result (`req_...`, also the `X-Request-Id` header), on failed results too. Log it with `id` and quote both when you ask about a request. Errors carry it as `error.request_id` |

Every result also reads like the JSON it came from (`result["data"]["markdown"]`, `result.get("error")`, `result.raw`), so fields FetchX adds later are there before they get a property. `summary()` gives a compact dict for logs and `raise_for_status()` raises `FetchFailed` unless it succeeded.

**Bodies.** The body comes back when `formats` asks for `body`, which is the default when `formats` is left out. When it is not inline (after polling, or a large or binary body) the client downloads it from `/v1/fetch/{id}/content`. `want_body=True` downloads it even when `formats` did not ask, and `want_body=False` never does. Set the default for every call with `FetchX(want_body=...)`.

## What the client does for you

- **Waiting.** FetchX answers within 60 seconds or with 202. `fetch()` and `next()` then poll `GET /v1/fetch/{id}` every `poll_every` seconds (3) for up to `max_wait` (600). Past that they raise `wait_timeout` with the id in `details`; the request goes on running, so read it later with `wait(id)`. A request with `async` set comes back pending at once.
- **Safe resends.** Every request that starts work carries an `idempotency_key`, generated when you leave it out. After a lost answer, a 429 or a 502, 503 or 504 (maintenance included), the same body is sent again with the same key after each of `unavailable_waits` (2, 5, 15, 30, 60 and 120 seconds), or after FetchX's `Retry-After` when it gives one. FetchX returns the first result for a key and never charges twice, so this is safe. `extract_unavailable` is not resent.
- **Refusals raise, failures return.** A refused call (4xx) raises `FetchXError` with `code`, `status`, `details` and `retry_after_seconds`; nothing was sent to the site or charged. A fetch that ran and failed is returned, and `error.next` says what to do. A key replays its first result, failures included, so a retry needs a new key, and only helps when `retry_with_new_key` is true. `FetchX(retry_failed=2)` does that for you: it sends the request again as `<key>.retry1`, `<key>.retry2` after `retry_after_seconds`, and leaves waits over `max_retry_wait` (900 seconds) to you.
- **One request at a time per site.** Single fetches to the same site (the host without `www.`) take turns, also across threads and tasks; other sites run alongside. `per_site=2` allows two, `per_site=None` turns it off. Batches are paced by FetchX itself.
- **Credit caps.** `FetchX(max_credits=60)` caps every request, next page and batch item that sets no `max_credits` of its own. `FetchX(spend_limit=5000)` caps what this client may spend in total: each request's `max_credits` is lowered to what is left, credits that running requests may still cost are held, and a call that would pass the limit raises `SpendLimitReached` before anything is sent. Under a spend limit every batch item needs a `max_credits`, so the batch's most possible cost is known before it is submitted. `credits_spent`, `calls` and `remaining_credits` say where the client stands. With a spend limit and several requests at once, set `max_credits` too, so each request holds only its own cap.
- **A hook on every call.** `FetchX(on_call=log_call)` calls `log_call(event)` after each call with a `CallEvent`: `op`, `ok`, `fetch_id`, `batch_id`, `url`, `idempotency_key`, `status`, `page_status`, `credits`, `step`, `error_code`, `next_action`, `raised` (the error code when the call raised), `http_status`, `requests`, `resends`, `polls` and `elapsed`. A hook that raises is logged, never raised.

The client never follows redirects, ignores proxy settings from the environment, and never puts the API key in an error or a log line. Pass `http_client=httpx.Client(...)` to use your own proxies or limits.

## Next pages

```python
page = fx.fetch(url="https://shop.example.com/search?q=lamp", formats=["markdown"])
pages = [page]
while page.has_next_page and len(pages) < 5:
    page = fx.next(page)          # or fx.next(page.id, scroll=20, max_credits=60)
    pages.append(page)
```

Each next page is a new request with its own id, key, `next_page` and charge, on the earlier request's site slot.

## The page's own network calls

`capture=True` (or a dict of settings: `types`, `max_requests`, `max_body_bytes`, `bodies`, `first_party_only`, `include_trackers`, `unmask`) has a browser record the calls the page makes, with their headers and bodies. Use `contains` to find the call that carries a value the page shows:

```python
result = fx.fetch(url="https://shop.example.com/search?q=lamp", capture=True)
found = fx.network(result, contains=["Lamp", "19.99"], content_type="json")
call = fx.network_call(result, found.items[0]["index"])
print(call.url, call.body)                   # the JSON the page was built from
har = fx.network_har(result)                 # for browser developer tools
```

`network()` returns a `NetworkPage` (`items`, `next_cursor`, `network`), `network_call()` a `NetworkCall` (`request`, `response`, `url`, `body`) and `network_body()` the raw `Content` of a body too large to return inline. Secret headers come back masked unless the request set `unmask`. A next page keeps `capture` unless it passes `capture=None`.

## Batches

```python
results = fx.run_batch(urls, defaults={"formats": ["markdown"], "expect": {"text": "Price"}},
                       idempotency_key="catalog-2026-11-23")
for url, result in zip(urls, results):
    print(url, result.status if result else "never ran")
```

`run_batch` submits up to 1000 URLs or fetch bodies, waits for the batch and returns one result per item in order (None for an item refused before it started). For more control: `submit_batch()` returns at once, `batch_results(batch_id)` yields each item as it finishes, `wait_batch()`, `batch()`, `batch_items()`, `cancel_batch()` and `list_batches()`. Items must not set `idempotency_key`, `async` or `webhook_url`, since FetchX keys and paces each item itself; the client refuses such a batch before sending it. `max_credits` in `defaults` caps each item.

## Saved logins

Save a site's username and password once, and a request whose page asks for a sign-in on that site signs in by itself (solving a captcha in the form if one shows) and keeps the session for the project's later requests. The password is stored encrypted and never returned; read it from your own secret store, not from code.

```python
login = fx.save_login(site="login.example.com", username="ops@example.com",
                      password=os.environ["PORTAL_PASSWORD"], name="Portal")
result = fx.fetch(url="https://app.example.com/orders", formats=["markdown"], timeout_ms=150000)
print(login.status, result.page_status, result.error_code)
```

`list_logins()`, `get_login(id)`, `update_login(id, password=...)` and `delete_login(id)` return `Login`s (`id`, `site`, `other_sites`, `name`, masked `username`, `status`: `new`, `signed_in`, `signed_out`, `rejected` or `code_required`, plus `unclear_sign_ins` and `last_sign_in`). When a site asks for the username on its own page and for the password on another domain, add that host with `other_sites=["sso.example.net"]`: FetchX types a login on its `site` and `other_sites` only. A request uses the project's only login for its registrable domain by itself; `login=<id>` picks one and `login=False` never signs in. A failed sign-in is `login_failed` with `next_action` `update_login` (FetchX will not type a rejected login again until you update it) or `retry_later`. See [saved logins](https://fetchx.ai/docs/logins).

## Browser sessions

A browser session is a Camoufox browser you drive yourself with Playwright (`pip install "playwright==1.62.*"`; no `playwright install` is needed, since the browser runs on FetchX). FetchX holds it to `allow_hosts`, types secrets and saved logins for you, and bills it once, when it ends.

```python
import os
from fetchx import FetchX
from playwright.sync_api import sync_playwright

fx = FetchX()
session = fx.create_browser_session(allow_hosts=["portal.example.com", "login.example.com"], ttl_s=300,
                                    secrets={"password": {"value": os.environ["PORTAL_PASSWORD"],
                                                          "origins": ["https://login.example.com"]}})
with sync_playwright() as p:
    browser = p.firefox.connect(session.ws_url, headers={"Authorization": "Bearer " + os.environ["FETCHX_TOKEN"]})
    page = browser.contexts[0].new_page()
    page.goto("https://login.example.com/sign-in")
    fx.fill_browser_session(session, secret="password", selector="#password", frame_url="https://login.example.com/")
    page.click("button[type=submit]")
receipt = fx.close_browser_session(session)
print(receipt.close_reason, receipt.credits_charged, receipt.blocked_requests)
```

Use the Playwright release in `session.playwright_version` (the same major.minor). `create_browser_session` sends an `idempotency_key` (made when you give none) and resends after a lost answer, so you get one session. `get_browser_session`, `list_browser_sessions(status="open")` and `close_browser_session` return `BrowserSession`s; the receipt has `close_reason`, `blocked_requests`, `secrets_used`, `secret_egress` and `credits_charged`. `FakeFetchX` keeps sessions in `fake.browser_sessions`, and `fake.close_session(id, "idle")` ends one as FetchX would.

## Cost and account

`estimate()` takes a fetch body or a batch body and says what it would cost and take, without sending or reserving anything: `estimate.credits.expected`, `.typical`, `.high`, `estimate.covers_expected`, and per item `basis` and `notes`. `balance()`, `usage(period="day")` and `status()` read the account and the service. `prices()` returns the price table (`prices.step("browser_residential")`, `captcha`, `credits_per_mb`, `extract`) and the `trial_credits` a new account gets; the route itself needs no key. `me()` says which project and key are calling (`project_id`, `key_id`, `key_name`, `key_prefix`, `scopes`) and the key's `limits` (credits per day and month with what is used and left, and `expires_at`); any valid key may call it, and `project_id` stays the same when the key is rotated. `revoke_key()` revokes the calling key itself (`revoked`, `key_id`, `revoked_at`); its next call gets 401. A request over a key's limit raises `FetchXError` with code `key_limit_reached` (402, not resent). `send_feedback(fetch_id=result.id, kind="blocked_via_fetchx_ok_from_home", evidence={...})` reports a page FetchX could not get or got wrong (or `url=` instead of `fetch_id=`); `get_feedback(report)` returns its `status` and staff's `reply`. `FakeFetchX` keeps reports in `fake.feedback`, and `fake.answer_feedback(id, "resolved", "reply")` plays the staff side.

## Asyncio

`AsyncFetchX` has the same options and methods, to be awaited; `batch_results` is an async iterator.

```python
import asyncio
from fetchx import AsyncFetchX

async def main(urls):
    async with AsyncFetchX(max_credits=60) as fx:
        return await asyncio.gather(*(fx.fetch(url=url, formats=["markdown"]) for url in urls))
```

Requests to the same site still take turns, so a `gather` over many sites runs one request per site at a time.

## Tests without the network

`fetchx.testing.FakeFetchX` is an in-memory FetchX that answers in the shapes of the public contract, which this repository's tests hold it to: 202 and polling, key replay and conflicts, next pages, stored content and screenshots, network captures, batches, estimates, balance, usage, status, prices and `me`, with credits on every result. It knows nothing about any real site: pages are what you give it, including the calls a page makes (`FakePage(..., network=[{"url": ".../api/items", "type": "xhr", "body": {...}}])`), which a request with `capture` then records.

```python
from fetchx.testing import FakeFetchX, FakePage

fake = FakeFetchX({"https://shop.example.com/p/1": FakePage("<html>Lamp</html>", next_url="https://shop.example.com/p/2"),
                   "https://shop.example.com/p/2": "<html>Desk</html>"}, pending_polls=1)
fake.fail("https://shop.example.com/p/3", "blocked", retry_after_seconds=900)
fake.unavailable(1, code="maintenance")      # the next call answers 503
fake.drop(1, method="POST")                  # the next POST runs, but its answer is lost

fx = fake.client()                           # or fake.async_client(); neither sleeps
assert fx.fetch(url="https://shop.example.com/p/1").ok
assert [r["url"] for r in fake.site_requests] == ["https://shop.example.com/p/1"]
```

`fake.requests` records every call the client made, `fake.site_requests` every request that reached the "site", and `fake.peak_running` the most requests running at once per site. `refuse(status, code)` answers with any error, `FetchX(transport=fake.transport())` wires a client of your own.

## Methods

| Endpoint | `FetchX` and `AsyncFetchX` |
| --- | --- |
| `POST /v1/fetch` | `fetch(body, **fields)` (waits) |
| `POST /v1/fetch/{id}/next` | `next(previous, **fields)`, also `next_page` |
| `GET /v1/fetch/{id}` | `get(id)`, `get_raw(id)`, `wait(id)` |
| `GET /v1/fetch` | `list(status=, tag=, idempotency_key=, since=, limit=, cursor=)` |
| `GET /v1/fetch/{id}/content` | `content(id)` |
| `GET /v1/fetch/{id}/screenshot` | `screenshot(id)` |
| `GET /v1/fetch/{id}/network` | `network(id, type=, content_type=, host=, first_party=, status=, page=, phase=, contains=, limit=, cursor=)` |
| `GET /v1/fetch/{id}/network/{index}` | `network_call(id, index)` |
| `GET /v1/fetch/{id}/network/{index}/body` | `network_body(id, index)` |
| `GET /v1/fetch/{id}/network.har` | `network_har(id, page=)` |
| `DELETE /v1/fetch/{id}` | `delete(id)` |
| `POST /v1/batches` | `submit_batch(items, defaults=, idempotency_key=, tags=, webhook_url=)`, `run_batch(...)` |
| `GET /v1/batches/{id}` | `batch(id)`, also `get_batch`, `wait_batch(id)` |
| `GET /v1/batches` | `list_batches(status=, limit=, cursor=)` |
| `GET /v1/batches/{id}/items` | `batch_items(id, ...)`, `batch_results(id)` |
| `POST /v1/batches/{id}/cancel` | `cancel_batch(id)` |
| `POST /v1/estimate` | `estimate(body, **fields)` |
| `GET /v1/balance` | `balance()` |
| `GET /v1/usage` | `usage(period=, since=, until=)` |
| `GET /v1/status` | `status()` |
| `GET /v1/prices` | `prices()` |
| `GET /v1/me` | `me()` |
| `DELETE /v1/me` | `revoke_key()` |
| `POST /v1/feedback` | `send_feedback(body, **fields)` |
| `GET /v1/feedback/{id}` | `get_feedback(id)` |
| `POST /v1/logins` | `save_login(body, **fields)` |
| `GET /v1/logins` | `list_logins()` |
| `GET /v1/logins/{id}` | `get_login(id)` |
| `PATCH /v1/logins/{id}` | `update_login(id, body, **fields)` |
| `DELETE /v1/logins/{id}` | `delete_login(id)` |
| `POST /v1/browser-sessions` | `create_browser_session(body, **fields)` |
| `GET /v1/browser-sessions/{id}` | `get_browser_session(id)` |
| `GET /v1/browser-sessions` | `list_browser_sessions(status=)` |
| `DELETE /v1/browser-sessions/{id}` | `close_browser_session(id)` |
| `POST /v1/browser-sessions/{id}/fill` | `fill_browser_session(id, secret=, selector=, frame_url=)` |

## The single-file client

[`clients/python.py`](https://github.com/karthikbala/FetchX/blob/main/clients/python.py) stays as it is: one file to copy, returning the API's JSON as dicts, as used in the website's examples. This package is for applications and crawlers that want the rules above handled. Its results read like those dicts (`result["status"]`, `content["body"]`), and the method names match where the endpoints are the same.

## Developing

The tests live with the platform's other Python tests and run offline:

```sh
python -m pip install httpx
python -m unittest discover -s test -p 'python_sdk_*test.py'
```

`test/python_sdk_contract_test.py` checks every request the SDK sends and every answer the fake gives against `docs/openapi.json`, so a contract change that the SDK or the fake misses fails there.
