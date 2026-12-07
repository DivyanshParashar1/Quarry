import { createFakeProvider, createLLMClient } from '@quarry/llm';
import type { ProviderRequest } from '@quarry/llm';
import type { LLMClient } from '@quarry/shared';
import type { PageFetcher } from '../discovery/page-fetcher.js';

// Fakes shared by the drafting tests. No network, no real model.

export const fakeLlm = (handler: (req: ProviderRequest, call: number) => unknown, webSearch?: { used: boolean; citations: string[] }): { llm: LLMClient; calls: ProviderRequest[] } => {
  const provider = createFakeProvider(handler, webSearch ? { webSearch } : {});
  return { llm: createLLMClient({ providers: { 'claude-code': provider }, defaultProvider: 'claude-code' }), calls: provider.calls };
};

/** Pages by URL; anything else is a 404. `seen` lists every URL asked for. */
export function fakePages(pages: Record<string, string | Error>): PageFetcher & { seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    async get(url) {
      seen.push(url);
      const p = pages[url];
      if (p instanceof Error) throw p;
      return { status: p === undefined ? 404 : 200, url, chain: [url], body: p ?? '', contentType: 'text/html; charset=utf-8' };
    },
  };
}

/** A mail body (110-170 words, one question, one thank-you) that passes the gate for `company`. */
export const goodBody = (company: string, first = 'Asha'): string =>
  `Hi ${first},

I am Ada Lovelace, a final-year student who builds backend systems, and I am writing to you at ${company} because careful, reliable infrastructure is exactly the kind of work I want to do next.

Two things I built that fit what your team does:
- Ledgerly, a FastAPI service with idempotent postings, covered by 20 tests.
- Pulse, a metrics pipeline that I load tested until I understood where it slowed down.

I have spent the last year learning to measure before optimising, and I enjoy owning a service from the first commit to the dashboards that show whether it works. My resume is attached so you can see the details. Thank you for taking the time to read this. Would you be open to a short call about what ${company} looks for in a first backend engineer?

Best,
Ada Lovelace`;
