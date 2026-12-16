# Lessons for crawlers that read pages through FetchX

What building crawlers on real sites has taught, written as rules that hold on any site. They apply to a crawler that reads pages through FetchX: a `crawl.py` on the FetchX Python SDK, code that calls the FetchX API itself, or a kit recipe on `"route_class": "auto"`. A recipe's `transport` carries `render`, `scroll` and `max_credits`, and the kit already sends six or more inputs of an unpaged recipe as one batch. The other settings here go in code that calls FetchX.

Each lesson says what to do, why, and how. New lessons are added as they are learned.

## 1. Say what a good page shows: `expect`

- **Do:** give every request an `expect` that only the right page passes: `{"text": "<a label the data always shows>"}`, a `selector` for the element that holds the records, or `{"min_markdown_length": N}`.
- **Why:** a page can answer 200 and still hold the wrong thing: an empty search form, a "not found" message, or an app that hadn't loaded its data yet. Without `expect` that page counts as a success and is charged. With it, FetchX tries again, and a request that never shows the content fails with `content_missing` and costs nothing. A 2xx page with nothing in it is never charged, even without `expect`.
- **How:**
  - Pick text from the data's own part of the page, such as a column heading or a label next to the value. The header, menu and footer show on every page, error pages included.
  - Don't use generated class names (`css-1x2y3z`, `sc-a8f9`) in `expect` or `wait_for`: they change with each release of the site.
  - Match it to what you ask for. For a JSON API, `expect.text` names a key every good answer holds, not a label from the HTML page.
  - A real 404 or 410 is the site's answer: it isn't checked against `expect`, and it is charged like a page.

## 2. A lookup that finds nothing: `content_missing` means "not found"

- **Do:** in a lookup crawler (one tracking number, ID, SKU or search per request) with `expect` set, record `content_missing` as "not found" and move on. Don't send it again in a loop.
- **Why:** an ID the site doesn't know gets the site's "nothing here" page, which never passes `expect`. FetchX tries once more and then fails the request as `content_missing`, free. The error's retry hint is generic and can't tell a wrong ID from a slow page, and the same ID gets the same answer again. It also takes longer than a hit, because of that extra try.
- **How:** keep not-found inputs in their own list and check them again on the next scheduled run if they may appear later. If many inputs are expected to be wrong and their time matters, an `expect` that also matches the site's own "not found" message answers them at once, but then each is charged as a page. Start with the strict one.

## 3. Many URLs: one batch, not a loop

- **Do:** send a list of URLs as one batch: `POST /v1/batches`, or in the SDK `fx.run_batch(urls, defaults={...})` (waits and returns the results in order) or `fx.submit_batch(urls, defaults={...}, webhook_url=...)` (returns at once). Put the shared settings (`render`, `expect`, `formats`, `max_credits`) in `defaults`.
- **Why:** a batch takes up to 1,000 URLs or request bodies. FetchX starts each item at the pace it has learned for that site, from 4 at once half a second apart down to 1 at a time 15 seconds apart, charges each item only if it succeeds, and posts each result to the webhook as it finishes (`fetch.finished`), then the batch (`batch.finished`). One of the project's requests at once stays free for single requests while a batch runs.
- **How:**
  - A batch is FetchX's, not the site's: each item is still one request to the site. It saves the crawler the loop, the pacing and the waiting. It doesn't make the site answer several items in one call.
  - Before a big run, `POST /v1/estimate` with the batch body (`fx.estimate(...)`) gives the credits and the time, free.
  - Without a webhook, read the finished items with `GET /v1/batches/{id}/items?order=finished` (`fx.batch_results(batch_id)` in the SDK).

## 4. Small settings that add up

- `render: "always"` when the page is an app whose data needs a browser. It skips the plain read FetchX tries first.
- `scroll: "off"` when the data is on the first screen: less time and traffic.
- `formats`: ask only for what you read. `["markdown"]` often holds every field, and a rendered page's HTML can be megabytes.
- `max_credits` on every request, and `timeout_ms` sized for the slowest page: a lookup that usually takes 20 seconds needs 60 to 90.
- `idempotency_key`: a resend with the same key and body returns the stored result and is charged once, even if the first answer was lost. A key returns its first result for 90 days, so put the run in it (`orders-2026-12-09-<id>`). A key per input alone would return the old answer on every later run.
- `GET /v1/fetch/{id}` reads a finished result again, free, for 7 days.
