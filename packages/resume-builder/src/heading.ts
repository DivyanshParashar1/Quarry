import { escapeLatex, printable, texToText } from './latex.js';

/** Who the resume is for, as the jake template's heading prints it. */
export interface HeadingFields {
  name: string;
  email?: string | undefined;
  phone?: string | undefined;
  /** Profile URLs (LinkedIn, GitHub, site), printed as underlined links without the scheme. */
  links?: string[] | undefined;
}

const NAME = /\\Huge\s*(?:\\scshape\s*)?([^\\}]+)/;

/** The name the heading prints (`{\Huge \scshape Alex Rivera}`), or undefined when it has none. */
export function headingName(heading: string): string | undefined {
  const name = NAME.exec(heading)?.[1];
  return name ? texToText(name).trim() : undefined;
}

/** `<First>_<Last>` of a person's name; undefined unless it has at least two words. */
export function fileNameOf(name: string | undefined): string | undefined {
  const words = (name ?? '').split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
  return words.length >= 2 ? `${words[0]}_${words.at(-1)}` : undefined;
}

const tex = (text: string) => escapeLatex(printable(text));
const bare = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

/** A jake `heading.tex` (the same macros as resume.example) for the given fields. */
export function renderHeading(f: HeadingFields): string {
  const contact = [
    ...(f.phone ? [tex(f.phone)] : []),
    ...(f.email ? [`\\href{mailto:${f.email}}{\\underline{${tex(f.email)}}}`] : []),
    ...(f.links ?? []).map((url) => `\\href{${url}}{\\underline{${tex(bare(url))}}}`),
  ];
  return [
    '\\begin{center}',
    `    {\\Huge \\scshape ${tex(f.name)}} \\\\ \\vspace{1pt}`,
    `    \\small ${contact.join(' $|$\n    ')}`,
    '    \\vspace{-8pt}',
    '\\end{center}',
  ].join('\n');
}
