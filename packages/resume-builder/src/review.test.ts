import { describe, expect, it } from 'vitest';
import { assemble } from './assemble.js';
import { fakeLlm, silentLog } from './fake-llm.js';
import { fixtureContent, goodSpec } from './fixtures.js';
import { featureDigest, pageText, reviewResume } from './review.js';

const content = fixtureContent();

describe('pageText', () => {
  const text = pageText(assemble(goodSpec(), content));

  it('is what a reader sees: section titles, headings, bullets, no LaTeX', () => {
    expect(text).toContain('Summary\n');
    expect(text).toContain('Technical Skills\n');
    expect(text).toContain('Ada Lovelace');
    expect(text).toContain('- Built a Fastify API with 20 tests');
    expect(text).toContain('alpha - demo | GitHub');
    expect(text).toContain('screenify Inc | 2025 -- Now | Engineer');
    expect(text).toContain('Education\nEDU');
    expect(text).not.toMatch(/\\|[{}]/);
  });

  it('keeps sections in page order and turns \\textbf and symbols into plain text', () => {
    expect(text.indexOf('Summary')).toBeLessThan(text.indexOf('Experience'));
    expect(text.indexOf('Projects')).toBeLessThan(text.indexOf('Education'));
    const spec = goodSpec();
    spec.projects[0]!.bullets[0] = { text: 'Cut **16.3 s** to ~2 s, p<=1 & 100%', features: ['alpha.f2'] };
    expect(pageText(assemble(spec, content))).toContain('- Cut 16.3 s to ~2 s, p<=1 & 100%');
  });
});

describe('reviewResume', () => {
  it('sends the company, the page, its fill and every feature of the entries on it', async () => {
    const { llm, requests } = fakeLlm(() => ({ approved: true, problems: [] }));
    const features = featureDigest(goodSpec(), content, 'Open to relocating to Pune.');
    expect(features).toContain('alpha.f2: Cut latency from 16.3 s to 0.33 s');
    expect(features).not.toContain('coordinator');
    expect(features).toContain('Open to relocating to Pune.');
    const r = await reviewResume({ companyInfo: 'Acme builds widgets', text: 'PAGE', pages: 1, fill: 0.97 }, features, { llm, log: silentLog });
    expect(r.review.approved).toBe(true);
    expect(r.usage).toMatchObject({ purpose: 'review', promptTokens: 10 });
    expect(requests[0]!.prompt).toContain('Page: 1 page, 97% full.');
    expect(requests[0]!.system).toMatch(/Nothing negative/);
  });
});
