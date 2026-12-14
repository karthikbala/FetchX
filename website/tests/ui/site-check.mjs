import {chromium} from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {docPages} from '../../src/data/api-docs.ts';
import {sampleSets} from '../../src/data/samples.ts';
import changelog from '../../../docs/changelog.json' with {type:'json'};
const base=process.env.TEST_BASE_URL||'http://127.0.0.1:4328';
const csvGuidePath='/guides/chatgpt-web-scraping-csv';
const csvExportPath='/samples/commerce-export.csv';
const guidePaths=[
 '/guides/what-is-a-web-unblocker',
 '/guides/web-scraping-api-vs-proxy',
 '/guides/javascript-rendering',
 '/guides/web-data-for-ai',
 csvGuidePath,
];
// script-src of the CSP served with every HTML page (public/_headers).
const deployedScriptSrc=(await fs.readFile(new URL('../../public/_headers',import.meta.url),'utf8')).match(/script-src [^;]+/)[0];
const out=process.env.TEST_OUTPUT_DIR||'../../../outputs/launch-review';
await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
const page=await context.newPage();
const errors=[],requests=[],checks=[],accessibility=[],layouts=[],links=new Set(),metadata=[];
page.on('pageerror',error=>errors.push(error.message));
page.on('console',message=>{if(message.type()==='error')errors.push(message.text().slice(0,300));});
page.on('request',request=>{if(!request.url().startsWith(base)&&!request.url().startsWith('data:')&&!request.url().startsWith('blob:'))requests.push(request.url());});
const docsRoutes = docPages.map(page => page.slug ? '/docs/' + page.slug : '/docs');
const sitemapResponse=await page.request.get(base+'/sitemap.xml');
assert.equal(sitemapResponse.status(),200);
const entries=await page.evaluate(xml=>{
 const namespace='http://www.sitemaps.org/schemas/sitemap/0.9';
 const doc=new DOMParser().parseFromString(xml,'application/xml');
 return Array.from(doc.getElementsByTagNameNS(namespace,'url'),entry=>({
  loc:entry.getElementsByTagNameNS(namespace,'loc')[0]?.textContent,
  lastmod:entry.getElementsByTagNameNS(namespace,'lastmod')[0]?.textContent??null,
 }));
},await sitemapResponse.text());
const routes=entries.map(({loc})=>{
 const url=new URL(loc);
 assert.equal(url.href,'https://fetchx.ai'+url.pathname,'Sitemap must contain canonical FetchX URLs');
 return url.pathname;
});
const lastModified=new Map(entries.map(({lastmod},index)=>[routes[index],lastmod]));
for(const {loc,lastmod} of entries){
 if(lastmod===null) continue;
 assert.match(lastmod,/^\d{4}-\d{2}-\d{2}$/,loc+' needs a calendar date');
 assert.equal(new Date(lastmod).toISOString().slice(0,10),lastmod,loc+' needs a valid calendar date');
}
for(const route of ['/','/developers','/use-cases/ai-agents','/guides/web-data-for-ai','/docs/mcp','/resources',csvGuidePath]){
 assert.ok(lastModified.get(route)>='2026-12-14',route+' must reflect the Studio SEO or tutorial release date');
}
assert.equal(lastModified.get('/changelog'),changelog.releases[0].date);
assert.equal(lastModified.get('/pricing'),null,'Omit lastmod on pricing until its modification date is known');
checks.push('Canonical sitemap with verified modification dates and undated pages');
assert.ok(routes.length >= 29, 'Product, use-case, resource and documentation pages must be in the sitemap');
assert.equal(new Set(routes).size, routes.length, 'Sitemap routes must be unique');
for(const route of docsRoutes) assert.ok(routes.includes(route));
for(const route of guidePaths) assert.ok(routes.includes(route),'Missing guide sitemap entry '+route);
for(const route of ['/products/web-scraping-api','/products/web-unblocker','/products/javascript-rendering','/products/proxy-management','/use-cases/ai-agents','/use-cases/price-monitoring','/use-cases/real-estate','/resources','/about','/contact']) assert.ok(routes.includes(route));
assert.ok(routes.every(route => !route.startsWith('/app') && route !== '/signup' && route !== '/login'));
for(const route of routes){
 const response=await page.goto(base+route);assert.equal(response.status(),200);
 await page.evaluate(()=>document.fonts.ready);
 assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 for(const inline of await page.locator('script:not([src]):not([type="application/json"]):not([type="application/ld+json"])').allTextContents()){
  const hash="'sha256-"+createHash('sha256').update(inline).digest('base64')+"'";
  assert.ok(deployedScriptSrc.includes(hash),'Inline scripts run only when the deployed CSP lists their hash: '+hash+' on '+route);
 }
 assert.equal(await page.locator('h1').count(), 1, route+' needs one main heading');
 assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex,nofollow', 'Non-production builds must remain non-indexed');
 assert.equal(await page.locator('link[rel="alternate"][type="text/plain"]').getAttribute('href'), 'https://fetchx.ai/llms.txt');
 assert.equal(await page.locator('meta[name="twitter:card"]').getAttribute('content'), 'summary_large_image');
 assert.equal(await page.locator('meta[name="twitter:title"]').getAttribute('content'), await page.title());
 assert.ok(await page.locator('meta[name="twitter:description"]').getAttribute('content'));
 assert.equal(await page.locator('meta[name="twitter:image"]').getAttribute('content'), 'https://fetchx.ai/brand/social.png');
 for(const schema of await page.locator('script[type="application/ld+json"]').allTextContents()) { const data=JSON.parse(schema); assert.equal(data['@context'],'https://schema.org'); }
 metadata.push({route,title:await page.title(),description:await page.locator('meta[name="description"]').getAttribute('content'),canonical:await page.locator('link[rel="canonical"]').getAttribute('href'),robots:await page.locator('meta[name="robots"]').getAttribute('content')});
 for(const href of await page.locator('a[href]').evaluateAll(anchors=>anchors.map(a=>a.getAttribute('href'))))if(href.startsWith('/'))links.add(href.split('#')[0]);
 for(const width of [360,768,1024,1440]){
  await page.setViewportSize({width,height:1000});
  const overflow=await page.evaluate(()=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth}));
  layouts.push({route,width,scroll:overflow.scroll,overflow:overflow.scroll>width});
  if(width===360||width===1440){await page.screenshot({path:`${out}/${route==='/'?'home':route.slice(1).replaceAll('/','-')}-${width}.png`,fullPage:true,animations:'disabled'});}
 }
 const audit=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
 accessibility.push({route,violations:audit.violations.map(v=>({id:v.id,impact:v.impact,description:v.description,nodes:v.nodes.map(n=>({html:n.html,summary:n.failureSummary}))}))});
}
assert.equal(new Set(metadata.map(m=>m.title)).size,routes.length,'Each page needs a unique title');assert.equal(new Set(metadata.map(m=>m.description)).size,routes.length,'Each page needs a unique description');
for(const m of metadata)assert.equal(m.canonical,'https://fetchx.ai'+(m.route==='/'?'/':m.route));
for(const href of links){const response=await page.request.get(base+href);assert.ok(response.ok(),`${href} returned ${response.status()}`);}
checks.push(routes.length+' pages, unique metadata, sitemap, canonical URLs and internal links');
await page.goto(base+'/samples');
for(const category of ['Commerce','Property','Logistics']){
 await page.getByRole('tab',{name:category,exact:true}).click();
 const table=await page.locator('.sample-table tbody tr').evaluateAll(rows=>rows.map(row=>[...row.querySelectorAll('td')].map(cell=>cell.textContent)));
 await page.getByRole('button',{name:'JSON',exact:true}).click();
 const records=JSON.parse(await page.locator('.sample-json code').textContent());
 assert.deepEqual(records.map(r=>Object.values(r).map(String)),table);
 const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'Download sample CSV',exact:true}).click();
 const download=await downloadPromise;const csv=await fs.readFile(await download.path(),'utf8');
 assert.equal(csv.trim().split('\r\n').length,records.length+1);for(const row of table)for(const value of row)assert.ok(csv.includes(value.replaceAll('"','""')));
 await page.getByRole('button',{name:'Table',exact:true}).click();checks.push(category+': table, JSON and CSV parity');
}
await page.getByRole('tab',{name:'Commerce',exact:true}).focus();await page.keyboard.press('ArrowRight');assert.equal(await page.getByRole('tab',{name:'Property',exact:true}).getAttribute('aria-selected'),'true');
checks.push('Sample tabs support keyboard navigation');
await page.setViewportSize({width:360,height:900});await page.goto(base+'/');
await page.keyboard.press('Tab');assert.equal(await page.locator('.skip-link').evaluate(el=>el===document.activeElement),true);
const focus=await page.locator('.skip-link').evaluate(el=>getComputedStyle(el).outlineStyle);assert.notEqual(focus,'none');
await page.getByRole('button',{name:'Open navigation',exact:true}).click();assert.equal(await page.locator('#navigation').isVisible(),true);await page.keyboard.press('Escape');assert.equal(await page.locator('#navigation').isVisible(),false);
await page.getByRole('button',{name:'Pause animation',exact:true}).first().click();assert.ok(await page.locator('html').evaluate(e=>e.classList.contains('motion-paused')));
await page.getByRole('button',{name:'Play animation',exact:true}).first().click();assert.ok(await page.locator('html').evaluate(e=>!e.classList.contains('motion-paused')));
await page.setViewportSize({width:390,height:844});
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Homepage must fit a 390 × 844 viewport');
checks.push('Homepage fits a 390 × 844 viewport');
await page.setViewportSize({width:1440,height:1000});
await context.grantPermissions(['clipboard-read','clipboard-write']);
const example=page.locator('[data-mkt-tabs]').first();
for(const tab of await example.locator('[data-mkt-tab]').all()){
 await tab.click();
 const selected=example.locator('[data-mkt-panel]:not([hidden]) code');
 await example.locator('[data-mkt-copy]').click();
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),await selected.textContent());
}
await example.locator('[data-mkt-tab]').first().focus();await page.keyboard.press('ArrowRight');
assert.equal(await example.locator('[data-mkt-tab]').nth(1).getAttribute('aria-selected'),'true');
checks.push('Homepage cURL, Python and JavaScript tabs, keyboard selection and code copy');
await page.emulateMedia({reducedMotion:'reduce'});await page.reload();assert.equal(await page.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length),0);
checks.push('Mobile navigation, skip link, visible focus, pause controls and reduced motion');
const [pricingResponse] = await Promise.all([
 page.waitForResponse(base+'/api/pricing'),
 page.goto(base+'/'),
]);
assert.ok(pricingResponse.ok(), 'Homepage pricing must load successfully');
const { currency } = await pricingResponse.json();
assert.ok(currency === 'usd' || currency === 'inr', 'Homepage pricing must return a supported currency');
const pricing = page.locator('[data-local-pricing][aria-busy="false"]');
await pricing.waitFor();
assert.equal(await pricing.getAttribute('data-pricing-currency'), currency, 'Homepage must show the selected currency');
assert.equal(await pricing.locator('[data-pricing-credits="10000"] [data-pricing-amount]').textContent(), currency === 'inr' ? '₹175' : '$2');
const homeSchemas = (await page.locator('script[type="application/ld+json"]').allTextContents()).map(text => JSON.parse(text));
const homeGraph = homeSchemas.flatMap(data => data['@graph'] || []);
const faqPage = homeGraph.find(node => node['@type'] === 'FAQPage');
assert.ok(faqPage, 'Homepage must expose FAQPage JSON-LD');
assert.ok(Array.isArray(faqPage.mainEntity) && faqPage.mainEntity.length >= 5, 'FAQPage must list the homepage questions');
assert.equal(faqPage.mainEntity[0]['@type'], 'Question');
assert.equal(faqPage.mainEntity[0].acceptedAnswer['@type'], 'Answer');
assert.equal(await page.getByText('CONSOLE DESIGN PREVIEW').count(), 0);
assert.ok((await page.getByText('SAMPLE ACTIVITY').count()) >= 1);
assert.ok((await page.getByRole('heading', { level: 1 }).textContent()).toLowerCase().includes('scraping api'));
assert.equal(await page.locator('link[rel="apple-touch-icon"]').getAttribute('href'), '/apple-touch-icon.png');
assert.ok(homeGraph.some(node => node['@type'] === 'Organization' && node.legalName === 'FetchAll Inc.'));
assert.ok(homeGraph.some(node => node['@type'] === 'Organization' && node.email === 'hello@fetchx.ai' && Array.isArray(node.sameAs) && node.sameAs.includes('https://www.linkedin.com/company/fetchxai') && node.sameAs.includes('https://x.com/fetchxai') && node.sameAs.includes('https://github.com/karthikbala/FetchX') && node.sameAs.includes('https://pypi.org/project/fetchx-sdk/')));
assert.equal(await page.getByRole('link', { name: 'FetchX on LinkedIn' }).getAttribute('href'), 'https://www.linkedin.com/company/fetchxai');
assert.equal(await page.getByRole('link', { name: 'FetchX on X' }).getAttribute('href'), 'https://x.com/fetchxai');
for(const path of guidePaths){
 assert.ok(await page.locator(`#guides a[href="${path}"]`).isVisible(),'Homepage is missing '+path);
}

