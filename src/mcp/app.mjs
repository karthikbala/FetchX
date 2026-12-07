// FetchX Studio's in-chat card (an MCP App, SEP-1865): a ui:// resource the
// host renders in a sandboxed frame next to extract_data's result. It shows
// the records as a table, says what the page cost and which fields the page
// did not show, copies the records as CSV, and offers to build a crawler for
// them (a ui/message the user sees in the chat). It is one self-contained
// HTML file with no outside scripts, styles or requests, so the hosts'
// default sandbox CSP fits it. Hosts without MCP Apps ignore it and read the
// tool's text result as before.
import {readFileSync} from 'node:fs';

export const APP_MIME = 'text/html;profile=mcp-app';
export const RECORDS_URI = 'ui://fetchx-studio/records.html';
const RECORDS_HTML = readFileSync(new URL('./app/records.html', import.meta.url), 'utf8');
const RECORDS_META = Object.freeze({ui: Object.freeze({prefersBorder: false, csp: Object.freeze({connectDomains: [], resourceDomains: []})})});

export const APP_RESOURCES = Object.freeze([Object.freeze({
  uri: RECORDS_URI,
  name: 'records',
  title: 'FetchX Studio records',
  description: 'A table of the records extract_data read from a page, with their cost, the fields the page did not show, and Copy as CSV.',
  mimeType: APP_MIME,
  _meta: RECORDS_META,
})]);

// resources/read: the card's HTML, or null for a URI this server does not have.
export function readAppResource(uri) {
  const resource = APP_RESOURCES.find(item => item.uri === uri);
  return resource ? {contents: [{uri: resource.uri, mimeType: resource.mimeType, text: RECORDS_HTML, _meta: resource._meta}]} : null;
}
