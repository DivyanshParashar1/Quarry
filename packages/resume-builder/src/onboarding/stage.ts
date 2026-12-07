import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { writeEntry, writeTemplateFiles } from '../content-writer.js';
import { DEFAULT_TEMPLATE } from '../content.js';
import { renderHeading } from '../heading.js';
import type { Draft } from './draft.js';
import { educationTex, experienceTex, projectTex, skillsTex, summaryTex, uniqueKeys } from './tex.js';
import { OnboardingError, type OnboardingPaths, type OnboardingResult } from './types.js';

/** Staging: a run's output sits in `<stagingRoot>/<id>/{resume/,result.json}` until `apply`. Nothing here touches `resume/`. */

const Id = z.string().uuid();
const ResultFile = z.object({
  id: Id,
  projects: z.array(z.object({ key: z.string(), name: z.string(), source: z.string() })),
  experience: z.array(z.object({ key: z.string(), title: z.string(), period: z.string() })),
  skills: z.array(z.string()),
  dropped: z.array(z.string()),
  links: z.array(z.string()),
});

export function stagingDir(paths: OnboardingPaths, id: string): string {
  if (!Id.safeParse(id).success) throw new OnboardingError(`"${id}" is not an onboarding id`);
  return join(paths.stagingRoot, id);
}

const notesOf = (key: string, e: { keywords: string[]; features: { text: string; source: string }[] }) => ({
  keywords: e.keywords,
  features: e.features.map((f, i) => ({ id: `${key}.f${i + 1}`, ...f })),
});

/** Write the verified draft as a `resume/` folder under the staging dir, plus `result.json`. */
export async function stageDraft(draft: Draft, run: Pick<OnboardingResult, 'id' | 'dropped' | 'links'>, paths: OnboardingPaths): Promise<OnboardingResult> {
  const dir = stagingDir(paths, run.id);
  const out = join(dir, 'resume');
  const projectKeys = uniqueKeys(draft.projects.map((p) => p.name));
  const jobKeys = uniqueKeys(draft.experience.map((e) => e.organization));

  await writeTemplateFiles(out, {
    preamble: await readFile(join(paths.exampleDir, 'templates', DEFAULT_TEMPLATE, 'preamble.tex'), 'utf8'),
    heading: renderHeading({ name: draft.name, email: draft.email, phone: draft.phone, links: draft.links }),
    summary: summaryTex(draft.summary),
    skills: skillsTex(draft.skills),
    education: educationTex(draft.education),
  });
  await Promise.all([
    ...draft.projects.map((p, i) => writeEntry(out, { key: projectKeys[i]!, section: 'projects', tex: projectTex(p), label: p.name, notes: notesOf(projectKeys[i]!, p) })),
    ...draft.experience.map((e, i) => writeEntry(out, { key: jobKeys[i]!, section: 'experience', tex: experienceTex(e), label: e.organization, notes: notesOf(jobKeys[i]!, e) })),
  ]);

  const result: OnboardingResult = {
    ...run,
    projects: draft.projects.map((p, i) => ({ key: projectKeys[i]!, name: p.name, source: p.features[0]!.source })),
    experience: draft.experience.map((e, i) => ({ key: jobKeys[i]!, title: `${e.role} at ${e.organization}`, period: e.period })),
    skills: draft.skills.flatMap((g) => g.items),
  };
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

/** A staged run's result; 404 when the id was never staged. */
export async function readStaged(paths: OnboardingPaths, id: string): Promise<OnboardingResult> {
  try {
    return ResultFile.parse(JSON.parse(await readFile(join(stagingDir(paths, id), 'result.json'), 'utf8')));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new OnboardingError(`no staged onboarding ${id}`, 404);
    throw err;
  }
}
