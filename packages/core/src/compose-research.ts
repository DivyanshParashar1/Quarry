import { z } from 'zod';
import type { LLMClient, Profile } from '@quarry/shared';
import { composeProjects } from './compose.js';
import { htmlToText } from './discovery/lists.js';
import type { PageFetcher } from './discovery/page-fetcher.js';

// Compose "Research company": what the company does, and which of the user's
// projects fit it. The LLM searches the web itself; links the user adds are
// fetched here (rate-limited, robots.txt respected, https only) and passed in
// as page text. Read-only: nothing is sent anywhere.

export const MAX_RESEARCH_LINKS = 5;
const LINK_TEXT_CHARS = 8000;
const DETAILS_CHARS = 1500;

export const composeResearchInputSchema = z
  .object({
    company: z.string().trim().min(1).max(200),
    /** Extra pages to read (careers page, a blog post, the job posting). */
    links: z.array(z.string().trim().min(1).max(2000)).max(MAX_RESEARCH_LINKS).default([]),
    /** The mail's "about" text (e.g. the role), so suggestions fit what the mail is for. */
    about: z.string().trim().max(4000).default(''),
  })
  .strict();
export type ComposeResearchInput = z.input<typeof composeResearchInputSchema>;

const researchOutputSchema = z.object({
  summary: z.string().trim().min(1).max(1500),
  products: z.array(z.string().trim().min(1).max(300)).max(8),
  techStack: z.array(z.string().trim().min(1).max(100)).max(20),
  recentNews: z.array(z.string().trim().min(1).max(300)).max(5),
  suggestedProjects: z.array(z.object({ id: z.string(), reason: z.string().trim().min(1).max(400) })).max(6),
  sources: z.array(z.string()).max(15),
});

export interface ResearchLink {
  url: string;
  ok: boolean;
  /** Why the page wasn't read (blocked by robots.txt, 404, not a web page, ...). */
  error?: string;
}

export interface ComposeResearch {
  company: string;
  summary: string;
  products: string[];
  techStack: string[];
  recentNews: string[];
  /** Only ids of the profile's project facts; best fit first. */
  suggestedProjects: { id: string; reason: string }[];
  sources: string[];
  /** False when the provider had no web search (the answer then rests on the model's knowledge and the links). */
  searched: boolean;
  links: ResearchLink[];
  /** The findings as editable text for the Compose form's "About the company" box. */
  companyInfo: string;
  model: string;
}

export const RESEARCH_SYSTEM_PROMPT = `You research a company for a job seeker who is about to email someone there, and pick which of their projects are worth mentioning.

Use web search (the company's site, engineering blog, product pages, recent news). Pages the user added are included below; prefer them when they disagree with older sources.

Rules:
- "summary": 2-4 plain sentences on what the company does, who its customers are, and what its engineering works on. Facts only, no praise.
- "products", "techStack", "recentNews": short items you actually found. Leave a list empty rather than guess. Put the month/year on news items.
- "suggestedProjects": the candidate's projects (by their exact id) that best match the company's domain, products or stack, best first, at most 4. Each "reason" is one sentence naming the concrete overlap (e.g. "both handle high-concurrency payments on Postgres"). Skip projects with no real overlap; an empty list is fine.
- "sources": the URLs you actually used. Never invent URLs.
- If you can't tell which company is meant, say so in the summary and keep the lists empty.`;

/** Hosts the server should never fetch for a user-supplied link (it runs on the user's machine). */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return h === '::1' || h === '::' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h);
}

/** Read one page (https only, no private hosts, rate-limited, robots.txt respected); `html` is the page source when it is HTML. */
export async function readLink(pages: PageFetcher, raw: string): Promise<{ link: ResearchLink; text?: string; html?: string }> {
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { link: { url: raw, ok: false, error: 'not a valid URL' } };
  }
  if (!/^https?:$/.test(url.protocol)) return { link: { url: raw, ok: false, error: 'only http(s) links' } };
  if (isPrivateHost(url.hostname)) return { link: { url: url.href, ok: false, error: 'private or local address' } };
  try {
    const page = await pages.get(url.href, { maxBytes: 2_000_000 });
    if (page.status !== 200) return { link: { url: url.href, ok: false, error: `HTTP ${page.status}` } };
    const ct = page.contentType.toLowerCase();
    const isHtml = !ct || ct.includes('html');
    if (!isHtml && !ct.startsWith('text/') && !ct.includes('json')) return { link: { url: url.href, ok: false, error: `not a web page (${ct.split(';')[0]})` } };
    const text = (isHtml ? htmlToText(page.body) : page.body).slice(0, LINK_TEXT_CHARS).trim();
    if (!text) return { link: { url: url.href, ok: false, error: 'page has no readable text' } };
    return { link: { url: page.url, ok: true }, text, ...(isHtml ? { html: page.body } : {}) };
  } catch (err) {
    return { link: { url: url.href, ok: false, error: (err as Error).message } };
  }
}

