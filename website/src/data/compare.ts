export type CompareMark = 'yes' | 'partial' | 'no' | 'info';

export interface CompareCell {
  /** Optional scan mark borrowed from Firecrawl/ScrapingBee-style vs tables. */
  mark?: CompareMark;
  /** Short primary phrase for the cell. */
  summary: string;
  /** Optional one-line clarification; keep sourced, never invent. */
  detail?: string;
}

export interface CompareRow {
  label: string;
  fetchx: CompareCell;
  competitor: CompareCell;
}

export interface CompareChoice {
  title: string;
  text: string;
}

export interface CompareFAQ {
  question: string;
  answer: string;
}

export interface ComparePage {
  slug: string;
  name: string;
  shortName: string;
  productFocus: string;
  title: string;
  description: string;
  h1: string;
  intro: string;
  asOf: string;
  /** Short hero chips for scannability. */
  highlights: string[];
  pricingSummary: string;
  competitorPricing: string;
  pricingFetchxShort: string;
  pricingCompetitorShort: string;
  rows: CompareRow[];
  chooseFetchx: CompareChoice[];
  chooseCompetitor: CompareChoice[];
  faq: CompareFAQ[];
  sources: { label: string; href: string }[];
  omitted: string[];
}

const asOf = 'December 2026';

const fx = {
  pricing: {
    mark: 'info' as const,
    summary: 'Prepaid packs, no auto-renew',
    detail: 'Paid credits have no scheduled expiration. USD packs from $2 / 10,000 credits.',
  },
  success: {
    mark: 'yes' as const,
    summary: 'Yes — success only',
    detail: 'Charged at the step that got the data. Blocks, timeouts and earlier attempts are free.',
  },
  escalation: {
    mark: 'yes' as const,
    summary: 'HTTP → DC → residential → browser',
    detail: 'Auto mode climbs only as needed and remembers what worked per site.',
  },
  captcha: {
    mark: 'yes' as const,
    summary: 'Named solvers, +10 credits',
    detail: 'Turnstile, reCAPTCHA, hCaptcha, MTCaptcha, GeeTest, Lemin, AWS WAF on success.',
  },
  formats: {
    mark: 'yes' as const,
    summary: 'HTML, markdown, JSON, screenshots',
    detail: 'Plus text, links, metadata; extract fills your JSON Schema.',
  },
  mcp: {
    mark: 'yes' as const,
    summary: 'Yes — mcp.fetchx.ai',
    detail: 'OAuth or API key; fetch, extract, batch and account tools.',
  },
  trial: {
    mark: 'yes' as const,
    summary: '1,000 trial credits once',
    detail: 'Every route included; no payment details required to start.',
  },
};

