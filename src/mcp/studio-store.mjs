// FetchX Studio's shared site knowledge and the kit file, in the platform
// database. Shared by every user, and about sites, never people:
//   studio_site_events  what users met on a site (a block, a coach step, a
//                       saved recipe): the domain, status codes, the bot-check
//                       vendor and what was tried. No pages, URLs, values,
//                       keys, projects or addresses. Kept 90 days.
//   studio_routes       routes that got past a blocked site, stripped of
//                       anything personal; a route that needs a login keeps
//                       only its route class and cost, never the recipe.
//   studio_kits         the Studio kit (one Python file) that studio_start
//                       hands out. Each release ships one (studio-kit/ here)
//                       and installs it at start; an operator can install
//                       another (`node src/operator.mjs studio-kit install`).
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const EVENT_DAYS = 90;
const MAX_KIT_BYTES = 8 * 1024 * 1024;
export const BUNDLED_KIT = fileURLToPath(new URL('./studio-kit/studio_kit.py', import.meta.url));

export async function initStudio(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS studio_site_events (
      id bigserial PRIMARY KEY,
      domain text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('start', 'blocked', 'coach', 'recipe_saved')),
      verdict text,
      vendor text,
      data jsonb NOT NULL DEFAULT '{}',
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS studio_site_events_domain ON studio_site_events (domain, id DESC);
    CREATE INDEX IF NOT EXISTS studio_site_events_at ON studio_site_events (at);
    CREATE TABLE IF NOT EXISTS studio_routes (
      id bigserial PRIMARY KEY,
      domain text NOT NULL,
      task_type text NOT NULL,
      fingerprint text NOT NULL,
      route_class text,
      tier integer,
      render text,
      fields jsonb NOT NULL DEFAULT '[]',
      credits_per_call double precision,
      reusable boolean NOT NULL,
      recipe jsonb,
      verified integer NOT NULL DEFAULT 1,
      failed integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      last_verified_at timestamptz,
      last_failed_at timestamptz,
      UNIQUE (domain, fingerprint),
      CHECK (reusable OR recipe IS NULL)
    );
    CREATE TABLE IF NOT EXISTS studio_kits (
      version text PRIMARY KEY CHECK (version ~ '^[0-9A-Za-z.+-]{1,64}$'),
      sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
      bytes integer NOT NULL,
      body bytea NOT NULL,
      installed_by text NOT NULL,
      installed_at timestamptz NOT NULL DEFAULT now()
    );
  `);
}

// A timestamp as Studio has always shown it: 2026-12-07T15:00:00+00:00.
export const utc = at => (at ? `${new Date(at).toISOString().slice(0, 19)}+00:00` : null);

const counts = values => {
  const out = new Map();
  for (const value of values) out.set(String(value), (out.get(String(value)) ?? 0) + 1);
  return Object.fromEntries([...out].sort((a, b) => b[1] - a[1]));
};

export class StudioKnowledge {
  constructor(pool) {
    this.pool = pool;
  }

  async log(domain, kind, {verdict = null, vendor = null, data = {}} = {}) {
    await this.pool.query('INSERT INTO studio_site_events (domain, kind, verdict, vendor, data) VALUES ($1, $2, $3, $4, $5)',
      [domain.toLowerCase(), kind, verdict, vendor, JSON.stringify(data)]);
  }

  // What other users met on this site: block counts by verdict and vendor, and when last seen.
  async site(domain, limit = 200) {
    const {rows} = await this.pool.query(`SELECT verdict, vendor, at FROM studio_site_events
      WHERE domain = $1 AND kind = 'blocked' AND id IN (SELECT id FROM studio_site_events WHERE domain = $1 ORDER BY id DESC LIMIT $2)
      ORDER BY id DESC`, [domain.toLowerCase(), limit]);
    const out = {reports: rows.length};
    if (rows.length) {
      out.verdicts = counts(rows.map(row => row.verdict));
      out.vendors = counts(rows.filter(row => row.vendor).map(row => row.vendor));
      out.last_seen = utc(rows[0].at);
    }
    return out;
  }

  // A verified route. The same route again counts as one more verification. Returns {id, created}.
  async saveRoute({domain, taskType, fingerprint, routeClass, tier, render, fields, creditsPerCall, reusable, recipe}) {
    const {rows: [row]} = await this.pool.query(`INSERT INTO studio_routes
        (domain, task_type, fingerprint, route_class, tier, render, fields, credits_per_call, reusable, recipe, last_verified_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
      ON CONFLICT (domain, fingerprint) DO UPDATE SET verified = studio_routes.verified + 1, last_verified_at = now(),
        credits_per_call = COALESCE(EXCLUDED.credits_per_call, studio_routes.credits_per_call)
      RETURNING id, (xmax = 0) AS created`,
    [domain.toLowerCase(), taskType, fingerprint, routeClass, tier, render, JSON.stringify([...fields].sort()), creditsPerCall, reusable,
      reusable ? JSON.stringify(recipe) : null]);
    return {id: Number(row.id), created: row.created};
  }

  // One more verification of a route, or one more failure. Only a route of
  // the site the report is about counts.
  async mark(routeId, domain, ok) {
    const {rowCount} = await this.pool.query(ok
      ? 'UPDATE studio_routes SET verified = verified + 1, last_verified_at = now() WHERE id = $1 AND domain = $2'
      : 'UPDATE studio_routes SET failed = failed + 1, last_failed_at = now() WHERE id = $1 AND domain = $2', [routeId, domain.toLowerCase()]);
    return rowCount > 0;
  }

  // Known routes for a site, most trusted first (verifications minus failures, then recency).
  async routes(domain, limit = 10) {
    const {rows} = await this.pool.query(`SELECT * FROM studio_routes WHERE domain = $1
      ORDER BY verified - 2 * failed DESC, COALESCE(last_verified_at, created_at) DESC, id DESC LIMIT $2`, [domain.toLowerCase(), limit]);
    return rows.map(row => ({...row, id: Number(row.id)}));
  }

  async prune() {
    await this.pool.query(`DELETE FROM studio_site_events WHERE at < now() - interval '${EVENT_DAYS} days'`);
  }
}

// The Studio kit: the file is a script whose VERSION line names its version.
export function readKit(body) {
  if (!Buffer.isBuffer(body) || body.length === 0 || body.length > MAX_KIT_BYTES) throw new Error(`the kit must be a file of 1 byte to ${MAX_KIT_BYTES / 1024 / 1024} MB`);
  const text = body.subarray(0, 4096).toString('utf8');
  if (!text.startsWith('#!/usr/bin/env python3') || !text.includes('FetchX Studio kit')) throw new Error('this is not a FetchX Studio kit file (studio_kit.py)');
  const version = /^VERSION = "([0-9A-Za-z.+-]{1,64})"$/m.exec(body.toString('utf8'))?.[1];
  if (!version) throw new Error('the kit file has no VERSION line');
  return {version, sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length};
}

export class StudioKits {
  constructor(pool) {
    this.pool = pool;
    this.cached = null;
  }

  // Installs a kit file and makes it the one studio_start hands out.
  async install(body, actor) {
    const kit = readKit(body);
    await this.pool.query(`INSERT INTO studio_kits (version, sha256, bytes, body, installed_by) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (version) DO UPDATE SET sha256 = EXCLUDED.sha256, bytes = EXCLUDED.bytes, body = EXCLUDED.body,
        installed_by = EXCLUDED.installed_by, installed_at = now()`, [kit.version, kit.sha256, kit.bytes, body, actor]);
    this.cached = null;
    return kit;
  }

  // The kit this release ships, installed when the database doesn't hold it
  // yet (a new release's kit becomes the one handed out). Going back to an
  // earlier kit with `use` holds until a release brings a new one.
  async installBundled(file = BUNDLED_KIT) {
    const body = await readFile(file);
    const kit = readKit(body);
    const {rows: [row]} = await this.pool.query('SELECT sha256 FROM studio_kits WHERE version = $1', [kit.version]);
    if (row?.sha256 === kit.sha256) return {...kit, installed: false};
    await this.install(body, 'release');
    return {...kit, installed: true};
  }

  // Hands out an installed kit again (going back to an earlier one).
  async use(version, actor) {
    const {rowCount} = await this.pool.query('UPDATE studio_kits SET installed_at = now(), installed_by = $2 WHERE version = $1', [version, actor]);
    if (!rowCount) throw new Error(`no kit ${version} is installed`);
    this.cached = null;
    return this.list();
  }

  async list() {
    const {rows} = await this.pool.query('SELECT version, sha256, bytes, installed_by, installed_at FROM studio_kits ORDER BY installed_at DESC, version');
    return rows.map((row, i) => ({...row, current: i === 0}));
  }

  // The kit studio_start hands out, with its file; null when none is
  // installed. Cached for a minute (an install in another process shows
  // within that).
  async current() {
    if (this.cached && Date.now() - this.cached.at < 60_000) return this.cached.kit;
    const {rows: [row]} = await this.pool.query('SELECT version, sha256, bytes, body FROM studio_kits ORDER BY installed_at DESC, version LIMIT 1');
    const kit = row ? {version: row.version, sha256: row.sha256, bytes: row.bytes, body: row.body} : null;
    this.cached = {at: Date.now(), kit};
    return kit;
  }
}
