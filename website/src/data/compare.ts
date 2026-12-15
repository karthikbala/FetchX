export type CompareVerdict = 'advantage' | 'disadvantage' | 'caveat' | 'neutral';

export interface CompareCell {
  text: string;
  verdict?: CompareVerdict;
  win?: boolean;
}

export interface CompareRow {
  label: string;
  fetchx: CompareCell;
  competitor: CompareCell;
}

export interface WhySwitchItem {
  title: string;
  body: string;
}

export interface CostLine {
  text: string;
}

export interface CostScenario {
  title: string;
  lines: string[];
  badge?: { label: string; tone: 'fetchx' | 'competitor' };
}

export interface CostTableRow {
  cells: string[];
  badge?: { label: string; tone: 'fetchx' | 'competitor' };
  emphasizeCell?: number;
}

export interface CostSection {
  id: string;
  eyebrow: string;
  title: string;
  intro: string;
  kind: 'scenarios' | 'matrix' | 'break-even';
  scenarios?: CostScenario[];
  matrix?: { headers: string[]; rows: CostTableRow[]; notes?: string[] };
  breakEven?: {
    headers: string[];
    rows: { cells: string[]; cheapIndex?: number }[];
    rule: string;
    exampleTitle: string;
    exampleLines: string[];
    counterExample?: string;
  };
  chart?: 'bright-ladder' | 'oxylabs-lines';
}

export interface SwitchSection {
  curlBefore: string;
  curlAfter: string;
  pythonBefore: string;
  pythonAfter: string;
  afterNote?: string;
  paramMap: { from: string; to: string }[];
  competitorLabel: string;
}

export interface ComparePage {
  slug: string;
  name: string;
  shortName: string;
  productFocus: string;
  title: string;
  description: string;
  eyebrow: string;
  h1Lead: string;
  h1Promise: string;
  subhead: string;
  proofChips: string[];
  secondaryCta: { label: string; href: string };
  microCopy: string;
  heroVisual: 'receipts' | 'credit-meter' | 'price-ladder' | 'range-bar' | 'traffic-chart';
  whyHeading: string;
  whySwitch: WhySwitchItem[];
  tableIntro: string;
  rows: CompareRow[];
  honestNote: string;
  cost: CostSection;
  switchSection: SwitchSection;
  faq: { question: string; answer: string }[];
  finalTitle: string;
  finalText: string;
  sourcesLine: string;
  sources: { label: string; href: string }[];
  hubCard: { headline: string; keyNumber: string };
}

/** Escape HTML, then render inline `code`, **bold**, and *italic* from copy markdown. */
export function emphasize(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
}

export function cellWins(fetchx: CompareCell, competitor: CompareCell): boolean {
  return fetchx.verdict === 'advantage' && competitor.verdict !== 'advantage';
}

const checked = '11 and 14 Dec 2026';