export const comparePages: ComparePage[] = [
  {
    slug: 'scraperapi',
    name: 'ScraperAPI',
    shortName: 'ScraperAPI',
    productFocus: 'web scraping API',
    title: 'ScraperAPI Alternative & FetchX vs ScraperAPI | FetchX',
    description: 'Honest FetchX vs ScraperAPI comparison: prepaid credits vs monthly plans, pay-for-success billing, proxy escalation, formats, MCP and free trial. As of December 2026.',
    h1: 'ScraperAPI alternative:\nFetchX vs ScraperAPI',
    intro: 'Both handle proxies, JavaScript rendering and anti-bot work in one API. The practical differences are prepaid packs vs monthly credit plans, how harder sites escalate cost, and how failures are billed.',
    asOf,
    highlights: ['Pay for success', 'Prepaid packs from $2', 'MCP for agents', '1,000 trial credits'],
    pricingFetchxShort: 'One-time credit packs. No subscription. Paid credits do not expire on a schedule.',
    pricingCompetitorShort: 'Monthly (or annual) credit plans from $49/mo. Unused credits do not roll over.',
    pricingSummary: 'Prepaid one-time credit packs with no automatic renewal. Paid credits have no scheduled expiration. USD packs start at $2 for 10,000 credits ($0.20 per 1,000).',
    competitorPricing: 'Hobby $49/mo (100,000 credits) through Advanced $1,975/mo (21,500,000). Annual about 10% lower. Free plan: 1,000 credits/mo. 7-day trial: 5,000 credits. Domain multipliers apply (Amazon 5, Google/Bing 25, LinkedIn 30; bot-protection bypass +10).',
    rows: [
      { label: 'Pricing model', fetchx: fx.pricing, competitor: { mark: 'info', summary: 'Monthly credit subscriptions', detail: 'Scaling+ can add pay-as-you-go after the allowance.' } },
      { label: 'Pay only for success', fetchx: fx.success, competitor: { mark: 'yes', summary: 'Failed requests not charged', detail: 'Stated in product/MCP materials; successful scrapes use domain- and option-based credits.' } },
      { label: 'Proxy / route escalation', fetchx: fx.escalation, competitor: { mark: 'partial', summary: 'Premium / ultra-premium pools', detail: 'JS rendering and geotargeting are plan features; no published 1/5/10/25 credit ladder.' } },
      { label: 'Captcha / anti-bot', fetchx: fx.captcha, competitor: { mark: 'yes', summary: 'Included on plans', detail: 'Bot-protection bypass can add credits on hard domains.' } },
      { label: 'Output formats', fetchx: fx.formats, competitor: { mark: 'yes', summary: 'HTML, JS render, JSON parsing', detail: 'Structured data APIs and parsing tools on the platform.' } },
      { label: 'MCP for AI agents', fetchx: fx.mcp, competitor: { mark: 'yes', summary: 'MCP included with plans', detail: 'Remote endpoint for Claude Code, Cursor and similar clients.' } },
      { label: 'Free / trial', fetchx: fx.trial, competitor: { mark: 'yes', summary: '1,000 free /mo + 5,000 trial', detail: '7-day trial at signup; no credit card required.' } },
    ],
    chooseFetchx: [
      { title: 'Prepaid, non-expiring packs', text: 'One-time top-ups that do not reset each billing cycle, from $2 packs upward.' },
      { title: 'Step-priced escalation', text: 'Published 1 / 5 / 10 / 25 credit ladder so easy pages stay cheap.' },
      { title: 'Attempt-level transparency', text: 'Every route attempt reported, with clear failed reasons and next actions.' },
    ],
    chooseCompetitor: [
      { title: 'Monthly credit allowances', text: 'Fixed monthly credit pool with concurrency tiers and annual discounts.' },
      { title: 'Broader product surface', text: 'Crawler, DataPipeline and structured site APIs in one vendor account.' },
      { title: 'Ongoing free monthly tier', text: 'A free plan with a small monthly credit allotment, not only a one-time trial.' },
    ],
    faq: [
      { question: 'Is FetchX a ScraperAPI alternative?', answer: 'Yes, for teams that need a single fetch API with automatic unblocking, markdown/JSON outputs and agent MCP access. FetchX uses prepaid credits and charges only the successful step; ScraperAPI sells monthly credit plans with domain-based credit costs.' },
      { question: 'How does FetchX vs ScraperAPI pricing differ?', answer: 'FetchX sells one-time packs (for example $2 / 10,000 credits in USD) that do not auto-renew. ScraperAPI sells monthly plans starting at $49/mo for 100,000 credits, with unused credits resetting each cycle. Both advertise free or trial credits to start.' },
      { question: 'Do both charge only for successful scrapes?', answer: 'FetchX charges only succeeded requests at the step that worked. ScraperAPI’s public materials state failed requests are not charged and that credit cost depends on the target and parameters.' },
      { question: 'Which is better for AI agents?', answer: 'Both offer MCP servers. FetchX MCP uses OAuth or an API key against mcp.fetchx.ai; ScraperAPI documents a remote MCP endpoint for Claude Code, Cursor and similar clients. Choose based on billing model and the formats your agent needs.' },
    ],
    sources: [
      { label: 'ScraperAPI pricing', href: 'https://www.scraperapi.com/pricing/' },
      { label: 'ScraperAPI plans & billing FAQ', href: 'https://docs.scraperapi.com/resources/faq/plans-and-billing' },
      { label: 'ScraperAPI MCP', href: 'https://www.scraperapi.com/solutions/ai/mcp/' },
      { label: 'FetchX pricing', href: 'https://fetchx.ai/pricing' },
      { label: 'FetchX MCP docs', href: 'https://fetchx.ai/docs/mcp' },
      { label: 'FetchX Web Scraping API', href: 'https://fetchx.ai/products/web-scraping-api' },
    ],
    omitted: [
      'Exact ScraperAPI ultra-premium / enterprise negotiated rates (custom).',
      'Side-by-side success-rate benchmarks (not independently verified here).',
    ],
  },
  {
    slug: 'scrapingbee',
    name: 'ScrapingBee',
    shortName: 'ScrapingBee',
    productFocus: 'web scraping API',
    title: 'ScrapingBee Alternative & FetchX vs ScrapingBee | FetchX',
    description: 'Honest FetchX vs ScrapingBee comparison: prepaid packs vs monthly credits, auto escalation, pay-for-success, formats, MCP and free credits. As of December 2026.',
    h1: 'ScrapingBee alternative:\nFetchX vs ScrapingBee',
    intro: 'Both wrap proxies, browsers and anti-bot handling behind one API, with markdown/JSON-friendly outputs for AI workflows. Compare how credits renew, how rendering is priced, and what you get free.',
    asOf,
    highlights: ['Pay for success', 'Non-expiring packs', 'Step-priced routes', 'MCP included'],
    pricingFetchxShort: 'Prepaid packs. Failed requests free. Browser routes 10 or 25 credits.',
    pricingCompetitorShort: 'Monthly credits from $19/mo. Credits expire monthly. JS render = 5 credits.',
    pricingSummary: 'Prepaid one-time credit packs with no automatic renewal. Successful HTTP pages cost 1 credit; browser pages 10 or 25 depending on the IP.',
    competitorPricing: 'Hobby $19/mo (75,000 credits, 25 concurrent) to Business+ $599/mo (8,000,000). Credits valid one month, no rollover. Basic request 1 credit; JS rendering 5; premium proxies 10 or 25 with JS. Free: 1,000 credits, no card.',
    rows: [
      { label: 'Pricing model', fetchx: fx.pricing, competitor: { mark: 'info', summary: 'Monthly API-credit plans', detail: 'Credits expire at month end and do not roll over.' } },
      { label: 'Pay only for success', fetchx: fx.success, competitor: { mark: 'yes', summary: 'Yes — 200 / 404 / 410', detail: 'Auto-mode charges only the configuration that worked.' } },
      { label: 'Proxy / route escalation', fetchx: fx.escalation, competitor: { mark: 'yes', summary: 'Auto-mode to premium/stealth', detail: 'JS rendering is a separate 5-credit multiplier.' } },
      { label: 'Captcha / anti-bot', fetchx: fx.captcha, competitor: { mark: 'yes', summary: 'CAPTCHA bypass included', detail: 'Rotating, premium and stealth proxies for harder setups.' } },
      { label: 'Output formats', fetchx: fx.formats, competitor: { mark: 'yes', summary: 'HTML, Markdown, JSON, shots', detail: 'CSS/XPath rules, AI Query; dedicated Amazon/Google/YouTube APIs.' } },
      { label: 'MCP for AI agents', fetchx: fx.mcp, competitor: { mark: 'yes', summary: 'Yes — mcp.scrapingbee.com', detail: 'Fetch, screenshot and search tools.' } },
      { label: 'Free / trial', fetchx: fx.trial, competitor: { mark: 'yes', summary: '1,000 free credits', detail: 'No credit card required on signup.' } },
    ],
    chooseFetchx: [
      { title: 'Credits that do not reset monthly', text: 'Prepaid packs without a monthly credit cliff.' },
      { title: 'Published residential/browser ladder', text: 'Explicit 1 / 5 / 10 / 25 step prices tied to routes.' },
      { title: 'One fetch contract for agents', text: 'MCP with OAuth project keys and the same success-only billing as REST.' },
    ],
    chooseCompetitor: [
      { title: 'Lower entry monthly plan', text: '$19/mo Hobby with a large monthly credit pool for light production.' },
      { title: 'Dedicated vertical APIs', text: 'Amazon, Google, Walmart, YouTube or AI-model APIs alongside HTML scraping.' },
      { title: 'JS-default credit model', text: 'Comfortable with a 5-credit JS default and premium-proxy multipliers.' },
    ],
    faq: [
      { question: 'Is FetchX a ScrapingBee alternative?', answer: 'Yes for general web fetch, unblocking, markdown/JSON output and MCP. FetchX emphasizes prepaid non-expiring credits and a step-priced escalation ladder; ScrapingBee emphasizes monthly credit plans and dedicated site APIs.' },
      { question: 'How does FetchX vs ScrapingBee billing compare?', answer: 'Both charge successful requests only. FetchX packs do not auto-renew or expire on a schedule. ScrapingBee monthly credits are valid for one month and do not roll over. ScrapingBee JS rendering is 5 credits; FetchX browser routes are 10 or 25 credits depending on IP type.' },
      { question: 'Do both support MCP?', answer: 'Yes. FetchX serves MCP at mcp.fetchx.ai; ScrapingBee hosts MCP at mcp.scrapingbee.com. Each bills agent tool calls like normal API usage against your account.' },
      { question: 'What free credits do I get?', answer: 'FetchX gives 1,000 trial credits once per account. ScrapingBee gives 1,000 free API credits on signup.' },
    ],
    sources: [
      { label: 'ScrapingBee pricing', href: 'https://www.scrapingbee.com/pricing/' },
      { label: 'ScrapingBee FAQ (success billing, auto-mode, free credits)', href: 'https://www.scrapingbee.com/faq/' },
      { label: 'ScrapingBee remote MCP', href: 'https://www.scrapingbee.com/documentation/remote-mcp/' },
      { label: 'FetchX pricing', href: 'https://fetchx.ai/pricing' },
      { label: 'FetchX MCP docs', href: 'https://fetchx.ai/docs/mcp' },
    ],
    omitted: [
      'ScrapingBee enterprise custom concurrency beyond published plans.',
      'Stealth-proxy exact credit matrix beyond the published 10/25 premium figures.',
    ],
  },
  {
    slug: 'bright-data',
    name: 'Bright Data',
    shortName: 'Bright Data Web Unlocker',
    productFocus: 'Web Unlocker API',
    title: 'Bright Data Web Unlocker Alternative & FetchX vs Bright Data | FetchX',
    description: 'Honest FetchX vs Bright Data Web Unlocker comparison: prepaid credits vs per-request unlocker pricing, pay-for-success, rendering, captchas and free tier. As of December 2026.',
    h1: 'Bright Data alternative:\nFetchX vs Web Unlocker',
    intro: 'Both return unblocked page content with proxies, fingerprinting, CAPTCHA solving and JavaScript rendering behind one request. Compare flat unlocker CPM with FetchX’s step-priced credit ladder.',
    asOf,
    highlights: ['Step-priced routes', 'Pay for success', 'MCP included', 'Prepaid from $2'],
    pricingFetchxShort: 'Credits by route step (1 / 5 / 10 / 25). Easy pages stay cheap.',
    pricingCompetitorShort: 'Per successful request. PAYG $1.50/1K; Scale $499/mo for 383K.',
    pricingSummary: 'Prepaid packs. 1 credit HTTP, 5 residential, 10 browser, 25 residential browser; captcha +10; extract +10 per started 25,000 tokens.',
    competitorPricing: 'Free tier: 5,000 requests/month. PAYG: $1.50 per 1,000 successful. Scale: $499/month for 383,000 then $1.30/1K. Enterprise custom. Standard unlocker advertises pay-only-for-success.',
    rows: [
      { label: 'Pricing model', fetchx: fx.pricing, competitor: { mark: 'info', summary: 'Per successful request', detail: 'Free, PAYG, Scale ($499/mo) and enterprise tiers.' } },
      { label: 'Pay only for success', fetchx: fx.success, competitor: { mark: 'yes', summary: 'Yes on standard unlocker', detail: 'Custom unlocker features can change failure billing — check Bright Data docs.' } },
      { label: 'Proxy / route escalation', fetchx: fx.escalation, competitor: { mark: 'yes', summary: 'Automated unlocker stack', detail: 'Proxy management, retries, JS and fingerprinting in one per-request price.' } },
      { label: 'Captcha / anti-bot', fetchx: fx.captcha, competitor: { mark: 'yes', summary: 'Built-in CAPTCHA solving', detail: 'Broad anti-bot coverage listed on the product page.' } },
      { label: 'Output formats', fetchx: fx.formats, competitor: { mark: 'yes', summary: 'HTML, JSON, Markdown, shots', detail: 'Documented for Web Unlocker API responses.' } },
      { label: 'MCP for AI agents', fetchx: fx.mcp, competitor: { mark: 'no', summary: 'Not verified here', detail: 'No clear public Web Unlocker MCP listing found for this page.' } },
      { label: 'Free / trial', fetchx: fx.trial, competitor: { mark: 'yes', summary: '5,000 requests / month', detail: 'Free tier as listed on Web Unlocker pricing.' } },
    ],
    chooseFetchx: [
      { title: 'Cheaper easy pages', text: 'Many URLs succeed over HTTP or light proxies, so 1–5 credits beat a flat unlocker CPM.' },
      { title: 'Prepaid without Scale seat', text: 'Stripe credit packs and no $499 commitment unless volume needs it.' },
      { title: 'Native MCP + Studio tools', text: 'MCP/OAuth agent path for fetch and extract in the same billing model.' },
    ],
    chooseCompetitor: [
      { title: 'Flat unlocker CPM', text: 'One price per successful unlock regardless of HTTP vs full browser stack.' },
      { title: 'Large free monthly allotment', text: '5,000 free Web Unlocker requests each month to start.' },
      { title: 'Bright Data ecosystem', text: 'Already using Bright Data proxies, Scraping Browser or datasets.' },
    ],
    faq: [
      { question: 'Is FetchX a Bright Data Web Unlocker alternative?', answer: 'Yes for teams that need unblocking, rendering and structured outputs through one API. FetchX prices by the route that worked; Web Unlocker prices primarily per successful request.' },
      { question: 'How does FetchX vs Bright Data pricing compare?', answer: 'FetchX prepaid packs start at $2 / 10,000 credits. Bright Data Web Unlocker lists PAYG at $1.50 / 1,000 successful requests and Scale at $499/mo for 383,000 requests. Convert carefully: FetchX credits are not 1:1 with unlocker requests when routes differ.' },
      { question: 'Do both pay only for success?', answer: 'FetchX always charges only succeeded requests. Bright Data Web Unlocker advertises pay-for-success on standard unlocker usage; custom unlocker features can change whether failures bill—check Bright Data’s current docs for those modes.' },
      { question: 'Which formats are available?', answer: 'Both document HTML/JSON-oriented outputs; Bright Data also documents Markdown and screenshots for Web Unlocker. FetchX adds schema extract and attempt metadata on every response.' },
    ],
    sources: [
      { label: 'Bright Data Web Unlocker pricing', href: 'https://brightdata.com/pricing/web-unlocker' },
      { label: 'Bright Data Web Unlocker product', href: 'https://brightdata.com/products/web-unlocker' },
      { label: 'FetchX pricing', href: 'https://fetchx.ai/pricing' },
      { label: 'FetchX Web Unblocker', href: 'https://fetchx.ai/products/web-unblocker' },
    ],
    omitted: [
      'Bright Data Web Unlocker MCP (no clear official listing verified while writing this page).',
      'Premium-domain unlocker surcharges (not clearly published as a fixed public rate).',
      'Exact PAYG vs Scale promotional match offers (time-limited).',
    ],
  },
  {
    slug: 'zyte',
    name: 'Zyte',
    shortName: 'Zyte API',
    productFocus: 'web scraping API',
    title: 'Zyte API Alternative & FetchX vs Zyte | FetchX',
    description: 'Honest FetchX vs Zyte API comparison: prepaid credits vs usage tiers, pay-for-success, browser rendering, extraction, MCP and free trial credit. As of December 2026.',
    h1: 'Zyte API alternative:\nFetchX vs Zyte',
    intro: 'Both combine unblocking, rendering and extraction in one web scraping API, with usage-based pricing and free trial credit to start. Compare commitment tiers with FetchX’s fixed step table.',
    asOf,
    highlights: ['Fixed credit ladder', 'Pay for success', 'MCP included', '1,000 trial credits'],
    pricingFetchxShort: 'Fixed step table: 1–25 credits per successful route.',
    pricingCompetitorShort: 'Site-tier bands. From ~$0.06/1K at higher commitments.',
    pricingSummary: 'Prepaid packs with a short credit table: 1 HTTP, 5 residential, 10 browser, 25 residential browser.',
    competitorPricing: 'From $0.06 per 1,000 successful responses at higher commitments. PAYG HTTP ~$0.13–$1.27/1K; browser ~$1.01–$16.08/1K. Commitments $100–$500 reduce rates. Free: $5 credit / 30-day trial, no card.',
    rows: [
      { label: 'Pricing model', fetchx: fx.pricing, competitor: { mark: 'info', summary: 'Usage bands + commitments', detail: 'Site difficulty and feature choice set the price band.' } },
      { label: 'Pay only for success', fetchx: fx.success, competitor: { mark: 'yes', summary: 'Yes — successful only', detail: 'Rate limits and unsuccessful responses are free per Zyte docs.' } },
      { label: 'Proxy / route escalation', fetchx: fx.escalation, competitor: { mark: 'yes', summary: 'Leanest path by default', detail: 'Residential/datacenter/mobile and browser rendering when needed.' } },
      { label: 'Captcha / anti-bot', fetchx: fx.captcha, competitor: { mark: 'partial', summary: 'Built-in unblocking', detail: 'No public per-captcha add-on price listed like FetchX’s +10.' } },
      { label: 'Output formats', fetchx: fx.formats, competitor: { mark: 'yes', summary: 'HTTP, browser, AI extract', detail: 'Structured JSON, SERP and headless browser action products.' } },
      { label: 'MCP for AI agents', fetchx: fx.mcp, competitor: { mark: 'yes', summary: 'Yes — mcp.zyte.com', detail: 'MCP free; API usage bills to the Zyte account.' } },
      { label: 'Free / trial', fetchx: fx.trial, competitor: { mark: 'yes', summary: '$5 free / 30-day trial', detail: 'No credit card required to start.' } },
    ],
    chooseFetchx: [
      { title: 'Simple credit packs', text: 'Fixed pack prices and a short credit table instead of site-tier estimators.' },
      { title: 'Explicit captcha add-on', text: 'Captcha solving listed as +10 credits with named solver coverage.' },
      { title: 'Non-expiring prepaid balance', text: 'Credits that do not depend on monthly commitment after trial credit ends.' },
    ],
    chooseCompetitor: [
      { title: 'Site-tier unblocking bands', text: 'Difficulty-based HTTP/browser bands and commitment discounts at volume.' },
      { title: 'Extraction + Scrapy Cloud', text: 'Automatic extraction, SERP products or Scrapy Cloud alongside the API.' },
      { title: 'Wider platform MCP', text: 'MCP tools that reach beyond fetch into Zyte’s web-data platform.' },
    ],
    faq: [
      { question: 'Is FetchX a Zyte API alternative?', answer: 'Yes for unblocking, rendering and JSON extraction through one API. FetchX uses prepaid credits with a fixed step table; Zyte API prices by site tier and feature with optional monthly commitments.' },
      { question: 'How does FetchX vs Zyte pricing compare?', answer: 'FetchX packs start at $2 / 10,000 credits with 1–25 credits per successful route. Zyte publishes HTTP unblocking from roughly $0.13–$1.27 per 1,000 successful responses on PAYG, lower with commitments, and higher bands for browser rendering. Use each vendor’s estimator for your domains.' },
      { question: 'Do both support MCP?', answer: 'Yes. FetchX MCP is at mcp.fetchx.ai; Zyte MCP is at mcp.zyte.com. Both bill underlying API usage to your account.' },
      { question: 'What free credit do new accounts get?', answer: 'FetchX: 1,000 trial credits once. Zyte: $5 free API credit for the first billing month (30-day trial messaging on marketing pages).' },
    ],
    sources: [
      { label: 'Zyte API product & pricing table', href: 'https://www.zyte.com/zyte-api/' },
      { label: 'Zyte pricing overview', href: 'https://www.zyte.com/pricing/' },
      { label: 'Zyte API pricing docs', href: 'https://docs.zyte.com/zyte-api/pricing.html' },
      { label: 'Zyte MCP', href: 'https://www.zyte.com/mcp/' },
      { label: 'FetchX pricing', href: 'https://fetchx.ai/pricing' },
      { label: 'FetchX MCP docs', href: 'https://fetchx.ai/docs/mcp' },
    ],
    omitted: [
      'Exact per-domain Zyte tier for any named website (use Zyte’s estimator).',
      'Zyte Enterprise custom RPM and contract terms.',
    ],
  },
  {
    slug: 'oxylabs',
    name: 'Oxylabs',
    shortName: 'Oxylabs Web Unblocker',
    productFocus: 'Web Unblocker',
    title: 'Oxylabs Web Unblocker Alternative & FetchX vs Oxylabs | FetchX',
    description: 'Honest FetchX vs Oxylabs Web Unblocker comparison: per-request credits vs per-GB unblocker billing, pay-for-success, JS rendering, captchas and formats. As of December 2026.',
    h1: 'Oxylabs alternative:\nFetchX vs Web Unblocker',
    intro: 'Both automate proxy selection, fingerprinting and JavaScript rendering for difficult public pages. Billing units differ: Oxylabs prices per GB inside a monthly subscription; FetchX prices per successful route step.',
    asOf,
    highlights: ['Per-page credits', 'Pay for success', 'Markdown + extract', 'MCP included'],
    pricingFetchxShort: 'Per successful route step in credits — not billed by GB.',
    pricingCompetitorShort: 'Per-GB from a monthly balance (~$7.20–$3/GB by volume).',
    pricingSummary: 'Prepaid packs charged per successful route step (1–25 credits), not by response bytes.',
    competitorPricing: 'Shared monthly credit subscription from $15/mo. Web Unblocker ~$7.20/GB (≤2 GB) down to $3/GB at 833+ GB. Success-oriented billing on 2xx/4xx traffic; see Oxylabs billing guide for client-error nuances.',
    rows: [
      { label: 'Pricing model', fetchx: fx.pricing, competitor: { mark: 'info', summary: 'Monthly balance, billed per GB', detail: 'Shared credits across Oxylabs products; Web Unblocker draws GB traffic.' } },
      { label: 'Pay only for success', fetchx: fx.success, competitor: { mark: 'partial', summary: 'Success-oriented, with nuances', detail: '2xx/4xx traffic bills; some client-side failures bill; Oxylabs 5xx do not.' } },
      { label: 'Proxy / route escalation', fetchx: fx.escalation, competitor: { mark: 'yes', summary: 'Automated unblocker node', detail: 'Rotation, retries and fingerprinting via unblock.oxylabs.io.' } },
      { label: 'Captcha / anti-bot', fetchx: fx.captcha, competitor: { mark: 'yes', summary: 'CAPTCHA handling included', detail: 'Called out on the Web Unblocker product page.' } },
      { label: 'Output formats', fetchx: fx.formats, competitor: { mark: 'partial', summary: 'HTML + optional PNG', detail: 'JS render via X-Oxylabs-Render; structured parse not assumed here.' } },
      { label: 'MCP for AI agents', fetchx: fx.mcp, competitor: { mark: 'partial', summary: 'Agent Skills documented', detail: 'Dedicated Web Unblocker MCP endpoint not verified for this page.' } },
      { label: 'Free / trial', fetchx: fx.trial, competitor: { mark: 'no', summary: 'Not confirmed here', detail: 'Clear public free-trial allotment was not verified while writing.' } },
    ],
    chooseFetchx: [
      { title: 'Per-page credit economics', text: 'Predictable per-success credits when response sizes vary widely.' },
      { title: 'Markdown / schema extract in one API', text: 'Markdown, screenshots and JSON Schema extract on the same fetch call.' },
      { title: 'MCP with OAuth project keys', text: 'Documented MCP server that bills the same success-only fetch API.' },
    ],
    chooseCompetitor: [
      { title: 'Proxy-like drop-in', text: 'Point existing proxy-aware code at unblock.oxylabs.io with minimal redesign.' },
      { title: 'Shared Oxylabs balance', text: 'Already buying Oxylabs residential or other products on the same credits.' },
      { title: 'GB pricing at huge HTML volumes', text: 'Average response size makes per-GB more predictable than per-request credits.' },
    ],
    faq: [
      { question: 'Is FetchX an Oxylabs Web Unblocker alternative?', answer: 'Yes when you want unblocking and rendering through an application API with markdown/JSON outputs. Oxylabs Web Unblocker is often adopted as a proxy-like endpoint billed per GB; FetchX is a fetch API billed per successful route step.' },
      { question: 'How does FetchX vs Oxylabs pricing compare?', answer: 'FetchX sells prepaid packs and charges 1–25 credits per successful step. Oxylabs Web Unblocker draws from a monthly subscription at roughly $7.20–$3 per GB depending on plan volume. Convert using your average bytes per page before comparing unit costs.' },
      { question: 'Do both pay only for success?', answer: 'FetchX charges only succeeded requests. Oxylabs markets success-based payment and documents that 2xx/4xx extractions consume traffic, with separate rules for client errors versus Oxylabs 5xx failures—read their billing guide for edge cases.' },
      { question: 'Which is easier for AI agents?', answer: 'FetchX publishes an MCP server for fetch/extract. Oxylabs publishes Agent Skills that teach agents to use Web Unblocker; confirm the skill workflow against your client. Prefer the integration style your agents already use.' },
    ],
    sources: [
      { label: 'Oxylabs Web Unblocker product', href: 'https://oxylabs.io/products/web-unblocker' },
      { label: 'Oxylabs pricing', href: 'https://oxylabs.io/pricing' },
      { label: 'Oxylabs Web Unblocker billing docs', href: 'https://developers.oxylabs.io/products/web-unblocker/billing-information' },
      { label: 'FetchX pricing', href: 'https://fetchx.ai/pricing' },
      { label: 'FetchX Web Unblocker', href: 'https://fetchx.ai/products/web-unblocker' },
      { label: 'FetchX MCP docs', href: 'https://fetchx.ai/docs/mcp' },
    ],
    omitted: [
      'Oxylabs Web Unblocker free-trial length/credits (FAQ present; clear public allotment not confirmed here).',
      'Dedicated Oxylabs Web Unblocker MCP endpoint (Agent Skills documented instead).',
      'Firecrawl was not included; Oxylabs is the clearer unblocker SEO fit for this set.',
    ],
  },
];

export const compareIndex = {
  title: 'Compare FetchX — Web Scraping API Alternatives | FetchX',
  description: 'Compare FetchX with ScraperAPI, ScrapingBee, Bright Data Web Unlocker, Zyte API and Oxylabs Web Unblocker. Honest pricing, success billing, formats, MCP and free trial notes as of December 2026.',
  h1: 'Compare FetchX\nwith popular alternatives',
  intro: 'Side-by-side pages for high-volume scraping and unblocker products. Figures come from each vendor’s public pricing and docs as of December 2026. Claims without a clear source are omitted.',
  asOf,
};

export function getComparePage(slug: string) {
  return comparePages.find((page) => page.slug === slug);
}

export function markLabel(mark?: CompareMark) {
  if (mark === 'yes') return 'Yes';
  if (mark === 'partial') return 'Partial';
  if (mark === 'no') return 'No / omitted';
  if (mark === 'info') return 'Info';
  return '';
}
