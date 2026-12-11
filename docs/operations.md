# Operations

## Running

The platform and the engine run as separate Compose projects, each with its own database, joined by the external Docker network `fetchx-internal` (create it once with `docker network create fetchx-internal`). The platform reaches the engine as `http://engine:8790`; the engine sends events to `http://platform-events:8789/internal/engine-events`. Neither of those ports is published to the host. Start the engine first; without it fetches answer 503 `unavailable` and everything else keeps working.

Run exactly one platform per database: it takes a PostgreSQL advisory lock at start and exits if it loses it. At start it creates any missing table (`Store.init`), then serves the public app on `PLATFORM_PORT` (8788) and the events listener on `PLATFORM_EVENTS_PORT` (8789). Every 30 seconds the reconciler looks up jobs still pending 30 seconds past their deadline: finished ones are settled from the engine, ones the engine never started are released. Every hour it deletes settlement rows older than 90 days; the engine deletes stored content after 7 days and job metadata after 90 on its own.

`GET /healthz` checks the process and the database. `node src/operator.mjs status` (inside the container) shows the engine's release and status, the last day's settled requests, settlements overdue for an event, and queued or abandoned webhooks.

Secrets: keep `platform.json`, the client token and database credentials out of Git, mode 0600, owned by UID 10001. Webhook secrets and queued webhook URLs are sealed with `sealingKey`; back up the key with the database, or the backup cannot be read.

## Staging on the same host

A second platform and engine can run next to production with their own Compose project names, databases and private network. Put these in each side's env file, next to the usual values: `FETCHX_IMAGE_TAG=staging`, `FETCHX_PORT=18788` and `FETCHX_INTERNAL_NETWORK=fetchx-staging-internal` for the platform, and `FETCHX_ENGINE_IMAGE_TAG=staging` and `FETCHX_INTERNAL_NETWORK=fetchx-staging-internal` for the engine. Then run `docker compose -p fetchx-staging …` and `docker compose -p fetchx-engine-staging …`. The image tags keep a staging build from replacing the image production runs.

## Deploying a release

Deploy only from a tag on `main` (platform tags are `release-YYYYMMDD-<sha>`, engine tags `engine-YYYYMMDD-<sha>`), after the full test suite passes. The two deploy independently while the contract version stays the same; a contract change ships in the engine first, accepting both versions, then in the platform.

1. **Back up.** A `pg_dump` of the database, plus `platform.json`. On porttrack this is `fetchx-backup.timer`; run it by hand before a release and check the archive.
2. **Build** the image from the tag and run the test suite inside it against a throwaway `gateway_test_*` database.
3. **Recreate the platform** (`docker compose up -d gateway`). Wait for `healthy` with no restarts; roll back to the previous image if it is not healthy within two minutes. Jobs that finish while it restarts are not lost: the engine retries their events, and the reconciler settles any it gives up on.
4. **Website.** Build and deploy `website/` to Pages after the platform, since the console needs the new API. Apply new `website/migrations` to both D1 databases first, and redeploy `wrangler.retention.jsonc` when `website/ops/` changed (on porttrack: `fx-cloudflare d1-migrate <tag> preview|production`, then `fx-cloudflare retention-worker <tag>`).

### Releasing from porttrack

Every release step runs on porttrack as root; no laptop is involved. Two helpers in `ops/porttrack/` are installed in `/usr/local/sbin`:

- `fx-git` tags, fetches and archives both repositories with a per-repository GitHub deploy key (`/root/.ssh/github-fetchx`, `/root/.ssh/github-fetchx-engine`, write access, so it can push tags). `sudo fx-git tag platform <sha> "<message>"` creates and pushes `release-YYYYMMDD-<sha7>` after checking the commit is on `main`; `sudo fx-git archive platform <tag> <file>` writes the tarball an image is built from. `snapshot` archives any branch for tests, never for deploys.
- `fx-cloudflare` deploys the Cloudflare parts from a release tag with the token in `/opt/crawling-platform/secrets/cloudflare/api-token` (Pages, Workers Scripts and D1 edit on the FetchX account). Wrangler runs in a Node container, and the token reaches only the deploy step, not the install or build. `website <tag>` deploys fetchx.ai (`--preview` deploys the staging branch); `deployments` and `rollback <id>` list and restore earlier Pages deployments; `payments-worker`, `retention-worker` and `d1-migrate` cover the rest. `verify` checks the token without changing anything.

