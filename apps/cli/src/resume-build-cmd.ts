import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  buildFromSpec,
  buildResume,
  defaultPaths,
  importContent,
  latexCompiler,
  loadContext,
  repoRoot,
  ResumeSpec,
  type BuildReport,
  type EntrySummary,
} from '@quarry/resume-builder';
import type { AppConfig, Env, Logger } from '@quarry/shared';
import type { DB } from '@quarry/db';
import { CmdError } from './outreach-cmds.js';
import { createLLM } from './runtime.js';

const COMPILE_TIMEOUT_MS = 180_000;
export type Deps = { env: Env; config: AppConfig; db: DB; log: Logger };

/** One line per fact of the build: cycles, the reviewer's problems, lint repairs, fit changes, tokens. */
export function describeBuild(report: BuildReport): string[] {
  const lines = [`${report.pdfPath}`, `${report.pages} page, ${(report.fill * 100).toFixed(1)}% full, ${report.cycles.length} cycle(s)`];
  for (const c of report.cycles) {
    lines.push(`cycle ${c.cycle}: ${c.approved ? 'approved' : 'rejected'}, ${c.lintRepairs} lint repair(s), ${c.pages} page, ${(c.fill * 100).toFixed(1)}% full`);
    for (const change of c.fitChanges) lines.push(`  fit: ${change}`);
    for (const p of c.problems) lines.push(`  reviewer, ${p.where}: ${p.issue} (fix: ${p.fix})`);
    for (const u of c.calls) lines.push(`  ${u.purpose} [${u.model}]: ${u.promptTokens} in, ${u.completionTokens} out`);
  }
  return lines;
}

/**
 * quarry resume-build --spec <file.json> [--out <dir>]    lint, fit and review a hand-written spec
 * quarry resume-build --company "<text>" [--out <dir>]    the LLM drafts from the feature notes; the cycle repeats until the reviewer approves
 */
export async function resumeBuildCommand(values: { spec?: string | undefined; company?: string | undefined; out?: string | undefined }, o: Deps): Promise<number> {
  if (!values.spec === !values.company) throw new CmdError('resume-build needs exactly one of --spec <file.json> or --company "<text>"');
  const paths = defaultPaths();
  const options = {
    ...(await loadContext(paths)),
    llm: createLLM(o.env, o.config, o.db, o.log),
    log: o.log,
    outDir: values.out ? resolve(values.out) : paths.outDir,
    compile: latexCompiler(o.log, AbortSignal.timeout(COMPILE_TIMEOUT_MS)),
  };
  const report = values.spec
    ? await buildFromSpec(ResumeSpec.parse(JSON.parse(readFileSync(resolve(values.spec), 'utf8'))), options)
    : await buildResume(values.company!, options);
  for (const line of describeBuild(report)) console.log(line);
  return 0;
}

export function describeImport(summary: EntrySummary[]): string[] {
  return summary.flatMap((s) => [
    `${s.section}/${s.key} [${s.status}]: ${s.features} feature(s), ${s.conflicts.length} conflict(s), ${s.tokens} tokens`,
    ...s.conflicts.map((c) => `  conflict, ${c.fact}: ${c.values.map((v) => `${v.value} (${v.source})`).join(' | ')}`),
    ...s.dropped.map((d) => `  dropped (number not in any source): ${d}`),
    ...s.flagged.map((f) => `  check (reads negatively): ${f}`),
  ]);
}

/**
 * quarry resume-content import --from <resume-pile dir> [--out <dir>] [--rules <file>] [--force]
 * Copies the pile into Quarry's own resume/ folder (default <repo>/resume). Never overwrites without --force.
 */
export async function resumeContentCommand(
  sub: string | undefined,
  values: { from?: string | undefined; out?: string | undefined; rules?: string | undefined; force?: boolean | undefined },
  o: Deps,
): Promise<number> {
  if (sub !== 'import') throw new CmdError('usage: quarry resume-content import --from <resume-pile dir> [--out <dir>] [--rules <file>] [--force]');
  if (!values.from) throw new CmdError('resume-content import needs --from <resume-pile dir>');
  const summary = await importContent({
    from: resolve(values.from),
    out: resolve(values.out ?? join(repoRoot(), 'resume')),
    rulesPath: resolve(values.rules ?? join(repoRoot(), 'profile', 'resume-rules.yaml')),
    force: !!values.force,
    llm: createLLM(o.env, o.config, o.db, o.log),
    log: o.log,
  });
  for (const line of describeImport(summary)) console.log(line);
  return 0;
}
