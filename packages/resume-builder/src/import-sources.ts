import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { entryHead, parseBullets, texToText } from './latex.js';

/** One entry (project or job) as printed in a resume. */
export interface ResumeEntry {
  head: string;
  bullets: string[];
  /** `resumes/<dir>/<file>.tex`, relative to the pile. */
  file: string;
}

/** The entries of a resume's body, in order. (The preamble defines the same commands; it is skipped.) */
export function entriesOf(tex: string, file: string): ResumeEntry[] {
  const body = tex.slice(tex.indexOf('\\begin{document}'));
  return body
    .split(/(?=\\resume(?:ProjectHeading|Subheading)\b)/)
    .filter((chunk) => chunk.includes('\\resumeItemListStart'))
    .map((chunk) => ({ head: entryHead(chunk), bullets: parseBullets(chunk.slice(0, chunk.indexOf('\\resumeItemListEnd'))), file }));
}

/** The `count` most recently modified `resumes/<dir>/*.tex` files, newest first. */
export async function recentResumes(pileDir: string, count: number): Promise<{ file: string; tex: string }[]> {
  const root = join(pileDir, 'resumes');
  const files: { file: string; mtime: number }[] = [];
  for (const dir of await readdir(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const f of await readdir(join(root, dir.name))) {
      if (!f.endsWith('.tex')) continue;
      const file = join('resumes', dir.name, f);
      files.push({ file, mtime: (await stat(join(pileDir, file))).mtimeMs });
    }
  }
  const newest = files.sort((a, b) => b.mtime - a.mtime).slice(0, count);
  return Promise.all(newest.map(async ({ file }) => ({ file, tex: await readFile(join(pileDir, file), 'utf8') })));
}

/** The entry's title or "company role" line as a resume prints it, lower case. */
export const headText = (head: string): string => texToText(head).toLowerCase();

/** Entries of `resumes` (newest first) whose heading satisfies `isEntry`. */
export const entriesMatching = (resumes: { file: string; tex: string }[], isEntry: (head: string) => boolean): ResumeEntry[] =>
  resumes.flatMap((r) => entriesOf(r.tex, r.file)).filter((e) => isEntry(headText(e.head)));

/** The fullest wording of an entry across resumes: most bullets, newest on a tie. */
export const fullest = (entries: ResumeEntry[]): ResumeEntry | undefined => entries.reduce<ResumeEntry | undefined>((best, e) => (!best || e.bullets.length > best.bullets.length ? e : best), undefined);

/** Distinct bullets (plain text) of the entries, each labeled with the resume it first appeared in. */
export function distinctBullets(entries: ResumeEntry[]): { label: string; text: string }[] {
  const seen = new Set<string>();
  return entries.flatMap((e) =>
    e.bullets.flatMap((b) => {
      const text = texToText(b);
      const norm = text.toLowerCase().replace(/\W+/g, ' ').trim();
      if (seen.has(norm)) return [];
      seen.add(norm);
      return [{ label: e.file, text }];
    }),
  );
}