Claude Code reaches porttrack through Remote Control, kept running by `ops/porttrack/claude-remote-control.service` so it comes back after a crash or reboot. SSH is only for emergencies.

The website build keeps `PUBLIC_PRODUCT_LAUNCH_READY=false` until the public launch is approved. To change a helper, change it here, then reinstall it with `install -m 755 -o root -g root`.

## Rollback

A release that changed no tables rolls back to the previous image. One that changed tables needs the pre-release backup restored into the database first, then the previous image; requests made in between are lost, and purchases made in between are re-applied from Stripe (`node src/stripe-reconcile-cli.mjs`).

## Status page and maintenance

The status page at https://fetchx.ai/status does not run on porttrack. A Cloudflare cron (the `fetchx-enquiry-retention` Worker, `website/ops/retention-worker.ts`, every minute) reads `GET https://app.fetchx.ai/v1/status` with a 10 s timeout and records it in the website's D1 database (`website/migrations/0003_status.sql`): a row per check for 7 days, a row per day for 90, outages it saw itself, and the notices. The page reads them through `/api/status`. One unanswered check is a blip; two in a row is shown as an outage, unless an active maintenance notice explains it. No check for five minutes shows "unknown". The monitor's own failures are in the Worker's logs (`status_check` events).

When the gateway itself is down (a restart, a crash), host nginx answers `503` with the API's error shape, code `unavailable` and `Retry-After: 30`, instead of its HTML 502 page: [`ops/nginx/fetchx-api-unavailable.conf`](../ops/nginx/fetchx-api-unavailable.conf), installed as `/etc/nginx/snippets/fetchx-api-unavailable.conf` and included in the `app.fetchx.ai` server block. Install it with `sudo install -m 644 ops/nginx/fetchx-api-unavailable.conf /etc/nginx/snippets/`, add the `include` line, then `sudo nginx -t && sudo systemctl reload nginx`. Reloading does not drop connections.

Browser sessions' WebSockets need host nginx to pass the upgrade on: [`ops/nginx/fetchx-browser-sessions.conf`](../ops/nginx/fetchx-browser-sessions.conf), installed as `/etc/nginx/snippets/fetchx-browser-sessions.conf` with `FETCHX_GATEWAY` set to the upstream the server block's `location /` uses, and included in the `app.fetchx.ai` server block above its `location ~ ^/(v1|v2|control)` (nginx tries regex locations in file order, so below it the /v1 location takes the WebSocket path). Cloudflare passes WebSockets on by default (zone setting Network > WebSockets). Install it before a release with browser sessions.

Planned maintenance:

1. At least a day ahead, post a maintenance notice in the admin portal's Status tab with its start, planned end, the components it touches and, if requests must stop, **Pause the API**. It shows on the status page as scheduled.
2. At the start time the pause takes effect by itself: every `/v1` route except `GET /v1/status` answers `503 maintenance` with `Retry-After` until the planned end (30 s to an hour). Requests already running finish. Add updates as you go; they show with their time.
3. Do the work. While the gateway restarts, nginx answers `503 unavailable`, and the status page keeps showing maintenance rather than an outage until 10 minutes past the planned end.
4. Resolve the notice. That ends the pause at once.

Incidents: post an incident notice with its impact (`minor` shows degraded, `major` an outage) and the components affected, add updates, and resolve it when it is over. Resolved notices stay on the status page for 90 days.

## Cloudflare in front of the API

Cloudflare proxies both `fetchx.ai` (the website and console, on Pages) and `app.fetchx.ai` (the API, through host nginx). The zone's Browser Integrity Check refuses some user agents outright with `403` and the body `error code: 1010`, among them Python's built-in `urllib` and Perl's LWP, so a customer's plain script never reached FetchX. FetchX accepts whatever client a customer uses, so `app.fetchx.ai`, which serves only the API, has that check turned off by a configuration rule; `fetchx.ai` keeps it.

