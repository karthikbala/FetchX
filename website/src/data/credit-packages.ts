export type BillingCurrency = 'usd' | 'inr';
export type CreditPackage = { id: string; name: string; amount_minor: number; currency: BillingCurrency; credits: number; saving: string | null };

export const creditPackages: readonly CreditPackage[] = [
  { id: 'credits-10000', name: '10,000 credits', amount_minor: 200, currency: 'usd', credits: 10_000, saving: null },
  { id: 'credits-50000', name: '50,000 credits', amount_minor: 800, currency: 'usd', credits: 50_000, saving: '20%' },
  { id: 'credits-150000', name: '150,000 credits', amount_minor: 2000, currency: 'usd', credits: 150_000, saving: '33.3%' },
  { id: 'credits-1000000', name: '1,000,000 credits', amount_minor: 10000, currency: 'usd', credits: 1_000_000, saving: '50%' },
];
export const inrCreditPackages: readonly CreditPackage[] = [
  { id: 'credits-10000-inr', name: '10,000 credits', amount_minor: 17500, currency: 'inr', credits: 10_000, saving: null },
  { id: 'credits-50000-inr', name: '50,000 credits', amount_minor: 75000, currency: 'inr', credits: 50_000, saving: '14.3%' },
  { id: 'credits-150000-inr', name: '150,000 credits', amount_minor: 180000, currency: 'inr', credits: 150_000, saving: '31.4%' },
  { id: 'credits-1000000-inr', name: '1,000,000 credits', amount_minor: 900000, currency: 'inr', credits: 1_000_000, saving: '48.6%' },
];
export const packagesForCurrency = (currency: BillingCurrency) => currency === 'inr' ? inrCreditPackages : creditPackages;
export const isBillingCurrency = (value: unknown): value is BillingCurrency => value === 'usd' || value === 'inr';
export const findCreditPackage = (id: unknown) => [...creditPackages, ...inrCreditPackages].find(pack => pack.id === id) ?? null;
export const isCreditPlanId = (value: unknown): value is string => findCreditPackage(value) !== null;
const integer = new Intl.NumberFormat('en-US');
const money = (currency: BillingCurrency) => new Intl.NumberFormat(currency === 'inr' ? 'en-IN' : 'en-US', {
  style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: currency === 'inr' ? 0 : 2, maximumFractionDigits: 2,
});
export const formatMoney = (minor: number, currency: BillingCurrency) => money(currency).format(minor / 100);
// Pack prices as shown when choosing a pack: whole amounts without decimals ($8, ₹750).
export const formatPrice = (minor: number, currency: BillingCurrency) => new Intl.NumberFormat(currency === 'inr' ? 'en-IN' : 'en-US', {
  style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2,
}).format(minor / 100);
// The price of 1,000 credits, to the cent ($0.13 for $20 / 150,000).
export const formatRate = (minor: number, credits: number, currency: BillingCurrency) => `${new Intl.NumberFormat(currency === 'inr' ? 'en-IN' : 'en-US', {
  style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(minor / 100 / (credits / 1000))} per 1,000 credits`;
// Whole percent saved per credit against the smallest pack, rounded down so it never overstates.
export function savingPercent(pack: Pick<CreditPackage, 'amount_minor' | 'credits'>, packs: readonly Pick<CreditPackage, 'amount_minor' | 'credits'>[]) {
  const entry = packs.reduce((first, item) => item.credits < first.credits ? item : first, pack);
  return Math.max(0, Math.floor((1 - (pack.amount_minor / pack.credits) / (entry.amount_minor / entry.credits)) * 100 + 1e-9));
}
// What a pack buys at the price of each kind of page (credits per successful page).
export const pageCosts = [
  { credits: 1, label: 'pages over HTTP' },
  { credits: 10, label: 'pages in a browser' },
  { credits: 25, label: 'protected pages', detail: 'browser over a residential IP' },
] as const;
export const pagesFor = (credits: number, cost: number) => integer.format(Math.floor(credits / cost));
// The smallest pack that covers the credits needed, and how many of it (more than one only past the largest pack).
export function packFor<T extends Pick<CreditPackage, 'credits'>>(packs: readonly T[], needed: number) {
  const sorted = [...packs].sort((a, b) => a.credits - b.credits), pack = sorted.find(item => item.credits >= needed) ?? sorted[sorted.length - 1];
  return { pack, count: Math.max(1, Math.ceil(needed / pack.credits)) };
}
export const ESTIMATE_PAGES_MAX = 100_000_000;
// What the estimator says for pages a month at a price per page: the credits, the pack to buy and how long it lasts.
export function estimateCredits(pages: number, perPage: number, currency: BillingCurrency) {
  const count = Math.max(0, Math.min(ESTIMATE_PAGES_MAX, Math.floor(Number.isFinite(pages) ? pages : 0)));
  const needed = count * perPage;
  if (needed <= 1000) return { credits: needed, pack: null, text: 'The 1,000 free credits cover this. Start free, and buy a pack when you need more.' };
  const { pack, count: packs } = packFor(packagesForCurrency(currency), needed), months = Math.floor(pack.credits / needed);
  const name = `${integer.format(pack.credits)}-credit pack`;
  const text = packs > 1
    ? `About ${packs} × the ${name} (${formatPrice(pack.amount_minor * packs, currency)}) a month. For steady volume like this, talk to us.`
    : months >= 2 ? `The ${name} (${formatPrice(pack.amount_minor, currency)}) lasts about ${months} months at this rate.`
      : `The ${name} (${formatPrice(pack.amount_minor, currency)}) covers a month at this rate.`;
  return { credits: needed, pack, text };
}
// The pack marked as the best value: the lowest price per credit.
export const bestValue = (packs: readonly CreditPackage[]) => packs.reduce((best, pack) => pack.amount_minor / pack.credits < best.amount_minor / best.credits ? pack : best);
export function formatCredits(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? integer.format(value) : '—';
}
