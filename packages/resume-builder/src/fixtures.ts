import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import type { Content } from './content.js';
import type { Entry } from './content-schema.js';
import type { Rules } from './rules.js';
import type { Bullet, ResumeSpec } from './spec.js';

/** Tiny in-memory content for tests. */
const PROJECT_HEAD = (key: string) => `\\resumeProjectHeading\n  {\\textbf{${key} - demo}}{\\ghbutton{https://example.com/${key}}}\n  \\resumeItemListStart`;
const JOB_HEAD = (key: string) => `\\resumeSubheading\n  {${key} Inc}{2025 -- Now}\n  {Engineer}{}\n  \\resumeItemListStart`;

export function entry(key: string, section: 'projects' | 'experience', bullets: string[], features: string[], extra: Partial<Entry> = {}): Entry {
  return {
    status: 'usable',
    optional: false,
    keywords: [],
    honesty: '',
    bannedPhrases: [],
    conflicts: [],
    ...extra,
    key,
    head: section === 'projects' ? PROJECT_HEAD(key) : JOB_HEAD(key),
    bullets,
    label: key,
    features: features.map((text, i) => ({ id: `${key}.f${i + 1}`, text, source: 'test' })),
  };
}

const byKey = (entries: Entry[]) => new Map(entries.map((e) => [e.key, e]));

export const fixtureContent = (): Content => ({
  template: 'jake',
  preamble: '\\documentclass{article}\n\\usepackage{hyperref}',
  heading: '\\begin{center}{\\Huge \\scshape Ada Lovelace}\\end{center}',
  variants: {
    summary: new Map([['default', '{\\small Default summary.\\par}']]),
    skills: new Map([['default', '\\begin{itemize}\\item Default skills\\end{itemize}']]),
    education: new Map([['default', 'EDU']]),
  },
  projects: byKey([
    entry('alpha', 'projects', ['Built a \\texttt{Fastify} API with 20 tests', 'Cut latency 16.3s to 0.33s', 'Third alpha', 'Fourth alpha'], [
      'Built a Fastify API with 20 tests',
      'Cut latency from 16.3 s to 0.33 s',
      'Served 42 users from one Postgres database',
      'Wrote a cursor pagination layer',
    ], { bannedPhrases: ['production', 'CI'] }),
    entry('beta', 'projects', ['Beta one {nested {braces}} here', 'Beta two'], ['Built beta', 'Ran beta']),
    entry('gamma', 'projects', ['Gamma one', 'Gamma two'], ['Built gamma', 'Ran gamma'], { status: 'banned' }),
    entry('delta', 'projects', ['Delta one', 'Delta two'], ['Built delta', 'Ran delta', 'Tested delta']),
    entry('epsilon', 'projects', ['Epsilon one', 'Epsilon two'], ['Built epsilon', 'Ran epsilon', 'Tested epsilon']),
  ]),
  experience: byKey([
    entry('screenify', 'experience', ['Screen one', 'Screen two'], ['Shipped a platform reaching 40,000+ screens', 'Cut response time from 15 s to 2 s', 'Deployed services to Cloud Run']),
    entry('orangecat', 'experience', ['Orange one'], ['Built 10 REST APIs', 'Parsed generated SQL with Tree-sitter']),
    entry('coordinator', 'experience', ['Coordinate drives'], ['Coordinated campus placement drives'], { optional: true }),
  ]),
});

export const fixtureRules: Rules = {
  bannedProjects: ['beta'],
  summaryEnding: 'Final-year B.Tech. CS (May 2027).',
  logistics: 'Open to relocating to Pune.',
};

export const goodSummary = `${'Engineer who builds careful backends and measures them with 20 tests. '.repeat(2)}Final-year B.Tech. CS (May 2027).`;

/** Bullet `n` (1-based) of an entry: its feature's text, citing it. */
export function bulletOf(content: Content, key: string, n: number): Bullet {
  const feature = (content.projects.get(key) ?? content.experience.get(key))?.features[n - 1];
  if (!feature) throw new Error(`fixture has no ${key} feature ${n}`);
  return { text: feature.text, features: [feature.id] };
}

const group = (c: Content, key: string, bullets: number[], reserve: number[]) => ({
  bullets: bullets.map((n) => bulletOf(c, key, n)),
  reserve: reserve.map((n) => bulletOf(c, key, n)),
});

export const goodSpec = (): ResumeSpec => {
  const c = fixtureContent();
  return {
    company: 'Acme Corp',
    slug: 'acme',
    summary: goodSummary,
    skills: ['Languages', 'Focus', 'Data', 'Tools'].map((label) => ({ label, items: 'Fastify' })),
    experience: [
      { entry: 'screenify', ...group(c, 'screenify', [1], [2]) },
      { entry: 'orangecat', ...group(c, 'orangecat', [1], []) },
      { entry: 'coordinator', ...group(c, 'coordinator', [], [1]) },
    ],
    projects: ['alpha', 'delta', 'epsilon'].map((project) => ({ project, ...group(c, project, [1, 2], [3]) })),
  };
};

/** A resume folder on disk in the shape of `resume/`: one project, one job, one variant each. */
export async function writeResumeDir(dir: string): Promise<void> {
  const put = async (path: string, text: string) => {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), text);
  };
  const notes = (features: string[]) => stringifyYaml({ features: features.map((text, i) => ({ id: `PLACEHOLDER.f${i + 1}`, text, source: 'test' })) });
  await put('templates/jake/preamble.tex', '\\documentclass{article}\n\\newcommand{\\resumeItem}[1]{\\item #1}');
  await put('templates/jake/heading.tex', '{\\Huge \\scshape Ada Lovelace}');
  await put('sections/summary/default.tex', 'A summary.');
  await put('sections/skills/default.tex', 'Skills: TeX.');
  await put('sections/education/default.tex', 'Education text.');
  await put('sections/projects/alpha.tex', '\\resumeProjectHeading\n {\\textbf{Alpha - demo}}{}\n \\resumeItemListStart\n \\resumeItem{First}\n \\resumeItem{Second \\textbf{bold}}\n \\resumeItemListEnd');
  await put('sections/projects/alpha.notes.yaml', notes(['Alpha does a thing with 5 parts']).replaceAll('PLACEHOLDER', 'alpha'));
  await put('sections/experience/acme.tex', '\\resumeSubheading\n {Acme}{2025}\n {Engineer}{}\n \\resumeItemListStart\n \\resumeItem{Worked}\n \\resumeItemListEnd');
  await put('sections/experience/acme.notes.yaml', notes(['Worked at Acme']).replaceAll('PLACEHOLDER', 'acme'));
}
