import { describe, expect, it } from 'vitest';
import { currencyForRequest, handlePricing, requestCountry } from '../src/server/pricing';
import { bestValue, creditPackages, estimateCredits, packFor, formatMoney, formatPrice, formatRate, inrCreditPackages, isCreditPlanId, pagesFor, savingPercent } from '../src/data/credit-packages';

function request(country?: unknown, init: RequestInit = {}) {
  const value = new Request('https://fetchx.ai/api/pricing?currency=usd&country=US', init);
  if (country !== undefined) Object.defineProperty(value, 'cf', { value: { country } });
  return value;
}
describe('country-selected public pricing', () => {
  it('uses trusted Cloudflare country and ignores spoofed headers and query values', async () => {
    const incoming = request('IN', { headers: { 'CF-IPCountry': 'US', 'X-FetchX-Client-Country': 'US', 'Accept-Language': 'en-US' } });
    expect(requestCountry(incoming)).toBe('IN');
    const response = handlePricing(incoming), value = await response.json() as { currency: string; payment_method: string; trial_credits: number; plans: typeof inrCreditPackages };
    expect(value).toEqual({ currency: 'inr', payment_method: 'upi', trial_credits: 1000, plans: inrCreditPackages });
    expect(value.plans.map(plan => [plan.amount_minor, plan.credits, plan.saving])).toEqual([
      [17500, 10000, null], [75000, 50000, '14.3%'], [180000, 150000, '31.4%'], [900000, 1000000, '48.6%'],
    ]);
    expect(value.plans.every(plan => plan.currency === 'inr' && plan.id.endsWith('-inr'))).toBe(true);
  });
  it('defaults other and unknown locations to USD without trusting caller country headers', async () => {
    for (const country of ['US', 'GB', undefined, null, 'XX', 'in', 'IND', 1]) {
      const incoming = request(country, { headers: { 'CF-IPCountry': 'IN', 'X-FetchX-Client-Country': 'IN', 'Accept-Language': 'en-IN' } });
      expect(currencyForRequest(incoming)).toBe('usd');
      const value = await handlePricing(incoming).json() as { currency: string; plans: { currency: string; amount_minor: number }[] };
      expect(value.currency).toBe('usd');
      expect(value.plans.map(plan => plan.amount_minor)).toEqual([200, 800, 2000, 10000]);
      expect(value.plans.every(plan => plan.currency === 'usd')).toBe(true);
    }
  });
  it('prevents shared caching of location-selected prices and accepts only read methods', () => {
    const response = handlePricing(request('IN'));
    for (const header of ['Cache-Control', 'CDN-Cache-Control', 'Cloudflare-CDN-Cache-Control']) expect(response.headers.get(header)).toContain('no-store');
    expect(response.headers.get('Cache-Control')).toContain('private');
    expect(handlePricing(request('IN', { method: 'HEAD' })).body).toBeNull();
    expect(handlePricing(request('IN', { method: 'POST' })).status).toBe(405);
    expect(handlePricing(request('IN', { method: 'POST' })).headers.get('Allow')).toBe('GET, HEAD');
  });
  it('formats actual minor units and keeps INR and USD plan hints distinct', () => {
    expect(formatMoney(17500, 'inr')).toBe('₹175');
    expect(formatMoney(900000, 'inr')).toBe('₹9,000');
    expect(formatMoney(200, 'usd')).toBe('$2.00');
    expect(formatRate(17500, 10000, 'inr')).toBe('₹17.50 per 1,000 credits');
    expect(formatRate(75000, 50000, 'inr')).toBe('₹15.00 per 1,000 credits');
    expect(formatRate(180000, 150000, 'inr')).toBe('₹12.00 per 1,000 credits');
    expect(formatRate(900000, 1000000, 'inr')).toBe('₹9.00 per 1,000 credits');
    expect(formatRate(2000, 150000, 'usd')).toBe('$0.13 per 1,000 credits');
    expect(creditPackages.map(pack => formatPrice(pack.amount_minor, 'usd'))).toEqual(['$2', '$8', '$20', '$100']);
    expect(inrCreditPackages.map(pack => formatPrice(pack.amount_minor, 'inr'))).toEqual(['₹175', '₹750', '₹1,800', '₹9,000']);
    expect(formatPrice(199, 'usd')).toBe('$1.99');
    expect(isCreditPlanId('credits-10000-inr')).toBe(true);
    expect(isCreditPlanId('credits-10000')).toBe(true);
    expect(isCreditPlanId('credits-10000-eur')).toBe(false);
  });
  it('rounds savings down so a pack never claims more than it saves, and marks the cheapest credit as best value', () => {
    expect(creditPackages.map(pack => savingPercent(pack, creditPackages))).toEqual([0, 20, 33, 50]);
    expect(inrCreditPackages.map(pack => savingPercent(pack, inrCreditPackages))).toEqual([0, 14, 31, 48]);
    expect(bestValue(creditPackages).id).toBe('credits-1000000');
    expect(bestValue(inrCreditPackages).id).toBe('credits-1000000-inr');
    expect([pagesFor(50000, 1), pagesFor(50000, 10), pagesFor(50000, 25), pagesFor(10, 25)]).toEqual(['50,000', '5,000', '2,000', '0']);
  });
  it('estimates credits a month and the pack that covers them', () => {
    expect(estimateCredits(20_000, 10, 'usd')).toMatchObject({ credits: 200_000, pack: { id: 'credits-1000000' }, text: 'The 1,000,000-credit pack ($100) lasts about 5 months at this rate.' });
    expect(estimateCredits(5_000, 25, 'usd')).toMatchObject({ credits: 125_000, pack: { id: 'credits-150000' }, text: 'The 150,000-credit pack ($20) covers a month at this rate.' });
    expect(estimateCredits(160_000, 1, 'inr').pack?.id).toBe('credits-1000000-inr');
    expect(estimateCredits(300_000, 10, 'usd').text).toBe('About 3 × the 1,000,000-credit pack ($300) a month. For steady volume like this, talk to us.');
    for (const pages of [0, 100, -5, Number.NaN]) expect(estimateCredits(pages, 10, 'usd').pack).toBeNull();
    expect(estimateCredits(1e12, 1, 'usd').credits).toBe(100_000_000);
    expect(packFor(creditPackages, 10_001).pack.id).toBe('credits-50000');
  });
});
