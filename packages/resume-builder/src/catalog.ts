import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { loadContent, type Content } from './content.js';
import type { Entry } from './content-schema.js';
import { NoResumeError } from './errors.js';
import { texToText } from './latex.js';

/** One project or job as the Resume studio lists it. */
export interface CatalogEntry {
  key: string;
  label: string;
  status: Entry['status'];
  optional: boolean;
  /** The entry's default bullets as plain text, in order. */
  bullets: string[];
}

/** What can go on a resume: the template names, the variants of each fixed section, and the entries. */
export interface ResumeCatalog {
  templates: string[];
  variants: { summary: string[]; skills: string[]; education: string[] };
  experience: CatalogEntry[];
  projects: CatalogEntry[];
}

const catalogEntries = (entries: Map<string, Entry>): CatalogEntry[] =>
  [...entries.values()].map((e) => ({ key: e.key, label: e.label, status: e.status, optional: e.optional, bullets: e.bullets.map(texToText) }));

export const catalogOf = (content: Content, templates: string[]): ResumeCatalog => ({
  templates,
  variants: {
    summary: [...content.variants.summary.keys()],
    skills: [...content.variants.skills.keys()],
    education: [...content.variants.education.keys()],
  },
  experience: catalogEntries(content.experience),
  projects: catalogEntries(content.projects),
});

/** The catalog of `<resumeDir>`; throws NoResumeError when the folder has no content yet. */
export async function loadCatalog(resumeDir: string): Promise<ResumeCatalog> {
  const templatesDir = join(resumeDir, 'templates');
  if (!existsSync(templatesDir)) throw new NoResumeError(resumeDir);
  const templates = (await readdir(templatesDir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  return catalogOf(await loadContent(resumeDir), templates);
}
