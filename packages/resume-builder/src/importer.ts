import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { put, rulesYaml, writeEntry, writeTemplateFiles } from './content-writer.js';
import type { Conflict } from './content-schema.js';
import { renderEntry } from './document.js';
import { draftFeatures, type Source } from './import-features.js';
import { parseKit, projectName, type KitSection } from './import-kit.js';
import { distinctBullets, entriesMatching, fullest, recentResumes, type ResumeEntry } from './import-sources.js';
import { entryHead, parseBullets, texToText } from './latex.js';
import type { LlmDeps } from './llm-call.js';

const RECENT_RESUMES = 15;
const TEMPLATE_RESUME = join('resumes', 'dodge', 'Divyansh_Parashar_Dodge.tex');
const KIT = 'Divyansh_Project_Kit.md';

/** Hand-written rules the importer folds into the new content (the old profile/resume-rules.yaml). */
const LegacyRules = z.object({
  bannedProjects: z.array(z.string()),
  bannedPhrases: z.record(z.array(z.string())),
  summaryEnding: z.string().optional(),
});
type LegacyRules = z.infer<typeof LegacyRules>;

/** The job entries: where their source lives and how a resume prints their heading. */
const EXPERIENCE = [
  { key: 'screenify', file: join('experience', 'screenify.tex'), marker: 'Screenify', optional: false },
  { key: 'orangecat', file: join('experience', 'orangecat.tex'), marker: 'Orangecat', optional: false },
  { key: 'coordinator', file: join('extracurriculars', 'tnp_coordinator.tex'), marker: 'Training and Placement', optional: true },
] as const;

export interface ImportOptions extends LlmDeps {
  /** The resume-pile folder to read. */
  from: string;
  /** Quarry's `resume/` folder to write. */
  out: string;
  /** The old rules file (banned projects and phrases). */
  rulesPath: string;
  force: boolean;
  concurrency?: number;
}

export interface EntrySummary {
  key: string;
  section: 'projects' | 'experience';
  status: 'usable' | 'banned';
  features: number;
  conflicts: Conflict[];
  dropped: string[];
  flagged: string[];
  tokens: number;
}

/** What one entry needs written: its default .tex and the notes the LLM reads. */
interface Plan {
  key: string;
  section: 'projects' | 'experience';
  tex: string;
  status: 'usable' | 'banned';
  optional: boolean;
  keywords: string[];
  honesty: string;
  bannedPhrases: string[];
  label: string;
  /** Source text for the features call; none for banned entries. */
  sources: Source[];
}

const between = (text: string, from: string, to: string): string => {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start + from.length);
  if (start === -1 || end === -1) throw new Error(`template resume lacks ${from} ... ${to}`);
  return text.slice(start + from.length, end).trim();
};

/** The template resume cut into the files of `resume/`. */
export function splitTemplate(tex: string): { preamble: string; heading: string; summary: string; skills: string; education: string } {
  const doc = tex.indexOf('\\begin{document}');
  return {
    preamble: tex.slice(0, doc).trimEnd(),
    heading: between(tex, '\\begin{document}', '\\section{Summary}'),
    summary: between(tex, '\\section{Summary}', '\\section{Technical Skills}'),
    skills: between(tex, '\\section{Technical Skills}', '\\section{Experience}'),
    education: between(tex, '\\section{Education}', '\\end{document}'),
  };
}

const bulletLines = (title: string, texts: { label: string; text: string }[]): Source => ({
  label: title,
  text: texts.map((b) => `- (${b.label}) ${b.text}`).join('\n'),
});

/** The entry as a .tex: `head`, with the fullest recent wording where a resume has one, else the source's own bullets. */
function defaultTex(head: string, source: ResumeEntry | undefined, own: string[]): string {
  return renderEntry(head, source?.bullets ?? own);
}

function projectPlan(file: string, tex: string, kit: KitSection | undefined, recent: ResumeEntry[], legacy: LegacyRules): Plan {
  const key = basename(file, '.tex').toLowerCase();
  const banned = /do not use/i.test(kit?.status ?? '') || legacy.bannedProjects.includes(key);
  const label = texToText(/\\textbf\{([^}]+)\}/.exec(tex)![1]!);
  const sources: Source[] = [
    ...(kit ? [{ label: 'kit', text: kit.facts }] : []),
    ...(kit?.honesty ? [{ label: 'kit honesty notes', text: kit.honesty }] : []),
    bulletLines(`projects/${file}`, parseBullets(tex).map((b) => ({ label: 'source file', text: texToText(b) }))),
    bulletLines('recent resumes', distinctBullets(recent)),
  ];
  return {
    key,
    section: 'projects',
    tex: defaultTex(entryHead(tex), fullest(recent), parseBullets(tex)),
    status: banned ? 'banned' : 'usable',
    optional: false,
    keywords: kit?.keywords ?? [],
    honesty: kit?.honesty ?? '',
    bannedPhrases: legacy.bannedPhrases[key] ?? [],
    label,
    sources: banned ? [] : sources,
  };
}

