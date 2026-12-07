import type { Content } from './content.js';
import type { Entry } from './content-schema.js';
import { ResumeBuildError } from './errors.js';
import { hasUnbalancedBold, stripBold, unsupportedChars } from './latex.js';
import { summaryEnding, type Rules } from './rules.js';
import { visibleEntries } from './selection.js';
import { entryRefs, type Bullet, type EntryRef, type ResumeSpec } from './spec.js';

export const MIN_PROJECT_BULLETS = 2;
export const MIN_EXPERIENCE_BULLETS = 1;
export const MAX_RESERVE = 2;
/** The LLM decides between 3 and 4 projects; 2 never fill the page. */
export const PROJECT_COUNT = { min: 3, max: 4 };
export const SKILL_LINES = { min: 4, max: 6 };
/** One printed line of the skills block: longer lines wrap and waste a line. */
export const MAX_SKILL_LINE_CHARS = 125;
/** Two lines of the bullet font. */
export const MAX_BULLET_CHARS = 220;
/** About 2-3 lines of the summary's font. */
const SUMMARY_CHARS = { min: 130, max: 400 };

const numbersIn = (text: string): string[] => (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ''));

/** LaTeX lengths like `\vspace{-13pt}` are layout, not evidence for a claim. */
const LATEX_LENGTH = /-?\d+(?:\.\d+)?(?:pt|in|em|ex|cm|mm)\b/g;

