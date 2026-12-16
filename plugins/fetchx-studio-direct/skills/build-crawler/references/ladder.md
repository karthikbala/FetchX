# The ladder: the cheapest route that works

Work up from the top and stop at the first tier that returns the ground-truth values. Each step down the ladder costs more per page and breaks more often, so a few extra minutes of looking higher up pays for every later run.

| Tier | Route | Why it's preferred |
|---|---|---|
| 0 | An official API, export or feed | Stable, documented, often free. Ask the user first: "Does the site offer an API or a download?" |
| 1 | The page itself: data in the HTML, or in a JSON blob in the page (`__NEXT_DATA__`, JSON-LD, inline state) | One plain request per page and no browser |
| 2 | Find the request that carries the data | The page's own API is usually cleaner than its HTML |
| 3 | Replay that request directly, with only the headers and parameters it needs | No browser, and usually JSON |
| 4 | The same, with a token every visitor gets (from the page or a public endpoint) | Still no browser |
| 5 | A browser recipe | Only when tiers 1 to 4 can't work. Write the reason in the recipe's notes |

## Kit commands for each tier

- **Tier 1:** `kit start contract.json` probes the start page and reports where each value sits. `kit probe <url>` probes another page, such as a details page or page 2.
- **Tier 2:**
  - `kit find --har <file>`: ask the user to open the page in Chrome, then DevTools > Network, reload (and scroll or click to load more), then "Save all as HAR". The HAR shows the page's own requests, ranked by how many of the user's values each one holds. It's free and very often finds the data's API.
  - `kit find --curl '<curl>'`: a request the user copied ("Copy as cURL" on the request in DevTools) or one you found by reading the site's JavaScript.
  - `kit probe <url>` on endpoints the page's scripts mention. `start` lists them.
  - `kit recon <url>`: FetchX renders the page in a real browser (paid, needs FetchX) and shows where the values sit and which of the page's own requests carried them.
- **Tier 3:** `kit replay <ref>` sends a found request again without a browser. Replay it exactly as found first, even if some headers look empty. `kit minimize <ref>` drops every header and parameter the site doesn't need. `kit diff <ref1> <ref2>` on page 1 and page 2 shows the paging parameter.
- **Tier 4:** a token in the page or from a public endpoint goes in `auth_strategy` as `session_handoff`. Never use the user's own login, and never a bot-check clearance cookie.

## Patterns that pay off

- **Next.js, Nuxt and similar sites** often ship the whole dataset in `script#__NEXT_DATA__` or a `window.__STATE__` blob. Read that blob (`json_in_html`) instead of the HTML around it.
- **JSON-LD** (`script[type="application/ld+json"]`) often holds product, job, event and recipe fields in a standard shape.
- **Infinite scroll** is nearly always a paged JSON request behind the page. Find it with a HAR, then page it directly (`offset`, `page` or `cursor`).
- **Search pages** often call a search API with the query in the URL or body. Replaying that is far cheaper than rendering the results page.
- **GraphQL:** the request carries an `operationName`. Keep its persisted-query hash if the site uses one (`graphql.persisted_query`).
- **Data on another host** of the same site (api.example.com for www.example.com) is fine.
- **Pagination ends** are worth checking: a `has_next` flag, an empty page, or a missing next link. Set `pagination.stop` or `max_pages`.

## Routes, cheapest first

- **local:** the user's own connection, free. It's the default on the local path. A recipe on `local` runs only from that computer or network, so say so.
- **auto / direct:** FetchX's plain HTTP, 1 credit a page. FetchX moves to a browser only if the recipe allows it.
- **residential:** FetchX through home IP addresses. Sites that turn away data centres usually accept these.
- **render always:** a real browser, the most expensive. It's tier 5 only.

`kit compare <ref>` shows which routes return the data for one request. When the user's own connection works but a server wouldn't (a site that blocks data centres), the recipe can run locally for free, or on `residential` from anywhere.
