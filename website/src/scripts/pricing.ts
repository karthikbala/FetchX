import { formatCredits, formatMoney, formatPerThousand, isBillingCurrency, packagesForCurrency, packFor, savingText, type BillingCurrency } from '../data/credit-packages';

const roots = [...document.querySelectorAll<HTMLElement>('[data-local-pricing]')];
const estimators = [...document.querySelectorAll<HTMLElement>('[data-credit-estimator]')].map(mountEstimator);
let shownCurrency: BillingCurrency = 'usd';
for (const update of estimators) update();
if (roots.length) void loadPricing();
async function loadPricing() {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch('/api/pricing', { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
    if (!response.ok || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('Content-Type') || '')) throw new Error();
    const value = await response.json();
    if (!isBillingCurrency(value.currency) || value.trial_credits !== 1000 ||
        value.payment_method !== (value.currency === 'inr' ? 'upi' : 'card') ||
        !Array.isArray(value.plans) || value.plans.length !== 4 || !value.plans.every((plan: Record<string, unknown>, index: number) => {
          const expected = packagesForCurrency(value.currency)[index];
          return Object.keys(expected).every(key => plan?.[key] === expected[key as keyof typeof expected]);
        })) throw new Error();
    for (const root of roots) render(root, value.currency);
    shownCurrency = value.currency;
    for (const update of estimators) update();
  } catch {
    for (const root of roots) {
      root.querySelector('[data-pricing-status]')!.textContent = 'Local prices could not be loaded. Refresh this page or sign in to check pricing.';
      root.setAttribute('aria-busy', 'false');
    }
  } finally { clearTimeout(timer); }
}
function render(root: HTMLElement, currency: BillingCurrency) {
  root.dataset.pricingCurrency = currency;
  root.querySelector('[data-pricing-trial]')!.textContent = formatMoney(0, currency);
  const packs = packagesForCurrency(currency);
  for (const pack of packs) {
    const card = root.querySelector<HTMLElement>(`[data-pricing-credits="${pack.credits}"]`)!;
    card.querySelector('[data-pricing-amount]')!.textContent = formatMoney(pack.amount_minor, currency);
    card.querySelector('[data-pricing-rate]')!.textContent = formatPerThousand(pack.amount_minor, pack.credits, currency);
    const saving = card.querySelector<HTMLElement>('[data-pricing-saving]')!;
    saving.textContent = savingText(pack.saving);
    saving.classList.toggle('mkt-plan-saving-on', !!pack.saving);
    card.querySelector<HTMLAnchorElement>('[data-pricing-link]')!.href = '/signup?plan=' + pack.id;
  }
  root.querySelector('[data-pricing-status]')!.textContent = currency === 'inr' ? 'Prices in INR · Pay with UPI, or by card in USD' : 'Prices in USD · Pay by card';
  const pay = root.querySelector('[data-pricing-pay]');
  if (pay) pay.textContent = currency === 'inr' ? 'Secure Stripe checkout by UPI or card' : 'Secure Stripe checkout by card';
  root.querySelector('[data-pricing-note]')!.textContent = `Savings compare the price per 1,000 credits with the ${formatMoney(packs[0].amount_minor, currency)} pack. Sign in to see eligibility, limits, and checkout availability.`;
  root.setAttribute('aria-busy', 'false');
}
// Turns pages a month on the usual route into credits and the smallest pack that covers them.
function mountEstimator(root: HTMLElement) {
  const pages = root.querySelector<HTMLInputElement>('[data-estimate-pages]')!, route = root.querySelector<HTMLSelectElement>('[data-estimate-route]')!;
  const credits = root.querySelector('[data-estimate-credits]')!, pack = root.querySelector('[data-estimate-pack]')!;
  const link = root.querySelector<HTMLAnchorElement>('[data-estimate-link]')!, linkText = link.querySelector('[data-estimate-link-text]')!;
  const update = () => {
    const count = Math.max(0, Math.min(100_000_000, Math.floor(Number(pages.value) || 0)));
    const needed = count * Number(route.value);
    credits.textContent = formatCredits(needed);
    if (needed <= 1000) {
      pack.textContent = 'The 1,000 free trial credits cover this. Start free and buy a pack when you need more.';
      link.href = '/signup'; linkText.textContent = 'Start free';
      return;
    }
    const packs = packagesForCurrency(shownCurrency), choice = packFor(packs, needed), times = Math.ceil(needed / choice.credits);
    pack.textContent = times > 1
      ? `About ${times} × the ${choice.name} pack (${formatMoney(choice.amount_minor * times, shownCurrency)}) a month. For steady volume this large, talk to us.`
      : `The ${choice.name} pack (${formatMoney(choice.amount_minor, shownCurrency)}) covers a month` +
        (choice.credits >= needed * 2 ? `, or about ${Math.floor(choice.credits / needed)} months at this rate.` : '.');
    link.href = '/signup?plan=' + choice.id; linkText.textContent = `Buy ${choice.name}`;
  };
  pages.addEventListener('input', update); route.addEventListener('change', update);
  return update;
}
