import type { Entry } from './content-schema.js';
import type { BuilderContext } from './context.js';
import { assertLint, isBanned, lintSpec } from './lint.js';
import { callLlm, type CallUsage, type LlmDeps } from './llm-call.js';
import type { ReviewProblem } from './review.js';
import { summaryEnding } from './rules.js';
import { ResumeSpec } from './spec.js';

const SYSTEM = `You write the content of one tailored one-page resume as a JSON spec. Code assembles it, checks it and fits the page, so you only write and choose. You may state only the FEATURES listed in the digest: nothing beyond them, ever. Write only positive, factual wording: never mention a bug, drawback, failure, limitation, loss or anything that reads badly.
- projects: 3 or 4 projects that fit the company, most relevant first. "project" is the key (e.g. "ripple"), never the title. Use 4 only when a fourth is genuinely relevant.
- experience: every entry marked required, in page order. An optional entry may be left out, or listed with "bullets": [] and its text in "reserve" if it is only filler.
- For each entry: "bullets" (projects 2-4, experience 1-3) in priority order, the lowest priority last (code drops from the end if the page overflows), and "reserve" (1-2 more bullets, best first; code adds them if the page is short).
- A bullet is plain text of at most 220 characters (two lines). Use the job description's own words where they are true. Start with a strong verb, say what was built and its result. Wrap the key numbers or terms in **double asterisks** (e.g. "cut latency from **16.3 s to 0.33 s**"). No LaTeX; write <=, ~ and x in ASCII.
- Every bullet lists in "features" the ids of at least one feature of ITS OWN entry that it states. Every number in a bullet must appear in those features, and keep any qualifier a feature states (e.g. "on synthetic data", "on an embedded database"). Write every symbol in plain ASCII (use x for times, -> for arrows).
- summary: 2-3 lines (130-400 characters) of concrete claims taken from the features of the selected entries, aimed at the company. Do not name the company. You may use the logistics line if one is given. Follow the ending rule if one is given.
- skills: 4-6 lines {label, items}, labels grouped around the job description's vocabulary, items comma-separated, each line at most 125 characters including its label; every item must appear in the selected entries' features or keywords.
- company: its display name. slug: lower-case letters, digits, hyphens.`;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 3)}...` : text);

function entryDigest(entry: Entry, kind: string): string {
  return [
    `## ${kind} key: ${entry.key} (${entry.label})${entry.optional ? ' [optional]' : ''}`,
    entry.keywords.length > 0 && `Keywords: ${clip(entry.keywords.join(', '), 400)}`,
    entry.bannedPhrases.length > 0 && `Never write: ${entry.bannedPhrases.join(', ')}`,
    ...entry.features.map((f) => `${f.id}: ${f.text}`),
  ]
    .filter(Boolean)
    .join('\n');
}

/** What the model may choose from: the experience entries and the usable projects, with their features. */
export function buildDigest({ content, rules }: BuilderContext): string {
  const ending = summaryEnding(rules);
  return [
    ending ? `Summary must end with: ${ending}` : 'The summary has no required ending.',
    rules.logistics && `Logistics the summary may state: ${rules.logistics}`,
    '# Experience',
    ...[...content.experience.values()].filter((e) => !isBanned(e, rules)).map((e) => entryDigest(e, 'experience')),
    '# Projects',
    ...[...content.projects.values()].filter((p) => !isBanned(p, rules)).map((p) => entryDigest(p, 'project')),
  ]
    .filter(Boolean)
    .join('\n');
}

/** The reviewer turned the last attempt down. */
export interface Rejection {
  pageText: string;
  problems: ReviewProblem[];
}

const rejectionNotes = (r: Rejection): string =>
  `A reviewer rejected the previous resume. Its text:\n${r.pageText}\n\nProblems to fix (keep everything else that was fine):\n${r.problems.map((p) => `- ${p.where}: ${p.issue} Fix: ${p.fix}`).join('\n')}`;

export interface Generated {
  spec: ResumeSpec;
  calls: CallUsage[];
}

export interface GenerateDeps extends BuilderContext, LlmDeps {}

/** One LLM call for the spec; if lint finds problems, one repair call; otherwise throws with every error. */
export async function generateSpec(companyInfo: string, deps: GenerateDeps, rejection?: Rejection): Promise<Generated> {
  const prompt = [`Company:\n${companyInfo.trim()}`, buildDigest(deps), rejection && rejectionNotes(rejection)].filter(Boolean).join('\n\n');
  const ask = (purpose: string, text: string) => callLlm(deps, purpose, { task: 'tailor', system: SYSTEM, prompt: text, schema: ResumeSpec });

  const first = await ask('spec', prompt);
  const errors = lintSpec(first.data, deps.content, deps.rules);
  if (!errors.length) return { spec: first.data, calls: [first.usage] };

  const fixed = await ask(
    'repair',
    `${prompt}\n\nYour previous spec:\n${JSON.stringify(first.data)}\n\nIt failed these checks:\n${errors.map((e) => `- ${e}`).join('\n')}\nReturn the full corrected spec.`,
  );
  assertLint(fixed.data, deps.content, deps.rules);
  return { spec: fixed.data, calls: [first.usage, fixed.usage] };
}