/** A job's heading is the template resume's (the user's approved one), else the source file's; its bullets are the fullest recent wording. */
function experiencePlan(e: (typeof EXPERIENCE)[number], tex: string, recent: ResumeEntry[], approved: ResumeEntry | undefined, legacy: LegacyRules): Plan {
  const head = approved?.head ?? entryHead(tex);
  const best = fullest(recent);
  return {
    key: e.key,
    section: 'experience',
    tex: defaultTex(head, best, parseBullets(tex)),
    status: 'usable',
    optional: e.optional,
    keywords: [],
    honesty: '',
    bannedPhrases: legacy.bannedPhrases[e.key] ?? [],
    label: e.marker,
    sources: [bulletLines(e.file, parseBullets(tex).map((b) => ({ label: 'source file', text: texToText(b) }))), bulletLines('recent resumes', distinctBullets(recent))],
  };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Refuses to write over an existing, non-empty `resume/` folder without `force`. */
async function assertWritable(out: string, force: boolean): Promise<void> {
  if (!force && existsSync(out) && (await readdir(out)).length > 0) throw new Error(`${out} already exists; pass --force to overwrite it`);
}

/** Import resume-pile into Quarry's own `resume/` folder: templates, section .tex files, and per-entry feature notes. */
export async function importContent(o: ImportOptions): Promise<EntrySummary[]> {
  await assertWritable(o.out, o.force);
  const read = (...p: string[]) => readFile(join(o.from, ...p), 'utf8');
  const legacy = LegacyRules.parse(parseYaml(await readFile(o.rulesPath, 'utf8')));
  const [kit, recent, templateTex] = await Promise.all([read(KIT).then(parseKit), recentResumes(o.from, RECENT_RESUMES), read(TEMPLATE_RESUME)]);
  // The template resume is the last resort for an entry no recent resume prints (the coordinator).
  const resumes = recent.some((r) => r.file === TEMPLATE_RESUME) ? recent : [...recent, { file: TEMPLATE_RESUME, tex: templateTex }];

  const projectFiles = (await readdir(join(o.from, 'projects'))).filter((f) => f.endsWith('.tex')).sort();
  const projects = await Promise.all(
    projectFiles.map(async (file) => {
      const tex = await read('projects', file);
      const name = projectName(tex);
      return projectPlan(file, tex, kit.get(name), entriesMatching(resumes, (head) => head.includes(name)), legacy);
    }),
  );
  const jobs = await Promise.all(
    EXPERIENCE.map(async (e) => {
      const isEntry = (head: string) => head.includes(e.marker.toLowerCase());
      const approved = entriesMatching([{ file: TEMPLATE_RESUME, tex: templateTex }], isEntry)[0];
      return experiencePlan(e, await read(e.file), entriesMatching(resumes, isEntry), approved, legacy);
    }),
  );

  const plans = [...projects, ...jobs];
  const drafted = await mapLimit(plans, o.concurrency ?? 4, async (p) => (p.sources.length ? draftFeatures(p.key, p.label, p.sources, o) : undefined));

  await Promise.all([writeTemplateFiles(o.out, splitTemplate(templateTex)), put(join(o.out, 'rules.yaml'), rulesYaml(legacy))]);

  return Promise.all(
    plans.map(async (p, i) => {
      const d = drafted[i];
      const notes = {
        status: p.status,
        optional: p.optional,
        keywords: p.keywords,
        honesty: p.honesty,
        bannedPhrases: p.bannedPhrases,
        conflicts: d?.conflicts ?? [],
        features: d?.features ?? [],
      };
      await writeEntry(o.out, { key: p.key, section: p.section, tex: p.tex, label: p.label, notes });
      return {
        key: p.key,
        section: p.section,
        status: p.status,
        features: notes.features.length,
        conflicts: notes.conflicts,
        dropped: d?.dropped ?? [],
        flagged: d?.flagged ?? [],
        tokens: d ? d.usage.promptTokens + d.usage.completionTokens : 0,
      };
    }),
  );
}
