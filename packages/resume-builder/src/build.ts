import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compileLatex } from '@quarry/tailor-resume-latex';
import type { Logger } from '@quarry/shared';
import type { BuilderContext } from './context.js';
import { ResumeBuildError } from './errors.js';
import { fitToPage, latexMeasurer, type CompileFn, type FitOptions } from './fit.js';
import { generateSpec, type Generated, type Rejection } from './generate.js';
import { fileNameOf, headingName } from './heading.js';
import { assertLint } from './lint.js';
import type { CallUsage, LlmDeps } from './llm-call.js';
import { featureDigest, pageText, reviewResume, type ReviewProblem } from './review.js';
import type { ResumeSpec } from './spec.js';

export const MAX_CYCLES = 3;

export interface BuildOptions extends BuilderContext, LlmDeps {
  /** Resumes go to `<outDir>/<slug>/<First>_<Last>_<Company>.{tex,pdf}` (the name from the heading; `Resume_<Company>` when it has none). */
  outDir: string;
  compile: CompileFn;
  fit?: FitOptions;
  /** Most generate -> lint -> fit -> review rounds (default 3). */
  maxCycles?: number;
}

/** One round of the build. */
export interface CycleReport {
  cycle: number;
  /** Lint repair calls this round (0 or 1). */
  lintRepairs: number;
  fitChanges: string[];
  pages: number;
  fill: number;
  approved: boolean;
  /** What the reviewer found; empty when approved. */
  problems: ReviewProblem[];
  calls: CallUsage[];
}

export interface BuildReport {
  /** The approved spec: which entries and bullets are on the page. */
  spec: ResumeSpec;
  pdfPath: string;
  texPath: string;
  pages: number;
  fill: number;
  cycles: CycleReport[];
}

export const latexCompiler =
  (log: Logger, signal: AbortSignal): CompileFn =>
  (tex) =>
    compileLatex({ tex, log, signal });

/** Makes the spec for a cycle; `rejection` is the reviewer's verdict on the previous one. */
type Producer = (rejection: Rejection | undefined) => Promise<Generated>;

const failedFit = (company: string, fitted: { status: string; pages: number; fill: number; changes: string[] }) =>
  new ResumeBuildError(`resume for ${company} is ${fitted.status} (${fitted.pages} page(s), ${(fitted.fill * 100).toFixed(1)}% full)`, fitted.changes);

async function runCycles(companyInfo: string, produce: Producer, o: BuildOptions): Promise<BuildReport> {
  const cycles: CycleReport[] = [];
  let rejection: Rejection | undefined;

  for (let cycle = 1; cycle <= (o.maxCycles ?? MAX_CYCLES); cycle++) {
    const { spec, calls } = await produce(rejection);
    const fitted = await fitToPage(spec, o.content, latexMeasurer(o.compile), o.fit);
    if (fitted.status !== 'ok') throw failedFit(spec.company, fitted);

    const text = pageText(fitted.tex);
    const { review, usage } = await reviewResume(
      { companyInfo, text, pages: fitted.pages, fill: fitted.fill },
      featureDigest(fitted.spec, o.content, o.rules.logistics),
      o,
    );
    const problems = review.approved || review.problems.length > 0 ? review.problems : [{ where: 'page', issue: 'rejected without a reason', fix: 'rewrite' }];
    cycles.push({
      cycle,
      lintRepairs: calls.filter((c) => c.purpose === 'repair').length,
      fitChanges: fitted.changes,
      pages: fitted.pages,
      fill: fitted.fill,
      approved: review.approved,
      problems,
      calls: [...calls, usage],
    });
    if (review.approved) return write(fitted.spec, fitted.tex, cycles, o);
    rejection = { pageText: text, problems };
  }
  const listed = cycles.flatMap((c) => c.problems.map((p) => `cycle ${c.cycle}, ${p.where}: ${p.issue}`));
  throw new ResumeBuildError(`no approved resume for ${companyInfo.slice(0, 40).trim()} after ${cycles.length} cycle(s)`, listed);
}

/** Only an approved resume reaches the disk. */
async function write(spec: ResumeSpec, tex: string, cycles: CycleReport[], o: BuildOptions): Promise<BuildReport> {
  // The probe-free document is what gets saved, so compile it for the PDF.
  const { pdf, pages } = await o.compile(tex);
  if (pages !== 1) throw new ResumeBuildError(`final PDF for ${spec.company} has ${pages} pages`, []);
  const dir = join(o.outDir, spec.slug);
  const owner = fileNameOf(headingName(o.content.heading)) ?? 'Resume';
  const stem = join(dir, `${owner}_${spec.company.replace(/[^A-Za-z0-9]+/g, '')}`);
  await mkdir(dir, { recursive: true });
  await Promise.all([writeFile(`${stem}.tex`, tex), writeFile(`${stem}.pdf`, pdf)]);
  const last = cycles.at(-1)!;
  return { spec, pdfPath: `${stem}.pdf`, texPath: `${stem}.tex`, pages, fill: last.fill, cycles };
}

/** generate spec -> lint (+1 repair) -> fit -> review, redone with the reviewer's notes, up to `maxCycles` times. */
export const buildResume = (companyInfo: string, o: BuildOptions): Promise<BuildReport> =>
  runCycles(companyInfo, (rejection) => generateSpec(companyInfo, o, rejection), o);

/** A hand-written spec: lint, fit and review once. A rejection cannot be regenerated, so it fails with the problems. */
export function buildFromSpec(spec: ResumeSpec, o: BuildOptions): Promise<BuildReport> {
  const produce: Producer = async () => {
    assertLint(spec, o.content, o.rules);
    return { spec, calls: [] };
  };
  return runCycles(spec.company, produce, { ...o, maxCycles: 1 });
}
