import type { Content, Variants } from './content.js';

/** The page: sections in the order given, between the template's preamble/heading and `\end{document}`. */
export const SECTION_NAMES = ['summary', 'skills', 'experience', 'projects', 'education'] as const;
export type SectionName = (typeof SECTION_NAMES)[number];
export const DEFAULT_ORDER: readonly SectionName[] = SECTION_NAMES;

const TITLES: Record<SectionName, string> = {
  summary: 'Summary',
  skills: 'Technical Skills',
  experience: 'Experience',
  projects: 'Projects',
  education: 'Education',
};

/** Variant of each fixed-text section used when none is named. */
export const DEFAULT_VARIANT: Record<keyof Variants, string> = { summary: 'default', skills: 'default', education: 'default' };

const PROJECT_GAP = '          \\vspace{-13pt}';

/** An entry: its heading, the `\resumeItem`s (inner LaTeX), the list end. */
export function renderEntry(head: string, bullets: string[]): string {
  return [head, ...bullets.map((tex) => `        \\resumeItem{${tex}}`), '      \\resumeItemListEnd'].join('\n');
}

export const experienceBody = (entries: string[]): string => ['  \\resumeSubHeadingListStart', ...entries, '  \\resumeSubHeadingListEnd'].join('\n');

export const projectsBody = (entries: string[]): string =>
  ['    \\vspace{-5pt}', '    \\resumeSubHeadingListStart', entries.join(`\n${PROJECT_GAP}\n`), '    \\resumeSubHeadingListEnd'].join('\n');

/** A named variant of a fixed-text section; throws when it does not exist. */
export function variant(content: Content, section: keyof Variants, name: string): string {
  const text = content.variants[section].get(name);
  if (text === undefined) throw new Error(`no ${section} variant "${name}"; have: ${[...content.variants[section].keys()].join(', ')}`);
  return text.trim();
}

/** Template preamble and heading, then each named section with its body. */
export function renderDocument(content: Content, order: readonly SectionName[], bodies: Record<SectionName, string>): string {
  const sections = order.map((name) => `\\section{${TITLES[name]}}\n${bodies[name]}`);
  return [content.preamble.trimEnd(), '\\begin{document}', content.heading.trim(), '', sections.join('\n\n'), '', '\\end{document}', ''].join('\n');
}
