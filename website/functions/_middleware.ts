import { negotiateDocs } from '../src/server/docs-negotiation';

// Runs only for the paths _routes.json sends to Functions (/api/* and the docs pages).
// Anything that is not a docs page passes straight through.
export const onRequest: PagesFunction<{ ASSETS: Fetcher }> = context => negotiateDocs(context);