export const comparePages: ComparePage[] = [
  {
    slug: 'scraperapi',
    name: 'ScraperAPI',
    shortName: 'ScraperAPI',
    productFocus: 'Web scraping API',
    title: 'ScraperAPI Alternative: No Monthly Reset | FetchX',
    description: 'FetchX vs ScraperAPI: one-time credit packs from $2 that never expire, one price per route on every domain, no charge for failures. 1,000 free credits.',
    eyebrow: 'FetchX vs ScraperAPI',
    h1Lead: 'ScraperAPI resets your credits every month.',
    h1Promise: 'FetchX credits never expire.',
    subhead: 'ScraperAPI makes you choose a monthly plan before you know your volume. Credits you don\'t use vanish at renewal, and Google or LinkedIn pages cost up to 30× more. FetchX sells one-time packs from $2 and charges the same price per route on every domain. Blocks and timeouts cost nothing, and with `expect` set, neither does a page without your data.',
    proofChips: ['From $2, no subscription', 'Paid credits never expire', 'Failed requests: 0 credits'],
    secondaryCta: { label: 'See the cost math ↓', href: '#cost-math' },
    microCopy: 'No card needed. Every route is included in the trial.',
    heroVisual: 'receipts',
    whyHeading: 'Why teams switch from ScraperAPI to FetchX',
    whySwitch: [
      {
        title: 'Stop renting credits by the month',
        body: 'ScraperAPI credits reset when your subscription renews, and when you run out mid-month, scraping pauses unless you upgrade. FetchX packs are one-time payments. Credits you bought in March still work in December.',
      },
      {
        title: 'One price per route, whatever the domain',
        body: 'ScraperAPI charges by target: 5 credits for Amazon, Walmart and eBay, 25 for Google and Bing, 30 for LinkedIn, plus 10 when it bypasses Cloudflare or DataDome. FetchX charges for how the page was fetched: 1 credit over HTTP, 5 through a residential IP, 10 in a browser, and 25 in a browser on a residential IP. The same ladder applies on every site.',
      },
      {
        title: 'You pay only when you get the data, and you decide what counts as data',
        body: 'ScraperAPI bills 200 and 404 responses. With FetchX you can say what the page must contain, such as a CSS selector, a piece of text or a minimum length. A page without it fails as `content_missing` and costs 0 credits. So a "200 OK" block page never reaches your bill.',
      },
      {
        title: 'Every attempt is on the receipt',
        body: 'Each response lists every route FetchX tried, why each one failed and what the winning step cost. Next time, FetchX starts that site at the step that worked. When a request does fail, it comes back with a `next` action such as `retry_after: 120`, not a generic error.',
      },
      {
        title: 'Built for AI agents, not only scripts',
        body: 'FetchX Studio is an MCP server at `mcp.fetchx.ai/mcp`, listed in the Official MCP Registry. Agents sign in once with OAuth and get their own daily credit limit. They can also build crawlers for free on your machine, and those crawlers then run without an LLM.',
      },
    ],
    tableIntro: 'Only the rows that change your bill or your build. Checked 11 Dec 2026, re-checked 14 Dec 2026.',
    rows: [
      { label: 'How you pay', fetchx: { verdict: 'advantage', text: 'One-time packs from $2. No subscription' }, competitor: { text: 'Monthly plans from $49 (annual billing −10%)' } },
      { label: 'Unused credits', fetchx: { verdict: 'advantage', text: 'Paid credits never expire' }, competitor: { verdict: 'disadvantage', text: 'Reset at every renewal' } },
      { label: 'Price depends on the domain?', fetchx: { verdict: 'advantage', text: 'No. Same route ladder (1 / 5 / 10 / 25) everywhere' }, competitor: { verdict: 'disadvantage', text: 'Yes. Amazon 5, Google/Bing 25, LinkedIn 30, anti-bot bypass +10' } },
      { label: 'Billed for a 404', fetchx: { text: 'Billed as the site\'s real answer, at the step that got it' }, competitor: { text: 'Yes (200 and 404 are billed)' } },
      { label: 'Geotargeting on entry plans', fetchx: { verdict: 'advantage', text: 'Any country (`country`, ISO code), on every pack' }, competitor: { verdict: 'caveat', text: 'Hobby and Startup: US & EU only' } },
      { label: 'Billed for a 200 that\'s missing your data', fetchx: { verdict: 'advantage', text: 'No, with `expect` or required `extract` fields' }, competitor: { verdict: 'caveat', text: 'Billed as a 200' } },
      { label: 'Running out mid-month', fetchx: { verdict: 'advantage', text: 'Top up any amount, any time' }, competitor: { verdict: 'caveat', text: 'Pauses unless auto-upgrade, or PAYG on Scaling plans and up' } },
      { label: 'Per-request cost cap', fetchx: { verdict: 'advantage', text: '`max_credits`' }, competitor: { verdict: 'advantage', text: '`max_cost`' } },
      { label: 'Attempt-by-attempt log in every response', fetchx: { verdict: 'advantage', text: 'Yes' }, competitor: { text: 'Cost header (`sa-credit-cost`)' } },
      { label: 'Agent access (MCP)', fetchx: { verdict: 'advantage', text: 'OAuth sign-in, per-app credit limits, free crawler-builder tools' }, competitor: { verdict: 'advantage', text: 'Remote MCP with API key' } },
      { label: 'Free to start', fetchx: { text: '1,000 credits once, no card' }, competitor: { verdict: 'advantage', text: '1,000 credits a month plus a 5,000-credit 7-day trial' } },
      { label: 'Prebuilt structured endpoints (Amazon, Google…)', fetchx: { text: 'Use `extract` with your own schema on any page' }, competitor: { verdict: 'advantage', text: 'Dedicated parsers and endpoints' } },
      { label: 'Pay in INR via UPI', fetchx: { verdict: 'advantage', text: 'Yes' }, competitor: { text: 'Not listed' } },
    ],
    honestNote: 'ScraperAPI has the bigger ongoing free allowance (1,000 credits every month, plus 5,000 for the first 7 days) and ready-made endpoints for big sites like Amazon and Google. On both APIs, a site\'s real 404 counts as an answer and is billed. At about 20M credits a month on annual billing, its Advanced plan costs slightly less than FetchX (see the cost math below).',
    cost: {
      id: 'cost-math',
      eyebrow: '04 / THE COST MATH',
      title: 'The cost math',
      intro: 'From the published price pages on 11 Dec 2026, re-checked 14 Dec 2026. Rendered pages on a normal domain with no premium proxy or anti-bot bypass. Rendered pages cost 10 credits on both (ScraperAPI `render=true` = 10; FetchX browser step = 10), so the credit counts match and only the billing model differs.',
      kind: 'scenarios',
      scenarios: [
        {
          title: 'Scenario A: a side project or early product, 20,000 rendered pages a month',
          lines: [
            'Credits: 20,000 × 10 = **200,000**',
            'ScraperAPI: the Hobby plan (100k credits) is too small, so you need Startup at **$149/mo** for 1,000,000 credits. 800,000 go unused and reset.',
            'FetchX: one 150,000 pack ($20) plus one 50,000 pack ($8) = **$28**. Or buy the 1M pack once ($100), which lasts 5 months, about **$20/mo**.',
            'Over 12 months (2.4M credits): ScraperAPI $1,788 (or $1,609.20 billed annually) vs FetchX $260. The $260 buys two 1M packs and three 150k packs, which leaves 50k credits to keep. That\'s 84–85% less.',
          ],
          badge: { label: 'FetchX 84–85% less', tone: 'fetchx' },
        },
        {
          title: 'Scenario B: a growing pipeline, 200,000 rendered pages a month',
          lines: [
            'Credits: 200,000 × 10 = **2,000,000**',
            'ScraperAPI: Business at **$299/mo** for 3,000,000 credits ($269.10 billed annually)',
            'FetchX: two 1M packs = **$200**',
            'FetchX costs 26–33% less. ScraperAPI\'s Business plan includes 3M credits, so 1M of them go unused and reset at renewal.',
          ],
          badge: { label: 'FetchX 26–33% less', tone: 'fetchx' },
        },
        {
          title: 'Scenario C: a high-volume crawler, 2,000,000 rendered pages a month',
          lines: [
            'Credits: **20,000,000**',
            'ScraperAPI: Advanced at **$1,975/mo** for 21.5M credits, including a limited-time bonus ($1,777.50 billed annually)',
            'FetchX: twenty 1M packs = **$2,000**',
            'About even. On annual billing ScraperAPI is about 11% cheaper at this volume. FetchX still wins when your volume swings from month to month, since nothing resets.',
          ],
          badge: { label: 'ScraperAPI ~11% less annually', tone: 'competitor' },
        },
        {
          title: 'Domain multiplier example',
          lines: [
            '10,000 Google result pages cost 250,000 ScraperAPI credits (25 each) before any rendering. On FetchX they cost whatever route worked, from 10,000 credits over plain HTTP up to 250,000 credits in a browser on a residential IP. Run them on your 1,000 trial credits first to see which route Google needs for you.',
          ],
        },
      ],
    },
    switchSection: {
      competitorLabel: 'ScraperAPI',
      curlBefore: 'curl "https://api.scraperapi.com?api_key=$SCRAPERAPI_KEY&url=https://shop.example.com/p/42&render=true&output_format=markdown"',
      curlAfter: `curl https://app.fetchx.ai/v1/fetch \\
  -H "Authorization: Bearer $FETCHX_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://shop.example.com/p/42", "render": "always", "formats": ["markdown"]}'`,
      pythonBefore: `import requests
r = requests.get("https://api.scraperapi.com", params={
    "api_key": SCRAPERAPI_KEY, "url": "https://shop.example.com/p/42",
    "render": "true", "output_format": "markdown"})
print(r.text)`,
      pythonAfter: `from fetchx import FetchX
fx = FetchX()  # reads FETCHX_TOKEN
result = fx.fetch(url="https://shop.example.com/p/42", formats=["markdown"])
print(result.markdown, result.credits)  # auto mode uses a browser only if the page needs one`,
      paramMap: [
        { from: 'render=true', to: '"render": "always" (or leave it on auto)' },
        { from: 'premium=true / ultra_premium=true', to: 'Leave it to auto mode, which climbs to residential only when needed' },
        { from: 'country_code=us', to: '"country": "US"' },
        { from: 'output_format=markdown', to: '"formats": ["markdown"] (also text, links, metadata, screenshot)' },
        { from: 'max_cost=…', to: '"max_credits": …' },
        { from: 'autoparse=true / structured endpoints', to: '"extract": {"schema": {...}} on any page' },
      ],
    },
    faq: [
      {
        question: 'Is FetchX a good ScraperAPI alternative?',
        answer: 'Yes, if you want to stop paying a monthly subscription for credits that reset. FetchX does the same job in one API call: proxy rotation, JavaScript rendering and captcha solving. You buy one-time packs from $2 that never expire and pay one price per route on every domain.',
      },
      {
        question: 'Is FetchX cheaper than ScraperAPI?',
        answer: 'At most volumes, yes. For 20,000 rendered pages a month you\'d pay $149 on ScraperAPI\'s Startup plan and $28 on FetchX. At 2M rendered pages a month the two cost about the same, and ScraperAPI\'s annual billing comes out about 11% lower. The math is shown above.',
      },
      {
        question: 'Do FetchX credits roll over like ScraperAPI\'s?',
        answer: 'ScraperAPI credits don\'t roll over: they reset at every renewal. Paid FetchX credits have no expiry date, so there\'s nothing to roll over.',
      },
      {
        question: 'Does FetchX charge extra for Amazon, Google or LinkedIn?',
        answer: 'No. FetchX prices the route that got the page (1, 5, 10 or 25 credits, plus 10 when a captcha was solved), not the domain.',
      },
      {
        question: 'Can I use FetchX from Claude, Cursor or another AI agent?',
        answer: 'Yes. Add https://mcp.fetchx.ai/mcp as an MCP server. Your agent signs in with OAuth the first time it needs a page, and you set its daily credit limit.',
      },
    ],
    finalTitle: 'Run your ScraperAPI URLs on FetchX free.',
    finalText: 'Paste in 10 of your hardest URLs. 1,000 free credits, no card, every route included. You\'ll see exactly which step got each page and what it cost.',
    sourcesLine: `Prices from scraperapi.com/pricing and docs.scraperapi.com, checked ${checked}. ScraperAPI is a trademark of its owner. Spotted something out of date? Email hello@fetchx.ai and we'll fix it.`,
    sources: [
      { label: 'ScraperAPI pricing', href: 'https://www.scraperapi.com/pricing/' },
      { label: 'ScraperAPI plans and billing FAQ', href: 'https://docs.scraperapi.com/resources/faq/plans-and-billing' },
      { label: 'ScraperAPI credit costs', href: 'https://docs.scraperapi.com/getting-started/quick-start/credits-and-requests-costs' },
      { label: 'ScraperAPI MCP', href: 'https://docs.scraperapi.com/integrations/llm-integrations/mcp-server' },
      { label: 'FetchX pricing', href: 'https://fetchx.ai/pricing' },
      { label: 'FetchX MCP', href: 'https://fetchx.ai/docs/mcp' },
    ],
    hubCard: { headline: 'Your credits reset every month. Ours don\'t.', keyNumber: '20k rendered pages/mo: **$149 vs $28**' },
  },
  {
    slug: 'scrapingbee',
    name: 'ScrapingBee',
    shortName: 'ScrapingBee',
    productFocus: 'Web scraping API',
    title: 'ScrapingBee Alternative: Credits That Never Expire | FetchX',
    description: 'FetchX vs ScrapingBee: prepaid packs from $2 that never expire, residential pages without a browser at half the credits, failures free.',
    eyebrow: 'FetchX vs ScrapingBee',
    h1Lead: 'ScrapingBee credits last a month.',
    h1Promise: 'Paid FetchX credits never expire.',
    subhead: 'ScrapingBee credits are valid for one month and don\'t roll over. FetchX credits are a one-time purchase from $2, and paid credits never expire. A residential page that doesn\'t need a browser costs half the credits, our most expensive route is 25 credits plus 10 per solved captcha (ScrapingBee\'s stealth tier is 75), and with `expect` set, a page that never shows your data costs nothing.',
    proofChips: ['Never-expiring credits', 'Residential, no browser: 5 credits, not 10', 'Top route: 25 credits (+10 per captcha)'],
    secondaryCta: { label: 'See the cost math ↓', href: '#cost-math' },
    microCopy: 'No card needed. Every route is included.',
    heroVisual: 'credit-meter',
    whyHeading: 'Why teams switch from ScrapingBee to FetchX',
    whySwitch: [
      {
        title: 'Your credits don\'t have a 30-day fuse',
        body: 'ScrapingBee credits are valid for one month and don\'t roll over, so a quiet month is money lost. FetchX packs are one-time payments, paid credits have no expiry date, and there\'s no plan to pick before you know your volume.',
      },
      {
        title: 'Residential IPs at half the credits, without a browser',
        body: 'A page that needs a residential IP but no browser costs 10 credits on ScrapingBee (premium proxy) and 5 on FetchX. The saving applies when a page needs a residential IP but not a browser; with a browser on a residential IP, both charge 25.',
      },
      {
        title: 'A published ceiling for the hardest pages',
        body: 'ScrapingBee\'s stealth proxy with JavaScript costs **75 credits** a request. FetchX\'s most expensive route is a browser on a residential IP at **25 credits**, plus 10 if it solves a captcha: 35 at most (residential traffic past 5 MB is 5 credits per MB). You can cap any request with `max_credits`.',
      },
      {
        title: 'Auto mode that learns the site, and proves it got the data',
        body: 'Both APIs can climb from cheap to expensive configurations and charge only the one that worked. FetchX also rotates exit countries when one is blocked and remembers what worked per site. It lets you set what success means (`expect`: a selector, text or minimum length), so a block page that returns 200 fails as `content_missing` and costs 0. Every response lists each attempt.',
      },
      {
        title: 'Agents that can build crawlers for free',
        body: 'FetchX Studio, our MCP server, includes free crawler-building tools that need no sign-in. Your agent builds and checks a crawler on your machine, and the crawler runs without an LLM. It only calls FetchX credits when a site actually blocks it.',
      },
    ],
    tableIntro: 'Checked 11 Dec 2026, re-checked 14 Dec 2026.',
    rows: [
      { label: 'Credit lifetime', fetchx: { verdict: 'advantage', text: 'Paid credits never expire' }, competitor: { verdict: 'disadvantage', text: 'Valid one month, no rollover' } },
      { label: 'How you pay', fetchx: { verdict: 'advantage', text: 'One-time packs from $2' }, competitor: { text: 'Monthly plans from $19' } },
      { label: 'Residential IP, no browser', fetchx: { verdict: 'advantage', text: '5 credits' }, competitor: { text: '10 credits' } },
      { label: 'Residential IP + JavaScript rendering', fetchx: { text: '25 credits (browser on a residential IP)' }, competitor: { text: '25 credits (premium proxy + JS)' } },
      { label: 'Hardest tier', fetchx: { verdict: 'advantage', text: '25 + 10 per solved captcha' }, competitor: { text: '75 (stealth proxy + JS)' } },
      { label: 'Browser, datacenter IP', fetchx: { text: '10 credits' }, competitor: { verdict: 'advantage', text: '5 credits (JS rendering is the default)' } },
      { label: 'Charged only for the step that worked', fetchx: { verdict: 'advantage', text: 'Yes (auto mode)' }, competitor: { verdict: 'advantage', text: 'Yes (`mode=auto`)' } },
      { label: '"Must contain" success check, else free', fetchx: { verdict: 'advantage', text: '`expect` selector / text / length' }, competitor: { text: 'Not in Auto-Mode\'s documented options' } },
      { label: 'Captchas named and priced', fetchx: { verdict: 'advantage', text: 'Turnstile, reCAPTCHA, hCaptcha, MTCaptcha, GeeTest, Lemin, AWS WAF, +10 per solve' }, competitor: { text: 'Not listed on the pricing or docs page' } },
      { label: 'AI extraction to JSON', fetchx: { text: '+10 credits per 25k tokens. Missing values return null, never guessed' }, competitor: { verdict: 'advantage', text: '+5 credits (`ai_query`, `ai_extract_rules`)' } },
      { label: 'MCP for agents', fetchx: { verdict: 'advantage', text: 'OAuth, per-app credit limits, free crawler-builder tools' }, competitor: { verdict: 'advantage', text: 'Remote MCP with OAuth sign-in' } },
      { label: 'Dedicated APIs (Google, Amazon, YouTube…)', fetchx: { text: 'Use `extract` on any page' }, competitor: { verdict: 'advantage', text: 'Yes' } },
      { label: 'Free to start', fetchx: { text: '1,000 credits, no card' }, competitor: { text: '1,000 credits, no card' } },
    ],
    honestNote: 'JavaScript rendering on datacenter IPs costs half as much on ScrapingBee (5 vs 10). At steady high volume, its Business and Enterprise plans cost less per credit than FetchX\'s largest pack. If you scrape millions of JS pages every month without residential IPs, ScrapingBee may cost less (Scenario D).',
    cost: {
      id: 'cost-math',
      eyebrow: '04 / THE COST MATH',
      title: 'The cost math',
      intro: 'FetchX at published pack prices. ScrapingBee on the smallest plan that covers the month. Checked 11 Dec 2026, re-checked 14 Dec 2026.',
      kind: 'matrix',
      matrix: {
        headers: ['Workload (per month)', 'ScrapingBee', 'FetchX', 'Difference'],
        rows: [
          {
            cells: [
              'A. 20,000 JS pages, datacenter IP',
              '20k × 5 = 100k credits → Hobby (75k) too small → Freelance $49',
              '20k × 10 = 200k credits → 150k + 50k packs = $28',
              'FetchX 43% less, even at twice the credits per page',
            ],
            badge: { label: 'FetchX 43% less', tone: 'fetchx' },
          },
          {
            cells: [
              'B. 20,000 pages on a residential IP, no browser',
              '20k × 10 = 200k → Freelance $49',
              '20k × 5 = 100k → 2 × 50k packs = $16',
              'FetchX 67% less',
            ],
            badge: { label: 'FetchX 67% less', tone: 'fetchx' },
          },
          {
            cells: [
              'C. 20,000 protected pages, residential IP + JavaScript rendering',
              '20k × 25 = 500k → Startup $99',
              '20k × 25 = 500k → 3 × 150k + 50k = $68 (if you buy the $100 1M pack once, it covers 2 months: $50/mo)',
              'FetchX 31% less (49% if you buy the 1M pack)',
            ],
            badge: { label: 'FetchX 31% less (49% if you buy the 1M pack)', tone: 'fetchx' },
          },
          {
            cells: [
              'D. 1,000,000 JS pages, datacenter IP',
              '1M × 5 = 5M → Business (3M) too small → Business+ $599',
              '1M × 10 = 10M → 10 × 1M packs = $1,000',
              'ScrapingBee 40% less',
            ],
            badge: { label: 'ScrapingBee 40% less', tone: 'competitor' },
          },
        ],
        notes: [
          'FetchX\'s residential HTTP price includes the first MB per page; each MB after that costs 5 credits. A FetchX captcha solve adds 10 credits. Any ScrapingBee credits left at the end of the month expire. FetchX credits stay in your balance.',
        ],
      },
    },
    switchSection: {
      competitorLabel: 'ScrapingBee',
      curlBefore: 'curl "https://app.scrapingbee.com/api/v1?api_key=$SCRAPINGBEE_KEY&url=https://shop.example.com/p/42&mode=auto&return_page_markdown=true"',
      curlAfter: `curl https://app.fetchx.ai/v1/fetch \\
  -H "Authorization: Bearer $FETCHX_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://shop.example.com/p/42", "formats": ["markdown"], "expect": {"selector": ".price"}}'`,
      afterNote: 'Auto mode is the default. The `expect` line means you pay nothing unless the page really shows a price.',
      pythonBefore: `import requests
r = requests.get("https://app.scrapingbee.com/api/v1", params={
    "api_key": SCRAPINGBEE_KEY, "url": "https://shop.example.com/p/42",
    "mode": "auto", "return_page_markdown": "true"})`,
      pythonAfter: `from fetchx import FetchX
fx = FetchX()
result = fx.fetch(url="https://shop.example.com/p/42", formats=["markdown"])
print(result.markdown, result.credits, result.step)`,
      paramMap: [
        { from: 'mode=auto', to: 'Default (auto mode)' },
        { from: 'render_js=true / false', to: '"render": "always" / "never"' },
        { from: 'premium_proxy / stealth_proxy', to: 'Left to auto mode, or fix one with route' },
        { from: 'country_code=us', to: '"country": "US"' },
        { from: 'return_page_markdown=true', to: '"formats": ["markdown"]' },
        { from: 'max_cost', to: 'max_credits' },
        { from: 'js_scenario', to: 'actions (click, fill, scroll, wait…)' },
        { from: 'ai_extract_rules', to: 'extract with a JSON schema' },
      ],
    },
    faq: [
      {
        question: 'What\'s the best ScrapingBee alternative if my usage varies month to month?',
        answer: 'FetchX. ScrapingBee credits expire after a month. FetchX credits are one-time purchases that never expire, so a slow month costs you nothing.',
      },
      {
        question: 'Is FetchX cheaper than ScrapingBee?',
        answer: 'For residential pages without a browser (5 vs 10 credits) and for small or uneven volumes, yes. Our examples show FetchX 31–67% cheaper. For millions of JavaScript pages a month on datacenter IPs, ScrapingBee\'s higher plans cost less.',
      },
      {
        question: 'Does FetchX have an auto mode like ScrapingBee?',
        answer: 'Yes, and it\'s on by default. FetchX also changes exit country when one is blocked, remembers what worked for each site, and lets you set a "must contain" check so you aren\'t charged for a block page.',
      },
      {
        question: 'Does FetchX work with AI agents like ScrapingBee\'s MCP?',
        answer: 'Yes. Add https://mcp.fetchx.ai/mcp to Claude, ChatGPT, Cursor or Claude Code. Sign-in uses OAuth with a credit limit for each app. Studio\'s crawler-building tools are free.',
      },
    ],
    finalTitle: 'Test your ScrapingBee URLs on FetchX, free.',
    finalText: '1,000 credits, no card, every route. Compare the credits charged page by page.',
    sourcesLine: `Prices from scrapingbee.com/pricing and scrapingbee.com/documentation, checked ${checked}. ScrapingBee is a trademark of its owner. Spotted something out of date? Email hello@fetchx.ai.`,
    sources: [
      { label: 'ScrapingBee pricing', href: 'https://www.scrapingbee.com/pricing/' },
      { label: 'ScrapingBee documentation', href: 'https://www.scrapingbee.com/documentation/' },
      { label: 'ScrapingBee remote MCP', href: 'https://www.scrapingbee.com/documentation/remote-mcp/' },
      { label: 'FetchX pricing', href: 'https://fetchx.ai/pricing' },
      { label: 'FetchX MCP', href: 'https://fetchx.ai/docs/mcp' },
    ],
    hubCard: { headline: 'Credits that never expire, not credits that last a month. Residential pages without a browser at half the credits.', keyNumber: 'Residential page, no browser: **10 → 5 credits**' },
  },
  {
    slug: 'bright-data',
    name: 'Bright Data Web Unlocker',
    shortName: 'Bright Data',
    productFocus: 'Web Unlocker API',
    title: 'Bright Data Web Unlocker Alternative | FetchX',
    description: 'FetchX vs Bright Data Web Unlocker: $0.10 per 1,000 easy pages instead of $1.50 per 1,000 flat, no zones, no business-email gate, free failures.',
    eyebrow: 'FetchX vs Bright Data Web Unlocker',
    h1Lead: 'Bright Data charges the same $1.50 per 1,000 for every page.',
    h1Promise: 'Not every page is that hard.',
    subhead: 'Web Unlocker bills a flat $1.50 per 1,000 requests, so a plain HTML page costs the same as a heavily protected one. FetchX starts every page on the cheapest route that works. That\'s $0.10 per 1,000 pages over HTTP, and it only moves up to a residential IP, a browser or a captcha solve when the site demands it. Blocks and failed attempts are free, even when you send your own headers and cookies.',
    proofChips: ['Easy pages: $0.10 / 1k', 'No zone setup, no business email', 'Every attempt on the receipt'],
    secondaryCta: { label: 'Find your break-even ↓', href: '#break-even' },
    microCopy: 'No card needed. Every route is included.',
    heroVisual: 'price-ladder',
    whyHeading: 'Why teams switch from Bright Data to FetchX',
    whySwitch: [
      {
        title: 'Stop paying unblocker prices for pages that aren\'t blocked',
        body: 'Plenty of pages load fine over plain HTTP, but Web Unlocker charges **$1.50** per 1,000 either way. FetchX charges **$0.10** per 1,000 for those pages on the 1M pack, 15× less. It moves to residential, browser or captcha only when the cheaper step fails, and you pay only for the step that worked.',
      },
      {
        title: 'Start in one minute, not after a verification queue',
        body: 'Bright Data asks for a verified business email and a payment method before you can create a Web Unlocker, then a zone to send requests through. FetchX needs an account and an API key. You get 1,000 credits with no card, and every route is on.',
      },
      {
        title: 'Send your own headers and cookies, and still pay only for success',
        body: 'On Web Unlocker, custom headers and cookies use a pre-approved list or a compliance request, and turning them on means paying for 100% of requests, failed ones included. On FetchX you send up to 64 headers (cookies and Authorization included, stored encrypted). Failed requests stay free.',
      },
      {
        title: 'See what you paid for',
        body: 'Every FetchX response lists each route it tried, the exit country, any captcha solved and the credits for the step that worked. It remembers per site what worked so the next request starts there. Failures come back with a concrete `next` step.',
      },
      {
        title: 'Ready for agents out of the box',
        body: 'FetchX Studio is an MCP server listed in the Official MCP Registry. Agents connect with OAuth, get a credit limit per app, and can build LLM-free crawlers for free.',
      },
    ],
    tableIntro: 'Bright Data Web Unlocker API vs FetchX. Checked 11 Dec 2026, re-checked 14 Dec 2026.',
    rows: [
      { label: 'Price for an easy page', fetchx: { verdict: 'advantage', text: '$0.10–$0.20 per 1k (1 credit)' }, competitor: { text: '$1.50 per 1k (PAYG)' } },
      { label: 'Price for the hardest page', fetchx: { text: '$2.50–$5.00 per 1k (25 credits), +$1–$2 per 1k if a captcha is solved' }, competitor: { verdict: 'advantage', text: '$1.50 per 1k flat (PAYG)' } },
      { label: 'Signup requirements', fetchx: { verdict: 'advantage', text: 'Account only. No card for the trial' }, competitor: { text: 'Verified business email + payment method, plus a zone' } },
      { label: 'Custom headers & cookies', fetchx: { verdict: 'advantage', text: 'Any (up to 64), failures still free' }, competitor: { text: 'Pre-approved list or compliance approval. Then 100% of requests billed' } },
      { label: 'Pay only for success', fetchx: { verdict: 'advantage', text: 'Yes, plus your own `expect` check' }, competitor: { verdict: 'advantage', text: 'Yes (default)' } },
      { label: 'Attempt log in every response', fetchx: { verdict: 'advantage', text: 'Routes, country, captcha, cost' }, competitor: { text: 'Debug header on request (`debug: true`)' } },
      { label: 'Monthly free allowance', fetchx: { text: '1,000 credits once' }, competitor: { verdict: 'advantage', text: '5,000 free credits every month (1 credit per Web Unlocker request)' } },
      { label: 'Markdown / screenshot output', fetchx: { verdict: 'advantage', text: 'Plus text, links, metadata, JSON by schema' }, competitor: { verdict: 'advantage', text: 'Markdown, screenshot' } },
      { label: 'Agent MCP', fetchx: { verdict: 'advantage', text: 'OAuth, per-app limits, free crawler tools' }, competitor: { verdict: 'advantage', text: 'Bright Data MCP (free tier)' } },
    ],
    honestNote: 'If nearly every page you fetch needs a full browser on a residential IP, Bright Data\'s flat $1.50 per 1,000 is cheaper than FetchX\'s $2.50. Bright Data also has a recurring free tier, unlimited concurrency and a much larger proxy network. FetchX wins when your traffic is mixed.',
    cost: {
      id: 'break-even',
      eyebrow: '04 / FIND YOUR BREAK-EVEN',
      title: 'Find your break-even',
      intro: 'FetchX cost per 1,000 successful pages (1M pack at $0.10 per 1k credits; smallest pack at $0.20).',
      kind: 'break-even',
      chart: 'bright-ladder',
      breakEven: {
        headers: ['Route that got the page', 'Credits', 'FetchX on the 1M pack', 'FetchX on the $2 pack', 'Bright Data PAYG'],
        rows: [
          { cells: ['HTTP (direct / datacenter)', '1', '$0.10', '$0.20', '$1.50'], cheapIndex: 2 },
          { cells: ['HTTP on a residential IP', '5', '$0.50', '$1.00', '$1.50'], cheapIndex: 2 },
          { cells: ['Browser', '10', '$1.00', '$2.00', '$1.50'], cheapIndex: 2 },
          { cells: ['Browser on a residential IP', '25', '$2.50', '$5.00', '$1.50'], cheapIndex: 4 },
          { cells: ['+ captcha solved', '+10', '+$1.00', '+$2.00', 'included'] },
        ],
        rule: 'Rule of thumb: on the 1M pack, FetchX costs less than Web Unlocker PAYG whenever your pages average under 15 credits ($1.50 ÷ $0.10 per 1k credits). Bright Data\'s Scale plan ($499/mo including 383k requests, then $1.30 per 1k) moves that line to 13 credits.',
        exampleTitle: 'Worked example: 100,000 pages a month. (The mix is illustrative, not a benchmark. Measure your own on the free credits.)',
        exampleLines: [
          '50,000 over HTTP × 1 = 50,000 credits',
          '30,000 on a residential IP × 5 = 150,000',
          '15,000 in a browser × 10 = 150,000',
          '5,000 in a browser on a residential IP × 25 = 125,000',
          '**Total 475,000 credits = $47.50 at the 1M-pack rate, if you use the whole 1M pack (or $68 buying three 150k packs and one 50k pack, which covers this month on its own)**',
          'Bright Data PAYG: 100,000 × $1.50 / 1,000 = **$150**',
          'FetchX: 55–68% less. If all 100,000 pages needed a residential browser, FetchX would be 2.5M credits = $250, and Bright Data\'s $150 would be 40% cheaper.',
        ],
      },
    },
    switchSection: {
      competitorLabel: 'Bright Data',
      curlBefore: `curl https://ub.api.brightdata.com/request \\
  -H "Authorization: Bearer $BRIGHTDATA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"zone": "web_unlocker1", "url": "https://shop.example.com/p/42", "format": "raw", "data_format": "markdown", "country": "us"}'`,
      curlAfter: `curl https://app.fetchx.ai/v1/fetch \\
  -H "Authorization: Bearer $FETCHX_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://shop.example.com/p/42", "formats": ["markdown"], "country": "US"}'`,
      afterNote: 'No zone. Auto mode picks the cheapest route that gets the page.',
      pythonBefore: `import requests
r = requests.post("https://ub.api.brightdata.com/request",
    headers={"Authorization": f"Bearer {BRIGHTDATA_API_KEY}"},
    json={"zone": "web_unlocker1", "url": "https://shop.example.com/p/42",
          "format": "raw", "data_format": "markdown"})`,
      pythonAfter: `from fetchx import FetchX
result = FetchX().fetch(url="https://shop.example.com/p/42", formats=["markdown"])
print(result.markdown, result.credits, result.step)`,
      paramMap: [
        { from: 'zone', to: 'Not needed (API key per project)' },
        { from: 'format: raw', to: 'formats: ["body"] (default)' },
        { from: 'data_format: markdown / screenshot', to: 'formats: ["markdown"] / ["screenshot"]' },
        { from: 'render: true', to: 'render: "always"' },
        { from: 'country', to: 'country' },
        { from: 'Custom headers zone setting', to: 'headers on any request' },
      ],
    },
    faq: [
      {
        question: 'Is FetchX cheaper than Bright Data Web Unlocker?',
        answer: 'For most mixed workloads, yes. FetchX charges by the route that worked, from $0.10 per 1,000 pages over HTTP, so it costs less whenever your pages average under 15 credits. If every page needs a full browser on a residential IP, Bright Data\'s flat $1.50 per 1,000 is cheaper.',
      },
      {
        question: 'Do I need a business email or a credit card to try FetchX?',
        answer: 'No. You get 1,000 trial credits with no payment details, and every route is included. Bright Data asks for a verified business email and a payment method to create a Web Unlocker.',
      },
      {
        question: 'Does FetchX charge for failed requests?',
        answer: 'Never. Blocks, timeouts and every earlier failed attempt cost 0 credits. Unlike Web Unlocker\'s custom-headers mode, sending your own headers or cookies doesn\'t change that.',
      },
      {
        question: 'Can FetchX replace Web Unlocker in an AI agent?',
        answer: 'Yes. Connect https://mcp.fetchx.ai/mcp to Claude, ChatGPT, Cursor or Claude Code. Your agent signs in with OAuth and gets its own credit limit.',
      },
    ],
    finalTitle: 'Find out what your pages really cost.',
    finalText: 'Run 1,000 credits\' worth of your Bright Data URLs through FetchX. Every response shows the route it needed and what it cost, so you\'ll know your break-even before you switch.',
    sourcesLine: `Prices from brightdata.com/pricing/web-unlocker and docs.brightdata.com, checked ${checked}. Bright Data is a trademark of its owner. Spotted something out of date? Email hello@fetchx.ai.`,
    sources: [
      { label: 'Bright Data Web Unlocker pricing', href: 'https://brightdata.com/pricing/web-unlocker' },
      { label: 'Bright Data Web Unlocker product', href: 'https://brightdata.com/products/web-unlocker' },
      { label: 'Bright Data free tier', href: 'https://docs.brightdata.com/general/account/billing-and-pricing/free-tier' },
      { label: 'FetchX pricing', href: 'https://fetchx.ai/pricing' },
      { label: 'FetchX MCP', href: 'https://fetchx.ai/docs/mcp' },
    ],
    hubCard: { headline: 'Stop paying $1.50 per 1k for pages that aren\'t blocked.', keyNumber: 'Easy pages: **$1.50 → $0.10 per 1k**' },
  },
  {
    slug: 'zyte',
    name: 'Zyte API',
    shortName: 'Zyte',
    productFocus: 'Zyte API',
    title: 'Zyte API Alternative: One Published Price per Route | FetchX',
    description: 'FetchX vs Zyte API: the same published price on every site, no monthly commitment, prepaid credits that never expire, free failures. 1,000 free credits.',
    eyebrow: 'FetchX vs Zyte API',
    h1Lead: 'Zyte picks your price site by site.',
    h1Promise: 'FetchX publishes it.',
    subhead: 'Zyte API puts every website into one of five price tiers that it assigns and reviews each quarter. A rendered page costs anywhere from $1.01 to $16.08 per 1,000 on pay-as-you-go. FetchX charges the same four published route prices on every site, from $1.00 to $2.50 per 1,000 browser pages on the 1M pack. No commitment, no spending-limit suspension, and prepaid credits that never expire.',
    proofChips: ['Same price on every site', 'No monthly commitment', 'Credits never expire'],
    secondaryCta: { label: 'See the cost math ↓', href: '#cost-math' },
    microCopy: 'No card needed. Every route is included.',
    heroVisual: 'range-bar',
    whyHeading: 'Why teams switch from Zyte to FetchX',
    whySwitch: [
      {
        title: 'Know the price before you send the first request',
        body: 'Zyte\'s cost depends on a tier it assigns to each site and request type. New sites start on a temporary tier, and tiers can change every quarter. FetchX\'s price depends only on the route that got the page: 1, 5, 10 or 25 credits, plus 10 for a solved captcha. That\'s the same on every domain, and the route is listed in every response.',
      },
      {
        title: 'No commitments, no suspensions',
        body: 'Zyte\'s $5 free credit lasts the first billing month. After that your account is suspended until you set a spending limit. Pay-as-you-go is capped at $100 a month, and anything bigger means a monthly commitment that isn\'t refunded if you use less. FetchX is prepaid: buy a pack from $2, use it whenever, and paid credits never expire.',
      },
      {
        title: 'A hard page has a ceiling',
        body: 'On Zyte\'s top tier, a browser page costs **$16.08** per 1,000 on PAYG. The most a FetchX page can cost is 25 credits for a residential browser plus 10 for a captcha: **$3.50** per 1,000 on the 1M pack. Residential traffic past 5 MB is 5 credits per MB, and `max_credits` caps any request.',
      },
      {
        title: 'Built for agents and the people who run them',
        body: 'FetchX Studio is an MCP server in the Official MCP Registry. Agents sign in with OAuth, and each app gets its own credit limit. Free Studio tools let an agent build a crawler on your machine that runs without an LLM.',
      },
      {
        title: 'Proof, not just a status code',
        body: 'Every response lists each attempt: route, country, captcha and cost. Add `expect` (a selector, text or minimum length) and a page that lacks your data fails as `content_missing` at 0 credits.',
      },
    ],
    tableIntro: 'Zyte API vs FetchX. Checked 11 Dec 2026, re-checked 14 Dec 2026.',
    rows: [
      { label: 'How price is set', fetchx: { verdict: 'advantage', text: 'Published per route, same on every site' }, competitor: { text: 'Five tiers per site and request type, assigned by Zyte and reviewed quarterly' } },
      { label: 'Browser page, per 1,000', fetchx: { verdict: 'advantage', text: '$1.00 / $2.50 (datacenter / residential) on the 1M pack' }, competitor: { text: '$1.01–$16.08 PAYG; $0.48–$7.68 with a $500/mo commitment' } },
      { label: 'HTTP page, per 1,000', fetchx: { text: '$0.10 / $0.50 (datacenter / residential) on the 1M pack' }, competitor: { verdict: 'advantage', text: '$0.13–$1.27 PAYG; from $0.06 with a $500/mo commitment' } },
      { label: 'Commitment', fetchx: { verdict: 'advantage', text: 'None. One-time packs from $2' }, competitor: { text: 'None up to $100/mo, then $100–$500/mo commitments, not refunded if unused' } },
      { label: 'Credit lifetime', fetchx: { verdict: 'advantage', text: 'Paid credits never expire' }, competitor: { text: 'n/a: billed monthly after use, no prepaid credit balance' } },
      { label: 'When the trial ends', fetchx: { text: 'Buy a pack when you\'re ready' }, competitor: { text: 'Account suspended until you set a spending limit' } },
      { label: 'Pay only for success', fetchx: { verdict: 'advantage', text: 'Plus your own `expect` check' }, competitor: { verdict: 'advantage', text: 'Yes' } },
      { label: 'Screenshots', fetchx: { text: 'Browser step price (screenshot is a format)' }, competitor: { text: '+$1.34 per 1k' } },
      { label: 'Structured extraction', fetchx: { text: '+10 credits per 25k tokens, your schema. Missing values return null' }, competitor: { verdict: 'advantage', text: 'Automatic extraction for standard types ($0.27–$1.07 per 1k per type) + custom attributes' } },
      { label: 'Scrapy ecosystem / hosting', fetchx: { text: 'Any HTTP client, Python SDK' }, competitor: { verdict: 'advantage', text: 'Native Scrapy plugins, Scrapy Cloud' } },
      { label: 'Agent MCP', fetchx: { verdict: 'advantage', text: 'OAuth, per-app credit limits, free crawler tools' }, competitor: { verdict: 'advantage', text: 'Zyte MCP' } },
    ],
    honestNote: 'On sites Zyte puts in its lowest tier, and with a $200–$500 monthly commitment, Zyte charges less per page than FetchX. If you run Scrapy at scale with a steady monthly budget, Zyte is a strong fit. FetchX wins on predictability, on hard sites, and when you don\'t want a commitment.',
    cost: {
      id: 'cost-math',
      eyebrow: '04 / THE COST MATH',
      title: 'The cost math',
      intro: '100,000 browser-rendered pages a month. Zyte ranges are its published tier ranges. The low end is the easiest sites and the high end the hardest.',
      kind: 'matrix',
      matrix: {
        headers: ['', 'Cost for 100,000 browser pages', 'Notes'],
        rows: [
          { cells: ['Zyte PAYG', '$101 – $1,608', '100k × $1.01–$16.08 per 1k. PAYG comes with a $100/mo spending limit; above it you\'d raise your spending limit, which means a commitment plan'] },
          { cells: ['Zyte, $100/mo commitment', '$75 – $1,200 (you pay at least $100)', '100k × $0.75–$12.00 per 1k. This plan\'s spending limit is $200, so top-tier sites need a bigger plan'] },
          { cells: ['Zyte, $500/mo commitment', '$48 – $768 (you pay at least $500)', '100k × $0.48–$7.68 per 1k'] },
          { cells: ['FetchX, browser on datacenter IPs', '$100', '100k × 10 credits = 1M credits = one $100 pack'], emphasizeCell: 1 },
          { cells: ['FetchX, browser on residential IPs', '$250', '100k × 25 = 2.5M credits'], emphasizeCell: 1 },
          { cells: ['FetchX worst case, residential + a captcha on every page', '$350', '100k × 35 = 3.5M credits'], emphasizeCell: 1 },
        ],
        notes: [
          'Reading it: on Zyte\'s easiest-tier sites the prices are close: $101 on Zyte PAYG, or $100 on Zyte\'s $100/mo commitment plan (whose usage price is $75, but you pay the $100 commitment either way), against $100 on FetchX. On mid and top-tier sites FetchX\'s worst case ($350) is less than a quarter of Zyte\'s top PAYG price ($1,608), and you know it before you start.',
        ],
      },
    },
    switchSection: {
      competitorLabel: 'Zyte API',
      curlBefore: `curl https://api.zyte.com/v1/extract \\
  --user "$ZYTE_API_KEY:" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://shop.example.com/p/42", "browserHtml": true, "geolocation": "US"}'`,
      curlAfter: `curl https://app.fetchx.ai/v1/fetch \\
  -H "Authorization: Bearer $FETCHX_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://shop.example.com/p/42", "render": "always", "country": "US", "formats": ["body", "markdown"]}'`,
      pythonBefore: `import requests
r = requests.post("https://api.zyte.com/v1/extract", auth=(ZYTE_API_KEY, ""),
    json={"url": "https://shop.example.com/p/42", "browserHtml": True})
html = r.json()["browserHtml"]`,
      pythonAfter: `from fetchx import FetchX
result = FetchX().fetch(url="https://shop.example.com/p/42", formats=["body", "markdown"])
print(result.markdown, result.credits, result.step)`,
      paramMap: [
        { from: 'browserHtml: true', to: 'render: "always" + formats: ["body"]' },
        { from: 'httpResponseBody: true', to: 'render: "never" + formats: ["body"]' },
        { from: 'geolocation', to: 'country' },
        { from: 'screenshot: true', to: 'formats: ["screenshot"]' },
        { from: 'actions', to: 'actions (click, fill, scroll, wait, evaluate…)' },
        { from: 'product / custom attributes', to: 'extract with your JSON schema' },
        { from: 'Spending limit per key', to: 'Per-key daily/monthly credit limits, plus max_credits per request' },
      ],
    },
    faq: [
      {
        question: 'Is FetchX a good Zyte API alternative?',
        answer: 'Yes, if you want prices you can see in advance without a monthly commitment. FetchX publishes one price per route on every site and sells prepaid credits that never expire. Zyte assigns a price tier to each site and asks for a commitment above $100 a month.',
      },
      {
        question: 'How does Zyte API pricing compare with FetchX?',
        answer: 'Zyte charges $1.01–$16.08 per 1,000 browser pages on pay-as-you-go, depending on the site\'s tier. FetchX charges $1.00 per 1,000 for browser pages and $2.50 with a residential IP on the 1M pack, plus $1.00 per 1,000 when a captcha is solved. That\'s the same on every site.',
      },
      {
        question: 'Does FetchX work with Scrapy?',
        answer: 'FetchX is a plain HTTPS API, so any Scrapy spider can call it, or use the Python SDK. Zyte has deeper native Scrapy tooling. We don\'t offer Scrapy Cloud-style hosting.',
      },
      {
        question: 'What happens when FetchX trial credits run out?',
        answer: 'Nothing gets suspended. Buy a pack (from $2) when you need more, and paid credits never expire.',
      },
    ],
    finalTitle: 'See your real price per site, before you commit to anything.',
    finalText: '1,000 free credits, no card. Every response shows the route and the cost.',
    sourcesLine: `Prices from zyte.com/pricing and docs.zyte.com/zyte-api/pricing.html, checked ${checked}. Zyte is a trademark of its owner. Spotted something out of date? Email hello@fetchx.ai.`,
    sources: [
      { label: 'Zyte pricing', href: 'https://www.zyte.com/pricing/' },
      { label: 'Zyte API pricing docs', href: 'https://docs.zyte.com/zyte-api/pricing.html' },
      { label: 'Zyte MCP', href: 'https://www.zyte.com/mcp/' },
      { label: 'FetchX pricing', href: 'https://fetchx.ai/pricing' },
      { label: 'FetchX MCP', href: 'https://fetchx.ai/docs/mcp' },
    ],
    hubCard: { headline: 'One published price per route, not a tier per site.', keyNumber: 'Browser pages: **$1.01–$16.08 → $1.00–$2.50 per 1k**' },
  },
  {
    slug: 'oxylabs',
    name: 'Oxylabs Web Unblocker',
    shortName: 'Oxylabs',
    productFocus: 'Web Unblocker',
    title: 'Oxylabs Web Unblocker Alternative: Pay per Page | FetchX',
    description: 'FetchX vs Oxylabs Web Unblocker: pay per page, not per GB, 5 MB included per residential browser page, no subscription, credits never expire.',
    eyebrow: 'FetchX vs Oxylabs Web Unblocker',
    h1Lead: 'Oxylabs bills you by the gigabyte.',
    h1Promise: 'FetchX bills you by the page.',
    subhead: 'Oxylabs Web Unblocker charges $3–$7.20 per GB of request and response traffic, on a monthly subscription whose credits expire at the end of each cycle. FetchX charges a fixed price per successful page: $2.50 per 1,000 for a browser page on a residential IP, with the first 5 MB included. Buy once from $2 and keep the credits.',
    proofChips: ['Per page, not per GB', '5 MB included per residential browser page', 'No subscription, no expiry'],
    secondaryCta: { label: 'Find your break-even ↓', href: '#break-even' },
    microCopy: 'No card, no application form. Every route is included.',
    heroVisual: 'traffic-chart',
    whyHeading: 'Why teams switch from Oxylabs to FetchX',
    whySwitch: [
      {
        title: 'Heavy pages stop being expensive pages',
        body: 'Per-GB billing means every script, image and API call a page pulls through the unblocker shows up on your bill. FetchX charges for the page. A residential browser page is **25 credits** with **5 MB** included, and `block_resources` (on by default) skips images, video and fonts. You budget in pages, which is how you plan a crawl anyway.',
      },
      {
        title: 'No subscription, no expiring balance',
        body: 'Oxylabs plans start at $15/month, and unused credits expire at the end of each billing cycle. FetchX packs are one-time payments from $2, and paid credits have no expiry date.',
      },
      {
        title: 'Try it now, not after an application',
        body: 'Oxylabs self-service purchases are non-refundable, and its free trial is by inquiry and subject to approval. FetchX gives every account 1,000 credits with no payment details and every route switched on.',
      },
      {
        title: 'A 403 isn\'t a success',
        body: 'Oxylabs counts every 2xx and 4xx response from the target as successful, so billable. FetchX charges only when it gets the site\'s real answer. Blocks and earlier failed attempts are free, and `expect` lets you require the content you came for.',
      },
      {
        title: 'API and MCP, not just a proxy port',
        body: 'Oxylabs Web Unblocker works as a proxy endpoint. FetchX gives you a JSON API with markdown, text, links, metadata, screenshot or schema-based JSON, an attempt log in every response, a Python SDK, and FetchX Studio over MCP for AI agents.',
      },
    ],
    tableIntro: 'Oxylabs Web Unblocker vs FetchX. Checked 11 Dec 2026, re-checked 14 Dec 2026.',
    rows: [
      { label: 'Billing unit', fetchx: { verdict: 'advantage', text: 'Per successful page (1 / 5 / 10 / 25 credits)' }, competitor: { text: 'Per GB of request + response traffic' } },
      { label: 'Price', fetchx: { text: '$0.10–$2.50 per 1k pages on the 1M pack (+$1 per 1k for a captcha)' }, competitor: { text: '$7.20/GB (Starter) → $3/GB (Enterprise)' } },
      { label: 'How you pay', fetchx: { verdict: 'advantage', text: 'One-time packs from $2' }, competitor: { text: 'Monthly subscription from $15/mo' } },
      { label: 'Unused balance', fetchx: { verdict: 'advantage', text: 'Paid credits never expire' }, competitor: { verdict: 'disadvantage', text: 'Expires at end of billing cycle' } },
      { label: 'Refunds / trial', fetchx: { verdict: 'advantage', text: '1,000 free credits, no card' }, competitor: { text: 'Self-service non-refundable. Trial by inquiry, subject to approval' } },
      { label: '4xx responses', fetchx: { text: 'Blocks and failed attempts cost 0. A real 404 or 410 is the site\'s answer and is billed' }, competitor: { verdict: 'caveat', text: '2xx and 4xx are both counted as successful' } },
      { label: 'Integration', fetchx: { verdict: 'advantage', text: 'JSON API + Python SDK + MCP' }, competitor: { text: 'Proxy endpoint (`unblock.oxylabs.io:60000`)' } },
      { label: 'Output formats', fetchx: { verdict: 'advantage', text: 'Body, markdown, text, links, metadata, screenshot, JSON by schema' }, competitor: { text: 'HTML or PNG (`X-Oxylabs-Render`)' } },
      { label: 'One balance across proxy products', fetchx: { text: 'FetchX API only' }, competitor: { verdict: 'advantage', text: 'Shared credits across Oxylabs residential, datacenter, Web API…' } },
    ],
    honestNote: 'For light pages that need a residential IP but no browser (say 50 KB of HTML), Oxylabs\' per-GB price can work out cheaper than FetchX\'s 5-credit residential step (example below). Oxylabs also offers one balance across a big proxy catalogue.',
    cost: {
      id: 'break-even',
      eyebrow: '04 / FIND YOUR BREAK-EVEN',
      title: 'Find your break-even',
      intro: 'FetchX\'s per-page price works out to a fixed number of MB on Oxylabs. (1 GB = 1,000 MB used here. Oxylabs\' pricing page doesn\'t say which it uses, and the difference is about 2%.)',
      kind: 'break-even',
      chart: 'oxylabs-lines',
      breakEven: {
        headers: ['FetchX route (1M pack)', 'FetchX per page', 'Break-even at Oxylabs Starter $7.20/GB', 'Basic $6/GB', 'Flexible $4.80/GB', 'Enterprise $3/GB'],
        rows: [
          { cells: ['Browser on residential IP (25 cr)', '$0.0025', '0.35 MB', '0.42 MB', '0.52 MB', '0.83 MB'] },
          { cells: ['Browser (10 cr)', '$0.0010', '0.14 MB', '0.17 MB', '0.21 MB', '0.33 MB'] },
          { cells: ['HTTP on residential IP (5 cr)', '$0.0005', '0.07 MB', '0.08 MB', '0.10 MB', '0.17 MB'] },
          { cells: ['HTTP (1 cr)', '$0.0001', '0.014 MB', '0.017 MB', '0.021 MB', '0.033 MB'] },
        ],
        rule: 'If your pages bill more traffic than the break-even on Oxylabs, FetchX is cheaper. For context, the median web page weighed about 1.8–2 MB with all its resources in July 2025 (HTTP Archive Web Almanac). How much of that Oxylabs bills on a rendered request isn\'t stated on its pricing page.',
        exampleTitle: 'Worked example: 100,000 rendered pages on residential IPs a month (Oxylabs Basic plan, $6/GB. Basic includes up to 16 GB; the pricing page advertises unlimited top-ups for paid plans but doesn\'t state the top-up rate, so usage past 16 GB is priced at the $6/GB plan rate here)',
        exampleLines: [
          '0.25 MB → 25 GB: Oxylabs **$150** · FetchX **$250**',
          '1 MB → 100 GB: Oxylabs $600 · FetchX **$250**',
          '2 MB → 200 GB: Oxylabs $1,200 · FetchX **$250**',
        ],
        counterExample: 'And the honest counter-example: 100,000 light 50 KB HTML pages on residential IPs = 5 GB. Oxylabs: 5 GB × $6 = **$30** of usage. But 5 GB is more than Starter\'s 2 GB, so the smallest plan that fits is Basic at **$100/mo**, and the rest of that plan\'s credits expire at the end of the cycle. If this is all you use Oxylabs for, you pay $100, and FetchX is cheaper. If you use the rest of the Basic plan (other pages or other Oxylabs products on the shared balance), the 5 GB costs you $30. FetchX: 500,000 credits = **$50** on the residential HTTP step (or $10 on 1-credit datacenter HTTP if the site allows it).',
      },
    },
    switchSection: {
      competitorLabel: 'Oxylabs',
      curlBefore: `curl -k -x https://unblock.oxylabs.io:60000 \\
  -U "$OXY_USER:$OXY_PASS" \\
  -H "X-Oxylabs-Render: html" \\
  -H "X-Oxylabs-Geo-Location: United States" \\
  "https://shop.example.com/p/42"`,
      curlAfter: `curl https://app.fetchx.ai/v1/fetch \\
  -H "Authorization: Bearer $FETCHX_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://shop.example.com/p/42", "render": "always", "country": "US", "formats": ["markdown"]}'`,
      pythonBefore: `import requests
proxies = {"https": f"https://{OXY_USER}:{OXY_PASS}@unblock.oxylabs.io:60000"}
r = requests.get("https://shop.example.com/p/42", proxies=proxies, verify=False,
                 headers={"X-Oxylabs-Render": "html"})`,
      pythonAfter: `from fetchx import FetchX
result = FetchX().fetch(url="https://shop.example.com/p/42", formats=["markdown"])
print(result.markdown, result.credits, result.step)`,
      afterNote: '`unblock.oxylabs.io:60000`, `X-Oxylabs-Render` and `x-oxylabs-geo-location: United States` are all taken from Oxylabs\' own product page and docs.',
      paramMap: [
        { from: 'X-Oxylabs-Render: html', to: 'render: "always" (or auto)' },
        { from: 'X-Oxylabs-Render: png', to: 'formats: ["screenshot"]' },
        { from: 'X-Oxylabs-Geo-Location', to: 'country (ISO code)' },
        { from: 'Proxy auth user:pass', to: 'Authorization: Bearer API key, or OAuth for agents' },
      ],
    },
    faq: [
      {
        question: 'Is FetchX a cheaper alternative to Oxylabs Web Unblocker?',
        answer: 'For rendered or heavy pages, yes. FetchX charges per page, with 5 MB included on residential browser pages, so above about 0.4–0.5 MB of billed traffic per residential browser page on Oxylabs\' Basic or Flexible plans, FetchX costs less. For very light HTML pages on residential IPs, Oxylabs\' per-GB pricing can cost less if you use your Oxylabs plan in full.',
      },
      {
        question: 'Do FetchX credits expire like Oxylabs credits?',
        answer: 'No. Oxylabs credits expire at the end of each billing cycle. FetchX packs are one-time purchases, and paid credits have no expiry date.',
      },
      {
        question: 'Can I try FetchX without talking to sales?',
        answer: 'Yes. Every account gets 1,000 free credits with no card and no application, and every route is included.',
      },
      {
        question: 'Is FetchX a proxy like Oxylabs Web Unblocker?',
        answer: 'No. FetchX is an API: you send a URL and get the page back as HTML, markdown, text, links, a screenshot or JSON, plus a log of every attempt and its cost. For a browser you drive yourself, FetchX browser sessions give you a remote Playwright browser.',
      },
    ],
    finalTitle: 'Stop guessing how many gigabytes a page weighs.',
    finalText: 'Get 1,000 free credits, send your Oxylabs URLs, and see a fixed price per page.',
    sourcesLine: `Prices from oxylabs.io/pricing/web-unblocker and oxylabs.io/products/web-unblocker, checked ${checked}. Oxylabs is a trademark of its owner. Spotted something out of date? Email hello@fetchx.ai.`,
    sources: [
      { label: 'Oxylabs Web Unblocker pricing', href: 'https://oxylabs.io/pricing/web-unblocker' },
      { label: 'Oxylabs Web Unblocker product', href: 'https://oxylabs.io/products/web-unblocker' },
      { label: 'Oxylabs Web Unblocker docs', href: 'https://developers.oxylabs.io/products/web-unblocker' },
      { label: 'FetchX pricing', href: 'https://fetchx.ai/pricing' },
      { label: 'FetchX MCP', href: 'https://fetchx.ai/docs/mcp' },
    ],
    hubCard: { headline: 'Pay per page, not per gigabyte.', keyNumber: '5 MB included per residential browser page' },
  },
];

