export interface CompareRow {
  label: string;
  fetchx: string;
  competitor: string;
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
  pricingSummary: string;
  competitorPricing: string;
  rows: CompareRow[];
  chooseFetchx: CompareChoice[];
  chooseCompetitor: CompareChoice[];
  faq: CompareFAQ[];
  sources: { label: string; href: string }[];
  omitted: string[];
}

const asOf = 'December 2026';

const fetchxBaseline = {
  pricingModel: 'Prepaid one-time credit packs (no automatic renewal). Paid credits have no scheduled expiration.',
  successBilling: 'Charged only when a request succeeds, at the price of the step that got the data. Blocks, timeouts and earlier failed attempts are free.',
  escalation: 'Auto mode climbs HTTP → datacenter → residential → Camoufox browser only as needed, and remembers what worked per site.',
  captcha: 'Turnstile, reCAPTCHA (including Enterprise), hCaptcha, MTCaptcha, GeeTest, Lemin and AWS WAF on successful browser requests (+10 credits).',
  formats: 'Body/HTML, markdown, text, links, metadata, parsed JSON, screenshots; extract reads a page into your JSON Schema.',
  mcp: 'Remote MCP at https://mcp.fetchx.ai/mcp (OAuth or API key) for page fetch, extract, batch and account tools.',
  freeTrial: '1,000 trial credits once per account; every route included; no payment details required to start.',
  creditCosts: '1 credit HTTP, 5 residential HTTP, 10 browser, 25 residential browser; captcha +10; extract +10 per started 25,000 tokens.',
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
    intro: 'Both are web scraping APIs that handle proxies, JavaScript rendering and anti-bot work for you. The practical differences are how you buy capacity (prepaid packs vs monthly credit plans), how costs escalate on harder sites, and how failures are billed.',
    asOf,
    pricingSummary: fetchxBaseline.pricingModel + ' Packs start at $2 for 10,000 credits ($0.20 per 1,000 credits) in the USD catalog.',
    competitorPricing: 'Monthly plans from Hobby at $49/mo (100,000 API credits) through Advanced at $1,975/mo (21,500,000 credits), with annual billing about 10% lower. Unused credits do not roll over. A free plan includes 1,000 API credits/month (5 concurrent), and new accounts get a 7-day trial with 5,000 credits. Domain and protection multipliers apply (for example Amazon 5 credits, Google/Bing 25, LinkedIn 30; Cloudflare/Datadome/PerimeterX bypass +10).',
    rows: [
      { label: 'Pricing model', fetchx: fetchxBaseline.pricingModel, competitor: 'Monthly (or annual) credit subscriptions; Scaling+ plans can add pay-as-you-go after the allowance.' },
      { label: 'Pay only for success', fetchx: fetchxBaseline.successBilling, competitor: 'ScraperAPI states failed requests are not charged (including on its MCP offering); successful scrapes consume credits that vary by domain and options.' },
      { label: 'Proxy / route escalation', fetchx: fetchxBaseline.escalation, competitor: 'Rotating proxy pools with premium / ultra-premium options; JS rendering and geotargeting are plan features rather than an explicit HTTP→DC→residential→browser ladder published as credits.' },
      { label: 'Captcha / anti-bot', fetchx: fetchxBaseline.captcha, competitor: 'CAPTCHA and anti-bot detection included on plans; bot-protection bypass can add credits on hard domains.' },
      { label: 'Output formats', fetchx: fetchxBaseline.formats, competitor: 'HTML with JS rendering, JSON auto parsing / structured data APIs, and related parsing tools on the platform.' },
      { label: 'MCP for AI agents', fetchx: fetchxBaseline.mcp, competitor: 'MCP server included with plans (remote endpoint for Claude Code, Cursor and similar clients).' },
      { label: 'Free / trial', fetchx: fetchxBaseline.freeTrial, competitor: '1,000 free API credits/month on the free plan; 5,000 credits for a 7-day trial at signup (no credit card required).' },
    ],
    chooseFetchx: [
      { title: 'Prepaid, non-expiring packs', text: 'You want one-time top-ups that do not reset on a billing cycle, with credit packs from $2 upward.' },
      { title: 'Step-priced escalation', text: 'You want a published ladder (1 / 5 / 10 / 25 credits) so easy pages stay cheap and only hard pages pay for residential or browser work.' },
      { title: 'Attempt-level transparency', text: 'You want every route attempt reported, with clear failed reasons and next actions when a page is blocked.' },
    ],
    chooseCompetitor: [
      { title: 'Monthly credit allowances', text: 'You prefer a fixed monthly credit pool with concurrency tiers and annual discounts.' },
      { title: 'Domain-specific product APIs', text: 'You want ScraperAPI’s broader product surface (crawler, DataPipeline, structured site APIs) inside one vendor account.' },
      { title: 'Established free monthly tier', text: 'You want an ongoing free plan with a small monthly credit allotment rather than a one-time trial.' },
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
    intro: 'ScrapingBee and FetchX both wrap proxies, browsers and anti-bot handling behind one API, with markdown/JSON-friendly outputs for AI workflows. Compare how credits renew, how rendering and premium proxies are priced, and what you get to try for free.',
    asOf,
    pricingSummary: fetchxBaseline.pricingModel + ' Successful HTTP pages cost 1 credit; browser pages 10 or 25 depending on the IP.',
    competitorPricing: 'Monthly standard plans from Hobby at $19/mo (75,000 API credits, 25 concurrent) to Business+ at $599/mo (8,000,000 credits). Credits are valid for one month and do not roll over. Basic requests start at 1 credit; JavaScript rendering costs 5 credits; premium proxies cost 10 or 25 credits depending on JS rendering. New accounts get 1,000 free API credits with no credit card required.',
    rows: [
      { label: 'Pricing model', fetchx: fetchxBaseline.pricingModel, competitor: 'Monthly API-credit subscriptions; credits expire at month end and do not roll over.' },
      { label: 'Pay only for success', fetchx: fetchxBaseline.successBilling, competitor: 'Charges only successful requests (HTTP 200, 404 or 410). Auto-mode tries the lowest-cost configuration first and charges only the configuration that worked.' },
      { label: 'Proxy / route escalation', fetchx: fetchxBaseline.escalation, competitor: 'Auto-mode escalates from classic to premium/stealth proxies as needed; JS rendering is a separate credit multiplier (5 credits).' },
      { label: 'Captcha / anti-bot', fetchx: fetchxBaseline.captcha, competitor: 'Built-in CAPTCHA bypass with rotating, premium and stealth proxies for harder anti-bot setups.' },
      { label: 'Output formats', fetchx: fetchxBaseline.formats, competitor: 'HTML, Markdown, plain text, screenshots, CSS/XPath extraction rules and AI Query JSON; dedicated Amazon/Google/YouTube and related APIs.' },
      { label: 'MCP for AI agents', fetchx: fetchxBaseline.mcp, competitor: 'Hosted MCP at https://mcp.scrapingbee.com/mcp with fetch, screenshot and search tools.' },
      { label: 'Free / trial', fetchx: fetchxBaseline.freeTrial, competitor: '1,000 free API credits on signup; no credit card required.' },
    ],
    chooseFetchx: [
      { title: 'Credits that do not reset monthly', text: 'You prefer prepaid packs without a monthly credit cliff.' },
      { title: 'Published residential/browser ladder', text: 'You want explicit step prices (1 / 5 / 10 / 25) tied to HTTP, residential and browser routes.' },
      { title: 'One fetch contract for agents', text: 'You want FetchX Studio / MCP with OAuth project keys and the same success-only billing as the REST API.' },
    ],
    chooseCompetitor: [
      { title: 'Lower entry monthly plan', text: 'You want a $19/mo Hobby plan with a large monthly credit pool for light production use.' },
      { title: 'Dedicated vertical APIs', text: 'You need ScrapingBee’s dedicated Amazon, Google, Walmart, YouTube or AI-model APIs alongside HTML scraping.' },
      { title: 'JS-default credit model', text: 'You are comfortable with a 5-credit JS rendering default and premium-proxy multipliers inside a monthly allowance.' },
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
    intro: 'Bright Data’s Web Unlocker and FetchX both aim to return unblocked page content with proxies, fingerprinting, CAPTCHA solving and JavaScript rendering behind one request. Compare per-request unlocker pricing with FetchX’s step-priced credit ladder.',
    asOf,
    pricingSummary: fetchxBaseline.pricingModel + ' ' + fetchxBaseline.creditCosts,
    competitorPricing: 'Web Unlocker free tier: 5,000 requests/month. Pay as you go: $1.50 per 1,000 successful requests. Scale: $499/month for 383,000 included requests, then $1.30 per 1,000 additional. Enterprise is custom. Standard unlocker requests advertise pay-only-for-success; enabling certain custom features can change failure billing (see Bright Data docs).',
    rows: [
      { label: 'Pricing model', fetchx: fetchxBaseline.pricingModel, competitor: 'Per successful request (unlocker), with free, pay-as-you-go, Scale ($499/mo) and enterprise tiers.' },
      { label: 'Pay only for success', fetchx: fetchxBaseline.successBilling, competitor: 'Web Unlocker advertises pay only for successful delivery on standard plans; PAYG and Scale list per-1K successful request rates.' },
      { label: 'Proxy / route escalation', fetchx: fetchxBaseline.escalation, competitor: 'Automated proxy management and retries across Bright Data’s networks; JS rendering and fingerprinting are built into the unlocker rather than billed as separate FetchX-style steps.' },
      { label: 'Captcha / anti-bot', fetchx: fetchxBaseline.captcha, competitor: 'Built-in CAPTCHA solving and anti-bot bypass (product materials list broad CAPTCHA/anti-bot coverage including Turnstile, reCAPTCHA, hCaptcha and many others).' },
      { label: 'Output formats', fetchx: fetchxBaseline.formats, competitor: 'HTML, JSON, Markdown and screenshots documented for Web Unlocker API responses.' },
      { label: 'MCP for AI agents', fetchx: fetchxBaseline.mcp, competitor: 'No clear public Web Unlocker MCP listing verified for this page (omitted rather than assumed).' },
      { label: 'Free / trial', fetchx: fetchxBaseline.freeTrial, competitor: 'Free tier with 5,000 requests per month (as listed on Web Unlocker pricing).' },
    ],
    chooseFetchx: [
      { title: 'Cheaper easy pages', text: 'Many of your URLs succeed over plain HTTP or light proxies, so a 1-credit or 5-credit step beats a flat unlocker CPM.' },
      { title: 'Prepaid packs without a monthly seat', text: 'You want Stripe credit packs and no $499 Scale commitment unless volume requires it.' },
      { title: 'Native MCP + Studio tools', text: 'You want FetchX’s MCP/OAuth agent path for fetch and extract in the same billing model.' },
    ],
    chooseCompetitor: [
      { title: 'Flat unlocker CPM', text: 'You prefer one price per successful unlock regardless of whether the page needed HTTP or a full browser stack.' },
      { title: 'Large free monthly allotment', text: 'You want 5,000 free Web Unlocker requests each month to start.' },
      { title: 'Bright Data ecosystem', text: 'You already use Bright Data proxies, Scraping Browser or datasets and want unlocker inside that account.' },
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
    intro: 'Zyte API and FetchX both combine unblocking, rendering and extraction in one web scraping API, with usage-based pricing and free trial credit to start. Compare commitment tiers, browser pricing bands and agent MCP access.',
    asOf,
    pricingSummary: fetchxBaseline.pricingModel + ' ' + fetchxBaseline.creditCosts,
    competitorPricing: 'Usage-based pricing “from $0.06 per 1,000 successful responses” at higher monthly commitments. Pay-as-you-go HTTP unblocking lists about $0.13–$1.27 per 1,000 responses; browser-rendered bands are higher (about $1.01–$16.08 per 1,000 on PAYG). Monthly commitments ($100–$500) reduce unit rates. New users get $5 free Zyte API credit / a 30-day trial window with no credit card required. Zyte charges only for successful responses.',
    rows: [
      { label: 'Pricing model', fetchx: fetchxBaseline.pricingModel, competitor: 'Usage-based Zyte API with optional monthly commitment levels; site difficulty and feature choice set the band.' },
      { label: 'Pay only for success', fetchx: fetchxBaseline.successBilling, competitor: 'Charged only for successful responses; rate limits and unsuccessful responses are free per Zyte docs.' },
      { label: 'Proxy / route escalation', fetchx: fetchxBaseline.escalation, competitor: 'Automatic ban handling with leanest proxy path by default; residential/datacenter/mobile IPs and browser rendering when needed.' },
      { label: 'Captcha / anti-bot', fetchx: fetchxBaseline.captcha, competitor: 'Built-in unblocking / ban handling; product materials describe dynamic adjustment of proxies and fingerprinting rather than a public per-captcha add-on price.' },
      { label: 'Output formats', fetchx: fetchxBaseline.formats, competitor: 'HTTP body, browser-rendered content, AI/automatic extraction to structured JSON, plus SERP and headless browser action products.' },
      { label: 'MCP for AI agents', fetchx: fetchxBaseline.mcp, competitor: 'Remote Zyte MCP at https://mcp.zyte.com/v1/mcp; MCP itself is free, API usage bills to the Zyte account.' },
      { label: 'Free / trial', fetchx: fetchxBaseline.freeTrial, competitor: '$5 free Zyte API credit for the first billing month / 30-day trial; no credit card required to start.' },
    ],
    chooseFetchx: [
      { title: 'Simple credit packs', text: 'You want fixed pack prices and a short credit table instead of site-tier bands that need a cost estimator.' },
      { title: 'Explicit captcha add-on', text: 'You want captcha solving listed as +10 credits on the successful request, with named solver coverage.' },
      { title: 'Non-expiring prepaid balance', text: 'You prefer credits that do not depend on a monthly commitment or spending-limit suspension after trial credit ends.' },
    ],
    chooseCompetitor: [
      { title: 'Site-tier unblocking bands', text: 'You want Zyte’s difficulty-based HTTP/browser price bands and commitment discounts at volume.' },
      { title: 'Extraction + Scrapy Cloud ecosystem', text: 'You need Zyte’s automatic extraction, SERP products or Scrapy Cloud alongside the API.' },
      { title: 'Agent + crawl platform MCP', text: 'You want Zyte MCP tools that reach beyond fetch into Zyte’s wider web-data platform.' },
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
    intro: 'Oxylabs Web Unblocker and FetchX both automate proxy selection, fingerprinting and JavaScript rendering so you can reach difficult public pages. The billing units differ sharply: Oxylabs prices Web Unblocker per GB of traffic inside a monthly credit subscription; FetchX prices per successful route step in credits.',
    asOf,
    pricingSummary: fetchxBaseline.pricingModel + ' ' + fetchxBaseline.creditCosts,
    competitorPricing: 'Oxylabs sells a shared monthly credit subscription (Starter from $15/mo, Basic $100/mo, Flexible $500/mo, Enterprise custom). Web Unblocker is billed per GB from that balance: about $7.20/GB (up to 2 GB), $6/GB (up to 16 GB), $4.80/GB (up to 104 GB) and $3/GB at 833+ GB. Oxylabs states you pay for successfully extracted data; billing counts request+response traffic on 2xx/4xx target responses, with nuances for client-side errors documented in their billing guide.',
    rows: [
      { label: 'Pricing model', fetchx: fetchxBaseline.pricingModel, competitor: 'Monthly shared credit subscription across Oxylabs products; Web Unblocker consumes GB-priced traffic from that balance.' },
      { label: 'Pay only for success', fetchx: fetchxBaseline.successBilling, competitor: 'Markets pay-only-for-successfully-extracted-data; docs bill traffic for successful 2xx/4xx extractions and for some client-side failures, while Oxylabs 5xx system failures are not billed.' },
      { label: 'Proxy / route escalation', fetchx: fetchxBaseline.escalation, competitor: 'Automated proxy management, rotation, retries and dynamic fingerprinting behind a proxy-like entry node (unblock.oxylabs.io).' },
      { label: 'Captcha / anti-bot', fetchx: fetchxBaseline.captcha, competitor: 'Reliable CAPTCHA handling called out on the Web Unblocker product page as part of automated access management.' },
      { label: 'Output formats', fetchx: fetchxBaseline.formats, competitor: 'HTML via proxy-like integration; JS rendering can return HTML or PNG screenshot via X-Oxylabs-Render. Parsed/structured data is a separate question on their FAQ (not assumed here).' },
      { label: 'MCP for AI agents', fetchx: fetchxBaseline.mcp, competitor: 'Oxylabs documents Agent Skills for AI coding agents; a dedicated public Web Unblocker MCP endpoint was not verified for this page.' },
      { label: 'Free / trial', fetchx: fetchxBaseline.freeTrial, competitor: 'Free-trial specifics for Web Unblocker were not confirmed from a clear public statement while writing this page (omitted).' },
    ],
    chooseFetchx: [
      { title: 'Per-page credit economics', text: 'Your responses vary widely in size and you want predictable per-success credits instead of GB traffic.' },
      { title: 'Markdown / schema extract in one API', text: 'You want markdown, screenshots and JSON Schema extract on the same fetch call without a separate parsing product assumption.' },
      { title: 'MCP with OAuth project keys', text: 'You want a documented MCP server that bills the same success-only fetch API.' },
    ],
    chooseCompetitor: [
      { title: 'Proxy-like drop-in', text: 'You want to point existing proxy-aware code at unblock.oxylabs.io with minimal API redesign.' },
      { title: 'Shared Oxylabs balance', text: 'You already buy Oxylabs residential or other products and want Web Unblocker on the same monthly credits.' },
      { title: 'GB pricing at huge HTML volumes', text: 'Your average response size makes per-GB pricing more predictable than per-request credits for your workload.' },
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
  intro: 'Side-by-side pages for high-volume scraping and unblocker products. Figures are taken from each vendor’s public pricing and docs as of December 2026. If a claim could not be sourced, it is omitted.',
  asOf,
};

export function getComparePage(slug: string) {
  return comparePages.find((page) => page.slug === slug);
}
