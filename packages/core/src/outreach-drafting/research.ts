import { z } from 'zod';
import type { LLMClient } from '@quarry/shared';
import { readLink } from '../compose-research.js';
import type { PageFetcher } from '../discovery/page-fetcher.js';

// Research for one company before any mail is written: its own website (home page plus up to two
// pages like /about or /product, read through the rate-limited, robots-respecting page fetcher) and,
// when the LLM provider has a web-search tool, one search call. Everything a "researched" draft says
// about the company must come from here.

const MAX_SITE_PAGES = 3;
const PAGE_CHARS = 6000;
/** Link paths worth reading after the home page, best first. */
const PAGE_HINTS = ['about', 'about-us', 'company', 'product', 'products', 'platform', 'solutions', 'how-it-works'];
const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'proton.me', 'protonmail.com']);

export const companyResearchSchema = z.object({
  whatTheyDo: z.string().min(1),
  /** Real problems, bugs, limitations or well-known features the candidate's work can speak to. */
  knownProblemsOrFeatures: z.array(z.string()),
  sources: z.array(z.string()),
  /** Website pages that were read. */
  pagesRead: z.array(z.string()),
  /** False when the provider has no web-search tool: the answer then rests on the website alone. */
  searched: z.boolean(),
  /** Why the website was not (fully) read; null when it was. */
  siteNote: z.string().nullable(),
});
export type CompanyResearch = z.infer<typeof companyResearchSchema>;

const answerSchema = z.object({
  whatTheyDo: z.string().trim().min(1).max(600),
  knownProblemsOrFeatures: z.array(z.string().trim().min(1).max(300)).max(6),
  sources: z.array(z.string()).max(10),
});

export const RESEARCH_SYSTEM = `You research a company for someone about to email its people. Use the website text below and, if you have it, web search (their site, engineering blog, docs, issue tracker, reviews, news).
- "whatTheyDo": 2-3 plain sentences: the product, who uses it, what is technically hard about it. Facts only, no praise.
- "knownProblemsOrFeatures": up to 6 short items, each something you actually found: a real problem users or the company report (a bug, an outage, a limitation, a hard scaling or accuracy issue) or a well-known feature. Leave the list empty rather than guess.
- "sources": URLs you actually used. Never invent a URL.
If you cannot tell which company is meant, say so in "whatTheyDo" and leave the lists empty.`;

/** The site to read: the stored website domain, else the first company address that is not a free-mail one. */
export function siteDomain(domain: string | null, contactEmails: string[]): string | null {
  if (domain) return domain.toLowerCase().replace(/^www\./, '');
  const own = contactEmails.map((e) => e.split('@')[1]?.toLowerCase()).find((d): d is string => !!d && !FREE_MAIL.has(d));
  return own ?? null;
}

/** Up to two same-site links to /about-like pages, in the order of PAGE_HINTS. */
export function pickSiteLinks(html: string, pageUrl: string): string[] {
  const base = new URL(pageUrl);
  const found = new Map<string, string>();
  for (const [, href] of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
    let url: URL;
    try {
      url = new URL(href!, base);
    } catch {
      continue;
    }
    if (url.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '') || !/^https?:$/.test(url.protocol)) continue;
    const first = url.pathname.split('/').filter(Boolean)[0]?.toLowerCase();
    if (first && PAGE_HINTS.includes(first) && url.pathname.split('/').filter(Boolean).length === 1) found.set(first, `${url.origin}${url.pathname}`);
  }
  return PAGE_HINTS.flatMap((h) => found.get(h) ?? []).slice(0, MAX_SITE_PAGES - 1);
}

export interface SiteRead {
  pages: { url: string; text: string }[];
  note: string | null;
}

/** The home page and up to two linked pages as text. Never throws: a failure is the `note`. */
export async function readSite(pages: PageFetcher, domain: string | null): Promise<SiteRead> {
  if (!domain) return { pages: [], note: 'no website or company email domain to read' };
  const home = await readLink(pages, domain);
  if (!home.text) return { pages: [], note: `${domain}: ${home.link.error ?? 'nothing to read'}` };
  const out = [{ url: home.link.url, text: home.text.slice(0, PAGE_CHARS) }];
  for (const url of home.html ? pickSiteLinks(home.html, home.link.url) : []) {
    const page = await readLink(pages, url);
    if (page.text) out.push({ url: page.link.url, text: page.text.slice(0, PAGE_CHARS) });
  }
  return { pages: out, note: null };
}

export interface ResearchInput {
  name: string;
  domain: string | null;
  /** The sheet's notes about the company's contacts (what the user already knows). */
  notes: string[];
  contactEmails: string[];
}

export async function researchForOutreach(deps: { llm: LLMClient; pages: PageFetcher; signal?: AbortSignal }, input: ResearchInput): Promise<CompanyResearch> {
  const site = await readSite(deps.pages, siteDomain(input.domain, input.contactEmails));
  const prompt = [
    `Company: ${input.name}`,
    input.notes.length ? `What the user already knows:\n${input.notes.join('\n')}` : '',
    site.pages.length ? site.pages.map((p) => `## ${p.url}\n${p.text}`).join('\n\n') : `(no website text: ${site.note})`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const res = await deps.llm.generate({
    task: 'research',
    system: RESEARCH_SYSTEM,
    prompt,
    schema: answerSchema,
    maxTokens: 2000,
    webSearch: true,
    ...(deps.signal ? { signal: deps.signal } : {}),
  });
  const sources = [...new Set([...res.data.sources, ...(res.webSearch?.citations ?? []), ...site.pages.map((p) => p.url)])].filter((u) => /^https?:\/\/\S+$/.test(u)).slice(0, 12);
  return { ...res.data, sources, pagesRead: site.pages.map((p) => p.url), searched: res.webSearch?.used ?? false, siteNote: site.note };
}
