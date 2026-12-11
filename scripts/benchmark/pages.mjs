// The pages the public benchmark reads (scripts/benchmark.mjs), by category.
// Each is a public page anyone can open without signing in. `markers`: the
// page counts as read only when its markdown holds one of these (any case)
// and at least `minWords` words, so a block page, an empty shell or the
// wrong page is a miss even when the API calls it a success. Markers only
// score results; nothing here reaches FetchX.
export const CATEGORIES = Object.freeze([
  {id: 'open', name: 'Open pages', description: 'Reference, documentation, news and public-sector pages with no bot protection.'},
  {id: 'protected', name: 'Bot-protected sites', description: 'Retail, travel, jobs, property and review search pages behind Akamai, PerimeterX (HUMAN), DataDome, Cloudflare or AWS WAF.'},
  {id: 'portals', name: 'Logistics and public-record portals', description: 'Public pages of port terminal and county record sites, where FetchX’s customers do most of their work.'},
]);

const page = (category, id, url, markers, minWords = 150) => Object.freeze({category, id, url, markers, minWords});

export const PAGES = Object.freeze([
  page('open', 'wikipedia', 'https://en.wikipedia.org/wiki/Container_ship', ['container ship']),
  page('open', 'python-docs', 'https://docs.python.org/3/library/json.html', ['json.dumps']),
  page('open', 'mdn', 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Overview', ['HTTP']),
  page('open', 'gov-uk', 'https://www.gov.uk/browse/driving', ['driving']),
  page('open', 'hacker-news', 'https://news.ycombinator.com/', ['comments'], 100),
  page('open', 'rfc-editor', 'https://www.rfc-editor.org/rfc/rfc9110.html', ['HTTP Semantics']),
  page('open', 'github', 'https://github.com/nodejs/node', ['Node.js']),
  page('open', 'bbc', 'https://www.bbc.com/news', ['BBC']),
  page('open', 'arxiv', 'https://arxiv.org/list/cs.LG/recent', ['Machine Learning']),
  page('open', 'canlii', 'https://www.canlii.org/en/', ['CanLII'], 80),

  page('protected', 'amazon', 'https://www.amazon.com/s?k=laptop', ['laptop']),
  page('protected', 'walmart', 'https://www.walmart.com/search?q=laptop', ['laptop']),
  page('protected', 'bestbuy', 'https://www.bestbuy.com/site/searchpage.jsp?st=laptop', ['laptop']),
  page('protected', 'homedepot', 'https://www.homedepot.com/s/drill', ['drill']),
  page('protected', 'zillow', 'https://www.zillow.com/los-angeles-ca/', ['Los Angeles']),
  page('protected', 'realtor', 'https://www.realtor.com/realestateandhomes-search/Los-Angeles_CA', ['Los Angeles']),
  page('protected', 'idealista', 'https://www.idealista.com/venta-viviendas/madrid-madrid/', ['Madrid']),
  page('protected', 'booking', 'https://www.booking.com/searchresults.html?ss=Los+Angeles', ['Los Angeles']),
  page('protected', 'indeed', 'https://www.indeed.com/jobs?q=python&l=Remote', ['python']),
  page('protected', 'g2', 'https://www.g2.com/products/slack/reviews', ['Slack']),
  page('protected', 'leboncoin', 'https://www.leboncoin.fr/recherche?text=velo', ['vélo', 'velo']),

  page('portals', 'cuyahoga', 'https://myplace.cuyahogacounty.gov/', ['Cuyahoga'], 30),
  page('portals', 'trapac', 'https://losangeles.trapac.com/quick-check/', ['TraPac'], 30),
  page('portals', 'apm-terminals', 'https://www.apmterminals.com/track-and-trace/import?terminal=USMOB', ['APM Terminals', 'Mobile'], 30),
  // Halterm's public site: its Forecast app (forecast.psahalifax.com/fc-HAL/) now opens on a sign-in page
  // (login_required 3 of 3, benchmark 2026-12-11), so it is not a public page.
  page('portals', 'halterm', 'https://www.psahalifax.com/', ['Halifax', 'PSA'], 30),
]);
