// All API responses and account data are synthetic. The page and headers come from Pages.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:4328';
const requestId = '11111111-1111-4111-8111-111111111111';
const secondId = '22222222-2222-4222-8222-222222222222';
const thirdId = '55555555-5555-4555-8555-555555555555';
const returnId = '77777777-7777-4777-8777-777777777777';
const archived = { id: 'cp_44444444-4444-4444-8444-444444444444', name: 'Archived project', status: 'archived' };
const defaultProject = { id: 'cp_88888888-8888-4888-8888-888888888888', name: 'Default project', status: 'active' };
const created = { id: 'cp_66666666-6666-4666-8666-666666666666', name: 'Synthetic coding agent', status: 'active' };
const appCallback = 'https://app.example.test/fetchx/callback?state=s-1&code=' + 'a'.repeat(64);
const email = 'synthetic@example.test', csrf = 'c'.repeat(43), approvalCode = 'TEST-CODE';
const requested = { credits_per_day: 100, credits_per_month: null, expires_at: '2030-01-01T00:00:00.000Z' };
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 360, height: 900 }, timezoneId: 'UTC' });
  const page = await context.newPage();
  let enabled = false, signedIn = false;
  const projects = [archived], calls = [], decisions = [];
  const states = new Map([[requestId, 'pending'], [secondId, 'pending'], [thirdId, 'pending'], [returnId, 'pending']]);
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  // The app's return address, for the request that has one.
  await page.route('https://app.example.test/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Synthetic app</title><h1>Back in the app</h1>' }));
  await page.route('**/api/control/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname.slice('/api/control'.length);
    const send = (json, status = 200) => route.fulfill({ status, json });
    const session = () => ({ user: { id: requestId, email }, csrf_token: csrf, workspace: { id: 'cw_88888888-8888-4888-8888-888888888888' }, projects });
    calls.push(path);
    if (path === '/status') return send({ enabled: true, mail_configured: true, ...(enabled ? { connect_enabled: true } : {}) });
    if (path === '/session') return signedIn ? send(session()) : send({ error: { code: 'unauthorized' } }, 401);
    if (path === '/auth/code') return send({ challenge_id: 'fixture-email-challenge' });
    // Signing in opens the workspace, with its Default project.
    if (path === '/auth/verify') { signedIn = true; if (!projects.includes(defaultProject)) projects.push(defaultProject); return send(session()); }
    assert.equal(request.headers()['x-csrf-token'], csrf);
    const body = request.postDataJSON();
    assert.ok(states.has(body.request_id));
    if (path === '/connect/review') {
      assert.deepEqual(Object.keys(body), ['request_id']);
      // The first request asks for limits; the others come from a service that sends none.
      return send({ state: states.get(body.request_id), client_name: 'Synthetic coding agent', scopes: ['fetch:read', 'fetch:write', 'profiles:read'], expires_at: '2030-01-01T00:00:00Z',
        ...(body.request_id === requestId ? { limits: requested } : {}), ...(body.request_id === returnId ? { return_host: 'app.example.test' } : {}) });
    }
    if (path === '/connect/decision') {
      decisions.push(body);
      const returning = body.request_id === returnId;
      if (returning ? 'user_code' in body : body.user_code !== approvalCode) return send({ error: { code: 'connect_code_invalid' } }, 400);
      const state = body.decision === 'approve' ? 'approved' : 'denied';
      // Approving without a project gives the app its own, named after it.
      if (state === 'approved' && !body.project_id && !projects.includes(created)) projects.push(created);
      states.set(body.request_id, state);
      return send({ state, ...(returning ? { return_to: appCallback } : {}) });
    }
    throw new Error(`Unexpected fixture request: ${path}`);
  });

  const document = await page.goto(`${base}/connect#invalid`);
  const headers = await document.allHeaders();
  assert.match(headers['x-robots-tag'], /noindex/);
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(headers['referrer-policy'], 'no-referrer');
  assert.match(headers['content-security-policy'], /script-src 'self';/);
  assert.doesNotMatch(await document.text(), /googletagmanager\.com/, 'Connect must not include Google Tag Manager');
  await expect(page.getByRole('status')).toHaveText(/Open the approval link/);
  assert.equal(calls.length, 0);
  // The link carries the code (verification_uri_complete); it survives signing in.
  const approvalUrl = `${base}/connect#${requestId}&code=${approvalCode}`;
  await page.goto(approvalUrl);
  await expect(page.getByRole('status')).toHaveText(/Connect is unavailable/);
  assert.deepEqual(calls, ['/status']);

  enabled = true;
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.getByRole('link', { name: 'Sign in to review' }).click();
  await expect(page).toHaveURL(`${base}/login`);
  await page.getByRole('textbox', { name: /Email address/ }).fill(email);
  await page.getByRole('button', { name: 'Send verification code' }).click();
  await page.getByRole('textbox', { name: /Verification code/ }).fill('12345678');
  await page.getByRole('button', { name: 'Verify email' }).click();
  await expect(page).toHaveURL(approvalUrl);
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText('Synthetic coding agent').first()).toBeVisible();
  // Approval is for the workspace: by default the app gets its own project, named after it.
  const code = page.getByRole('textbox', { name: 'Code shown by your app', exact: true });
  const picker = page.getByRole('combobox', { name: 'Usage shows under', exact: true });
  const approve = page.getByRole('button', { name: 'Approve connection' });
  const perDay = page.getByRole('spinbutton', { name: 'Credits per day' }), perMonth = page.getByRole('spinbutton', { name: 'Credits per month' });
  await expect(picker).toHaveValue('');
  await expect(picker.getByRole('option')).toHaveText(['Synthetic coding agent (a new project for the app)', 'Default project']);
  await expect(page.getByText(/Credits come from your workspace balance/)).toBeVisible();
  await expect(code).toHaveValue(approvalCode);
  await expect(page.getByText('This code came with your link')).toBeVisible();
  await expect(page.getByText(/Up to 100 credits a day, expires/)).toBeVisible();
  await expect(perDay).toHaveValue('100');
  await expect(perMonth).toHaveValue('');
  await expect(page.getByLabel('Expires', { exact: true })).toHaveValue('2030-01-01T00:00');
  await expect(approve).toBeEnabled();
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  assert.deepEqual(audit.violations.map(item => item.id), []);
  await perDay.fill('0');
  await approve.click();
  await expect(page.getByRole('alert')).toHaveText(/Credits per day must be a whole number/);
  assert.equal(decisions.length, 0);
  await perDay.fill('');
  await perMonth.fill('2000');
  await approve.click();
  await expect(page.getByRole('status')).toHaveText(/Connection approved/);
  assert.deepEqual(decisions.at(-1), { request_id: requestId, user_code: approvalCode, decision: 'approve',
    limits: { credits_per_day: null, credits_per_month: 2000, expires_at: requested.expires_at } });

  // A plain link: the user types the code; the app's project is offered first, or another of theirs.
  await page.goto(`${base}/connect#${secondId}`);
  await expect(picker).toHaveValue('');
  await expect(picker.getByRole('option')).toHaveText(['Synthetic coding agent (the app’s project)', 'Default project']);
  await expect(page.getByText('fetch:write', { exact: true })).toBeVisible();
  await expect(page.getByText(/No limits: the key can spend the workspace’s whole balance/)).toBeVisible();
  await expect(code).toHaveValue('');
  await expect(approve).toBeDisabled();
  await picker.selectOption(defaultProject.id);
  await code.fill('WRNG-CODE');
  await code.press('Enter');
  assert.equal(decisions.length, 1);
  await approve.click();
  await expect(page.getByRole('alert')).toHaveText(/code could not be verified/);
  await expect(code).toHaveValue('');
  await code.fill(approvalCode.toLowerCase());
  await approve.click();
  await expect(page.getByRole('status')).toHaveText(/Connection approved/);
  assert.deepEqual(decisions.at(-1), { request_id: secondId, user_code: approvalCode, decision: 'approve', project_id: defaultProject.id,
    limits: { credits_per_day: null, credits_per_month: null, expires_at: null } });

  await page.goto(`${base}/connect#${thirdId}`);
  await expect(picker).toHaveValue('');
  await code.fill(approvalCode);
  await page.getByRole('button', { name: 'Deny request' }).click();
  await expect(page.getByRole('status')).toHaveText(/Connection denied/);
  assert.deepEqual(decisions.at(-1), { request_id: thirdId, user_code: approvalCode, decision: 'deny' });

  // A request with a return address: no code to compare, and approving sends the browser back to the app.
  await page.goto(`${base}/connect#${returnId}`);
  await expect(page.getByText('app.example.test', { exact: true })).toBeVisible();
  await expect(code).toBeHidden();
  const back = page.getByRole('button', { name: 'Approve and return to app.example.test' });
  await expect(back).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Deny request' })).toBeEnabled();
  await back.click();
  await expect(page).toHaveURL(appCallback);
  await expect(page.getByRole('heading', { name: 'Back in the app' })).toBeVisible();
  assert.deepEqual(decisions.at(-1), { request_id: returnId, decision: 'approve', limits: { credits_per_day: null, credits_per_month: null, expires_at: null } });
  await page.goBack();
  assert.equal(calls.some(path => path === '/connect/start' || path === '/connect/claim'), false);
  const saved = await page.evaluate(() => JSON.stringify({ session: Object.entries(sessionStorage), local: Object.entries(localStorage) }));
  for (const privateValue of [approvalCode, csrf, email]) assert.ok(!saved.includes(privateValue));
  console.log('FetchX Connect browser fixture passed');
} finally { await browser.close(); }
