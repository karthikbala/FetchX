# Fetch Recipes

A recipe is how the crawler fetches one task type: the request, the route, the paging and where each field sits. `kit guide recipe` prints the full format and working examples, so check it when in doubt. Verification runs the recipe for up to 3 inputs and 2 pages, checks the records against the contract and looks for the ground-truth values. Only a recipe that passes is saved.

## A page's HTML (tier 1)

```json
{
  "domain": "books.toscrape.com",
  "task_type": "book.listing",
  "tier": 1,
  "endpoint": {"method": "GET", "url": "https://books.toscrape.com/"},
  "transport": {"route_class": "local", "render": "never"},
  "pagination": {"kind": "next_link", "next_link_path": "li.next a", "max_pages": 50},
  "extraction_path": {
    "format": "html",
    "records": "article.product_pod",
    "fields": {
      "title":  {"path": "h3 a@title"},
      "price":  {"path": "p.price_color", "transform": ["number"]},
      "rating": {"path": "p.star-rating@class", "transform": ["regex:star-rating (\\w+)", "word_number"]},
      "url":    {"path": "h3 a@href", "transform": ["absolute_url"]}
    }
  },
  "notes": "Server-rendered HTML, 20 books a page, next link in li.next."
}
```

## The page's own JSON API (tier 3)

```json
{
  "domain": "toscrape.com",
  "task_type": "quote.listing",
  "tier": 3,
  "endpoint": {"method": "GET", "url": "https://quotes.toscrape.com/api/quotes"},
  "transport": {"route_class": "local", "render": "never"},
  "pagination": {"kind": "page", "param": "page", "stop": "has_next == `false`", "max_pages": 20},
  "extraction_path": {
    "format": "json",
    "records": "quotes",
    "fields": {
      "text":   {"path": "text", "transform": ["unquote"]},
      "author": {"path": "author.name"},
      "tags":   {"path": "tags"}
    }
  },
  "notes": "The JSON API behind the /scroll page, 10 quotes a page, has_next flag."
}
```

## Fields at a glance

- **endpoint:** `method` and `url`, which may hold `{input}` placeholders that the contract's inputs fill. `body_template` holds a POST body, with placeholders allowed.
- **transport.route_class:** `local` (the user's connection, free), `auto`, `direct`, `datacenter` or `residential` (FetchX). `render` is `never` for tiers 1 to 4 and `always` for tier 5. `max_credits` caps each call.
- **minimal_headers:** only what `kit minimize` kept. Never a Cookie or a personal Authorization.
- **pagination.kind:** `none`, `page`, `offset`, `cursor` or `next_link`, with `param`, `start`, `step`, `cursor_path`, `next_link_path` (JMESPath for JSON, a CSS selector for HTML), `stop` (JMESPath that is true on the last page) and `max_pages`.
- **extraction_path.format:**
  - `html`: `records` is a CSS selector for each record.
  - `json`: `records` is a JMESPath to the list.
  - `json_in_html`: `blob` is the locator the probe gave, such as `script#__NEXT_DATA__`, then JMESPath inside it.
  - `fetchx_extract`: FetchX reads the fields from the page. It's paid and only for pages with no stable path. Notes must say why.
- **HTML paths:**
  - `h3 a@title` is an attribute of the first match.
  - `p.price` is the text of the first match.
  - `div.tags a::all` is every match, as a list.
  - `@href` is an attribute of the record element itself.
- **Transforms**, applied in order: `strip`, `lower`, `upper`, `number`, `int`, `cents_to_units`, `word_number`, `first`, `join`, `bool`, `unquote`, `absolute_url`, `regex:<pattern with one group>` and `default:<value>`.
- **auth_strategy.kind:** `none`, `static_headers` (public headers every visitor sends) or `session_handoff` (a token every visitor gets). Never the user's own login.
- **notes:** what was tried and why this route won. A tier 5 recipe must say why tiers 1 to 4 can't work.

## After verify passes

The kit writes `crawlers/<contract>/`:
- `crawl.py`: the standalone crawler. It needs no Studio and no LLM.
- the contract and the recipes
- `README.md`: how to run it and the cron line

Each run checks for drift: empty results, a changed shape, missing fields, walls and cost rises. A run that fails these checks marks the recipe degraded, and the fix-crawler skill repairs it.