for(const route of ['/resources','/use-cases/ai-agents','/docs/mcp']){
 await page.goto(base+route);
 assert.ok(await page.locator(`main a[href="${csvGuidePath}"]:visible`).count(),route+' must link to the CSV guide');
}
const tutorialLink=page.locator(`main a[href="${csvGuidePath}"]:visible`).first();
await Promise.all([page.waitForURL(base+csvGuidePath,{waitUntil:'domcontentloaded'}),tutorialLink.click()]);
assert.match(await page.title(),/CSV.*ChatGPT/i);
assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'),'https://fetchx.ai'+csvGuidePath);
for(const id of ['connect-fetchx','extract-the-products','export-to-csv','check-the-csv']){
 assert.ok(await page.locator(`article section#${id} h2`).isVisible(),'Missing CSV guide section #'+id);
}
assert.ok(await page.locator('#connect-fetchx a[href="/docs/mcp#chatgpt"]').isVisible());
assert.ok(await page.locator(`main a[href="${csvExportPath}"]`).isVisible());
const guideSchemas=(await page.locator('script[type="application/ld+json"]').allTextContents()).map(text=>JSON.parse(text));
const article=guideSchemas.flatMap(data=>data['@graph']||[]).find(node=>node['@type']==='Article');
assert.ok(article,'The CSV guide needs Article metadata');
assert.equal(article.mainEntityOfPage,'https://fetchx.ai'+csvGuidePath);
assert.equal(article.dateModified,lastModified.get(csvGuidePath));
assert.equal(await page.locator('.content-byline time').getAttribute('datetime'),article.dateModified);
const extractionPrompt=page.locator('#extract-the-products [data-content-code]').first();
const promptText=await extractionPrompt.locator('pre code').textContent();
assert.match(promptText,/extract_data/);
for(const field of ['product_id','name','price','currency','availability']) assert.ok(promptText.includes(field),'Prompt must ask for '+field);
await extractionPrompt.locator('[data-content-copy]').click();
await extractionPrompt.getByText('Copied',{exact:true}).waitFor();
assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),promptText);
assert.match(await page.locator('#export-to-csv').innerText(),/Copy as CSV/);
const expectedProducts=sampleSets.commerce.records.map(({product_id,title,price,currency,availability})=>
 [product_id,title,price.toFixed(2),currency,availability]);
