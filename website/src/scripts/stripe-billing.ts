// Hosted billing leaves payment details with Stripe. A saved operation key and
// its plan ID allow recovery after a lost response or a return from Checkout.
import { bestValueId, formatCredits, formatMoney, formatPerThousand, isBillingCurrency, packReach, type BillingCurrency } from '../data/credit-packages';

type Mode = 'test' | 'live';
type PaymentMethod = 'upi' | 'card';
type Plan = { id: string; name: string; amount_minor: number; currency: BillingCurrency; credits: number; payment_method?: PaymentMethod; can_purchase?: boolean };
type Pending = { key: string; planId: string; state?: string; currency?: BillingCurrency; amount_minor?: number; credits?: number };
type Purchase = Omit<Plan, 'id'> & { plan_id: string; status: 'paid' | 'test_paid_unapplied' | 'reversed'; paid_at: string };
type Billing = {
  mode: Mode;
  // The local currency, shown first. Visitors in India can also pay by card in USD.
  currency: BillingCurrency;
  currencies: BillingCurrency[];
  plans: Plan[];
  purchases?: Purchase[];
  pending_checkout?: { idempotency_key: string; plan_id: string; state: string; currency?: BillingCurrency; amount_minor?: number; credits?: number } | null;
  can_checkout: boolean;
  can_resume_checkout?: boolean;
  // The open checkout can be ended to choose another pack or payment method (gateways from 2026-12-09).
  can_cancel_checkout?: boolean;
  checkout_unavailable_reason?: string;
  payment_hold?: boolean;
};
type Context = {
  workspace: string;
  stripe: Billing;
  // The currency (and so payment method) whose packs are shown.
  currency: BillingCurrency;
  pending: Pending | null;
  returnHint: string | null;
  notice: string;
  busy: string;
  poll: ReturnType<typeof setTimeout> | undefined;
  pollsRemaining: number;
};
type Options = {
  request: (path: string, options?: { method?: string; body?: Record<string, unknown>; timeout?: number }) => Promise<Record<string, unknown>>;
  refreshAccounting: (workspace: string) => Promise<unknown>;
  canInteract: () => boolean;
  preferredPlan: string | null;
};
const keyPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const validKey = (value: unknown): value is string => typeof value === 'string' && keyPattern.test(value);
const validPlanId = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,39}$/.test(value);
const paymentMethodFor = (currency: BillingCurrency): PaymentMethod => currency === 'inr' ? 'upi' : 'card';
const methodText = new Map<BillingCurrency, [string, string]>([['inr', ['UPI', 'Prices in INR']], ['usd', ['Card', 'Credit or debit card, prices in USD']]]);
const checkoutMessages = new Map([
  ['creating', 'A checkout attempt is saved. Check its status or resume the same checkout.'],
  ['awaiting_payment', 'This checkout is awaiting payment. You can resume the saved session.'],
  ['awaiting_webhook', 'Payment confirmation is processing. FetchX will update your workspace balance when the payment is verified.'],
  ['complete', 'Checkout has completed. FetchX is still verifying payment for this workspace.'],
  ['expired', 'The saved checkout has expired. You can start a new checkout when billing is available.'],
  ['paid', 'Payment confirmed. Your balance has been updated.'],
  ['test_paid_unapplied', 'Test payment confirmed. Your balance is unchanged.'],
  ['payment_failed', 'Stripe reports a payment failure. Check the saved checkout status before continuing.'],
  ['failed', 'Payment failed. No credits were added. You can start a new checkout when billing is available.'],
  ['reversed', 'Stripe reports a payment reversal. Review your balance and purchase history.'],
  ['payment_hold', 'Billing is on hold. Contact FetchX to review the payment before starting another checkout.'],
  ['reconciliation_required', 'This checkout needs review before it can be resumed. Check its saved status or contact FetchX.'],
  ['missing', 'The saved checkout is still unconfirmed. Check its status again before starting another purchase.'],
]);
const terminal = new Set(['expired', 'paid', 'test_paid_unapplied', 'payment_failed', 'failed', 'reversed']);
const resumable = new Set(['creating', 'awaiting_payment', 'missing']);
const buyText = (plan: Plan) => `Buy for ${formatMoney(plan.amount_minor, plan.currency)}`;
const purchaseLabels = new Map([['paid', 'Paid'], ['test_paid_unapplied', 'Test payment'], ['reversed', 'Reversed']]);
const matchesPaymentMode = (state: string, mode: Mode) => state === 'paid' ? mode === 'live' : state !== 'test_paid_unapplied' || mode === 'test';

