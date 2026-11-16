import { describe, expect, it } from 'vitest';
import { preferencesSchema, type Profile } from '@quarry/shared';
import { createFakeProvider, createLLMClient } from '@quarry/llm';
import { isPrivateHost, readJobPosting, researchCompany } from './compose-research.js';
import { RobotsDisallowedError, type PageFetcher } from './discovery/page-fetcher.js';
import { composeFormSchema, composePrompt } from './compose.js';

const profile: Profile = {
  version: 'v1',
  preferences: preferencesSchema.parse({}),
  facts: [
    { id: 'proj-ledger', kind: 'project', content: 'Go ledger service', metrics: {}, tags: ['go'], details: 'Double-entry ledger with idempotent postings.' },
    { id: 'proj-crdt', kind: 'project', content: 'CRDT text editor', metrics: {}, tags: ['crdt'] },
    { id: 'exp-acme', kind: 'experience', content: 'Intern at Acme', metrics: {}, tags: [] },
  ],
  summary: '',
  embedding: null,
};

const answer = {
  summary: 'Razorpay builds payment infrastructure for Indian businesses.',
  products: ['Payment Gateway', 'RazorpayX'],
  techStack: ['Go', 'Kubernetes'],
  recentNews: ['Mar 2026: launched UPI credit lines'],
  suggestedProjects: [
    { id: 'proj-ledger', reason: 'Both handle payments with idempotent writes.' },
    { id: 'proj-made-up', reason: 'Not a real project.' },
    { id: 'exp-acme', reason: 'Not a project fact.' },
    { id: 'proj-ledger', reason: 'Duplicate.' },
  ],
  sources: ['https://razorpay.com/about', 'not a url'],
};

function fakePages(pages: Record<string, { status?: number; body?: string; contentType?: string } | Error>): PageFetcher & { seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    async get(url) {
      seen.push(url);
      const p = pages[url];
      if (!p) return { status: 404, url, chain: [url], body: '', contentType: 'text/html' };
      if (p instanceof Error) throw p;
      return { status: p.status ?? 200, url, chain: [url], body: p.body ?? '', contentType: p.contentType ?? 'text/html; charset=utf-8' };
    },
  };
}

describe('readJobPosting', () => {
  it("returns the page's text, or why it couldn't be read", async () => {
    const pages = fakePages({ 'https://acme.com/jobs/1': { body: '<html><body><h1>Backend Engineer</h1></body></html>', contentType: 'text/html' }, 'https://acme.com/gone': { status: 404 } });
    expect(await readJobPosting(pages, 'https://acme.com/jobs/1')).toMatchObject({ ok: true, text: expect.stringContaining('Backend Engineer') });
    expect(await readJobPosting(pages, 'https://acme.com/gone')).toMatchObject({ ok: false, error: 'HTTP 404' });
    expect(await readJobPosting(pages, 'http://localhost:3000/x')).toMatchObject({ ok: false, error: 'private or local address' });
    expect(pages.seen).not.toContain('http://localhost:3000/x');
  });
});

describe('company research', () => {
  it('reads the links, searches, and keeps only real project suggestions', async () => {
    const provider = createFakeProvider(() => answer, { webSearch: { used: true, citations: ['https://news.example.com/razorpay'] } });
    const llm = createLLMClient({ providers: { 'claude-code': provider }, defaultProvider: 'claude-code' });
    const pages = fakePages({
      'https://razorpay.com/careers': { body: '<html><script>x()</script><h1>Careers</h1><p>We build money movement.</p></html>' },
      'https://blocked.example.com/': new RobotsDisallowedError('https://blocked.example.com/'),
      'https://files.example.com/deck.pdf': { contentType: 'application/pdf', body: '%PDF' },
    });
    const r = await researchCompany(llm, pages, profile, {
      company: 'Razorpay',
      about: 'Backend intern role',
      links: ['razorpay.com/careers', 'https://blocked.example.com/', 'https://files.example.com/deck.pdf', 'http://localhost:3000/api', 'https://nope.example.com/'],
    });

    const req = provider.calls[0]!;
    expect(req.webSearch).toBe(true);
    expect(req.prompt).toContain('Razorpay');
    expect(req.prompt).toContain('Backend intern role');
    expect(req.prompt).toContain('We build money movement.');
    expect(req.prompt).not.toContain('x()'); // scripts stripped
    expect(req.prompt).toContain('[proj-ledger] Go ledger service');
    expect(req.prompt).toContain('Double-entry ledger'); // project details give the model context
    expect(req.prompt).not.toContain('Intern at Acme'); // only project facts

    expect(r.suggestedProjects).toEqual([{ id: 'proj-ledger', reason: 'Both handle payments with idempotent writes.' }]);
    expect(r.searched).toBe(true);
    expect(r.sources).toEqual(['https://razorpay.com/about', 'https://news.example.com/razorpay', 'https://razorpay.com/careers']);
    expect(r.companyInfo).toBe(
      'Razorpay builds payment infrastructure for Indian businesses.\nProducts: Payment Gateway; RazorpayX\nTech: Go, Kubernetes\nRecent: Mar 2026: launched UPI credit lines',
    );
    expect(r.links.map((l) => [l.url, l.ok])).toEqual([
      ['https://razorpay.com/careers', true],
      ['https://blocked.example.com/', false],
      ['https://files.example.com/deck.pdf', false],
      ['http://localhost:3000/api', false],
      ['https://nope.example.com/', false],
    ]);
    expect(r.links[1]!.error).toMatch(/robots/);
    expect(r.links[2]!.error).toMatch(/not a web page/);
    expect(r.links[4]!.error).toBe('HTTP 404');
    expect(pages.seen).not.toContain('http://localhost:3000/api'); // never fetched
  });

  it('says so when the provider had no web search', async () => {
    const provider = createFakeProvider(() => ({ ...answer, suggestedProjects: [] }), { webSearch: { used: false, citations: [] } });
    const llm = createLLMClient({ providers: { 'claude-code': provider }, defaultProvider: 'claude-code' });
    const r = await researchCompany(llm, undefined, profile, { company: 'Razorpay', links: ['https://razorpay.com'] });
    expect(r.searched).toBe(false);
    expect(r.links).toEqual([{ url: 'https://razorpay.com', ok: false, error: 'link fetching is not configured on this server' }]);
  });

  it('refuses empty company names and too many links', async () => {
    const llm = createLLMClient({ providers: { 'claude-code': createFakeProvider(() => answer) }, defaultProvider: 'claude-code' });
    await expect(researchCompany(llm, undefined, profile, { company: ' ' })).rejects.toThrow();
    await expect(researchCompany(llm, undefined, profile, { company: 'X', links: ['a', 'b', 'c', 'd', 'e', 'f'] })).rejects.toThrow();
  });

  it('flags local and private hosts', () => {
    for (const h of ['localhost', 'api.localhost', '127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '[::1]', 'printer.local'])
      expect(isPrivateHost(h), h).toBe(true);
    for (const h of ['razorpay.com', '172.32.0.1', '8.8.8.8']) expect(isPrivateHost(h), h).toBe(false);
  });

  it('puts the company info in the compose prompt', () => {
    const form = composeFormSchema.parse({ companyInfo: 'Razorpay builds payment infrastructure.' });
    const p = composePrompt(form, { toName: '', receiverInfo: '', notes: '' }, profile);
    expect(p).toContain("# About the receiver's company");
    expect(p).toContain('Razorpay builds payment infrastructure.');
    expect(composePrompt(composeFormSchema.parse({}), { toName: '', receiverInfo: '', notes: '' }, profile)).toContain('(not given)');
  });
});
