import { dirname, join, resolve } from 'node:path';
import { findUp } from '@quarry/shared';
import { loadContent, type Content } from './content.js';
import { loadRules, type Rules } from './rules.js';

export interface BuilderPaths {
  /** Quarry's `resume/` folder: templates/, sections/, rules.yaml, builds/. */
  resumeDir: string;
  rulesPath: string;
  /** Built resumes go to `<outDir>/<slug>/`. */
  outDir: string;
}

/** The repo root: where pnpm-workspace.yaml is. */
export function repoRoot(): string {
  const marker = findUp('pnpm-workspace.yaml');
  if (!marker) throw new Error('pnpm-workspace.yaml not found; run from inside the Quarry repo');
  return dirname(marker);
}

export function defaultPaths(): BuilderPaths {
  const resumeDir = join(repoRoot(), 'resume');
  return { resumeDir, rulesPath: join(resumeDir, 'rules.yaml'), outDir: process.env.RESUME_BUILDS_DIR ? resolve(process.env.RESUME_BUILDS_DIR) : join(resumeDir, 'builds') };
}

export interface BuilderContext {
  content: Content;
  rules: Rules;
}

export async function loadContext(paths: Pick<BuilderPaths, 'resumeDir' | 'rulesPath'>): Promise<BuilderContext> {
  const [content, rules] = await Promise.all([loadContent(paths.resumeDir), loadRules(paths.rulesPath)]);
  return { content, rules };
}
