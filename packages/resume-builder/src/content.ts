import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { featureIdErrors, Notes, type Entry } from './content-schema.js';
import { entryHead, groupArgs, parseBullets, texToText } from './latex.js';

export const DEFAULT_TEMPLATE = 'jake';

/** Fixed-text sections that have named variants (`sections/<section>/<name>.tex`). */
export interface Variants {
  summary: Map<string, string>;
  skills: Map<string, string>;
  education: Map<string, string>;
}

/** Quarry's own resume content: `resume/templates/<name>/` and `resume/sections/`. The builder reads nothing else. */
export interface Content {
  template: string;
  /** Everything before `\begin{document}`. */
  preamble: string;
  /** The name and contact block right after it. */
  heading: string;
  variants: Variants;
  projects: Map<string, Entry>;
  experience: Map<string, Entry>;
}

const read = (...path: string[]) => readFile(join(...path), 'utf8');

async function files(dir: string, ext: string): Promise<string[]> {
  return (await readdir(dir)).filter((f) => f.endsWith(ext)).sort();
}

async function variantsIn(dir: string): Promise<Map<string, string>> {
  return new Map(await Promise.all((await files(dir, '.tex')).map(async (f) => [basename(f, '.tex'), await read(dir, f)] as const)));
}

/** Project title, or "company (role)" for a `\resumeSubheading`. */
function headLabel(head: string): string {
  const title = /\\textbf\{([^}]+)\}/.exec(head)?.[1];
  if (title) return texToText(title);
  const [company = '', , role = ''] = groupArgs(head.slice(head.indexOf('\\resumeSubheading') + '\\resumeSubheading'.length), 3);
  return `${texToText(company)} (${texToText(role)})`;
}

async function loadEntries(dir: string): Promise<Map<string, Entry>> {
  const entries = new Map<string, Entry>();
  for (const file of await files(dir, '.tex')) {
    const key = basename(file, '.tex');
    const notesPath = join(dir, `${key}.notes.yaml`);
    const parsed = Notes.safeParse(parseYaml(await read(notesPath)));
    if (!parsed.success) throw new Error(`${notesPath}:\n${parsed.error.issues.map((i) => `  - ${i.path.join('.') || '<root>'}: ${i.message}`).join('\n')}`);
    const idErrors = featureIdErrors(key, parsed.data.features);
    if (idErrors.length) throw new Error(`${notesPath}:\n${idErrors.map((e) => `  - ${e}`).join('\n')}`);
    const tex = await read(dir, file);
    const head = entryHead(tex);
    entries.set(key, { ...parsed.data, key, head, bullets: parseBullets(tex), label: headLabel(head) });
  }
  return entries;
}

/** Read `<resumeDir>/templates/<template>/` and `<resumeDir>/sections/`. */
export async function loadContent(resumeDir: string, template = DEFAULT_TEMPLATE): Promise<Content> {
  if (!existsSync(join(resumeDir, 'templates'))) {
    throw new Error(`${resumeDir} not found or empty: copy resume.example/ to resume/ and edit it, or run \`quarry resume-content import --from <resume-pile dir>\``);
  }
  const sections = join(resumeDir, 'sections');
  const [preamble, heading, summary, skills, education, projects, experience] = await Promise.all([
    read(resumeDir, 'templates', template, 'preamble.tex'),
    read(resumeDir, 'templates', template, 'heading.tex'),
    variantsIn(join(sections, 'summary')),
    variantsIn(join(sections, 'skills')),
    variantsIn(join(sections, 'education')),
    loadEntries(join(sections, 'projects')),
    loadEntries(join(sections, 'experience')),
  ]);
  return { template, preamble, heading, variants: { summary, skills, education }, projects, experience };
}
