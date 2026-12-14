# The Data Contract

The contract is the user's answer, written down. Every later step checks against it: discovery looks for the ground-truth values, verification checks records against the fields, and later runs flag drift from it.

## Shape

```json
{
  "name": "books-catalogue",
  "purpose": "Track title, price and rating of every book in the catalogue",
  "record": "one book as listed in the catalogue",
  "fields": {
    "title":  {"type": "string",  "required": true, "description": "Full book title"},
    "price":  {"type": "number",  "required": true, "description": "Price in GBP"},
    "rating": {"type": "integer", "description": "Star rating, 1 to 5"},
    "url":    {"type": "url",     "description": "Book page"}
  },
  "task_types": [
    {"name": "book.listing", "domain": "books.toscrape.com", "start_url": "https://books.toscrape.com/",
     "description": "The paginated catalogue"}
  ],
  "schedule": "0 6 * * *",
  "budget": {"credits_per_run": 60, "discovery_credits": 100},
  "ground_truth": [
    {"url": "https://books.toscrape.com/", "values": ["A Light in the Attic", "£51.77"]}
  ]
}
```

## Rules

- **name:** lowercase words joined by hyphens. It names the crawler's folder.
- **record:** say what a record is in one plain sentence. For example, "one hotel room offer for one night" is clearer than "hotels".
- **fields:** each field has a type: `string`, `number`, `integer`, `boolean`, `date`, `datetime`, `url` or `array`. Mark the ones every record must have as `required`. Field names are what the output columns will be called, so use the user's words.
- **task_types:** add one for each kind of fetch, named like `hotel.listing` (find the items) and `hotel.details` (one item's page). A task that needs another task's output names it in `inputs_from`. Most crawlers have one or two.
- **ground_truth:** 2 to 4 values copied exactly as the page shows them, with that page's URL. Prefer values that are distinctive (a full title, a price with its currency sign) over common words. These values are the proof that the crawler reads the right thing.
- **schedule:** a cron line, only if the user wants repeated runs. `history` can be `snapshots` (the default, keeps every run) or `latest`.
- **budget:** `discovery_credits` caps what finding the route may spend on FetchX (free routes cost 0). `credits_per_run` caps each later run.

## Good questions when the user is vague

- "Show me one page where you see this data." A URL beats a description.
- "Is it every item, or only ones matching something?" This tells you whether the inputs are search terms or the whole list.
- "Do you need the details page for each item, or is the list enough?" A list-only crawler is often 10 to 50 times cheaper.
- "What's a value you'd check by eye to trust the output?" That value is a ground-truth candidate.
