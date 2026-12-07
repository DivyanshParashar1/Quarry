import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { loadContent, type Content } from './content.js';
import type { Entry } from './content-schema.js';
import { DEFAULT_VARIANT, SECTION_NAMES, experienceBody, projectsBody, renderDocument, renderEntry, variant, type SectionName } from './document.js';
import { ResumeBuildError } from './errors.js';
import { readFill, withProbe, type CompileFn } from './fit.js';

// A resume with no LLM: which template, which sections in which order, which entries and which of their
// default bullets. Everything comes from the .tex files, verbatim. A live preview sends one of these per change.

const Pick = z.object({
  key: z.string().min(1),
  /** 1-based positions among the entry's default bullets; all of them when left off. */
  bullets: z.array(z.number().int().min(1)).optional(),
});

export const Selection = z.object({
  template: z.string().regex(/^[a-z0-9_-]+$/).default('jake'),
  /** Sections shown, in page order. */
  sections: z.array(z.enum(SECTION_NAMES)).min(1),
  /** File names under sections/summary, skills, education (without .tex). */
  summary: z.string().default(DEFAULT_VARIANT.summary),
  skills: z.string().default(DEFAULT_VARIANT.skills),
  education: z.string().default(DEFAULT_VARIANT.education),
  experience: z.array(Pick).default([]),
  projects: z.array(Pick).default([]),
});
export type Selection = z.infer<typeof Selection>;
type EntryPick = z.infer<typeof Pick>;

function pickErrors(kind: string, picks: EntryPick[], entries: Map<string, Entry>): string[] {
  return picks.flatMap((p) => {
    const entry = entries.get(p.key);
    if (!entry) return [`unknown ${kind} "${p.key}"; have: ${[...entries.keys()].join(', ')}`];
    const bad = (p.bullets ?? []).filter((n) => n > entry.bullets.length);
    return bad.length ? [`${p.key} has ${entry.bullets.length} bullets, not ${bad.join(', ')}`] : [];
  });
}

/** Everything wrong with `sel`, all at once. */
export function selectionErrors(sel: Selection, content: Content): string[] {
  const listed = (section: SectionName, picks: EntryPick[]) =>
    sel.sections.includes(section) && picks.length === 0 ? [`${section} is listed but nothing is selected for it`] : [];
  const variantErrors = (['summary', 'skills', 'education'] as const).flatMap((s) =>
    sel.sections.includes(s) && !content.variants[s].has(sel[s]) ? [`no ${s} variant "${sel[s]}"; have: ${[...content.variants[s].keys()].join(', ')}`] : [],
  );
  return [
    ...(sel.template === content.template ? [] : [`template ${sel.template} is not the loaded template ${content.template}`]),
    ...(new Set(sel.sections).size === sel.sections.length ? [] : ['a section is listed twice']),
    ...variantErrors,
    ...pickErrors('experience entry', sel.experience, content.experience),
    ...pickErrors('project', sel.projects, content.projects),
    ...listed('experience', sel.experience),
    ...listed('projects', sel.projects),
  ];
}

function renderPicks(picks: EntryPick[], entries: Map<string, Entry>): string[] {
  return picks.map((p) => {
    const entry = entries.get(p.key)!;
    return renderEntry(entry.head, p.bullets ? p.bullets.map((n) => entry.bullets[n - 1]!) : entry.bullets);
  });
}

/** The .tex for a selection, assembled from the content files. Throws with every problem when it is invalid. */
export function renderSelection(sel: Selection, content: Content): string {
  const errors = selectionErrors(sel, content);
  if (errors.length) throw new ResumeBuildError('invalid resume selection', errors);
  const has = (s: SectionName) => sel.sections.includes(s);
  const fixed = (s: 'summary' | 'skills' | 'education') => (has(s) ? variant(content, s, sel[s]) : '');
  return renderDocument(content, sel.sections, {
    summary: fixed('summary'),
    skills: fixed('skills'),
    education: fixed('education'),
    experience: experienceBody(renderPicks(sel.experience, content.experience)),
    projects: projectsBody(renderPicks(sel.projects, content.projects)),
  });
}

export interface Preview {
  pdf: Uint8Array;
  pages: number;
  /** How full the last page is (0..1), read from the same compile. */
  fill: number;
  texPath: string;
  pdfPath: string;
}

/** Compile a selection (with the fill probe, which adds no layout). Always the same two files (`<resumeDir>/builds/_preview/`), overwritten, so previews never pile up. */
export async function previewSelection(sel: Selection, o: { resumeDir: string; compile: CompileFn }): Promise<Preview> {
  const tex = renderSelection(sel, await loadContent(o.resumeDir, sel.template));
  const { pdf, pages } = await o.compile(withProbe(tex));
  const dir = join(o.resumeDir, 'builds', '_preview');
  await mkdir(dir, { recursive: true });
  const [texPath, pdfPath] = [join(dir, 'preview.tex'), join(dir, 'preview.pdf')];
  await Promise.all([writeFile(texPath, tex), writeFile(pdfPath, pdf)]);
  return { pdf, pages, fill: readFill(pdf), texPath, pdfPath };
}
