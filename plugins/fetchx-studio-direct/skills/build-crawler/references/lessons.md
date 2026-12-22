# Lessons for crawlers that read pages through FetchX

What building crawlers on real sites has taught, written as rules that hold on any site. They apply to a crawler that reads pages through FetchX: a `crawl.py` on the FetchX Python SDK, code that calls the FetchX API itself, or a kit recipe on `"route_class": "auto"`. A recipe's `transport` carries `render`, `scroll`, `country` and `max_credits`, and the kit already sends six or more inputs of an unpaged recipe as one batch. The other settings here go in code that calls FetchX.

Each lesson says what to do, why, and how. New lessons are added as they are learned.

## 1. Say what a good page shows: `expect`

- **Do:** give every request an `expect` that only the right page passes: `{"text": "<a label the data always shows>"}`, a `selector` for the element that holds the records, or `{"min_markdown_length": N}`.
- **Why:** a page can answer 200 and still hold the wrong thing: an empty search form, a "not found" message, or an app that hadn't loaded its data yet. Without `expect` that page counts as a success and is charged. With it, FetchX tries again (in a browser, then on a fresh connection), and a request that never shows the content fails with `content_missing` and costs nothing. A 2xx page with nothing in it is never charged, even without `expect`.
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
  - For a long run on a single site where finishing time matters, compare that estimate with a few workers sending single requests back to back (section 4). On a site FetchX paces slowly, those can finish sooner, since each worker keeps its own open browser.
  - Without a webhook, read the finished items with `GET /v1/batches/{id}/items?order=finished` (`fx.batch_results(batch_id)` in the SDK).

## 4. Browser reuse is automatic; `warmup` is something else

- **Do:** send a site's pages back to back from one project. Each worker sends its next request as soon as its last one finishes.
- **Why:** when FetchX reads a site's page in a browser on one of its kept sessions, it keeps that browser and its tab open for the project and the site for about 90 seconds. The project's next request to the same site in that time is read in it: no new browser, no first visit, and often a fraction of the time and traffic of a fresh one. There's no setting for it, and each result's `attempts[].warm` shows it (`kept`: the browser stayed open; `reused`: read in an open one). Requests minutes apart each start a new browser.
- **How:**
  - A few parallel workers per site (2 to 8) each keep their own browser. Dozens of parallel requests to one site open dozens of new browsers instead.
  - The Python SDK sends single fetches one at a time per site (`per_site=1`), which keeps one browser busy and warm. `FetchX(per_site=4)` gives four lanes.
  - Don't send your own `Cookie` or `Authorization` header unless the site needs it: a request that brings its own is never read in a kept browser. Neither is one that uses a saved login or `secrets`.
  - `warmup` decides whether a new browser visits the site's home page before your page, as a visitor clicking through would. It is not reuse. `auto`, the default, lets FetchX learn per site whether the visit helps. Set `"never"` only after a few test requests show the site serves the page straight away: there the home-page visit can be half the traffic and several seconds. A reused browser skips it anyway. On some sites going straight to the page fails far more often, so leave `auto` when unsure.

## 5. Fast repeat lookups: call the site's own API from its open page

- **Do:** when a lookup page (tracking, availability, a quote) loads an app that then calls the site's own JSON API for the record, send later lookups to that API URL instead of the page, with `Accept: application/json` and the page as `Referer`.
- **Why:** opening the whole page for every lookup took 15 to 20 seconds, while the API call itself takes a second or two. Some sites only answer that call when it comes from their own page, with a value the page's script makes for each call, such as a short-lived token. FetchX makes those calls from the site's page, in the browser it keeps open, with a fresh value each time (where a token goes, it learns from the page's own call on the first load). A lookup then takes a few seconds instead of 15 to 20, and the answer is the JSON itself.
- **How:**
  - Find the call: `capture: true` on one request, then `GET /v1/fetch/{id}/network` (search it for a value the user can see on the page), or a HAR from the user's own browser.
  - The first lookup of a session still loads the page. The speed comes from sending the next ones back to back (section 4).
  - Leave the token out of the URL, or send whatever the page last used: FetchX puts a fresh one where the page puts it.
  - Set `expect` to a key of the JSON answer (section 1).

## 6. Data in the user's own account: saved logins

- **Do:** when the data is only in the user's own account on a site (a business portal, their own orders or shipments), and the user asks for it, use a saved login the user creates in FetchX (`POST /v1/logins`, or the FetchX console). A request names it with `login`, or FetchX uses the project's one login for that site by itself.
- **Why:** FetchX keeps the password or token sealed and sends it only where it belongs. The crawler and the agent never see it, so nothing secret ends up in code, a recipe or the chat.
- **How:**
  - **Password logins:** FetchX signs in when a page asks for it, keeps the session for later requests, and never sends the password twice in one request.
  - **Sign-ins over two domains:** some sites take the username on their own page and send the visitor to another domain for the password. FetchX types a login only on the hosts it covers, so the user adds that host to the login's `other_sites`. The failed request names the host in `error.message` (`error.next.action` is `update_login`). Ask the user whether they know it as part of the site's sign-in before anyone adds it, and add it to the request's `allow_hosts` too when the crawler sends that list. A site can move its sign-in like this at any time, so when sign-ins that worked start failing, read `error.message` before touching the password.
  - **Token logins** (`"kind": "oauth"`), for sites whose sign-in gives the browser a refresh token: the user signs in by hand once and saves that refresh token with the site's `token_endpoint`, `client_id` and the API hosts the access token may go to (`send_to`). FetchX swaps it for a fresh access token when it needs one (free), keeps the new refresh token the site hands back each time, and sends the access token only to those hosts, only on data calls.
  - Many sites issue a new refresh token at every swap and cancel the old one. Once a refresh token is saved in FetchX, don't use it anywhere else (another script, a copy in a file), or one of the two stops working.
  - The login's `refresh_expires_at` says when the user must sign in by hand again. Update it with `PATCH /v1/logins/{id}`.
  - Never ask the user to paste a password or token into the chat. A request that sends its own `Cookie` or `Authorization` header uses no saved login.
  - Kit recipes stay on public pages: don't put the user's login, cookies or tokens in a recipe.

## 7. Small settings that add up

- `render: "always"` when the page is an app whose data needs a browser. It skips the plain read FetchX tries first.
- `scroll: "off"` when the data is on the first screen: less time and traffic.
- `formats`: ask only for what you read. `["markdown"]` often holds every field, and a rendered page's HTML can be megabytes.
- `max_credits` on every request, and `timeout_ms` sized for the slowest page: a lookup that usually takes 20 seconds needs 60 to 90.
- `idempotency_key`: a resend with the same key and body returns the stored result and is charged once, even if the first answer was lost. A key returns its first result for 90 days, so put the run in it (`orders-2026-12-09-<id>`). A key per input alone would return the old answer on every later run.
- `country`: leave it out unless the page differs by country. FetchX starts with the country that worked for the site before.
- `GET /v1/fetch/{id}` reads a finished result again, free, for 7 days.
- `POST /v1/fetch/{id}/next` gets the next page in the same session, charged only if it succeeds.