export const compareIndex = {
  title: 'FetchX vs ScraperAPI, ScrapingBee and Other Scraping APIs',
  description: 'Compare FetchX with the top web scraping APIs. Prepaid credits that never expire, one price per route, free failures, MCP for agents. 1,000 free credits.',
  eyebrow: 'Compare',
  h1Lead: 'Other scraping APIs make credits a monthly plan.',
  h1Promise: 'FetchX lets you buy them once and keep them.',
  subhead: 'Many web scraping APIs sell credits as a monthly plan and reset your balance, and some price pages by domain, by tier or by the gigabyte. FetchX gives you one published price per route on every site, credits you buy once and keep, and a bill that only counts pages you actually got.',
  pillars: [
    {
      title: 'Credits you own.',
      body: 'One-time packs from $2 (10,000 credits). Paid credits never expire. No subscription, no monthly reset, no plan to outgrow.',
    },
    {
      title: 'A price you can read before you send.',
      body: '1 credit over HTTP · 5 on a residential IP · 10 in a browser · 25 in a browser on a residential IP · +10 per solved captcha. The same on every domain.',
    },
    {
      title: 'A bill that only counts real pages.',
      body: 'Blocks, timeouts and every failed attempt cost 0. Add `expect` and a 200 that\'s missing your data costs 0 too.',
    },
  ],
  matrixIntro: 'Compact matrix. FetchX column first and highlighted. Five rows only.',
  matrixHeaders: ['', 'FetchX', 'ScraperAPI', 'ScrapingBee', 'Bright Data', 'Zyte', 'Oxylabs'],
  matrixRows: [
    {
      label: 'No subscription needed',
      cells: [
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'No', verdict: 'disadvantage' as CompareVerdict },
        { text: 'No', verdict: 'disadvantage' as CompareVerdict },
        { text: 'PAYG', verdict: 'advantage' as CompareVerdict },
        { text: 'PAYG up to $100/mo', verdict: 'advantage' as CompareVerdict },
        { text: 'No', verdict: 'disadvantage' as CompareVerdict },
      ],
    },
    {
      label: 'Paid credits never expire',
      cells: [
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'No', verdict: 'disadvantage' as CompareVerdict },
        { text: 'No', verdict: 'disadvantage' as CompareVerdict },
        { text: '—' },
        { text: 'n/a (billed monthly after use)' },
        { text: 'No', verdict: 'disadvantage' as CompareVerdict },
      ],
    },
    {
      label: 'Same price on every domain',
      cells: [
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'Domain multipliers', verdict: 'disadvantage' as CompareVerdict },
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'Flat PAYG rate¹' },
        { text: 'Per-site tiers', verdict: 'disadvantage' as CompareVerdict },
        { text: 'Per GB' },
      ],
    },
    {
      label: 'Failed requests free',
      cells: [
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: '404 billed', verdict: 'advantage' as CompareVerdict },
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: '(2xx and 4xx billed)', verdict: 'advantage' as CompareVerdict },
      ],
    },
    {
      label: 'MCP server for agents',
      cells: [
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
        { text: 'Yes', verdict: 'advantage' as CompareVerdict },
      ],
    },
  ],
  matrixFootnote: '"—" means the vendor\'s pricing page doesn\'t say. ¹ Bright Data documents a premium-domain tier for accounts created before 20 May 2026. Details and sources are on each comparison page.',
  agentsTitle: 'Built for AI agents, not bolted on',
  agentsLead: 'FetchX Studio is an MCP server at `https://mcp.fetchx.ai/mcp`, listed in the Official MCP Registry as `ai.fetchx/fetchx-studio`.',
  agentsPoints: [
    { title: 'Sign-in without copy-paste:', body: 'OAuth on first use, and each app gets its own project and credit limit.' },
    { title: 'Free crawler building:', body: 'Studio\'s tools build and check a crawler on your machine. The crawler then runs without an LLM, and FetchX credits are spent only on sites that block it.' },
    { title: 'Every call is a normal FetchX request:', body: 'charged only on success, and visible in your console.' },
  ],
  agentsCommand: 'claude mcp add --transport http fetchx https://mcp.fetchx.ai/mcp',
  honestTitle: 'Where FetchX isn\'t the cheapest (we\'d rather you hear it from us)',
  honestPoints: [
    'Millions of JS-rendered pages a month on datacenter IPs: **ScrapingBee** charges 5 credits for those, we charge 10.',
    'Nearly every page needs a residential browser: **Bright Data**\'s flat $1.50 per 1k beats our $2.50.',
    'Easiest-tier sites with a monthly commitment: **Zyte** can go as low as $0.06 per 1k for HTTP pages.',
    'Very light HTML on residential IPs, when your Oxylabs plan is used in full: **Oxylabs**\' per-GB price can come in lower.',
    '~20M credits a month on annual billing: **ScraperAPI** Advanced costs about 11% less.',
  ],
  honestClose: 'Everyone else: run your own URLs on 1,000 free credits and compare the receipts.',
  faq: [
    {
      question: 'What is the best alternative to ScraperAPI, ScrapingBee or Bright Data?',
      answer: 'It depends on your volume and your sites. If you want to stop paying a monthly subscription, keep the credits you buy, and see one price per route on every site, FetchX is built for that. Each comparison page shows the math against the competitor\'s own published prices.',
    },
    {
      question: 'Why are FetchX credits cheaper for small and uneven workloads?',
      answer: 'You don\'t buy a plan sized for your peak month. Packs start at $2, nothing resets, and you pay only for the step that got each page.',
    },
    {
      question: 'How did you get these numbers?',
      answer: 'From each vendor\'s public pricing and docs pages, checked on 11 and 14 Dec 2026 and linked on every page. If something has changed, email hello@fetchx.ai and we\'ll update it.',
    },
  ],
  finalTitle: 'Bring your hardest URLs.',
  finalText: '1,000 free credits, no card, every route on. See which step got each page and what it cost.',
};

export function getComparePage(slug: string) {
  return comparePages.find((page) => page.slug === slug);
}