/** Read a job posting for a direct application; the text goes to the Compose form for the user to check. */
export async function readJobPosting(pages: PageFetcher, raw: string): Promise<ResearchLink & { text?: string }> {
  const r = await readLink(pages, raw);
  return { ...r.link, ...(r.text ? { text: r.text } : {}) };
}

export function researchPrompt(input: z.output<typeof composeResearchInputSchema>, profile: Profile | null, pagesRead: { url: string; text: string }[]): string {
  const projects = composeProjects(profile);
  return [
    `Today: ${new Date().toISOString().slice(0, 10)}`,
    `# Company`,
    input.company,
    '',
    '# What the email is about (sender\'s words)',
    input.about || '(not given)',
    '',
    '# Candidate\'s projects (suggest only these ids)',
    projects.length
      ? projects.map((p) => `- [${p.id}] ${p.content} (tags: ${p.tags.join(', ') || 'none'})${p.details ? `\n  ${p.details.slice(0, DETAILS_CHARS)}` : ''}`).join('\n')
      : '(none)',
    '',
    '# Pages the user added',
    pagesRead.length ? pagesRead.map((p) => `## ${p.url}\n${p.text}`).join('\n\n') : '(none)',
  ].join('\n');
}

export async function researchCompany(
  llm: LLMClient,
  pages: PageFetcher | undefined,
  profile: Profile | null,
  rawInput: ComposeResearchInput,
  signal?: AbortSignal,
): Promise<ComposeResearch> {
  const input = composeResearchInputSchema.parse(rawInput);
  const links: ResearchLink[] = [];
  const pagesRead: { url: string; text: string }[] = [];
  for (const raw of [...new Set(input.links)]) {
    if (!pages) {
      links.push({ url: raw, ok: false, error: 'link fetching is not configured on this server' });
      continue;
    }
    const r = await readLink(pages, raw);
    links.push(r.link);
    if (r.text) pagesRead.push({ url: r.link.url, text: r.text });
  }

  const res = await llm.generate({
    task: 'research',
    system: RESEARCH_SYSTEM_PROMPT,
    prompt: researchPrompt(input, profile, pagesRead),
    schema: researchOutputSchema,
    maxTokens: 2500,
    webSearch: true,
    ...(signal ? { signal } : {}),
  });

  const known = new Set(composeProjects(profile).map((p) => p.id));
  const suggestedProjects = res.data.suggestedProjects.filter((s, i, all) => known.has(s.id) && all.findIndex((x) => x.id === s.id) === i);
  const sources = [...new Set([...res.data.sources, ...(res.webSearch?.citations ?? []), ...pagesRead.map((p) => p.url)])]
    .filter((u) => /^https?:\/\/\S+$/.test(u))
    .slice(0, 15);
  const found = { summary: res.data.summary, products: res.data.products, techStack: res.data.techStack, recentNews: res.data.recentNews };
  return {
    company: input.company,
    ...found,
    suggestedProjects,
    sources,
    searched: res.webSearch?.used ?? false,
    links,
    companyInfo: researchToCompanyInfo(found),
    model: res.model,
  };
}

export function researchToCompanyInfo(r: Pick<ComposeResearch, 'summary' | 'products' | 'techStack' | 'recentNews'>): string {
  return [
    r.summary,
    r.products.length ? `Products: ${r.products.join('; ')}` : '',
    r.techStack.length ? `Tech: ${r.techStack.join(', ')}` : '',
    r.recentNews.length ? `Recent: ${r.recentNews.join('; ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
