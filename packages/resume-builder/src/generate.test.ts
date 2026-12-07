import { describe, expect, it } from 'vitest';
import { fakeLlm, silentLog } from './fake-llm.js';
import { fixtureContent, fixtureRules, goodSpec } from './fixtures.js';
import { buildDigest, generateSpec } from './generate.js';
import type { ResumeSpec } from './spec.js';

const ctx = { content: fixtureContent(), rules: fixtureRules, log: silentLog };

const bad = (): ResumeSpec => {
  const spec = goodSpec();
  spec.projects[0]!.project = 'beta';
  return spec;
};

describe('buildDigest', () => {
  it('lists usable entries with their features, notes and phrases, and leaves banned projects out', () => {
    const digest = buildDigest(ctx);
    expect(digest).toContain('alpha.f1: Built a Fastify API with 20 tests');
    expect(digest).toContain('## experience key: coordinator (coordinator) [optional]');
    expect(digest).toContain('Never write: production, CI');
    expect(digest).toContain('Summary must end with: Final-year B.Tech. CS (May 2027).');
    expect(digest).toContain('Open to relocating to Pune.');
    expect(digest).not.toContain('beta.f1');
    expect(digest).not.toContain('gamma.f1');
  });

  it('says so when there is no required ending', () => {
    expect(buildDigest({ ...ctx, rules: { ...fixtureRules, summaryEnding: undefined } })).toContain('no required ending');
  });
});

describe('generateSpec', () => {
  it('makes one call when the spec is clean', async () => {
    const { llm, requests } = fakeLlm(() => goodSpec());
    const r = await generateSpec('Acme builds widgets', { ...ctx, llm });
    expect(r.spec).toEqual(goodSpec());
    expect(r.calls).toEqual([{ purpose: 'spec', model: 'fake-1', promptTokens: 10, completionTokens: 5 }]);
    expect(requests[0]!.prompt).toContain('Acme builds widgets');
  });

  it('repairs once, listing the lint errors', async () => {
    const { llm, requests } = fakeLlm((_, i) => (i === 0 ? bad() : goodSpec()));
    const r = await generateSpec('Acme', { ...ctx, llm });
    expect(r.calls.map((c) => c.purpose)).toEqual(['spec', 'repair']);
    expect(requests[1]!.prompt).toContain('beta: banned, never use it');
  });

  it('throws with the remaining errors after the repair', async () => {
    const { llm, requests } = fakeLlm(() => bad());
    await expect(generateSpec('Acme', { ...ctx, llm })).rejects.toThrow(/failed lint[\s\S]*beta: banned/);
    expect(requests).toHaveLength(2);
  });

  it('shows the reviewer\'s problems and the rejected page when it regenerates', async () => {
    const { llm, requests } = fakeLlm(() => goodSpec());
    await generateSpec('Acme', { ...ctx, llm }, { pageText: 'OLD PAGE TEXT', problems: [{ where: 'alpha bullet 1', issue: 'mentions a bug', fix: 'drop it' }] });
    expect(requests[0]!.prompt).toContain('OLD PAGE TEXT');
    expect(requests[0]!.prompt).toContain('alpha bullet 1: mentions a bug Fix: drop it');
  });
});
