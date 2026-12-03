// Whether production builds of fetchx.ai invite search engines and AI crawlers to index the site.
// Karthik opened the site on 2026-12-03. Preview builds (PUBLIC_SITE_ENV other than "production")
// and every *.pages.dev host stay noindex whatever this says. Set it to false to close the site again.
export const openToCrawlers = true;

export const searchIndexing = import.meta.env.PUBLIC_SITE_ENV === 'production' && openToCrawlers;
