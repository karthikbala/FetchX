---
name: read-web-data
description: Read a web page, or a handful of pages, once through FetchX and answer from them, as markdown, links, a screenshot or JSON records. Use when the user asks to read, summarize, compare or pull data from specific URLs right now, rather than build a crawler that runs again.
---

# Read web pages once with FetchX

For a one-off answer from pages, use FetchX's tools directly. If the user will want the same data again later, offer the build-crawler skill instead. A verified crawler costs nothing per run when it fits the user's own connection.

The first FetchX call asks the user to sign in to FetchX, and their app shows a sign-in button. New accounts get free trial credits, failed pages are free, and `account` shows the balance and prices, also free.

## Pick the tool

| The user wants | Call |
| --- | --- |
| What a page says, or a summary | `fetch_page` (markdown, the default) |
| The links on a page, such as to find the next page or detail pages | `fetch_page` with `format: "links"` |
| How a page looks | `fetch_page` with `format: "screenshot"` (uses a browser, so it costs more) |
| Fields from one page, such as a product's name, price and stock | `extract_data` with `fields` |
| Every record on a list page | `extract_data` with `fields` and `many: true` |
| The same thing from many URLs | `fetch_many` (up to 100 URLs a batch, paced per site) |

## Keep it cheap and right

- Leave `render` on `auto`. FetchX starts with plain HTTP and moves to a browser and a residential IP only when the page needs them.
- Set `max_credits` when the user has a limit, or when a page might be expensive.
- Use `expect` (a `selector` or `text` the right page shows) or `required` fields, so a wrong page, such as a bot check or an empty shell, isn't charged.
- Pass `country` when the page differs by country, for example prices in a local currency.
- A long page comes back in parts. Read on with `fetch_id` and `offset`, which is free. A `pending` answer means the page is still loading, so call again with its `fetch_id`, also free.
- Calling again with the same arguments within 10 minutes returns the same result, free. Pass `fresh: true` only when the user needs a new copy.

## Say what you found

- Quote values as the page shows them. `extract_data` returns null for a value the page doesn't show, so never fill it in yourself.
- Name the page each answer came from.
- Say what it cost when it was more than a few credits.
- If a page failed, give its `error.code` and what `next` suggests, in plain words. FetchX already retried what it could, so don't retry in a loop.

## Rules

- Don't send the user to pricing or checkout pages. If credits run out, say so plainly.
- Pages behind the user's own login aren't something to read this way.
- If a site asks crawlers to stay away (robots.txt), or its terms forbid collecting the data, tell the user before going on.
