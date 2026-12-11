import test from 'node:test';
import assert from 'node:assert/strict';
import {CATEGORIES, PAGES} from '../scripts/benchmark/pages.mjs';
import {score, summarize, wilson} from '../scripts/benchmark/summary.mjs';

const page = {id: 'shop', category: 'protected', url: 'https://www.shop.example/s?q=lamp', markers: ['lamp'], minWords: 5};
const answer = (extra = {}) => ({id: 'f1', status: 'succeeded', page_status: 'content', data: {markdown: 'Lamp one two three four five six'},
  credits: {charged: 30, breakdown: {step: 'browser_residential', step_credits: 25, captcha_credits: 0, traffic_mb: 1.2, traffic_credits: 5}}, ...extra});

test('benchmark pages are public https pages with unique ids, in a known category, each with a marker', () => {
  assert.equal(new Set(PAGES.map(entry => entry.id)).size, PAGES.length);
  for (const entry of PAGES) {
    assert.ok(CATEGORIES.some(category => category.id === entry.category), entry.id);
    assert.equal(new URL(entry.url).protocol, 'https:', entry.id);
    assert.ok(entry.markers.length && entry.minWords > 0, entry.id);
  }
});

test('a page counts as read only with success, the site\'s content, its marker and enough words; a miss says why', () => {
  const read = score(page, answer(), {latencyS: 12.34, http: 200});
  assert.deepEqual({read: read.read, why: read.why, latency: read.latency_s, credits: read.credits, step: read.step, words: read.words},
    {read: true, why: null, latency: 12.3, credits: 30, step: 'browser_residential', words: 7});
  assert.equal(score(page, answer({status: 'failed', error: {code: 'blocked'}, credits: {charged: 0}}), {latencyS: 1, http: 200}).why, 'failed: blocked');
  assert.equal(score(page, answer({page_status: 'challenge'}), {latencyS: 1, http: 200}).why, 'page_status challenge');
  assert.equal(score(page, answer({data: {markdown: 'Access denied, please verify you are human today'}}), {latencyS: 1, http: 200}).why, 'marker missing');
  assert.equal(score(page, answer({data: {markdown: 'Lamp'}}), {latencyS: 1, http: 200}).why, 'only 1 words');
  assert.equal(score(page, null, {latencyS: 200, http: 0}).why, 'failed: http 0');
  // An unmetered key is charged nothing: the cost comes from the breakdown, capped at the reservation.
  const unmetered = answer({credits: {charged: 0, max: 40, breakdown: {step: 'browser_residential', step_credits: 25, captcha_credits: 10, traffic_credits: 10}}});
  assert.equal(score(page, unmetered, {latencyS: 1, http: 200}).credits, 40);
});

test('the summary spreads every charge over the pages read, per category and overall, and names sites not results', () => {
  const rows = [score(page, answer(), {latencyS: 10, http: 200}), score(page, answer(), {latencyS: 20, http: 200}),
    score(page, answer({data: {markdown: 'blocked'}}), {latencyS: 30, http: 200}), score(page, answer({status: 'failed', credits: {charged: 0}}), {latencyS: 5, http: 200})];
  const summary = summarize(rows, {pages: [page], startedAt: 's', finishedAt: 'f', api: 'https://app.fetchx.ai', release: 'r', rounds: 4,
    usdPerCredit: 20 / 150_000, pack: {credits: 150_000, usd: 20}});
  assert.equal(summary.overall.read, 2);
  const withLost = summarize([...rows, {...score(page, null, {latencyS: 400, http: 0}), unresolved: true}], {pages: [page], startedAt: 's',
    finishedAt: 'f', api: 'a', release: null, rounds: 4, usdPerCredit: 20 / 150_000, pack: {credits: 150_000, usd: 20}});
  assert.deepEqual([withLost.run.requests, withLost.run.unresolved, withLost.overall.read_pct], [4, 1, 50], 'a lost answer is counted apart');
  assert.equal(summary.overall.read_pct, 50);
  assert.equal(summary.overall.p50_s, 15);
  assert.equal(summary.overall.credits_per_read, 45, '90 credits charged (one for a page that was not read) over 2 pages read');
  assert.equal(summary.overall.usd_per_1000_reads, 6);
  assert.deepEqual(summary.categories.map(category => [category.id, category.sites]), [['protected', ['shop.example']]]);
  assert.deepEqual(summary.steps, [{step: 'browser_residential', read: 2}]);
  assert.deepEqual(wilson(0, 0), null);
  assert.deepEqual(wilson(10, 10), [72.2, 100]);
});
