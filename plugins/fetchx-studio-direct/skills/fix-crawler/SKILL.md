---
name: fix-crawler
description: Repair a FetchX Studio crawler that stopped working, returns empty or wrong records, or reaches a site that now needs FetchX to get the data. Use when a crawler built with FetchX Studio fails its checks, a run reports drift or "failed its checks", or the user says their crawler or scraper broke.
---

# Fix a broken FetchX Studio crawler

Sites change, so a crawler that passed verify can break later. Every run checks its own output: empty results, a changed shape, missing required fields, a bot check, or a jump in cost. A failed check points here.

## Find what broke

If `.fetchx-studio/kit` is missing, install the Studio kit first: call `studio_start` and run its `install` command (step 1 of the local path in [build-crawler](../build-crawler/SKILL.md)).

1. Run `.fetchx-studio/kit status` to see the saved contracts and recipes, and which ones failed their last run.
2. Read the failed run's signals from `.fetchx-studio/kit run <contract>`. Each task type says whether it passed, and why not.
3. Run `.fetchx-studio/kit start <contract> <task_type> --repair`. It opens a repair discovery that holds the old recipe and the last run's signals.
4. Run `.fetchx-studio/kit verify <old-recipe.json>` first, to see exactly what fails today. Don't change anything before this.

## Fix the smallest thing

Work down this list and stop at the first fix that passes verify:

| What verify says | Usual cause | Fix |
| --- | --- | --- |
| A field is empty or missing | The site renamed a class or a JSON key | `kit probe` the page again, read where the ground-truth values sit now, and update that field's path. |
| No records at all | The page moved its data to a script blob or an API | `kit probe`, then `kit find`. The data may now be in a different place on the same page. |
| 404, or a redirect to the home page | The URL pattern changed | Ask the user for a current page URL, then update `endpoint.url`. |
| 403, 429 or a bot check | The site started screening visitors | Run `kit blocked` and follow [the steps for sites that need FetchX](../build-crawler/references/blocked-sites.md). Ask the user before any FetchX step. |
| Only page 1 comes back | Paging changed | `kit diff` on page 1 and page 2, then update `pagination`. |
| Values don't match the ground truth | The user's values are out of date | Ask the user to read 2 to 4 current values off a real page, and update the contract. |

Climb the ladder again ([ladder.md](../build-crawler/references/ladder.md)) only if the old route is gone for good.

## Save it

1. `.fetchx-studio/kit verify <fixed-recipe.json>`. A pass saves the recipe and rewrites `crawlers/<contract>/crawl.py`.
2. If the fixed route goes through FetchX, call `save_recipe` with the `share` object verify printed, so the next user of this site gets the working route.
3. Tell the user what changed on the site, what you changed in the recipe, and whether the cost per page changed.

## Crawlers built in chat

A `crawl.py` written in chat uses FetchX's extraction, which reads each page by meaning rather than by selectors, so most site changes don't break it. If it stops returning records, read its `error_code` and `next_action`, sharpen the field descriptions, and run it again. If pages fail with `content_missing` while the page in a browser still shows the data, the site changed the text or element the script's `expect` looks for: point `expect` at what the page shows now. If runs got slower or cost more, check that each site's pages go back to back from a few workers, so FetchX reuses its open browser ([lessons](../build-crawler/references/lessons.md), sections 1 and 4). For a crawler that runs from the user's own connection, rebuild it with the kit on the user's computer ([the build-crawler skill](../build-crawler/SKILL.md)).