const tutorialRows=await page.locator('#check-the-csv tbody tr').evaluateAll(rows=>rows.map(row=>Array.from(row.cells,cell=>cell.textContent.trim())));
assert.deepEqual(tutorialRows,expectedProducts);
const csvResponse=await page.request.get(base+csvExportPath);
assert.equal(csvResponse.status(),200);
assert.match(csvResponse.headers()['content-type'],/^text\/csv\b/);
const [csvHeader,...csvRows]=(await csvResponse.text()).trim().split(/\r?\n/).map(line=>line.split(',').map(cell=>cell.replace(/^"(.*)"$/,'$1')));
assert.deepEqual(csvHeader,['product_id','name','price','currency','availability']);
assert.deepEqual(csvRows.map(row=>{
 assert.equal(row.length,csvHeader.length);
 assert.match(row[2],/^\d+(?:\.\d{1,2})?$/,'CSV prices must be numeric');
 return row.map((value,index)=>index===2 ? Number(value).toFixed(2) : value);
}),expectedProducts);
checks.push('CSV guide links, Article metadata, clipboard prompt, expected records and downloadable CSV');

const robots = await (await page.request.get(base+'/robots.txt')).text();
assert.match(robots, /Disallow: \/$/m, 'Preview robots must disallow crawling');
const llms = await (await page.request.get(base+'/llms.txt')).text();
assert.match(llms, /# FetchX/);
assert.ok(llms.includes('https://fetchx.ai'+csvGuidePath),'llms.txt must include the CSV guide');
for(const path of ['/ai.txt', '/.well-known/ai.txt', '/favicon.ico', '/apple-touch-icon.png']){
 const asset = await page.request.get(base+path);
 assert.equal(asset.status(), 200, path+' must exist');
 if(path.endsWith('.txt')) assert.match(await asset.text(), /llms\.txt/);
}
await page.goto(base+'/status');
assert.equal(await page.getByRole('heading', { level: 1 }).textContent(), 'FetchX API Status');
assert.ok((await page.locator('.st-static-lead').textContent()).includes('web scraping API'));
const llmsFull = await (await page.request.get(base+'/llms-full.txt')).text();
for(const doc of docPages){
 const response = await page.request.get(base+'/docs/'+(doc.slug || 'quickstart')+'.md');
 assert.equal(response.status(),200);
 const markdown = await response.text();
 assert.ok(markdown.startsWith('# '+doc.title));
 for(const section of doc.sections) assert.ok(markdown.includes('## '+section.title));
 assert.ok(llmsFull.includes('# '+doc.title+'\n'), 'llms-full.txt must include '+doc.title);
 if(doc.slug === 'mcp'){
  assert.match(response.headers()['x-robots-tag'] || '', /\bnoindex\b/);
  assert.ok(markdown.includes(`\n\n${doc.description}\n\n`), 'Studio Markdown must include the shared opening');
  assert.ok(llms.includes(`- [${doc.title}](https://fetchx.ai/docs/mcp.md): ${doc.description}`), 'llms.txt must link to the Studio instructions');
  assert.ok(llmsFull.includes(markdown.trimEnd()), 'llms-full.txt must include the full Studio Markdown');
 }
}
assert.match(llms, /llms-full\.txt/);
const negotiated = await page.request.get(base+'/docs/fetch',{headers:{Accept:'text/markdown'}});
assert.equal(negotiated.status(),200);
assert.match(negotiated.headers()['content-type'],/^text\/markdown/);
assert.ok((await negotiated.text()).startsWith('# '+docPages.find(doc=>doc.slug==='fetch').title));
const htmlDocs = await page.request.get(base+'/docs/fetch');
assert.match(htmlDocs.headers()['content-type'],/^text\/html/);
assert.match(htmlDocs.headers()['link']||'',/<\/docs\/fetch\.md>; rel="alternate"; type="text\/markdown"/);
const catalog = await page.request.get(base+'/.well-known/api-catalog');
assert.equal(catalog.status(),200);
assert.match(catalog.headers()['content-type'],/^application\/linkset\+json/);
assert.equal(JSON.parse(await catalog.text()).linkset[0]['service-desc'][0].href,'https://fetchx.ai/openapi.json');
checks.push('Non-production robots, FAQPage JSON-LD, Twitter tags, llms.txt alternate link, ai.txt, Markdown docs exports and answers, and the API catalog');
assert.equal(requests.length,0,'Marketing pages and samples made external requests');assert.equal(errors.length,0);
await fs.writeFile(out+'/site-checks.json',JSON.stringify({checks,layouts,accessibility,metadata,errors,externalRequests:requests},null,2));
console.log(JSON.stringify({checks,layoutChecks:layouts.length,overflow:layouts.filter(l=>l.overflow),accessibility:accessibility.map(a=>({route:a.route,violations:a.violations})),errors,externalRequests:requests}));
await browser.close();
if(accessibility.some(a=>a.violations.length)||layouts.some(l=>l.overflow))process.exitCode=1;