The rule lives in [`ops/cloudflare/zone-rules.json`](../ops/cloudflare/zone-rules.json) and is applied with [`ops/cloudflare/zone_rules.py`](../ops/cloudflare/zone_rules.py), run as root on porttrack from a checkout of `main` (`sudo fx-git snapshot platform main /var/tmp/fx-main.tar.gz`, unpack it, then `sudo python3 -I ops/cloudflare/zone_rules.py plan` from there): `plan` shows what would change, `apply` adds or updates the file's rules, `remove` takes them out again. It only touches rules whose `ref` is in the file and keeps every other rule in the phase, including ones made in the dashboard. It uses the same token as `fx-cloudflare`, which needs **Zone > Zone > Read** and **Zone > Config Rules > Edit** on `fetchx.ai` for this. Change Cloudflare's zone settings here rather than in the dashboard, so the repository says what is live.

After any change in front of the API, run `python3 -I ops/cloudflare/check_api_clients.py` from anywhere. It needs no API key and charges nothing: each common client (urllib, requests, httpx, curl, Node, Go, Java, Perl, no user agent at all) calls `GET /healthz` and a keyless `POST /v1/fetch`, and it exits 1 if Cloudflare answers any of them instead of FetchX.

## MCP host

FetchX's MCP server and its OAuth sign-in run in the gateway and answer on `mcp.fetchx.ai` (config `mcp`, see [configuration](configuration.md#mcp)). Live since 2026-12-04 (release-20261204-c437ebc). Turning it on for the first time:

1. DNS: a proxied record for `mcp.fetchx.ai` pointing where `app.fetchx.ai` points (an A record to the same server). The porttrack Cloudflare token can't edit DNS; add it in the dashboard.
2. nginx and certificate: [`ops/nginx/fetchx-mcp.conf`](../ops/nginx/fetchx-mcp.conf) as `/etc/nginx/sites-available/fetchx-mcp`, linked into `sites-enabled`. `app.fetchx.ai`'s certificate covers only that name, so `mcp.fetchx.ai` has its own Let's Encrypt certificate from the same webroot: install the port-80 server first, reload, run the `certbot certonly` line in the file's header, then add the 443 server and `sudo nginx -t && sudo systemctl reload nginx`. `certbot.timer` renews it; `sudo certbot renew --dry-run --cert-name mcp.fetchx.ai` checks renewal.
3. Cloudflare: apply [`ops/cloudflare/zone-rules.json`](../ops/cloudflare/zone-rules.json) (below), which turns Browser Integrity Check off for `mcp.fetchx.ai` too. Claude connects from 160.79.104.0/21 and must reach discovery, registration and the token endpoint within 10 seconds.
4. Config: add the `mcp` block to `secrets/platform.json` and restart the gateway.
5. Check: `curl -si https://mcp.fetchx.ai/mcp -X POST` answers `401` with `WWW-Authenticate: Bearer resource_metadata=...` (and `/mcp/read` the same, naming `/.well-known/oauth-protected-resource/mcp/read`), and `https://mcp.fetchx.ai/.well-known/oauth-authorization-server` answers the metadata. Then `claude mcp add --transport http fetchx https://mcp.fetchx.ai/mcp` and sign in.

A sign-in is a key in the app's own project (named after the app), so the console lists it with the project's keys; revoking that key ends the sign-in. Tokens are stored hashed (`control_oauth_grants`); registered clients are in `control_oauth_clients` and go after 90 unused days.

## FetchX Studio kit

FetchX Studio's free tools (`studio_start`, `site_blocked`, `coach`, `save_recipe`) run in the gateway. Their shared site knowledge is in the platform database: `studio_site_events` (what users met on a site: domain, status codes, bot-check vendor, what was tried; deleted after 90 days) and `studio_routes` (routes that got past a blocked site, stripped of anything personal; a route that needs a login keeps no recipe). Nothing in either names a user, project, key or address.

