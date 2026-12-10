import { estimateCredits, formatCredits, formatPrice, formatRate, isBillingCurrency, packagesForCurrency, savingPercent, type BillingCurrency } from '../data/credit-packages';

const roots = [...document.querySelectorAll<HTMLElement>('[data-local-pricing]')];
const estimators = [...document.querySelectorAll<HTMLElement>('[data-credit-estimator]')].map(mountEstimator);
// The estimator prices packs in the currency the pack cards show.
let shownCurrency: BillingCurrency = 'usd';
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
  const packs = packagesForCurrency(currency);
  for (const pack of packs) {
    const card = root.querySelector<HTMLElement>(`[data-pricing-credits="${pack.credits}"]`)!;
    const saving = savingPercent(pack, packs), savingNode = card.querySelector<HTMLElement>('[data-pricing-saving]')!;
    card.querySelector('[data-pricing-amount]')!.textContent = formatPrice(pack.amount_minor, currency);
    card.querySelector('[data-pricing-rate]')!.textContent = formatRate(pack.amount_minor, pack.credits, currency);
    savingNode.textContent = saving ? `Save ${saving}%` : '';
    savingNode.hidden = !saving;
    card.querySelector<HTMLAnchorElement>('[data-pricing-link]')!.href = '/signup?plan=' + pack.id;
  }
  root.querySelector('[data-pricing-status]')!.textContent = currency === 'inr' ? 'Prices in INR · Pay with UPI, or by card in USD' : 'Prices in USD · Pay by card';
  root.querySelector('[data-pricing-note]')!.textContent = `Savings compare the price per credit with the ${formatPrice(packs[0].amount_minor, currency)} pack.`;
  root.setAttribute('aria-busy', 'false');
}
// Turns pages a month at the usual price per page into credits and the pack that covers them.
function mountEstimator(root: HTMLElement) {
  const pages = root.querySelector<HTMLInputElement>('[data-estimate-pages]')!, route = root.querySelector<HTMLSelectElement>('[data-estimate-route]')!;
  const credits = root.querySelector('[data-estimate-credits]')!, pack = root.querySelector('[data-estimate-pack]')!;
  const link = root.querySelector<HTMLAnchorElement>('[data-estimate-link]')!, linkText = link.querySelector('[data-estimate-link-text]')!;
  const update = () => {
    const estimate = estimateCredits(Number(pages.value), Number(route.value), shownCurrency);
    credits.textContent = formatCredits(estimate.credits);
    pack.textContent = estimate.text;
    link.href = estimate.pack ? '/signup?plan=' + estimate.pack.id : '/signup';
    linkText.textContent = estimate.pack ? `Buy ${estimate.pack.name}` : 'Start free';
  };
  pages.addEventListener('input', update);
  route.addEventListener('change', update);
  return update;
}
