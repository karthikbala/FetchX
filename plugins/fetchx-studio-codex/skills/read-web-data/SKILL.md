---
name: read-web-data
description: Read a web page, or a few pages, once through FetchX and answer from them now, as markdown, links, a screenshot or JSON records. Use when the user asks to read, summarize, compare or pull data from specific URLs right now. To collect records or listings across many pages, or data the user will want again, use build-crawler instead.
---

# Read web pages once with FetchX

For a one-off answer from a few pages, use FetchX's tools directly. To collect records or listings across many pages, or when the user will want the same data again later, use the build-crawler skill instead. A verified crawler costs nothing per run when it fits the user's own connection.

The first FetchX call asks the user to sign in to FetchX, and their app shows a sign-in button. New accounts get free trial credits, failed pages are free, and `account` shows the balance and prices, also free.

## FetchX's answers say what's next

Every FetchX answer ends with `next_step`. Follow it rather than working out the next move yourself.

- **`owner: "agent"`**: do it now. `resume` is the call to make: its `tool` with its `arguments`, or, when it says `same_arguments: true`, your last call again with its `change` applied. If it gives `retry_after_seconds`, wait that long first.
- **`owner: "user"`**: tell the user `tell_user`, ask them `ask_user` with its `url`, and wait for their answer before calling FetchX again for that job. When they say they've done it, make the `resume` call.
- **`action: "done"`**: answer from what you have.

## Before more than about 10 pages

Call `estimate` first. It's free and fetches nothing. Pass the `urls`, or one sample `url` and the number of `pages`, with `extract: true` if you'll read them with `extract_data`, and the same `render` and `max_credits` you'll use. Show the user its `summary`, then follow its `next_step` and `suggested_path`:

- `read_now`: go on here once the user says yes.
- `crawler_local` or `crawler_fetchx`: the job is better as a crawler. Offer the build-crawler skill, and read the pages here only if the user still wants that.

## Pick the tool

| The user wants | Call |
| --- | --- |
| What a page says, or a summary | `fetch_page` (markdown, the default) |
| The links on a page, such as to find the next page or detail pages | `fetch_page` with `format: "links"` |
| How a page looks | `fetch_page` with `format: "screenshot"` (uses a browser, so it costs more) |
| Fields from one page, such as a product's name, price and stock | `extract_data` with `fields` |
| Every record on a list page | `extract_data` with `fields` and `many: true` |
| The same thing from many URLs | `fetch_many` (up to 100 URLs a batch, paced per site) |
| What a job would cost, and whether it fits | `estimate` (free) |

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
- If a page failed, follow its `next_step`. When that is `report_failure`, give the user its `tell_user` in plain words. FetchX already retried what it could, so don't retry in a loop.

## Rules

- When credits or this connection's daily limit run out, FetchX's answer says so in `next_step`. Pass on its `tell_user` and `ask_user` with its link, and wait for the user. Nothing was charged for the page that hit the limit.
- Pages behind the user's own login need a login the user saves in FetchX themselves, and `next_step` says where. Never take a password, cookie or token in the chat.
