import { createPageFetcher, type DomainRateLimiter, type DraftingDeps, type ResumeStep } from '@quarry/core';
import type { DB } from '@quarry/db';
import { buildCompanyResume, defaultPaths, latexCompiler, loadContext } from '@quarry/resume-builder';
import type { LLMClient, Logger } from '@quarry/shared';

/** One company's resume can take several generate/fit/review rounds, each with a LaTeX compile. */
const RESUME_TIMEOUT_MS = 20 * 60_000;

/** The resume step of outreach drafting: the resume builder over the user's resume/ folder. */
export function resumeStep(llm: LLMClient, log: Logger): ResumeStep {
  return async (companyInfo) => {
    const paths = defaultPaths();
    return buildCompanyResume(companyInfo, {
      ...(await loadContext(paths)),
      llm,
      log,
      outDir: paths.outDir,
      compile: latexCompiler(log, AbortSignal.timeout(RESUME_TIMEOUT_MS)),
    });
  };
}

/** What the drafting worker needs, built when the first job runs (it needs the LLM). */
export function lazyDraftingDeps(o: { db: DB; log: Logger; limiter: DomainRateLimiter; llm: () => Promise<LLMClient> }): () => Promise<DraftingDeps> {
  return async () => {
    const llm = await o.llm();
    return { db: o.db, log: o.log, llm, pages: createPageFetcher({ limiter: o.limiter }), resume: resumeStep(llm, o.log) };
  };
}
