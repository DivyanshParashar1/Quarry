import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildCompanyResume } from './company-resume.js';
import { ResumeBuildError } from './errors.js';
import { fakeLlm, silentLog } from './fake-llm.js';
import { fixtureContent, fixtureRules, goodSpec } from './fixtures.js';

let outDir: string;
beforeEach(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'quarry-company-resume-'));
});
afterEach(() => rm(outDir, { recursive: true, force: true }));

const compile = async () => ({ pdf: new TextEncoder().encode('%PDF /QuarryFill (700pt 720pt)'), pages: 1 });
const approve = { approved: true, problems: [] };
const answer = (req: { system: string }) => (req.system.includes('last reader') ? approve : goodSpec());

describe('buildCompanyResume', () => {
  it('returns the PDF, the name on the resume and the features of the entries on the page', async () => {
    const { llm } = fakeLlm(answer);
    const r = await buildCompanyResume('Acme builds widgets', { content: fixtureContent(), rules: fixtureRules, log: silentLog, llm, outDir, compile });
    expect(r.pdfPath).toBe(join(outDir, 'acme', 'Ada_Lovelace_AcmeCorp.pdf'));
    expect(r.candidateName).toBe('Ada Lovelace');
    expect(r.facts).toMatch(/^## /);
    expect(r.facts).toContain('alpha.f1:');
  });

  it('refuses before any LLM call when the heading has no name', async () => {
    const { llm, requests } = fakeLlm(answer);
    const content = { ...fixtureContent(), heading: '\\begin{center}\\small contact\\end{center}' };
    await expect(buildCompanyResume('Acme', { content, rules: fixtureRules, log: silentLog, llm, outDir, compile })).rejects.toBeInstanceOf(ResumeBuildError);
    expect(requests).toHaveLength(0);
  });
});
