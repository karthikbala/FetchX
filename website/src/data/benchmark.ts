// The public benchmark (/benchmark), from the summary scripts/benchmark.mjs
// writes and `--publish` copies to benchmark.json. Until a run is published
// the page is not built and not in the sitemap.
import data from './benchmark.json';

export interface BenchmarkFigures {
  requests: number; read: number; read_pct: number | null; read_pct_range: [number, number] | null;
  p50_s: number | null; p90_s: number | null; credits_p50: number | null; credits_per_read: number | null; usd_per_1000_reads: number | null;
}
export interface BenchmarkCategory extends BenchmarkFigures { id: string; name: string; description: string; sites: string[] }
export interface Benchmark {
  published: true;
  run: { started_at: string; finished_at: string; api: string; release: string | null; rounds: number; requests: number; unresolved?: number;
    usd_per_credit: number; pack: { credits: number; usd: number } };
  overall: BenchmarkFigures;
  categories: BenchmarkCategory[];
  steps: { step: string; read: number }[];
}

export const benchmark: Benchmark | null = (data as { published: boolean }).published ? data as unknown as Benchmark : null;
export const benchmarkMeta = {
  path: '/benchmark',
  title: 'FetchX Benchmark — Pages Read, Time and Cost | FetchX',
  description: 'How many public pages FetchX read as the real page, how long they took and what they cost, on open, bot-protected and portal sites, with the method.',
};