`studio_start` hands out the Studio kit: one Python file that the user's coding agent runs on the user's own computer, served at `https://mcp.fetchx.ai/kit/studio_kit.py` (and `/kit/version.json`). Each release ships one, `src/mcp/studio-kit/studio_kit.py` with its `version.json`, and the gateway installs it when it starts if the database doesn't hold that version yet (the log says `studio_kit_installed:<version>`; `studio_kit_install_failed:<why>` if it couldn't). Until a kit is installed, `studio_start` and the download answer `studio_kit_unavailable`.

To ship a new kit, build it in a FetchX Studio checkout with Python 3.10+, `fetchx-sdk<0.3` and `pydantic`, copy both files over the ones in `src/mcp/studio-kit/`, set `built_from` in `version.json` to the Studio commit, and release FetchX:

```
python -m studio.kit.build out/                     # in the Studio checkout: out/studio_kit.py and out/version.json
```

The platform suite (`test/studio.test.mjs`) checks that the file matches `version.json`. After the deploy, `curl -s https://mcp.fetchx.ai/kit/version.json` shows the version and SHA-256 from `version.json`.

Operators can also hand out another kit without a release, inside the platform container (the newest install is handed out within a minute):

```
sudo docker exec -i crawling-platform-gateway-1 node src/operator.mjs studio-kit install - < out/studio_kit.py
sudo docker exec crawling-platform-gateway-1 node src/operator.mjs studio-kit list
sudo docker exec crawling-platform-gateway-1 node src/operator.mjs studio-kit use <version>   # back to an earlier kit
```

Going back with `use` holds across restarts until a release ships a kit with a new version.

## Directory review accounts

The people who review FetchX Studio for the Claude and ChatGPT directories can't use email codes, magic links or MFA, so they get a review account: a password sign-in at `https://fetchx.ai/login/review` (not linked from the public sign-in page). Only an operator makes one, and only for an email that has no FetchX account yet. Inside the platform container:

```
node src/operator.mjs review-accounts create review@fetchx.ai 2000 45   # credits added to the trial, days until it ends (max 20,000 and 90)
node src/operator.mjs review-accounts list
node src/operator.mjs review-accounts reset review@fetchx.ai 30         # new password (and a new end date); signs every session out
node src/operator.mjs review-accounts end review@fetchx.ai              # no more sign-ins, sessions end, the workspace's keys are revoked
```

`create` and `reset` print the generated password once (25 characters, kept only as a scrypt hash); paste it straight into the directory's review form and keep it out of chats and tickets. The account's workspace is capped: its trial plus the credits added (an audited adjustment), and checkout is off for it. Sessions never outlive the account's end date. Sign-in attempts are limited to 20 per 15 minutes per address and per IP. End the account once the listing is approved.

The reviewer signs in at `/login/review` first, then connects FetchX Studio in the app and approves the request on the Connect page. A reviewer sent to sign in from the Connect page can open `/login/review` in the same tab and is taken back to the request.

## Incidents

- **Every call answers 503 `maintenance`:** a maintenance notice that pauses the API is active. Resolve it in the admin portal's Status tab, or wait for its planned end.
- **A client gets `403` with `error code: 10xx` (plain text, not JSON):** Cloudflare refused it before FetchX saw it. Run `ops/cloudflare/check_api_clients.py` to see which clients, and `zone_rules.py plan` to check the rules in [Cloudflare in front of the API](#cloudflare-in-front-of-the-api) are still live.
- **Every fetch answers 503 `unavailable`:** the engine is down, unreachable on `fetchx-internal`, or refuses the service token. `operator.mjs status` shows which; the platform logs `engine_unavailable` with the cause.
- **Charges lag behind results:** events are not arriving. Check `overdue_settlements` in `operator.mjs status`, the engine's `events.undelivered`, and that both sides hold the same event key. The reconciler settles overdue jobs from the engine meanwhile.
- **A site that suddenly fails, browser or captcha problems:** these are engine incidents; see the engine's operations guide and the admin portal's site and rule pages.
- **Captcha, proxy or VM spend, or one customer using too much:** the admin portal's Budgets tab shows every budget, the engine's and the platform's, and how much of each is used. Changes apply at once, without a restart. See [budgets](budgets.md).
- **A customer disputes a charge:** the request's `attempts` and `credits.charged` are in `GET /v1/fetch/{id}` for 90 days; correct the balance with `operator.mjs credits`.
