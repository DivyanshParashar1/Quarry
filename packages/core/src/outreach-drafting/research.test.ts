import { describe, expect, it } from 'vitest';
import { pickSiteLinks, readSite, researchForOutreach, siteDomain } from './research.js';
import { fakeLlm, fakePages } from './testing.js';

const home = `<html><body><a href="/about">About</a><a href="/blog/post">Blog</a><a href="https://other.com/about">x</a>
<a href="/product">Product</a><a href="/careers">Careers</a><a href="/platform">Platform</a><p>Acme makes ledgers.</p></body></html>`;

describe('site research', () => {
  it('reads the website domain, else the first company email domain (never free mail)', () => {
    expect(siteDomain('WWW.Acme.com', [])).toBe('acme.com');
    expect(siteDomain(null, ['a@gmail.com', 'b@acme.io'])).toBe('acme.io');
    expect(siteDomain(null, ['a@gmail.com'])).toBeNull();
  });

  it('picks at most two same-site /about-like pages, best first', () => {
    expect(pickSiteLinks(home, 'https://acme.com/')).toEqual(['https://acme.com/about', 'https://acme.com/product']);
  });

  it('reads the home page and the linked pages as text, through the page fetcher', async () => {
    const pages = fakePages({ 'https://acme.com/': home, 'https://acme.com/about': '<p>We were founded in 2019.</p>', 'https://acme.com/product': '<p>The Ledger API.</p>' });
    const site = await readSite(pages, 'acme.com');
    expect(site.note).toBeNull();
    expect(site.pages.map((p) => p.url)).toEqual(['https://acme.com/', 'https://acme.com/about', 'https://acme.com/product']);
    expect(site.pages[1]!.text).toContain('founded in 2019');
  });

  it('says why nothing was read instead of failing', async () => {
    expect(await readSite(fakePages({}), null)).toEqual({ pages: [], note: 'no website or company email domain to read' });
    expect((await readSite(fakePages({}), 'gone.example')).note).toBe('gone.example: HTTP 404');
    expect((await readSite(fakePages({ 'https://acme.com/': new Error('robots.txt disallows https://acme.com/') }), 'acme.com')).note).toContain('robots.txt');
  });
});

describe('researchForOutreach', () => {
  const answer = { whatTheyDo: 'Acme sells a ledger API.', knownProblemsOrFeatures: ['Webhook retries are hard to debug'], sources: ['https://acme.com/blog', 'not a url'] };
  const input = { name: 'Acme', domain: 'acme.com', notes: ['Role: Founder'], contactEmails: [] };

  it('makes one searching call with the website text and keeps the sources it can cite', async () => {
    const { llm, calls } = fakeLlm(() => answer, { used: true, citations: ['https://news.example.com/acme'] });
    const r = await researchForOutreach({ llm, pages: fakePages({ 'https://acme.com/': home }) }, input);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.webSearch).toBe(true);
    expect(calls[0]!.prompt).toContain('Acme makes ledgers.');
    expect(calls[0]!.prompt).toContain('Role: Founder');
    expect(r).toMatchObject({ whatTheyDo: answer.whatTheyDo, searched: true, siteNote: null, pagesRead: ['https://acme.com/'] });
    expect(r.sources).toEqual(['https://acme.com/blog', 'https://news.example.com/acme', 'https://acme.com/']);
  });

  it('reports that no search tool was available, and works from the website alone', async () => {
    const { llm } = fakeLlm(() => answer, { used: false, citations: [] });
    expect(await researchForOutreach({ llm, pages: fakePages({}) }, input)).toMatchObject({ searched: false, siteNote: 'acme.com: HTTP 404' });
  });
});
