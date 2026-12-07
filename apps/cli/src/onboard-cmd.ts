import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import {
  applyOnboarding,
  defaultOnboardingPaths,
  startOnboarding,
  type ApplyReport,
  type OnboardingResult,
} from '@quarry/resume-builder';
import { CmdError } from './outreach-cmds.js';
import type { Deps } from './resume-build-cmd.js';
import { createLLM } from './runtime.js';

const ONBOARD_USAGE = `quarry onboard [--resume <file>]... [--github <url>]... [--about <text>] [--apply]
quarry onboard apply <id> [--projects a,b] [--experience a,b]`;

export interface OnboardValues {
  resume?: string[] | undefined;
  github?: string[] | undefined;
  about?: string | undefined;
  apply?: boolean | undefined;
  projects?: string | undefined;
  experience?: string | undefined;
}

const csv = (value: string | undefined): string[] | undefined => value?.split(',').map((k) => k.trim()).filter(Boolean);

export function describeOnboarding(r: OnboardingResult): string[] {
  return [
    `onboarding ${r.id}`,
    `projects (${r.projects.length}): ${r.projects.map((p) => `${p.key} [${p.name}, from ${p.source}]`).join('; ') || 'none'}`,
    `experience (${r.experience.length}): ${r.experience.map((e) => `${e.key} [${e.title}, ${e.period}]`).join('; ') || 'none'}`,
    `skills: ${r.skills.join(', ') || 'none'}`,
    ...(r.links.length ? [`links kept as given: ${r.links.join(', ')}`] : []),
    ...r.dropped.map((d) => `  left out (not in your sources): ${d}`),
  ];
}

export function describeApply(r: ApplyReport): string[] {
  return [
    r.backup ? `backed up the previous resume/ to ${r.backup}` : 'no previous resume/ to back up',
    `wrote projects: ${r.projects.join(', ') || 'none'}; experience: ${r.experience.join(', ') || 'none'}`,
  ];
}

/**
 * quarry onboard [--resume <file>]... [--github <url>]... [--about <text>] [--apply]   read the material, stage what it backs
 * quarry onboard apply <id> [--projects a,b] [--experience a,b]                        write a staged run into resume/ (backing it up first)
 */
export async function onboardCommand(sub: string | undefined, id: string | undefined, values: OnboardValues, o: Deps): Promise<number> {
  const paths = defaultOnboardingPaths();
  if (sub === 'apply') {
    if (!id) throw new CmdError(`usage: ${ONBOARD_USAGE}`);
    for (const line of describeApply(await applyOnboarding(id, { projects: csv(values.projects), experience: csv(values.experience) }, paths))) console.log(line);
    return 0;
  }
  if (sub) throw new CmdError(`unknown command: onboard ${sub}\nusage: ${ONBOARD_USAGE}`);

  const files = await Promise.all((values.resume ?? []).map(async (file) => ({ name: basename(file), data: await readFile(resolve(file)) })));
  const result = await startOnboarding(
    { about: values.about ?? '', links: values.github ?? [], files },
    { paths, llm: createLLM(o.env, o.config, o.db, o.log), log: o.log },
  );
  for (const line of describeOnboarding(result)) console.log(line);
  if (values.apply) {
    for (const line of describeApply(await applyOnboarding(result.id, {}, paths))) console.log(line);
  } else {
    console.log(`Nothing was written to resume/. Apply it with: quarry onboard apply ${result.id} [--projects a,b] [--experience a,b]`);
  }
  return 0;
}
