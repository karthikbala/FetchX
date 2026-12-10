import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:4328';
const out = process.env.TEST_OUTPUT_DIR || '.local/browser-reports';
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
const page = await context.newPage();
const project = { id: 'cp_00000000-0000-4000-8000-000000000001', name: 'INR fixture' };
const packs = {
  inr: [17500, 75000, 180000, 900000].map((amount_minor, index) => ({ id: ['credits-10000-inr', 'credits-50000-inr', 'credits-150000-inr', 'credits-1000000-inr'][index], name: ['10,000 credits', '50,000 credits', '150,000 credits', '1,000,000 credits'][index], amount_minor, currency: 'inr', credits: [10000, 50000, 150000, 1000000][index], saving: [null, '14.3%', '31.4%', '48.6%'][index] })),
  usd: [200, 800, 2000, 10000].map((amount_minor, index) => ({ id: ['credits-10000', 'credits-50000', 'credits-150000', 'credits-1000000'][index], name: ['10,000 credits', '50,000 credits', '150,000 credits', '1,000,000 credits'][index], amount_minor, currency: 'usd', credits: [10000, 50000, 150000, 1000000][index], saving: [null, '20%', '33.3%', '50%'][index] })),
};
let market = 'inr', pending = null, available = 0, missingCatalog = false, pausedCatalog = false, mixedCatalog = false, cardOption = false, abortFirst = true, cancellable = false;
let delayPricing, releasePricing;
const purchases = [], posts = [], hosted = [], errors = [], external = [], cancels = [];
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => { const url = new URL(request.url()); if (url.origin !== base && url.origin !== 'https://checkout.stripe.com') external.push(url.origin); });
await page.route('https://checkout.stripe.com/**', async route => {
  hosted.push(route.request().url());
  return route.fulfill({ status: 303, headers: { Location: base + '/app/billing?checkout=success' } });
});
await page.route('**/api/pricing', async route => {
  if (delayPricing) await delayPricing;
  return route.fulfill({ json: { currency: market, payment_method: market === 'inr' ? 'upi' : 'card', trial_credits: 1000, plans: packs[market] } });
});
await page.route('**/api/control/**', async route => {
  const request = route.request(), path = new URL(request.url()).pathname.slice('/api/control'.length);
  const send = (json, status = 200) => route.fulfill({ status, json });
  if (path === '/status') return send({ enabled: true, mail_configured: true });
  if (path === '/session') return send({ user: { email: 'inr-fixture@example.test' }, csrf_token: 'synthetic-csrf', workspace: { id: 'cw_00000000-0000-4000-8000-000000000001' }, projects: [project] });
  if (path === '/projects/' + project.id) return send({ project });
  if (path === '/projects/' + project.id + '/keys') return send({ keys: [] });
  if (path === '/projects/' + project.id + '/fetch') return send({ items: [], next_cursor: null });
  const balance = { credits: 1000 + available, reserved: 0, available: 1000 + available, trial: 1000, purchased: available, held: false };
  if (path.endsWith('/usage')) return send({ balance: { credits: balance.available, trial: 1000, purchased: available, reserved: 0, payment_hold: false }, used: { credits: 0, succeeded: 0, failed: 0, captcha_solved: 0 }, by_step: [], daily: [] });
  // cardOption: a gateway that lets India pay by card in USD too, listing both currencies.
  const offered = cardOption && market === 'inr' ? ['inr', 'usd'] : [market];
  const catalog = offered.flatMap(currency => packs[currency].map(plan => cardOption ? { ...plan, payment_method: currency === 'inr' ? 'upi' : 'card' } : plan));
  if (path === '/workspace/billing') return send({ balance, prices: { http: 1 }, usage: { credits: 0, by_project: [] }, stripe: {
    mode: 'live', currency: market, ...(cardOption ? { currencies: offered } : {}),
    plans: missingCatalog ? [] : [...catalog, ...(mixedCatalog ? [packs.usd[0]] : [])].map(plan => ({ ...plan, can_purchase: !pausedCatalog })), purchases,
    pending_checkout: pending && !['paid', 'failed', 'expired'].includes(pending.state) ? { ...pending, idempotency_key: pending.key, plan_id: pending.plan.id, currency: pending.plan.currency, amount_minor: pending.plan.amount_minor, credits: pending.plan.credits } : null,
    can_checkout: !pausedCatalog && (!pending || ['paid', 'failed', 'expired'].includes(pending.state)), can_resume_checkout: !!pending && ['awaiting_payment', 'creating'].includes(pending.state),
    ...(cancellable && pending && ['awaiting_payment', 'creating'].includes(pending.state) ? { can_cancel_checkout: true } : {}),
    ...(missingCatalog || pausedCatalog ? { checkout_unavailable_reason: 'stripe_currency_unavailable' } : {}),
  } });
  if (path === '/workspace/billing/stripe/checkout' && request.method() === 'POST') {
    const body = request.postDataJSON();
    assert.deepEqual(Object.keys(body).sort(), ['idempotency_key', 'plan_id']);
    assert.equal(request.headers()['x-csrf-token'], 'synthetic-csrf');
    const saved = pending && !['paid', 'failed', 'expired'].includes(pending.state);
    const plan = saved ? pending.plan : catalog.find(plan => plan.id === body.plan_id);
    assert.ok(plan);
    assert.ok(saved || !pausedCatalog, 'Paused prices cannot create a fresh checkout');
    if (saved) assert.equal(body.idempotency_key, pending.key);
    else pending = { key: body.idempotency_key, plan, state: 'awaiting_payment' };
    assert.equal(body.plan_id, plan.id);
    posts.push({ ...body, currency: plan.currency });
    if (abortFirst) { abortFirst = false; return route.abort('failed'); }
    return send({ mode: 'live', state: pending.state, plan_id: plan.id, currency: plan.currency, amount_minor: plan.amount_minor, credits: plan.credits,
      checkout_url: 'https://checkout.stripe.com/g/pay/cs_live_InrSynthetic#fixture' });
  }
  if (path.endsWith('/cancel') && request.method() === 'POST') {
    assert.ok(cancellable);
    assert.equal(path, `/workspace/billing/stripe/checkout/${pending.key}/cancel`);
    assert.deepEqual(request.postDataJSON(), {});
    assert.equal(request.headers()['x-csrf-token'], 'synthetic-csrf');
    cancels.push({ key: pending.key, plan_id: pending.plan.id });
    pending.state = 'expired';
    return send({ mode: 'live', state: 'expired', plan_id: pending.plan.id, currency: pending.plan.currency, amount_minor: pending.plan.amount_minor, credits: pending.plan.credits });
  }
  if (path.includes('/billing/stripe/checkout/')) {
    assert.equal(path.split('/').at(-1), pending.key);
    return send({ mode: 'live', state: pending.state, plan_id: pending.plan.id, currency: pending.plan.currency, amount_minor: pending.plan.amount_minor, credits: pending.plan.credits });
  }
  return send({ error: { code: 'not_found', message: 'Fixture endpoint unavailable.' } }, 404);
});
const stripe = name => page.locator(`[data-stripe-${name}]`);
const go = path => page.goto(base + path);
async function openHostedCheckout(button, visits) {
  // The hosted request starts before the return document and automatic status
  // lookup finish. Observe that navigation before advancing the payment fixture.
  await Promise.all([
    page.waitForEvent('framenavigated', { predicate: frame => {
      if (frame !== page.mainFrame() || hosted.length !== visits) return false;
      // Billing removes the checkout query with replaceState during startup.
      const returned = new URL(frame.url());
      return returned.origin === base && returned.pathname === '/app/billing';
    } }),
    button.click(),
  ]);
  await expect.poll(() => hosted.length).toBe(visits);
  await expect(stripe('status')).toContainText('Payment confirmation is processing');
}
try {
  delayPricing = new Promise(resolve => { releasePricing = resolve; });
  await go('/pricing');
  await expect(page.locator('[data-pricing-status]')).toHaveText('Prices in USD · Checking local currency…');
  const loading = await page.locator('[data-local-pricing]').innerText();
  assert.ok(loading.includes('$2') && loading.includes('$0.20 per 1,000 credits') && loading.includes('Save 50%'), 'Initial HTML must server-render default USD pack prices for crawlers');
  assert.ok(!loading.includes('₹'), 'Initial HTML must not show INR before local pricing loads');
  releasePricing(); delayPricing = null;
  await expect(page.locator('[data-local-pricing]')).toHaveAttribute('data-pricing-currency', 'inr');
  await expect(page.locator('[data-pricing-status]')).toHaveText('Prices in INR · Pay with UPI, or by card in USD');
  for (const [credits, price, rate, discount] of [[10000, '₹175', '₹17.50 per 1,000 credits', ''], [50000, '₹750', '₹15.00 per 1,000 credits', 'Save 14%'], [150000, '₹1,800', '₹12.00 per 1,000 credits', 'Save 31%'], [1000000, '₹9,000', '₹9.00 per 1,000 credits', 'Save 48%']]) {
    const card = page.locator(`[data-pricing-credits="${credits}"]`);
    await expect(card.locator('[data-pricing-amount]')).toHaveText(price);
    await expect(card.locator('[data-pricing-rate]')).toHaveText(rate);
    if (discount) await expect(card.locator('[data-pricing-saving]')).toHaveText(discount);
    else await expect(card.locator('[data-pricing-saving]')).toBeHidden();
    await expect(card.locator('[data-pricing-link]')).toHaveAttribute('href', `/signup?plan=credits-${credits}-inr`);
  }
  assert.ok(!(await page.locator('[data-local-pricing]').innerText()).includes('$'));
  await expect(page.locator('[data-estimate-pack]')).toHaveText('The 1,000,000-credit pack (₹9,000) lasts about 5 months at this rate.');
  await expect(page.locator('[data-estimate-link]')).toHaveAttribute('href', '/signup?plan=credits-1000000-inr');
  for (const width of [320, 360, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `INR pricing overflow at ${width}`);
    const audit = await new AxeBuilder({ page }).include('[data-local-pricing]').include('[data-credit-estimator]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    assert.deepEqual(audit.violations, []);
    await page.screenshot({ path: `${out}/inr-pricing-${width}.png`, fullPage: true });
  }
  await page.getByRole('link', { name: 'Buy 50,000 credits', exact: true }).click();
  await expect(page.locator('[data-auth-plan-name]')).toHaveText('50,000 credits for ₹750');
  await expect(page.locator('.pp-auth-switch')).toHaveAttribute('href', /plan=credits-50000-inr$/);
  await go('/app/billing?plan=credits-10000-inr');
  await expect(stripe('mode-help')).toContainText('Pick a pack and pay once with UPI in Stripe Checkout. Prices are in INR');
  await expect(stripe('methods')).toBeHidden();
  await expect(stripe('plans')).toContainText('₹175');
  await expect(stripe('plans')).toContainText('Save 14%');
  assert.ok(!(await stripe('plans').innerText()).includes('$'));
  await page.locator('[data-stripe-plan="credits-10000-inr"]').click();
  await expect(stripe('error')).toContainText('Checkout could not be confirmed');
  pausedCatalog = true;
  await page.locator('[data-refresh-workspace]').click();
  await expect(stripe('plans').locator('.pp-stripe-plan')).toHaveCount(4);
  await expect(stripe('plans')).toContainText('₹175');
  for (const button of await stripe('plans').locator('[data-stripe-plan]').all()) await expect(button).toBeHidden();
  await stripe('check').click();
  await expect(stripe('resume')).toContainText('Resume saved INR checkout');
  const firstKey = posts[0].idempotency_key;
  await openHostedCheckout(stripe('resume'), 1);
  assert.equal(posts[1].idempotency_key, firstKey);
  assert.equal(available, 0);
  assert.equal(posts[1].currency, 'inr', 'Paused INR checkout recovery keeps its original currency');
  pausedCatalog = false;
  pending.state = 'failed';
  await stripe('check').click();
  await expect(stripe('status')).toContainText('Payment failed. No credits were added.');
  await expect(page.locator('[data-credit-purchased]').first()).toHaveText('0');
  await expect(page.locator('[data-stripe-plan="credits-10000-inr"]')).toBeEnabled();
  await openHostedCheckout(page.locator('[data-stripe-plan="credits-10000-inr"]'), 2);
  assert.notEqual(posts[2].idempotency_key, firstKey);
  pending.state = 'paid'; available = 10000;
  purchases.push({ ...pending.plan, plan_id: pending.plan.id, status: 'paid', paid_at: '2026-11-05T12:00:00Z' });
  await stripe('check').click();
  await expect(stripe('status')).toContainText('Payment confirmed. Your balance has been updated.');
  await expect(stripe('purchases')).toContainText('₹175 · Paid');
  await expect(page.locator('[data-credit-purchased]').first()).toHaveText('10,000');
  pausedCatalog = true;
  await page.locator('[data-refresh-workspace]').click();
  await expect(stripe('status')).toContainText('INR checkout is currently unavailable');
  await expect(stripe('plans').locator('.pp-stripe-plan')).toHaveCount(4);
  await expect(stripe('plans')).toContainText('₹175');
  await expect(stripe('plans')).toContainText('Save 48%');
  for (const button of await stripe('plans').locator('[data-stripe-plan]').all()) await expect(button).toBeHidden();
  assert.equal(posts.length, 3, 'Displaying paused INR prices must not create checkout');
  assert.ok(!(await stripe('plans').innerText()).includes('$'));
  pausedCatalog = false; missingCatalog = true;
  await page.locator('[data-refresh-workspace]').click();
  await expect(stripe('status')).toContainText('INR checkout is currently unavailable');
  await expect(stripe('plans')).toBeEmpty();
  assert.ok(!(await stripe('billing').innerText()).includes('$'));
  missingCatalog = false; mixedCatalog = true;
  await page.locator('[data-refresh-workspace]').click();
  await expect(stripe('billing')).toBeHidden();
  mixedCatalog = false; market = 'usd';
  await go('/pricing');
  await expect(page.locator('[data-local-pricing]')).toHaveAttribute('data-pricing-currency', 'usd');
  await expect(page.locator('[data-pricing-credits="10000"] [data-pricing-amount]')).toHaveText('$2');
  assert.ok(!(await page.locator('[data-local-pricing]').innerText()).includes('₹'));
  await go('/app/billing');
  await expect(stripe('mode-help')).toContainText('Pick a pack and pay once by card in Stripe Checkout. Prices are in USD');
  await expect(stripe('plans')).toContainText('Buy for $2');
  await expect(stripe('purchases')).toContainText('₹175 · Paid');
  await openHostedCheckout(page.locator('[data-stripe-plan="credits-10000"]'), 3);
  const originalUsdKey = pending.key;
  market = 'inr'; missingCatalog = true;
  await go('/app/billing');
  await expect(stripe('resume')).toContainText('Resume saved USD checkout');
  await openHostedCheckout(stripe('resume'), 4);
  assert.equal(pending.key, originalUsdKey, 'Country changes must recover the original checkout without replacing its currency or key');
  assert.equal(posts.at(-1).currency, 'usd');
  // India chooses UPI in INR or card in USD.
  pending.state = 'expired'; missingCatalog = false; cardOption = true;
  await go('/app/billing');
  await expect(stripe('methods')).toBeVisible();
  await expect(page.getByRole('radio', { name: /^UPI/ })).toBeChecked();
  await expect(stripe('mode-help')).toContainText('Pick a pack and pay once with UPI in Stripe Checkout. Prices are in INR');
  await expect(stripe('plans').locator('.pp-stripe-plan')).toHaveCount(4);
  await expect(stripe('plans')).toContainText('Save 14%');
  assert.ok(!(await stripe('plans').innerText()).includes('$'));
  await page.getByRole('radio', { name: /^Card/ }).check();
  await expect(stripe('mode-help')).toContainText('Pick a pack and pay once by card in Stripe Checkout. Prices are in USD');
  await expect(stripe('plans').locator('.pp-stripe-plan')).toHaveCount(4);
  await expect(stripe('plans')).toContainText('Buy for $2');
  await expect(stripe('plans')).toContainText('Save 50%');
  assert.ok(!(await stripe('plans').innerText()).includes('₹'));
  for (const width of [320, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Payment choice overflow at ${width}`);
    const audit = await new AxeBuilder({ page }).include('[data-stripe-billing]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    assert.deepEqual(audit.violations, []);
    await page.screenshot({ path: `${out}/inr-card-choice-${width}.png`, fullPage: true });
  }
  await openHostedCheckout(page.locator('[data-stripe-plan="credits-10000"]'), 5);
  assert.equal(posts.at(-1).plan_id, 'credits-10000'); assert.equal(posts.at(-1).currency, 'usd');
  await expect(stripe('resume')).toContainText('Resume saved USD checkout');
  // A pack named in the link opens its own currency.
  pending.state = 'expired';
  await go('/app/billing?plan=credits-50000');
  await expect(page.getByRole('radio', { name: /^Card/ })).toBeChecked();
  await expect(page.locator('[data-stripe-plan="credits-50000"]')).toBeVisible();
  await go('/app/billing?plan=credits-50000-inr');
  await expect(page.getByRole('radio', { name: /^UPI/ })).toBeChecked();
  await expect(page.locator('[data-stripe-plan="credits-50000-inr"]')).toBeVisible();
  // A saved INR checkout no longer locks the buyer in: choosing card or another pack replaces it.
  pending.state = 'expired'; cancellable = true;
  await go('/app/billing?plan=credits-10000-inr');
  await openHostedCheckout(page.locator('[data-stripe-plan="credits-10000-inr"]'), 6);
  const savedInr = pending.key;
  await go('/app/billing');
  await expect(stripe('status')).toContainText('Your saved INR checkout is awaiting payment. Resume it, or choose another pack or payment method to replace it.');
  await expect(page.getByRole('radio', { name: /^UPI/ })).toBeChecked();
  await expect(stripe('resume')).toContainText('Resume saved INR checkout');
  await expect(stripe('cancel')).toBeVisible();
  await expect(page.locator('[data-stripe-plan="credits-10000-inr"]')).toHaveText('Resume this checkout');
  await expect(page.locator('[data-stripe-plan="credits-50000-inr"]')).toHaveText('Buy for ₹750');
  await page.getByRole('radio', { name: /^Card/ }).check();
  await expect(page.locator('[data-stripe-plan="credits-50000"]')).toBeVisible();
  for (const width of [320, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Replace checkout overflow at ${width}`);
    const audit = await new AxeBuilder({ page }).include('[data-stripe-billing]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    assert.deepEqual(audit.violations, []);
    await page.screenshot({ path: `${out}/inr-replace-checkout-${width}.png`, fullPage: true });
  }
  await openHostedCheckout(page.locator('[data-stripe-plan="credits-50000"]'), 7);
  assert.deepEqual(cancels, [{ key: savedInr, plan_id: 'credits-10000-inr' }], 'the saved INR checkout ends first');
  assert.equal(posts.at(-1).plan_id, 'credits-50000'); assert.equal(posts.at(-1).currency, 'usd');
  assert.notEqual(posts.at(-1).idempotency_key, savedInr, 'the card checkout has its own key');
  // Cancelling without choosing another pack.
  await go('/app/billing');
  await expect(stripe('resume')).toContainText('Resume saved USD checkout');
  await stripe('cancel').click();
  await expect(stripe('status')).toContainText('The saved checkout was cancelled. Choose a pack to continue.');
  await expect(stripe('resume')).toBeHidden(); await expect(stripe('cancel')).toBeHidden(); await expect(stripe('check')).toBeHidden();
  await expect(page.locator('[data-stripe-plan="credits-50000"]')).toHaveText('Buy for $8');
  assert.equal(cancels.length, 2);
  // A gateway without the cancel route keeps the old resume-only behaviour.
  cancellable = false;
  await openHostedCheckout(page.locator('[data-stripe-plan="credits-50000"]'), 8);
  await go('/app/billing');
  await expect(stripe('cancel')).toBeHidden();
  for (const button of await stripe('plans').locator('[data-stripe-plan]').all()) await expect(button).toBeHidden();
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  console.log('INR UI fixture passed: no price flash, country catalog, exact INR prices/discounts, 320/360/1200px, accessibility, plan hints, uncertain/pending/failed/success UPI, paused catalog display/recovery, no USD fallback, mixed-catalog refusal, USD control, original-currency recovery, and the India UPI or card choice, and replacing or cancelling a saved checkout');
} finally { await browser.close(); }
