import { existsSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { defaultPaths } from '@quarry/resume-builder';
import { createLogger } from '@quarry/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerResumeBuilderRoutes } from './routes-resume-builder.js';

const app = Fastify();
registerResumeBuilderRoutes(app, { log: createLogger({ level: 'silent' }) });
const hasContent = existsSync(defaultPaths().rulesPath);

describe('resume builder routes', () => {
  it('answers 503 for /spec when no LLM is configured', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/resume-builder/spec', payload: { company: 'Acme builds payment rails' } });
    expect(res.statusCode).toBe(503);
  });

  it('answers 503 for /build without an LLM, since the review needs one', async () => {
    const spec = { company: 'Bad Co', slug: 'bad-co', summary: 'x', skills: [], experience: [], projects: [] };
    const res = await app.inject({ method: 'POST', url: '/api/resume-builder/build', payload: spec });
    expect(res.statusCode).toBe(503);
  });

  it.skipIf(!hasContent)('answers 422 with every problem when /render gets an unknown project', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/resume/render', payload: { sections: ['projects'], projects: [{ key: 'nope' }] } });
    expect(res.statusCode).toBe(422);
    expect(res.json().details).toEqual([expect.stringContaining('unknown project "nope"')]);
  });
});

describe('resume content and preview routes', () => {
  let dir: string;
  let withContent: ReturnType<typeof Fastify>;
  let withoutContent: ReturnType<typeof Fastify>;
  // One page, 70% full: what the fill probe of a compiled preview reads.
  const compile = async () => ({ pdf: new TextEncoder().encode('%PDF /QuarryFill (490pt 700pt)'), pages: 1 });

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'quarry-resume-routes-'));
    await cp(`${defaultPaths().resumeDir}.example`, join(dir, 'resume'), { recursive: true });
    const log = createLogger({ level: 'silent' });
    withContent = Fastify();
    registerResumeBuilderRoutes(withContent, { log, resumeDir: join(dir, 'resume'), compile });
    withoutContent = Fastify();
    registerResumeBuilderRoutes(withoutContent, { log, resumeDir: join(dir, 'nothing') });
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('GET /api/resume/content lists templates, variants and entries with plain-text bullets', async () => {
    const res = await withContent.inject({ url: '/api/resume/content' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.templates).toEqual(['jake']);
    expect(body.variants).toEqual({ summary: ['default'], skills: ['default'], education: ['default'] });
    expect(body.projects.map((p: { key: string }) => p.key)).toEqual(['ledgerly', 'pulse', 'trailmap']);
    expect(body.projects[0]).toMatchObject({ key: 'ledgerly', label: expect.stringContaining('Ledgerly'), status: 'usable', optional: false });
    expect(body.projects[0].bullets[0]).toMatch(/^Built a FastAPI/);
    expect(body.experience.find((e: { key: string }) => e.key === 'volunteer')).toMatchObject({ optional: true });
  });

  it('GET /api/resume/content answers 404 no_resume with a hint when there is no resume/', async () => {
    const res = await withoutContent.inject({ url: '/api/resume/content' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'no_resume', hint: expect.stringContaining('onboarding') });
  });

  it('POST /api/resume/render sends the page count and how full the page is (0-1) from the one compile', async () => {
    const res = await withContent.inject({ method: 'POST', url: '/api/resume/render', payload: { sections: ['projects'], projects: [{ key: 'pulse' }] } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['x-resume-pages']).toBe('1');
    expect(res.headers['x-resume-fill']).toBe('0.700');
  });
});
