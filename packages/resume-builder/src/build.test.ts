import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildFromSpec, buildResume, type BuildOptions } from './build.js';
import { ResumeBuildError } from './errors.js';
import { fakeLlm, silentLog } from './fake-llm.js';
import { fixtureContent, fixtureRules, goodSpec } from './fixtures.js';
import type { ResumeSpec } from './spec.js';

let outDir: string;
beforeEach(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'quarry-build-'));
});
afterEach(() => rm(outDir, { recursive: true, force: true }));

/** One full page whatever the document: the fill probe reads 97%. */
const compile = async () => ({ pdf: new TextEncoder().encode('%PDF /QuarryFill (700pt 720pt)'), pages: 1 });
const options = (llm: BuildOptions['llm']): BuildOptions => ({ content: fixtureContent(), rules: fixtureRules, log: silentLog, llm, outDir, compile });

const approve = { approved: true, problems: [] };
const isReview = (system: string) => system.includes('last reader');

/** goodSpec whose first project bullet reads badly. */
const negativeSpec = (): ResumeSpec => {
  const spec = goodSpec();
  spec.projects[0]!.bullets[0] = { text: 'Built a Fastify API with 20 tests, though a latency bug remained', features: ['alpha.f1'] };
  return spec;
};

describe('buildResume', () => {
  it('generates, fits, reviews and writes one approved resume', async () => {
    const { llm } = fakeLlm((req) => (isReview(req.system) ? approve : goodSpec()));
    const report = await buildResume('Acme builds widgets', options(llm));
    expect(report.pages).toBe(1);
    expect(report.cycles).toHaveLength(1);
    expect(report.cycles[0]).toMatchObject({ cycle: 1, lintRepairs: 0, approved: true, problems: [] });
    expect(report.cycles[0]!.calls.map((c) => c.purpose)).toEqual(['spec', 'review']);
    expect(await readFile(report.texPath, 'utf8')).toContain('\\section{Projects}');
    expect(report.pdfPath).toBe(join(outDir, 'acme', 'Ada_Lovelace_AcmeCorp.pdf'));
  });

  it('names the file Resume_<Company> when the heading has no name', async () => {
    const { llm } = fakeLlm((req) => (isReview(req.system) ? approve : goodSpec()));
    const nameless = { ...fixtureContent(), heading: '\\begin{center}\\small contact\\end{center}' };
    const report = await buildResume('Acme builds widgets', { ...options(llm), content: nameless });
    expect(report.pdfPath).toBe(join(outDir, 'acme', 'Resume_AcmeCorp.pdf'));
  });

  it('redoes the whole cycle with the reviewer\'s notes when it rejects a negative bullet, and writes only the approved resume', async () => {
    const problem = { where: 'alpha bullet 1', issue: 'mentions a latency bug', fix: 'state only what was built' };
    const { llm, requests } = fakeLlm((req, call) => {
      if (isReview(req.system)) return call === 1 ? { approved: false, problems: [problem] } : approve;
      return call === 0 ? negativeSpec() : goodSpec();
    });
    const report = await buildResume('Acme builds widgets', options(llm));

    expect(requests.map((r) => (isReview(r.system) ? 'review' : 'spec'))).toEqual(['spec', 'review', 'spec', 'review']);
    expect(requests[1]!.prompt).toContain('a latency bug remained');
    expect(requests[2]!.prompt).toContain('A reviewer rejected the previous resume');
    expect(requests[2]!.prompt).toContain('alpha bullet 1: mentions a latency bug Fix: state only what was built');
    expect(report.cycles.map((c) => [c.approved, c.problems.length])).toEqual([[false, 1], [true, 0]]);
    expect(await readFile(report.texPath, 'utf8')).not.toContain('latency bug');
  });

  it('fails with every problem listed after 3 rejected cycles, and writes nothing', async () => {
    const problem = { where: 'summary', issue: 'reads like keyword soup', fix: 'write sentences' };
    const { llm, requests } = fakeLlm((req) => (isReview(req.system) ? { approved: false, problems: [problem] } : goodSpec()));
    const err = await buildResume('Acme', options(llm)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ResumeBuildError);
    expect((err as ResumeBuildError).details).toEqual([1, 2, 3].map((c) => `cycle ${c}, summary: reads like keyword soup`));
    expect(requests).toHaveLength(6);
    expect(await readdir(outDir)).toEqual([]);
  });

  it('treats a rejection without reasons as a problem, and fails loudly when the page cannot be filled', async () => {
    const { llm } = fakeLlm((req) => (isReview(req.system) ? { approved: false, problems: [] } : goodSpec()));
    await expect(buildResume('Acme', { ...options(llm), maxCycles: 1 })).rejects.toThrow(/rejected without a reason/);
    const underfilled = async () => ({ pdf: new TextEncoder().encode('/QuarryFill (100pt 720pt)'), pages: 1 });
    const { llm: llm2 } = fakeLlm(() => goodSpec());
    await expect(buildResume('Acme', { ...options(llm2), compile: underfilled })).rejects.toThrow(/underfilled/);
  });
});

describe('buildFromSpec', () => {
  it('lints, fits and reviews a hand-written spec; a rejection is final', async () => {
    const { llm } = fakeLlm(() => approve);
    expect((await buildFromSpec(goodSpec(), options(llm))).cycles).toHaveLength(1);
    const { llm: rejecting } = fakeLlm(() => ({ approved: false, problems: [{ where: 'skills', issue: 'thin', fix: 'add' }] }));
    await expect(buildFromSpec(goodSpec(), options(rejecting))).rejects.toThrow(/after 1 cycle/);
  });

  it('rejects a spec that fails lint before any LLM call', async () => {
    const { llm, requests } = fakeLlm(() => approve);
    await expect(buildFromSpec({ ...goodSpec(), summary: 'x' }, options(llm))).rejects.toBeInstanceOf(ResumeBuildError);
    expect(requests).toHaveLength(0);
  });
});
