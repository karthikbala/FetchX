---
name: build-crawler
description: Build a web crawler or scraper from the data the user wants, the cheapest reliable way, checked against values the user can see on a real page. Use when the user wants to crawl, scrape, monitor, track or collect data from a website (prices, listings, products, jobs, reviews, tables, search results), turn pages into a dataset, or get a script that collects it on a schedule.
---

# Build a crawler with FetchX Studio

The goal is a crawler that returns exactly the records the user asked for, from the cheapest route that works, proven against values the user read off a real page, and that runs again later with no LLM.

## Pick the path once

- **You can run commands on the user's computer** (Claude Code, Cowork, Codex, any agent with a terminal): use the **local path** below. It is free: the Studio kit fetches pages from the user's own connection. FetchX is needed only for a site that blocks it.
- **You can't** (chat in claude.ai or ChatGPT): use the **chat path** in [references/in-chat.md](references/in-chat.md). FetchX fetches the pages, so the first page asks the user to sign in to FetchX. New accounts get free trial credits, and failed pages are free.

Both paths start with the same interview.

## 1. The Data Contract: ask, don't guess

Ask these one at a time, in plain words, and skip what the user already told you:

1. What will the data be used for?
2. What is one record? For example, "one product as listed in the catalogue".
3. Which fields do they need, which are required, and what type is each one?
4. Which site, and which page shows this data today? Get the URL.
5. What changes between runs, such as search terms, IDs, dates or cities?
6. **Ground truth.** Ask them to open one real page and read you 2 to 4 values exactly as shown, such as a title and a price, with the page URL. Verification checks the records against these values, so don't skip this step. If the user has none yet, start without it, then add values read off the first probed page and confirm them with the user.
7. How often should it run? Keep every snapshot, or only the latest?
8. How many records per run, and is there a credit limit?

Write the answers as a contract JSON (format and example in [references/contract.md](references/contract.md)), show it to the user, and get a yes.

## 2. Local path: the Studio kit

1. Call `studio_start` and run its `install` command once per project. The command needs [uv](https://docs.astral.sh/uv/), checks the kit's SHA-256 and writes `.fetchx-studio/`. If `.fetchx-studio/kit` already exists, run `kit version` and reinstall only when it's older. In Codex, run kit commands with network access.
2. Run `.fetchx-studio/kit start contract.json`. It saves the contract, reads robots.txt, probes the start page from the user's connection, and says where each ground-truth value sits: CSS selectors, JSON paths in a script blob, or nowhere.
3. Climb the ladder and stop at the first tier that returns the data. See [references/ladder.md](references/ladder.md). Every kit command prints JSON that ends with `next`, so follow it.
4. Write the recipe ([references/recipes.md](references/recipes.md)) and run `.fetchx-studio/kit verify recipe.json`. A passing recipe is saved, and the standalone crawler is written to `crawlers/<contract>/crawl.py`. If verify fails, fix what its signals say and verify again.
5. Run `.fetchx-studio/kit run <contract>`. Records go to `crawlers/<contract>/output/`. If the user named a file, add `--save <file>` (.csv, .json or .jsonl).
6. Schedule it only if the user asks. `crawlers/<contract>/README.md` has the cron line.

## 3. When a site needs FetchX

A site needs FetchX when it answers the user's own connection with a check page or a refusal instead of the data, or when only a browser gets the data. Don't treat it as a dead end, and don't connect anything without the user's yes.

1. Run `.fetchx-studio/kit blocked`, then pass its `report` to `site_blocked`.
2. Tell the user that this site will need FetchX to get the data. Then say, in plain words: what the report found, what it means, any free option left (such as a HAR from their own browser), and what FetchX would cost per page, including the free trial. If someone already got the data from this site, `site_blocked` says how. Then ask one question: connect FetchX and go ahead?
3. Only after a yes, run `.fetchx-studio/kit connect start`. Show the user the link and the code. The FetchX page shows the same code, so they can check it, sign in or sign up, and approve. The key asks for a limit of 500 credits a day, which they can change on that page. Then run `.fetchx-studio/kit connect finish`. The key stays on their computer, and the Studio server never sees it.
4. Carry on with `--route residential`, or `kit recon <url>` for a real browser. After a step through FetchX, `coach` with the step's `studio_report` gives the next move.
5. When a recipe through FetchX passes verify, call `save_recipe` with the `share` object `kit verify` printed. It shares the route with the next user of that site, never the user's own values.

More on sites that need FetchX, the check services they use and what each one usually needs: [references/blocked-sites.md](references/blocked-sites.md).

## Rules

- Don't hand-write a scraper when the kit can build and verify one. A verified recipe beats a clever script.
- Never send the user's cookies or Authorization header (`--include-secrets`) without asking them first.
- Never build a route on bot-check clearance cookies (cf_clearance, datadome, _abck, _px and the like) or on the user's personal login.
- Never ask the user to paste a FetchX key into the chat.
- If robots.txt asks crawlers to stay off a page, tell the user. Going ahead is their call.
- Keep FetchX spend within the contract's `budget.discovery_credits`. Free steps cost nothing.

## Tell the user at the end

Report the tier and the endpoint, the cost per page (0 on the user's own connection), and where the crawler and its output are. Say how to run it and how to schedule it, and what was ruled out on the way.