function isPlan(value: unknown): value is Plan {
  const plan = value as Plan | null;
  return !!plan && validPlanId(plan.id) && typeof plan.name === 'string' && plan.name.length > 0 && plan.name.length <= 80 &&
    Number.isSafeInteger(plan.amount_minor) && plan.amount_minor > 0 && isBillingCurrency(plan.currency) &&
    Number.isSafeInteger(plan.credits) && plan.credits > 0;
}
function readBilling(value: unknown): Billing | null {
  const billing = value as Billing | null;
  if (!billing || (billing.mode !== 'test' && billing.mode !== 'live') || !Array.isArray(billing.plans) || !isBillingCurrency(billing.currency)) return null;
  // Every currency the visitor can pay in, local first. A gateway without the list offers one currency.
  const currencies: unknown = billing.currencies === undefined ? [billing.currency] : billing.currencies;
  if (!Array.isArray(currencies) || currencies.length < 1 || currencies.length > 2 || currencies[0] !== billing.currency ||
      !currencies.every(isBillingCurrency) || new Set(currencies).size !== currencies.length ||
      !billing.plans.every(plan => isPlan(plan) && currencies.includes(plan.currency) &&
        (plan.payment_method === undefined || plan.payment_method === paymentMethodFor(plan.currency)))) return null;
  return { ...billing, currencies };
}
function hostedCheckoutUrl(value: unknown, mode: Mode) {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.origin === 'https://checkout.stripe.com' && !url.username && !url.password && !url.search &&
        new RegExp(`^/[cg]/pay/cs_${mode}_[A-Za-z0-9]{1,200}$`).test(url.pathname)) return url.href;
  } catch { /* Ignore invalid hosted URLs. */ }
  return null;
}
function errorCode(error: unknown) {
  return error instanceof Error && 'code' in error ? error.code : '';
}

