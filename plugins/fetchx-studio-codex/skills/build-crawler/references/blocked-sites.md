# When a site needs FetchX

Most sites answer a plain request from the user's own connection, and the kit never needs FetchX. This file covers the rest: what the kit's verdicts mean, the free options to try first, and what FetchX does when they run out.

## What the kit's verdict means

`kit blocked` names one verdict:

| Verdict | What happened | What usually gets the data |
| --- | --- | --- |
| `bot_wall` | A bot check answered instead of the page, even on the user's own connection. | A residential IP. Some checks also need a real browser. |
| `blocked` | The site refused plain requests (403, 429 and the like) with no bot-check page. | A residential IP, or another country. |
| `needs_browser` | The page is a JavaScript shell, and no request that carries the data has turned up. | A browser once, to find the data's own request. Then replay that request without one. |
| `home_only` | The recipe works from the user's computer but not from their server or CI. | The same recipe on a residential route, so it runs anywhere. |

A wall is not proof that a browser is needed. Try the cheaper routes first.

## Free options, before any FetchX step

`kit blocked` lists in `free_options_left` the ones not tried yet:

- **A HAR from the user's own browser.** The site already trusts that browser. Ask the user to open the page in Chrome, then DevTools, then the Network tab, reload (and scroll or click to load more), and choose "Save all as HAR". Then run `kit find --har <file>`. It often shows the data's own JSON request, which may replay with no browser at all.
- **Copy as cURL.** Same idea for one request: they right-click the request that carries the data, choose "Copy as cURL", and you run `kit find --curl '<curl>'`.
- **The page's scripts.** For a JavaScript shell, `kit probe` the endpoints the page's scripts mention.
- **Another page of the same site.** A search or listing page is often screened less than the home page.

A HAR can hold the user's cookies. The kit keeps them on the user's computer and never puts them in a recipe. Clearance cookies (cf_clearance, datadome, _abck, _px and the like) are never used for a route.

## FetchX steps, cheapest first

Only after the user says yes (see SKILL.md, section 3). Prices come from `site_blocked`, which reads FetchX's live price list.

`--route auto` lets FetchX pick the route and step up by itself, and is the usual choice. To take one step at a time and see each one's cost:

1. `kit probe <url> --route residential`: plain HTTP from a home IP. The cheapest paid step.
2. `kit recon <url> --route residential`: a real browser on a home IP. It costs more, and more again when FetchX solves a captcha. It also shows the page's own requests, so the recipe can often drop the browser afterwards.
3. `kit compare` shows which routes return the data, so the recipe uses the cheapest that works.

After each step, pass its `studio_report` to `coach` for the next move. If `site_blocked` returned a `starting_recipe` from another user, verify that first, because it may finish the job in one step.

FetchX charges only for pages it gets. Failed pages and bot checks it recognises cost nothing. A bot-check page that comes back looking like a normal page is charged, so stop after one such answer on a route and try the next.

## Recognising the visitor check

The kit names the service from the page it got. Use it to pick the next step. To the user, say that this site will need FetchX to get the data, and use the middle column to explain what they may have seen on the site:

| Vendor | What the user would see | Notes |
| --- | --- | --- |
| Cloudflare | "Just a moment...", "Verify you are human", a Turnstile box | Often clears in a real browser. Some sites let plain HTTP from a home IP through. |
| DataDome | A slider or "You have been blocked" page from captcha-delivery.com | Screens by IP and device. A home IP is the first step. |
| HUMAN (PerimeterX) | "Press & Hold" | Usually needs a real browser. |
| Akamai | "Access Denied" with a reference number, or a page that never finishes loading | The site's own API is often screened the same way as its pages. |
| Imperva | "Pardon our interruption" | A home IP, sometimes a browser. |
| Kasada, AWS WAF | A blank page, a 429, or a captcha | Usually needs a real browser. |

## Country and regional pages

- Some sites show different data, or refuse visitors, by country. If the user reads prices in a given currency, the route needs that country: `--country` on `kit probe`, `country` on FetchX tools. Two letters, such as US or AE.
- A site that redirects to a regional home page has usually decided the visitor is in the wrong country. It is not a block.

## When to stop

- Even a real browser on a home IP meets the bot check. Then the only way in is the user's own browser (the HAR). If they can't do that, run `kit end --notes '<what was tried>'` and tell the user what was tried.
- The data sits behind the user's own login. Say so, and don't build a route on their session.
- The discovery budget is spent. Save the best verified recipe, or stop and ask the user.
