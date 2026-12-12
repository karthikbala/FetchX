import type { DocPage } from '../data/api-docs';

// Site links in docs text ([label](/docs/page)) become absolute, so the Markdown works on its own.
const absolute = (text: string) => text.replaceAll('](/', '](https://fetchx.ai/');

export function docMarkdown(page: DocPage): string {
  const path = page.slug ? '/docs/' + page.slug : '/docs';
  const lines = ['# ' + page.title, '', page.description, '', 'Canonical page: https://fetchx.ai' + path, ''];
  if (page.reviewed) lines.push('Last reviewed ' + page.reviewed.date + ', for API ' + page.reviewed.apiVersion + '.', '');
  if (page.method && page.endpoint) lines.push('`' + page.method + ' ' + page.endpoint + '`', '');
  for (const section of page.sections) {
    lines.push('## ' + section.title, '');
    for (const block of section.blocks) {
      switch (block.kind) {
        case 'text': lines.push(absolute(block.text), ''); break;
        case 'note': lines.push('> **' + block.title + '**', '> ' + absolute(block.text), ''); break;
        case 'link': lines.push('[' + block.label + '](' + (block.href.startsWith('/') ? 'https://fetchx.ai' + block.href : block.href) + ')', ''); break;
        case 'code':
          if (block.omitFromMarkdown) break;
          lines.push('### ' + block.title, '');
          for (const snippet of block.snippets) lines.push('#### ' + snippet.label, '', '```' + snippet.language, snippet.code, '```', '');
          break;
        case 'table': {
          const cells = (values: string[]) => '| ' + values.map(value => absolute(value).replaceAll('|', '\\|').replaceAll('\n', ' ')).join(' | ') + ' |';
          lines.push(cells(block.headers), cells(block.headers.map(() => '---')), ...block.rows.map(cells), '');
          break;
        }
      }
    }
  }
  return lines.join('\n');
}
