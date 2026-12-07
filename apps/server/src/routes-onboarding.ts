import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  applyOnboarding,
  defaultOnboardingPaths,
  isResumeReady,
  OnboardingError,
  startOnboarding,
  type GithubDeps,
  type OnboardingInput,
  type OnboardingPaths,
} from '@quarry/resume-builder';
import type { LLMClient, Logger } from '@quarry/shared';

// Onboarding (packages/resume-builder/src/onboarding): a new user's resumes, GitHub links and a few lines
// about them become their `resume/` folder.
//   - POST /api/onboarding/start      multipart: `about`, `links[]`, `files[]` -> what was found, staged under data/onboarding/<id>/
//   - POST /api/onboarding/:id/apply  { projects?, experience? } -> backs up resume/, then writes the chosen staged entries
//   - GET  /api/onboarding/status     { resumeReady } -> does resume/ load?
// Nothing touches resume/ before apply.

export interface OnboardingRouteOptions {
  llm?: () => Promise<LLMClient>;
  log: Logger;
  /** Where staging, backups and resume/ live (default: the repo's). */
  paths?: OnboardingPaths;
  github?: GithubDeps;
}

const MAX_FILES = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const idParams = z.object({ id: z.string().uuid() });
const applyBody = z.object({ projects: z.array(z.string().min(1)).optional(), experience: z.array(z.string().min(1)).optional() }).strict();

/** The form's fields and files; `links` and `links[]` both collect links. */
async function readForm(req: FastifyRequest): Promise<OnboardingInput> {
  if (!req.isMultipart()) throw new OnboardingError('send multipart/form-data with `about`, `links[]` and `files[]`');
  const input: OnboardingInput = { about: '', links: [], files: [] };
  for await (const part of req.parts({ limits: { files: MAX_FILES, fileSize: MAX_FILE_BYTES } })) {
    if (part.type === 'file') input.files.push({ name: part.filename, data: await part.toBuffer() });
    else if (part.fieldname === 'about') input.about = String(part.value);
    else if (part.fieldname === 'links' || part.fieldname === 'links[]') input.links.push(String(part.value).trim());
  }
  input.links = input.links.filter(Boolean);
  return input;
}

export function registerOnboardingRoutes(app: FastifyInstance, o: OnboardingRouteOptions): void {
  const paths = o.paths ?? defaultOnboardingPaths();

  app.post('/api/onboarding/start', async (req, reply) => {
    if (!o.llm) return reply.status(503).send({ error: 'unavailable', message: 'no LLM configured' });
    const input = await readForm(req);
    return startOnboarding(input, { paths, llm: await o.llm(), log: o.log, ...(o.github ? { github: o.github } : {}) });
  });

  app.post('/api/onboarding/:id/apply', async (req) => {
    const { id } = idParams.parse(req.params);
    return applyOnboarding(id, applyBody.parse(req.body ?? {}), paths);
  });

  app.get('/api/onboarding/status', async () => ({ resumeReady: await isResumeReady(paths) }));
}