/** Numbers in `text` that `evidence` never mentions. */
export function inventedNumbers(text: string, evidence: string): string[] {
  const known = new Set(numbersIn(evidence.replace(LATEX_LENGTH, '')));
  return [...new Set(numbersIn(text))].filter((n) => !known.has(n));
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The banned phrases `text` contains (whole words, any case). */
function bannedIn(text: string, phrases: string[]): string[] {
  return phrases.filter((p) => new RegExp(`(?<![\\w])${escapeRegExp(p)}(?![\\w])`, 'i').test(text));
}

/** LLM text with a character pdfLaTeX cannot print. */
function charErrors(label: string, text: string): string[] {
  const bad = unsupportedChars(text);
  return bad.length ? [`${label} uses unsupported character(s) ${bad.join(' ')}; write them in plain ASCII`] : [];
}

/** Text problems every LLM-written string shares. */
const textErrors = (label: string, text: string): string[] => [
  ...charErrors(label, text),
  ...(hasUnbalancedBold(text) ? [`${label} has an unclosed ** (bold) marker`] : []),
];

const snippet = (text: string) => stripBold(text).slice(0, 40);

function lintBullet(key: string, bullet: Bullet, entry: Entry): string[] {
  const label = `${key} "${snippet(bullet.text)}..."`;
  const text = stripBold(bullet.text);
  const own = new Map(entry.features.map((f) => [f.id, f]));
  const errors = bullet.features.filter((id) => !own.has(id)).map((id) => `${label}: feature ${id} is not a feature of ${key}`);
  if (bullet.features.length === 0) errors.push(`${label}: cites no feature`);
  if (text.length > MAX_BULLET_CHARS) errors.push(`${label}: ${text.length} characters, the most is ${MAX_BULLET_CHARS} (2 lines)`);
  for (const phrase of bannedIn(text, entry.bannedPhrases)) errors.push(`${label}: uses banned phrase "${phrase}"`);
  const evidence = bullet.features.flatMap((id) => own.get(id)?.text ?? []).join('\n');
  for (const n of inventedNumbers(text, evidence)) errors.push(`${label}: number ${n} is not in the features it cites`);
  return [...errors, ...textErrors(label, bullet.text)];
}

/** Banned by the entry's status or by the rules file. */
export const isBanned = (entry: Entry, rules: Rules): boolean => entry.status === 'banned' || rules.bannedProjects.includes(entry.key);

function lintEntry(ref: EntryRef, content: Content, rules: Rules): string[] {
  const { key } = ref;
  const known = ref.section === 'projects' ? content.projects : content.experience;
  const entry = known.get(key);
  if (!entry) return [`unknown ${ref.section === 'projects' ? 'project' : 'experience entry'} "${key}"; use a key: ${[...known.keys()].join(', ')}`];

  const min = ref.section === 'projects' ? MIN_PROJECT_BULLETS : entry.optional ? 0 : MIN_EXPERIENCE_BULLETS;
  const errors: string[] = [];
  if (ref.bullets.length < min) errors.push(`${key}: needs at least ${min} bullet(s), has ${ref.bullets.length}`);
  if (ref.reserve.length > MAX_RESERVE) errors.push(`${key}: has ${ref.reserve.length} reserve bullets, the most is ${MAX_RESERVE}`);
  if (isBanned(entry, rules)) errors.push(`${key}: banned, never use it`);
  return [...errors, ...[...ref.bullets, ...ref.reserve].flatMap((b) => lintBullet(key, b, entry))];
}

function lintSummary(summary: string, entries: Entry[], rules: Rules): string[] {
  const ending = summaryEnding(rules);
  const text = stripBold(summary);
  const errors = textErrors('summary', summary);
  if (ending && !text.trim().endsWith(ending)) errors.push(`summary must end with "${ending}"`);
  if (text.length < SUMMARY_CHARS.min || text.length > SUMMARY_CHARS.max) {
    errors.push(`summary is ${text.length} characters; 2-3 lines is ${SUMMARY_CHARS.min}-${SUMMARY_CHARS.max}`);
  }
  const facts = entries.flatMap((e) => e.features.map((f) => f.text)).join('\n');
  // A phrase banned for one entry is fine when a selected feature uses it (e.g. "deployed" at Screenify).
  const phrases = entries.flatMap((e) => e.bannedPhrases).filter((p) => bannedIn(facts, [p]).length === 0);
  for (const phrase of bannedIn(text, phrases)) errors.push(`summary uses banned phrase "${phrase}"`);
  const claims = ending ? text.replace(ending, '') : text;
  for (const n of inventedNumbers(claims, `${facts}\n${rules.logistics}`)) errors.push(`summary has number ${n}, which is not in any selected feature`);
  return errors;
}

function lintSkills(skills: ResumeSpec['skills'], entries: Entry[]): string[] {
  const errors =
    skills.length >= SKILL_LINES.min && skills.length <= SKILL_LINES.max
      ? []
      : [`skills must have ${SKILL_LINES.min}-${SKILL_LINES.max} lines, has ${skills.length}`];
  for (const s of skills) {
    errors.push(...charErrors(`skills line "${s.label}"`, `${s.label} ${s.items}`));
    const length = `${s.label}: ${s.items}`.length;
    if (length > MAX_SKILL_LINE_CHARS) errors.push(`skills line "${s.label}" is ${length} characters, the most is ${MAX_SKILL_LINE_CHARS} (one printed line)`);
  }
  const backing = entries.flatMap((e) => [...e.features.map((f) => f.text), ...e.keywords]).join('\n').toLowerCase();
  const items = skills.flatMap((s) => s.items.replace(/[()]/g, ',').split(',')).map((i) => i.trim());
  for (const item of new Set(items)) {
    if (item && !backing.includes(item.toLowerCase())) errors.push(`skill "${item}" is not in the selected entries' features or keywords`);
  }
  return errors;
}

/** Every hard requirement, all errors at once. */
export function lintSpec(spec: ResumeSpec, content: Content, rules: Rules): string[] {
  const entries = visibleEntries(spec, content).map((v) => v.entry);
  const refs = entryRefs(spec);
  const repeated = refs.filter((r, i) => refs.findIndex((q) => q.section === r.section && q.key === r.key) !== i);
  const missing = [...content.experience.values()].filter((e) => !e.optional && !spec.experience.some((x) => x.entry === e.key));
  return [
    ...(spec.projects.length >= PROJECT_COUNT.min && spec.projects.length <= PROJECT_COUNT.max
      ? []
      : [`needs ${PROJECT_COUNT.min}-${PROJECT_COUNT.max} projects, has ${spec.projects.length}`]),
    ...repeated.map((r) => `${r.key} is listed twice`),
    ...missing.map((e) => `experience entry ${e.key} is required`),
    ...refs.flatMap((r) => lintEntry(r, content, rules)),
    ...lintSummary(spec.summary, entries, rules),
    ...lintSkills(spec.skills, entries),
  ];
}

/** Throws one ResumeBuildError listing every lint error. */
export function assertLint(spec: ResumeSpec, content: Content, rules: Rules): void {
  const errors = lintSpec(spec, content, rules);
  if (errors.length) throw new ResumeBuildError(`spec for ${spec.company} failed lint`, errors);
}
