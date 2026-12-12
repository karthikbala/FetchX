# The chat path: building a crawler with no computer

Use this path in claude.ai or a phone app, where you can't run commands on the user's computer. FetchX fetches the pages, so the first page asks the user to sign in to FetchX. Their app shows a sign-in button. New accounts get free trial credits, a failed page costs nothing, and `account` shows the balance and prices at any time, free.

## FetchX's answers say what's next

Every FetchX answer ends with `next_step`. Follow it rather than working out the next move yourself.

- **`owner: "agent"`**: do it now. `resume` is the call to make: its `tool` with its `arguments`, or, when it says `same_arguments: true`, your last call again with its `change` applied. If it gives `retry_after_seconds`, wait that long first.
- **`owner: "user"`**: tell the user `tell_user`, ask them `ask_user` with its `url`, and wait for their answer before calling FetchX again for that job. When they say they've done it, make the `resume` call.
- **`action: "done"`**: go on with the next step of this file.

## Before the first fetch

Run the Data Contract interview from SKILL.md and show the contract to the user. Then tell them once, in two sentences:

- Reading pages here uses FetchX. The first page asks them to sign in or sign up, new accounts get free trial credits, and failed pages are free.
- A free build is also available if they have Claude Code or Cowork on a computer: it fetches from their own connection (see the end of this file).

Go on when they say yes.

## 1. Sample one page

- **A list page** (search results, a category, a table): call `extract_data` with `url`, `fields` as `{name: what it is}`, `many: true`, and `required` set to the fields every record must have.
- **One record per page** (a product, an article, a listing): the same, without `many`.
- Write field descriptions the way the user would explain them, and say which value to take when a page shows several, for example "the sale price in USD, not the struck-out list price".
- Set `max_credits` (60 is plenty for most pages) so one page can't cost more than that.
- A `pending` answer means the page is still loading. Call again with its `fetch_id`, which is free.

If the page fails, follow its `next_step`. When that is `report_failure`, FetchX couldn't get the page after its own retries: tell the user its `tell_user` and stop. Don't keep retrying.

## 2. Check against the ground truth

Compare each value the user read off the page with the matching record, field by field. `not_on_page` lists the fields the page doesn't show.

- If every value matches, show the user 3 to 5 records and say what the page cost (`credits`).
- If a value is wrong or missing, sharpen that field's description and read the page again. Changed fields make a new call, so nothing old is replayed.
- After two misses on the same field, ask the user where the value appears on the page.

## 3. Find how the list goes on

- Call `fetch_page` with `format: "links"` on the list page. Look for the next-page link and for URL patterns such as `?page=2`, `/page/2/` or `offset=40`.
- Build the list of page URLs the run needs. If records live on detail pages, collect their links from the list pages first.
- Stop at the user's record count. Don't crawl a whole site to find out how big it is.

## 4. Collect

Before anything over 10 pages, call `estimate` (free; it fetches nothing) with the sample page as `url`, the number of `pages`, and `extract: true` when you'll read them with `extract_data`. Show the user its `summary` and get a yes. If its `next_step` is the user's to do, such as adding credits or raising this connection's daily limit, ask them that first. If its `suggested_path` is `crawler_local`, also say that the free build on a computer (end of this file) would cost nothing per run.

- **Up to about 20 pages:** call `extract_data` on each page, with the same fields as the sample. Each page is charged on its own, and failed pages are free.
- **More pages:** call `fetch_many` with the URL list (up to 100 per batch) and `format: "markdown"`. Read pages as they finish with `batch_id` and the `cursor` each answer gives, and pull the records out of each page's markdown yourself, using the same field rules.
- Big recurring runs belong in the script below, not in chat.

## 5. Deliver

