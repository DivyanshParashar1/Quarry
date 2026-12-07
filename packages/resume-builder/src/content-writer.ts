import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import type { z } from 'zod';
import { DEFAULT_TEMPLATE } from './content.js';
import type { Notes } from './content-schema.js';

/** Writers for the files of a `resume/` folder, shared by the importer and onboarding. */

export async function put(path: string, text: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, text.endsWith('\n') ? text : `${text}\n`);
}

/** The template and the fixed-text sections: everything of `resume/` that is not an entry. */
export interface TemplateFiles {
  preamble: string;
  heading: string;
  summary: string;
  skills: string;
  education: string;
}

export const writeTemplateFiles = (out: string, t: TemplateFiles): Promise<unknown> =>
  Promise.all([
    put(join(out, 'templates', DEFAULT_TEMPLATE, 'preamble.tex'), t.preamble),
    put(join(out, 'templates', DEFAULT_TEMPLATE, 'heading.tex'), t.heading),
    put(join(out, 'sections', 'summary', 'default.tex'), t.summary),
    put(join(out, 'sections', 'skills', 'default.tex'), t.skills),
    put(join(out, 'sections', 'education', 'default.tex'), t.education),
  ]);

export interface EntryFiles {
  key: string;
  section: 'projects' | 'experience';
  tex: string;
  /** Readable name for the review comment at the top of the notes. */
  label: string;
  notes: z.input<typeof Notes>;
}

/** `<key>.tex` and `<key>.notes.yaml` of one project or job. */
export function writeEntry(out: string, e: EntryFiles): Promise<unknown> {
  const dir = join(out, 'sections', e.section);
  const comment = `# Review me: these features are the only facts the resume builder may use for ${e.label}.\n`;
  return Promise.all([put(join(dir, `${e.key}.tex`), e.tex), put(join(dir, `${e.key}.notes.yaml`), comment + stringifyYaml(e.notes, { lineWidth: 0 }))]);
}

/** `rules.yaml`, with the comments that explain each setting. */
export const rulesYaml = (rules: { bannedProjects: string[]; summaryEnding?: string | undefined }): string =>
  [
    '# Global resume rules, enforced in code by the builder. Per-entry rules live in each <key>.notes.yaml.',
    '# Project keys that never appear on a resume.',
    stringifyYaml({ bannedProjects: rules.bannedProjects }).trimEnd(),
    '',
    '# When set, every summary ends with this sentence. Remove the line for no required ending.',
    ...(rules.summaryEnding ? [stringifyYaml({ summaryEnding: rules.summaryEnding }).trimEnd()] : []),
    '',
    '# Availability or relocation the summary may mention, e.g. "Open to relocating to Hyderabad." Empty: none.',
    'logistics: ""',
    '',
  ].join('\n');
