import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  buildFromSpec,
  type CompileFn,
  defaultPaths,
  generateSpec,
  latexCompiler,
  loadCatalog,
  loadContext,
  NoResumeError,
  previewSelection,
  ResumeBuildError,
  ResumeSpec,
  Selection,
} from '@quarry/resume-builder';
import type { LLMClient, Logger } from '@quarry/shared';

// Resume builder API (packages/resume-builder), content from Quarry's own resume/ folder:
//   - POST /api/resume-builder/spec   { company }  — company info -> ResumeSpec (one LLM call, linted)
//   - POST /api/resume-builder/build  <ResumeSpec> — lint, fit, LLM review, write .tex/.pdf -> report
//   - GET  /api/resume/content                     — what can go on a resume: templates, variants, entries with plain-text bullets (404 no_resume without a resume/)
//   - POST /api/resume/render         <Selection>  — no LLM: sections/entries/bullets ticked -> PDF bytes (one preview file, overwritten);
//                                                    x-resume-pages and x-resume-fill (0-1, same compile) headers
// Lint, fit, review and selection problems answer 422 with every problem listed.

export interface ResumeBuilderRouteOptions {
  llm?: () => Promise<LLMClient>;
  log: Logger;
  /** The resume/ folder to read (default: the repo's). */
  resumeDir?: string;
  /** Replaces the LaTeX compiler (tests). */
  compile?: CompileFn;
}

const specBody = z.object({ company: z.string().trim().min(3).max(20_000) });
const COMPILE_TIMEOUT_MS = 180_000;

/** Lint, fit, review and selection failures are the caller's to fix: 422 with every problem, not a 500. */
async function rejectable<T>(reply: FastifyReply, run: () => Promise<T>) {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof ResumeBuildError)) throw err;
    return reply.code(422).send({ error: 'resume_rejected', message: err.message, details: err.details });
  }
}

export function registerResumeBuilderRoutes(app: FastifyInstance, o: ResumeBuilderRouteOptions): void {
  const compiler = () => o.compile ?? latexCompiler(o.log, AbortSignal.timeout(COMPILE_TIMEOUT_MS));
  const resumeDir = () => o.resumeDir ?? defaultPaths().resumeDir;

  app.post('/api/resume-builder/spec', async (req, reply) => {
    const { company } = specBody.parse(req.body ?? {});
    if (!o.llm) return reply.status(503).send({ error: 'unavailable', message: 'no LLM configured' });
    const llm = await o.llm();
    return rejectable(reply, async () => (await generateSpec(company, { ...(await loadContext(defaultPaths())), llm, log: o.log })).spec);
  });

  app.post('/api/resume-builder/build', async (req, reply) => {
    const spec = ResumeSpec.parse(req.body ?? {});
    if (!o.llm) return reply.status(503).send({ error: 'unavailable', message: 'no LLM configured (the review needs one)' });
    const llm = await o.llm();
    const paths = defaultPaths();
    return rejectable(reply, async () => buildFromSpec(spec, { ...(await loadContext(paths)), llm, log: o.log, outDir: paths.outDir, compile: compiler() }));
  });

  app.get('/api/resume/content', async (_req, reply) => {
    try {
      return await loadCatalog(resumeDir());
    } catch (err) {
      if (!(err instanceof NoResumeError)) throw err;
      return reply.code(404).send({ error: 'no_resume', hint: err.hint });
    }
  });

  app.post('/api/resume/render', async (req, reply) => {
    const selection = Selection.parse(req.body ?? {});
    return rejectable(reply, async () => {
      const { pdf, pages, fill } = await previewSelection(selection, { resumeDir: resumeDir(), compile: compiler() });
      return reply
        .header('content-type', 'application/pdf')
        .header('x-resume-pages', String(pages))
        .header('x-resume-fill', fill.toFixed(3))
        .send(Buffer.from(pdf));
    });
  });
}