1. **The records.** Show them as a table. Where the app can make files, also give a CSV (or JSON) file.
2. **A crawler script** that collects the same records again with no chat and no LLM in the loop. Write `crawl.py` from the template below, with the contract's fields as the schema. Say that the script uses the FetchX Python SDK (fetchx-sdk 0.4.0 from PyPI), costs about what this run cost per page, and reads the key from `FETCHX_TOKEN` or from the key that `python -m fetchx connect` saves after the user approves it on fetchx.ai. Never ask the user to paste a key into the chat.
3. **What it cost**: the credits spent in this chat, and the cost per page.

### crawl.py template

```python
# /// script
# requires-python = ">=3.9"
# dependencies = ["fetchx-sdk==0.4.0"]
# ///
"""<Contract name> crawler made with FetchX Studio.

Run:  uv run crawl.py   (or: pip install fetchx-sdk==0.4.0 && python crawl.py)
Key:  python -m fetchx connect --credits-per-day 500   (once; approve it on fetchx.ai)
"""
import csv

from fetchx import FetchX

START_URL = "https://example.com/catalogue/page-1.html"
MAX_PAGES = 20
OUT = "records.csv"
RECORDS = {
    "type": "array",
    "description": "every product listed on the page",
    "maxItems": 200,
    "items": {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "title": {"type": "string", "description": "the product's full name"},
            "price": {"type": "number", "description": "the price in USD, without the currency sign"},
            "url": {"type": "string", "format": "uri", "description": "the link to the product's page"},
        },
        "required": ["title", "price"],
    },
}

fx = FetchX(max_credits=60, spend_limit=MAX_PAGES * 60)
page = fx.fetch(url=START_URL, formats=["metadata"], extract={"schema": RECORDS})
rows, pages = [], 0
while True:
    pages += 1
    if not page.ok:
        print("stopped:", page.error_code, page.next_action)
        break
    rows.extend(page.extract or [])
    if pages >= MAX_PAGES or not page.has_next_page:
        break
    page = fx.next(page)

with open(OUT, "w", newline="", encoding="utf-8") as handle:
    writer = csv.DictWriter(handle, fieldnames=list(RECORDS["items"]["properties"]))
    writer.writeheader()
    writer.writerows(rows)
print(f"{len(rows)} records from {pages} pages in {OUT}; {fx.credits_spent} credits")
```

When the pages aren't linked by a next control, loop over the URL list from step 3 with `fx.fetch(url=..., ...)` instead of `fx.next(page)`, or send them all at once with `fx.run_batch(urls, defaults={"formats": ["metadata"], "extract": {"schema": RECORDS}})`.

Before handing the script over, add `expect` to its `fx.fetch` calls with text every good page shows, for example `expect={"text": "Add to basket"}`, so a wrong or empty page fails as `content_missing` and costs nothing instead of being charged. For a lookup crawler (one ID or search per request), a long run on one site, fast repeat lookups or data in the user's own account, follow [lessons.md](lessons.md).

## The free path on a computer

If the user has Claude Code or Cowork, the same crawler can be built for free from their own connection. The Studio kit often finds the site's own JSON API or the data in the page's HTML, and then each run costs nothing. FetchX is used only for sites that need it. Tell them how to start:

- **Claude Code:** run `/plugin install fetchx-studio --marketplace karthikbala/FetchX`, then ask for the same crawler.
- **Cowork:** add the FetchX Studio plugin, then ask for the same crawler.

The plugin's README has the one-time setup of the Studio kit.

Give them the contract JSON to paste, so nothing has to be asked twice.

## Rules for chat

- When credits or this connection's daily limit run out, FetchX's answer says so in `next_step`. Pass on its `tell_user` and `ask_user` with its link, and wait for the user: nothing was charged for the page that hit the limit. Don't push them to buy credits beyond that.
- Pages behind the user's own login aren't for chat. A crawler for them reads the pages through FetchX with a saved login the user creates there ([lessons.md](lessons.md), section 6), never with a password or token typed into the chat.
- Keep each page under the user's credit limit, and stop at the record count they asked for.
