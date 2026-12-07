import { renderEntry } from '../document.js';
import { escapeLatex, printable } from '../latex.js';
import type { Draft } from './draft.js';

/** The jake-format .tex of each part of a verified draft (the macros of resume.example). */

/** Features printed as default bullets; the notes keep them all for the builder. */
const DEFAULT_BULLETS = 3;

/** An empty fixed section: it must exist for the template to assemble, but says nothing. */
export const EMPTY_SECTION = '{\\small \\par}';

const tex = (text: string) => escapeLatex(printable(text));
const bullets = (e: { features: { text: string }[] }) => e.features.slice(0, DEFAULT_BULLETS).map((f) => tex(f.text));

/** A file-name stem and feature-id prefix: lower case letters, digits and underscores. */
export const slug = (text: string): string => printable(text).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'entry';

/** One key per name, in order; a repeated name gets `_2`, `_3`, ... */
export function uniqueKeys(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const base = slug(name);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}_${n}`;
  });
}

export const projectTex = (p: Draft['projects'][number]): string => {
  const title = p.tagline ? `${p.name} - ${p.tagline}` : p.name;
  const link = p.url ? `\\ghbutton{${p.url}}` : '';
  return renderEntry(`\\resumeProjectHeading\n          {\\textbf{${tex(title)}}}{${link}}\n          \\resumeItemListStart`, bullets(p));
};

export const experienceTex = (e: Draft['experience'][number]): string =>
  renderEntry(`\\resumeSubheading\n      {${tex(e.organization)}}{${tex(e.period)}}\n      {${tex(e.role)}}{${tex(e.location)}}\n      \\resumeItemListStart`, bullets(e));

export const educationTex = (list: Draft['education']): string =>
  list.length === 0
    ? EMPTY_SECTION
    : [
        '\\resumeSubHeadingListStart',
        ...list.map((e) => `    \\resumeSubheading\n      {${tex(e.school)}}{${tex(e.period)}}\n      {${tex(e.degree)}}{${tex(e.detail)}}`),
        '  \\resumeSubHeadingListEnd',
      ].join('\n');

export const skillsTex = (groups: Draft['skills']): string =>
  groups.length === 0
    ? EMPTY_SECTION
    : [
        '\\begin{itemize}[leftmargin=0.15in, label={}]',
        '    \\small{\\item{',
        groups.map((g) => `     \\textbf{${tex(g.label)}}{: ${tex(g.items.join(', '))}}`).join(' \\\\\n'),
        '    }}',
        ' \\end{itemize}',
      ].join('\n');

export const summaryTex = (summary: string): string => (summary ? `{\\small ${tex(summary)}\\par}` : EMPTY_SECTION);