export function mountStripeBilling(root: HTMLElement, options: Options) {
  const find = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-stripe-${name}]`)!;
  const mode = find('mode'), modeHelp = find('mode-help'), plans = find('plans');
  const methods = find('methods'), methodOptions = find('method-options');
  const status = find('status'), error = find('error'), history = find('history');
  const purchases = find('purchases');
  const check = find<HTMLButtonElement>('check'), resume = find<HTMLButtonElement>('resume'), cancel = find<HTMLButtonElement>('cancel');
  let current: Context | null = null;
  let revealed = false;
  let planButtons: { plan: Plan; button: HTMLButtonElement }[] = [];
  const url = new URL(window.location.href);
  let returnHint = url.searchParams.get('checkout');
  if (returnHint === 'success' || returnHint === 'cancelled') {
    url.searchParams.delete('checkout');
    window.history.replaceState(window.history.state, '', url);
  } else returnHint = null;

  const active = (context: Context) => current === context && options.canInteract();
  const path = '/workspace/billing/stripe';
  const storageKey = (context: Context) => `fetchx-pending-checkout:${context.stripe.mode}:${context.workspace}`;
  function savedCheckout(context: Context): Pending | null {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey(context)) || 'null');
      return validKey(saved?.idempotency_key) && validPlanId(saved?.plan_id)
        ? { key: saved.idempotency_key, planId: saved.plan_id } : null;
    }
    catch { return null; }
  }
  function remember(context: Context, pending: Pending) {
    try {
      sessionStorage.setItem(storageKey(context), JSON.stringify({ idempotency_key: pending.key, plan_id: pending.planId }));
      const saved = savedCheckout(context);
      if (saved?.key !== pending.key || saved.planId !== pending.planId) throw new Error();
    } catch { throw new Error('Enable browser session storage so FetchX can retain the checkout key before sending it.'); }
  }
  function forget(context: Context, key: string) {
    try { if (savedCheckout(context)?.key === key) sessionStorage.removeItem(storageKey(context)); }
    catch { /* A retained key can safely be checked again. */ }
  }
  function serverPending(billing: Billing): Pending | null {
    const pending = billing.pending_checkout;
    return validKey(pending?.idempotency_key) && validPlanId(pending?.plan_id)
      ? { key: pending.idempotency_key, planId: pending.plan_id, state: pending.state, ...(isBillingCurrency(pending.currency) ? { currency: pending.currency, amount_minor: pending.amount_minor, credits: pending.credits } : {}) } : null;
  }
  function showError(message: string) {
    error.textContent = message;
    error.hidden = !message;
  }
  const salesAvailable = (stripe: Billing) => stripe.plans.length > 0 && stripe.payment_hold !== true && !stripe.checkout_unavailable_reason;
  const canBuy = (stripe: Billing, planId: string) => stripe.plans.some(plan => plan.id === planId && plan.can_purchase === true);
  function canResume(context: Context) {
    const { stripe, pending } = context;
    const remote = serverPending(stripe);
    return !!pending && stripe.payment_hold !== true && resumable.has(pending.state || '') &&
      (remote ? remote.key === pending.key && stripe.can_resume_checkout === true : salesAvailable(stripe) && canBuy(stripe, pending.planId));
  }
  // A saved checkout the server can end, so the buyer may pick another pack or payment method.
  function canSwitch(context: Context) {
    const { stripe, pending } = context;
    const remote = serverPending(stripe);
    return !!pending && !!remote && remote.key === pending.key && stripe.can_cancel_checkout === true &&
      stripe.payment_hold !== true && (pending.state === 'creating' || pending.state === 'awaiting_payment');
  }
  function readiness(stripe: Billing) {
    if (stripe.checkout_unavailable_reason === 'stripe_currency_unavailable')
      return `${stripe.currency.toUpperCase()} checkout is currently unavailable. Please check back before starting a purchase.`;
    if (stripe.checkout_unavailable_reason === 'paid_credit_payment_hold') return 'Billing is on hold. Contact FetchX to review this workspace’s payments.';
    return '';
  }
  const shownPlans = (context: Context) => context.stripe.plans.filter(plan => plan.currency === context.currency);
  // Keeps the chosen currency while it is offered; otherwise the preferred one, then the local one.
  function chooseCurrency(context: Context, preferred?: BillingCurrency) {
    const offered = context.stripe.currencies;
    context.currency = preferred && offered.includes(preferred) ? preferred : offered.includes(context.currency) ? context.currency : offered[0];
  }
  function render(context: Context) {
    const { pending, stripe, busy } = context;
    const switchable = canSwitch(context);
    const canStart = (switchable || salesAvailable(stripe) && stripe.can_checkout === true && !pending) &&
      shownPlans(context).some(plan => plan.can_purchase === true);
    const actionsDisabled = !!busy || !active(context);
    check.hidden = !pending;
    resume.hidden = !canResume(context);
    cancel.hidden = !switchable;
    check.disabled = resume.disabled = cancel.disabled = actionsDisabled;
    resume.textContent = pending?.currency ? `Resume saved ${pending.currency.toUpperCase()} checkout` : 'Resume saved checkout';
    for (const { plan, button } of planButtons) {
      button.hidden = !canStart || plan.can_purchase !== true;
      button.disabled = actionsDisabled;
      const saved = switchable && pending?.planId === plan.id;
      button.textContent = saved ? 'Resume this checkout' : buyText(plan);
      button.className = `pp-button ${saved ? 'pp-button-primary' : 'pp-button-secondary'}`;
    }
    status.textContent = busy || context.notice ||
      readiness(stripe) ||
      (switchable && pending?.state === 'awaiting_payment' ? `Your saved ${pending.currency ? pending.currency.toUpperCase() + ' ' : ''}checkout is awaiting payment. Resume it, or choose another pack or payment method to replace it.` : '') ||
      (pending && checkoutMessages.get(pending.state || '')) ||
      (pending ? 'A checkout key is saved. Check its status to continue.' : canStart ? 'Pick a pack. You pay once on Stripe’s secure checkout page, then return here.' :
        'Buying credits is currently unavailable for this workspace.');
  }
  function configure(context: Context) {
    const stripe = context.stripe;
    mode.textContent = stripe.mode === 'test' ? 'STRIPE SANDBOX' : 'LIVE BILLING';
    purchases.replaceChildren();
    const savedPurchases = Array.isArray(stripe.purchases) ? stripe.purchases : [];
    for (const purchase of savedPurchases) {
      const purchaseStatus = purchaseLabels.get(purchase?.status);
      if (!purchaseStatus || !matchesPaymentMode(purchase.status, stripe.mode) || !validPlanId(purchase.plan_id) || !isBillingCurrency(purchase.currency) ||
          !Number.isSafeInteger(purchase.amount_minor) || !Number.isSafeInteger(purchase.credits) ||
          typeof purchase.paid_at !== 'string' || !Number.isFinite(Date.parse(purchase.paid_at))) continue;
      const item = document.createElement('li');
      const day = new Date(purchase.paid_at).toLocaleDateString();
      item.textContent = `${day} · ${formatCredits(purchase.credits)} credits · ${formatMoney(purchase.amount_minor, purchase.currency)} · ${purchaseStatus}`;
      purchases.append(item);
    }
    history.hidden = !purchases.childElementCount;
    methodOptions.replaceChildren();
    methods.hidden = stripe.currencies.length < 2;
    for (const currency of stripe.currencies.length > 1 ? stripe.currencies : []) {
      const [title, detail] = methodText.get(currency)!;
      const label = document.createElement('label'), input = document.createElement('input');
      const face = document.createElement('span'), name = document.createElement('strong'), note = document.createElement('small');
      input.type = 'radio';
      input.name = 'stripe-payment-method';
      input.value = currency;
      input.checked = currency === context.currency;
      input.dataset.stripeMethod = paymentMethodFor(currency);
      input.addEventListener('change', () => {
        if (!input.checked || current !== context) return;
        context.currency = currency;
        showPlans(context);
      });
      name.textContent = title;
      note.textContent = detail;
      face.append(name, note);
      label.append(input, face);
      methodOptions.append(label);
    }
    showPlans(context);
  }
  // Shows the packs of the chosen currency.
  function showPlans(context: Context) {
    const stripe = context.stripe, currency = context.currency;
    modeHelp.textContent = stripe.mode === 'test'
      ? 'Sandbox payments use Stripe test payment details and leave the workspace balance unchanged.'
      : currency === 'inr'
        ? 'Prices and payment are in INR. Pay with UPI in Stripe Checkout.'
        : 'Prices and payment are in USD. Pay by card in Stripe Checkout.';
    const shown = shownPlans(context);
    plans.replaceChildren();
    const best = shown.length > 1 ? bestValueId(shown) : null;
    const entry = shown.reduce<Plan | null>((first, item) => !first || item.credits < first.credits ? item : first, null);
    planButtons = shown.map(plan => {
      const card = document.createElement('article');
      card.className = 'pp-stripe-plan';
      if (plan.id === options.preferredPlan) card.classList.add('pp-stripe-plan-preferred');
      if (plan.id === best) {
        card.classList.add('pp-stripe-plan-best');
        const badge = document.createElement('span');
        badge.className = 'pp-stripe-badge';
        badge.textContent = 'Best value';
        card.append(badge);
      }
      const name = document.createElement('h3'), total = document.createElement('p'), price = document.createElement('p'), reach = document.createElement('p');
      name.textContent = plan.name;
      total.className = 'pp-stripe-total';
      total.textContent = formatMoney(plan.amount_minor, plan.currency);
      price.className = 'pp-stripe-price pp-stripe-rate';
      price.textContent = formatPerThousand(plan.amount_minor, plan.credits, plan.currency);
      reach.className = 'pp-stripe-reach';
      reach.textContent = packReach(plan.credits);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pp-button pp-button-secondary';
      button.dataset.stripePlan = plan.id;
      button.textContent = buyText(plan);
      button.addEventListener('click', () => { void checkout(context, plan.id); });
      card.append(name, total, price);
      const saving = entry ? Math.round((1 - plan.amount_minor / plan.credits / (entry.amount_minor / entry.credits)) * 1000) / 10 : 0;
      if (saving > 0) {
        const discount = document.createElement('p');
        discount.className = 'pp-stripe-saving';
        discount.textContent = `Save ${saving}% per credit`;
        card.append(discount);
      }
      card.append(reach, button);
      if (plan.can_purchase !== true && !stripe.checkout_unavailable_reason) {
        const unavailable = document.createElement('p');
        unavailable.textContent = 'Currently unavailable for this workspace.';
        card.append(unavailable);
      }
      plans.append(card);
      return { plan, button };
    });
    render(context);
  }
  function poll(context: Context) {
    if (context.pollsRemaining < 1) return;
    clearTimeout(context.poll);
    context.pollsRemaining--;
    context.poll = setTimeout(() => { void lookup(context, true); }, 2000);
  }
  async function refresh(context: Context) {
    const updated = readBilling(await options.refreshAccounting(context.workspace));
    if (!active(context)) return;
    if (!updated || updated.mode !== context.stripe.mode) { reset(); return; }
    context.stripe = updated;
    if (!context.pending) context.pending = serverPending(updated);
    chooseCurrency(context);
    configure(context);
  }
  async function applyStatus(context: Context, pending: Pending, response: Record<string, unknown>) {
    if (response.mode !== context.stripe.mode || typeof response.state !== 'string' || !checkoutMessages.has(response.state) || !matchesPaymentMode(response.state, context.stripe.mode) ||
        response.plan_id !== undefined && response.plan_id !== pending.planId) {
      throw new Error('FetchX could not verify the checkout response. Check the saved checkout status.');
    }
    if (response.currency !== undefined) {
      const expectedCurrency = pending.planId.endsWith('-inr') ? 'inr' : 'usd';
      if (!isBillingCurrency(response.currency) || response.currency !== expectedCurrency ||
          !Number.isSafeInteger(response.amount_minor) || Number(response.amount_minor) <= 0 ||
          !Number.isSafeInteger(response.credits) || Number(response.credits) <= 0)
        throw new Error('FetchX could not verify the saved checkout currency. Check its status before continuing.');
      pending.currency = response.currency;
      pending.amount_minor = Number(response.amount_minor);
      pending.credits = Number(response.credits);
    }
    const state = response.state;
    pending.state = state;
    context.notice = '';
    if (terminal.has(state)) {
      forget(context, pending.key);
      context.pending = null;
      context.notice = checkoutMessages.get(state)!;
      // Hide purchase actions until a fresh catalog and purchase history are confirmed.
      context.stripe = { ...context.stripe, can_checkout: false };
      render(context);
      await refresh(context);
      return;
    }
    if (state === 'complete' || state === 'awaiting_webhook' || context.returnHint === 'success' && state === 'awaiting_payment') {
      context.notice = checkoutMessages.get('awaiting_webhook')!;
      poll(context);
    } else if (context.returnHint === 'cancelled' && state === 'awaiting_payment') {
      context.notice = 'You returned from Stripe without completing checkout. The saved checkout is still available.';
    }
  }
  async function action(context: Context, loading: string, run: () => Promise<void>, fallback: string) {
    if (!active(context) || context.busy) return;
    clearTimeout(context.poll);
    context.busy = loading;
    showError('');
    render(context);
    try { await run(); }
    catch (error) {
      if (active(context)) showError(error instanceof Error && !('code' in error) ? error.message : fallback);
    } finally {
      if (active(context)) { context.busy = ''; render(context); }
    }
  }
  async function lookup(context: Context, background = false) {
    const pending = context.pending;
    if (!pending) return;
    if (!background) context.pollsRemaining = 6;
    await action(context, background ? context.notice : 'Checking saved checkout…', async () => {
      let result;
      try { result = await options.request(`${path}/checkout/${pending.key}`); }
      catch (error) {
        if (errorCode(error) !== 'stripe_checkout_not_found') throw error;
        if (active(context)) {
          const remote = serverPending(context.stripe);
          if (remote && remote.key !== pending.key) context.pending = remote;
          else pending.state = 'missing';
          context.notice = '';
        }
        return;
      }
      if (active(context)) await applyStatus(context, pending, result);
    }, 'FetchX could not check the saved checkout. Try checking its status again.');
  }
  // Ends the saved checkout on the server (Stripe expires its Session). True when it ended;
  // otherwise the checkout was already paid or is awaiting a payment, and its state is shown.
  async function endSaved(context: Context, pending: Pending) {
    const result = await options.request(`${path}/checkout/${pending.key}/cancel`, { method: 'POST', body: {}, timeout: 40_000 });
    if (!active(context)) return false;
    if (result.mode === context.stripe.mode && result.state === 'expired' && (result.plan_id === undefined || result.plan_id === pending.planId)) {
      forget(context, pending.key);
      context.pending = null;
      context.stripe = { ...context.stripe, pending_checkout: null, can_resume_checkout: false, can_cancel_checkout: false };
      return true;
    }
    await applyStatus(context, pending, result);
    return false;
  }
  async function cancelSaved(context: Context) {
    const pending = context.pending;
    if (!pending || !canSwitch(context)) return;
    await action(context, 'Cancelling the saved checkout…', async () => {
      if (!(await endSaved(context, pending))) return;
      context.notice = 'The saved checkout was cancelled. Choose a pack to continue.';
      context.stripe = { ...context.stripe, can_checkout: false };
      await refresh(context);
    }, 'The saved checkout could not be cancelled. Check its status before continuing.');
  }
  async function checkout(context: Context, planId: string) {
    let previous = context.pending;
    const stripe = context.stripe;
    // Choosing another pack (or the same pack in the other currency) replaces the saved checkout.
    const replacing = !!previous && previous.planId !== planId;
    if (replacing ? !canSwitch(context) || !canBuy(stripe, planId)
      : previous ? !canResume(context)
      : !salesAvailable(stripe) || stripe.can_checkout !== true || !canBuy(stripe, planId)) return;
    await action(context, replacing ? 'Cancelling the saved checkout…' : 'Opening Stripe Checkout…', async () => {
      if (replacing) {
        if (!(await endSaved(context, previous!)) || !active(context)) return;
        previous = null;
        context.busy = 'Opening Stripe Checkout…';
        render(context);
      }
      const key = previous?.key || crypto.randomUUID();
      const pending: Pending = { key, planId, state: 'creating' };
      remember(context, pending);
      context.pending = pending;
      context.returnHint = null;
      context.notice = '';
      context.pollsRemaining = 6;
      let result;
      try { result = await options.request(`${path}/checkout`, { method: 'POST', body: { plan_id: planId, idempotency_key: key }, timeout: 40_000 }); }
      catch (error) {
        if (!active(context)) return;
        if (['stripe_currency_unavailable', 'stripe_checkout_currency_mismatch', 'paid_credit_payment_hold'].includes(String(errorCode(error)))) {
          await refresh(context);
          return;
        }
        if (errorCode(error) === 'stripe_checkout_reconciliation_required') { pending.state = 'reconciliation_required'; return; }
        if (errorCode(error) === 'stripe_checkout_already_open') {
          // A concurrent tab can win checkout creation. Prefer the server's saved attempt.
          forget(context, key);
          context.pending = null;
          context.stripe = { ...context.stripe, can_checkout: false };
          await refresh(context);
          return;
        }
        pending.state = undefined;
        throw error;
      }
      if (!active(context)) return;
      await applyStatus(context, pending, result);
      if (!active(context) || result.state !== 'awaiting_payment') return;
      const destination = hostedCheckoutUrl(result.checkout_url, context.stripe.mode);
      if (!destination) throw new Error('The saved checkout returned an invalid Stripe link. Check its status before resuming.');
      window.location.assign(destination);
    }, 'Checkout could not be confirmed. Check the saved checkout before continuing.');
  }
  check.addEventListener('click', () => { if (current) void lookup(current); });
  resume.addEventListener('click', () => { if (current?.pending?.planId) void checkout(current, current.pending.planId); });
  cancel.addEventListener('click', () => { if (current) void cancelSaved(current); });
  function reset() {
    clearTimeout(current?.poll);
    current = null;
    root.hidden = true;
    plans.replaceChildren();
    planButtons = [];
    methodOptions.replaceChildren();
    methods.hidden = true;
    purchases.replaceChildren();
    status.textContent = '';
    showError('');
  }
  // Shows buying for the workspace, picking up a checkout saved in this tab.
  function setWorkspace(workspace: string, value: unknown) {
    reset();
    const stripe = readBilling(value);
    if (!stripe || !options.canInteract()) return;
    const context: Context = { workspace, stripe, currency: stripe.currency, pending: null, returnHint, notice: '', busy: '', poll: undefined, pollsRemaining: 6 };
    returnHint = null;
    const saved = savedCheckout(context), pending = serverPending(stripe);
    context.pending = saved && pending?.key !== saved.key ? saved : pending;
    // A pack named in the link picks its currency; otherwise an open checkout's currency, then the local one.
    chooseCurrency(context, stripe.plans.find(plan => plan.id === options.preferredPlan)?.currency ?? context.pending?.currency);
    current = context;
    root.hidden = false;
    configure(context);
    // A link that names a pack, or the balance card's Buy credits button, opens on the packs.
    if (!revealed && (options.preferredPlan || window.location.hash === '#buy-credits')) root.scrollIntoView({ block: 'start' });
    revealed = true;
    if (context.pending) void lookup(context);
  }
  return { reset, setWorkspace };
}
