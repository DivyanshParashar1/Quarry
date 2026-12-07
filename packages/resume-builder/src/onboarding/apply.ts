import { existsSync } from 'node:fs';
import { cp, mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { put, rulesYaml } from '../content-writer.js';
import { loadContext } from '../context.js';
import { loadContent } from '../content.js';
import { readStaged, stagingDir } from './stage.js';
import { OnboardingError, type OnboardingPaths } from './types.js';

/** Which staged entries to apply (keys); a list left off means all of that kind, `[]` none. */
export interface ApplySelection {
  projects?: string[] | undefined;
  experience?: string[] | undefined;
}

export interface ApplyReport {
  /** Where the previous `resume/` was copied; null when there was none. */
  backup: string | null;
  projects: string[];
  experience: string[];
}

function chosen(kind: string, staged: string[], wanted: string[] | undefined): string[] {
  const unknown = (wanted ?? []).filter((k) => !staged.includes(k));
  if (unknown.length) throw new OnboardingError(`unknown ${kind} ${unknown.join(', ')}; this onboarding found: ${staged.join(', ') || 'none'}`);
  return wanted ?? staged;
}

/** A copy of the live `resume/` (without its generated `builds/`) in `<backupsRoot>/resume-<timestamp>/`. */
async function backUp(paths: OnboardingPaths): Promise<string | null> {
  if (!existsSync(paths.resumeDir)) return null;
  const backup = join(paths.backupsRoot, `resume-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await mkdir(paths.backupsRoot, { recursive: true });
  await cp(paths.resumeDir, backup, { recursive: true, filter: (src) => basename(src) !== 'builds' });
  return backup;
}

/**
 * Put a staged run into `resume/`: the existing folder is backed up first, then the staged template and
 * fixed sections are written, plus the selected entries (same key: replaced; other entries stay).
 * `rules.yaml` is kept when there is one; a new `resume/` starts with empty rules.
 */
export async function applyOnboarding(id: string, selection: ApplySelection, paths: OnboardingPaths): Promise<ApplyReport> {
  const staged = await readStaged(paths, id);
  const projects = chosen('project', staged.projects.map((p) => p.key), selection.projects);
  const experience = chosen('experience entry', staged.experience.map((e) => e.key), selection.experience);

  const backup = await backUp(paths);
  const from = join(stagingDir(paths, id), 'resume');
  const entryFiles = (section: string, keys: string[]) => keys.flatMap((k) => [`${k}.tex`, `${k}.notes.yaml`].map((f) => join('sections', section, f)));
  const files = [
    'templates',
    ...['summary', 'skills', 'education'].map((s) => join('sections', s)),
    ...entryFiles('projects', projects),
    ...entryFiles('experience', experience),
  ];
  await Promise.all(['projects', 'experience'].map((s) => mkdir(join(paths.resumeDir, 'sections', s), { recursive: true })));
  for (const file of files) await cp(join(from, file), join(paths.resumeDir, file), { recursive: true });
  const rules = join(paths.resumeDir, 'rules.yaml');
  if (!existsSync(rules)) await put(rules, rulesYaml({ bannedProjects: [] }));

  await loadContent(paths.resumeDir);
  return { backup, projects, experience };
}

/** True when `resume/` loads (templates, sections and rules), i.e. the builder can use it. */
export const isResumeReady = (paths: Pick<OnboardingPaths, 'resumeDir'>): Promise<boolean> =>
  loadContext({ resumeDir: paths.resumeDir, rulesPath: join(paths.resumeDir, 'rules.yaml') }).then(
    () => true,
    () => false,
  );
