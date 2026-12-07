import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fastifyMultipart from '@fastify/multipart';
import Fastify, { type FastifyInstance } from 'fastify';
import { defaultOnboardingPaths, type OnboardingPaths } from '@quarry/resume-builder';
import { createLogger, type LLMClient, type LLMRequest } from '@quarry/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerOnboardingRoutes } from './routes-onboarding.js';

const RESUME_TXT = 'Jane Doe\nBuilt Tinytool, a command-line tool used by 3 teams.';
const answer = {
  name: 'Jane Doe',
  email: '',
  phone: '',
  links: [],
  summary: '',
  skills: [],
  education: [],
  experience: [],
  projects: [{ name: 'Tinytool', tagline: 'Command-line tool', url: '', keywords: [], features: [{ text: 'Built a command-line tool used by 3 teams.', source: 'resume.txt' }] }],
};
const llm: LLMClient = {
  async generate<T>(req: LLMRequest<T>) {
    return { data: req.schema.parse(answer), usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, provider: 'fake', model: 'fake' };
  },
};

/** A multipart/form-data body, as a browser's FormData sends it. */
function form(fields: [string, string][], files: { name: string; content: string }[] = []) {
  const boundary = '----quarry-test';
  const parts = [
    ...fields.map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
    ...files.map((f) => `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${f.name}"\r\nContent-Type: text/plain\r\n\r\n${f.content}\r\n`),
    `--${boundary}--\r\n`,
  ];
  return { payload: parts.join(''), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

let root: string;
let paths: OnboardingPaths;
let app: FastifyInstance;
const log = createLogger({ level: 'silent' });
const notFound: typeof fetch = async () => new Response('{}', { status: 404 });

async function serve(withLlm = true) {
  app = Fastify();
  // Stands in for buildApi's handler: errors carrying a statusCode answer with it, validation errors (zod) with 400.
  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => reply.status(err.statusCode ?? 400).send({ message: err.message }));
  // The same multipart limits as the real server: one file, unless a route asks for more.
  await app.register(fastifyMultipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
  registerOnboardingRoutes(app, { ...(withLlm ? { llm: async () => llm } : {}), log, paths, github: { fetch: notFound } });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'quarry-onboarding-route-'));
  paths = { ...defaultOnboardingPaths(), stagingRoot: join(root, 'onboarding'), backupsRoot: join(root, 'backups'), resumeDir: join(root, 'resume') };
});
afterEach(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true });
});

const start = (body: ReturnType<typeof form>) => app.inject({ method: 'POST', url: '/api/onboarding/start', ...body });

describe('POST /api/onboarding/start', () => {
  it('reads the form (several files, links[]) and answers what was found, with an id', async () => {
    await serve();
    const res = await start(form([['about', 'Jane Doe, backend'], ['links[]', 'https://example.com/me']], [{ name: 'resume.txt', content: RESUME_TXT }, { name: 'notes.md', content: 'Likes CLIs.' }]));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      projects: [{ key: 'tinytool', name: 'Tinytool', source: 'resume.txt' }],
      experience: [],
      skills: [],
      dropped: [],
      links: ['https://example.com/me'],
    });
    expect(existsSync(paths.resumeDir)).toBe(false);
  });

  it('answers 503 without an LLM', async () => {
    await serve(false);
    expect((await start(form([['about', 'x']]))).statusCode).toBe(503);
  });

  it('answers 400 with the reason for input it cannot use', async () => {
    await serve();
    const unsupported = await start(form([['about', 'x']], [{ name: 'resume.docx', content: 'x' }]));
    expect(unsupported.statusCode).toBe(400);
    expect(unsupported.json().message).toContain('"resume.docx" is not supported');
    const missing = await start(form([['links[]', 'https://github.com/jane/nothing']]));
    expect(missing.statusCode).toBe(400);
    expect(missing.json().message).toContain('jane/nothing was not found');
    const empty = await start(form([['about', '  ']]));
    expect(empty.statusCode).toBe(400);
    const json = await app.inject({ method: 'POST', url: '/api/onboarding/start', payload: { about: 'x' } });
    expect(json.statusCode).toBe(400);
    expect(json.json().message).toContain('multipart/form-data');
  });
});

describe('apply and status', () => {
  it('applies the chosen entries to resume/ and then reports it ready', async () => {
    await serve();
    expect((await app.inject({ url: '/api/onboarding/status' })).json()).toEqual({ resumeReady: false });
    const { id } = (await start(form([['about', 'Jane Doe']], [{ name: 'resume.txt', content: RESUME_TXT }]))).json();
    const res = await app.inject({ method: 'POST', url: `/api/onboarding/${id}/apply`, payload: { projects: ['tinytool'] } });
    expect(res.json()).toEqual({ backup: null, projects: ['tinytool'], experience: [] });
    expect((await app.inject({ url: '/api/onboarding/status' })).json()).toEqual({ resumeReady: true });
  });

  it('answers 404 for an unknown run, 400 for an unknown key or a bad id', async () => {
    await serve();
    const apply = (id: string, payload: object) => app.inject({ method: 'POST', url: `/api/onboarding/${id}/apply`, payload });
    expect((await apply('11111111-1111-4111-8111-111111111111', {})).statusCode).toBe(404);
    expect((await apply('not-a-uuid', {})).statusCode).toBe(400);
    const { id } = (await start(form([['about', 'Jane Doe']], [{ name: 'resume.txt', content: RESUME_TXT }]))).json();
    expect((await apply(id, { projects: ['nope'] })).statusCode).toBe(400);
  });
});
