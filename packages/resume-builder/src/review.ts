import { z } from 'zod';
import type { Content } from './content.js';
import { visibleEntries } from './selection.js';
import { callLlm, type CallUsage, type LlmDeps } from './llm-call.js';
import type { ResumeSpec } from './spec.js';
import { texToText } from './latex.js';

export const ReviewProblem = z.object({
  /** Which part of the page: "summary", "Quarry bullet 2", "skills"... */
  where: z.string().min(1),
  issue: z.string().min(1),
  fix: z.string().min(1),
});
export type ReviewProblem = z.infer<typeof ReviewProblem>;

export const Review = z.object({ approved: z.boolean(), problems: z.array(ReviewProblem) });
export type Review = z.infer<typeof Review>;

const SYSTEM = `You are the last reader of a one-page resume before it is sent to a hiring team. You get the page text, the company it is for, and the facts (features) every claim must come from. Approve only if ALL hold:
1. Nothing negative: no bug, drawback, failure, limitation, loss, weakness, rejected hypothesis, "X still beats it", or any wording that reads badly about the candidate or the work.
2. Every claim in the summary, skills, experience and project bullets is backed by the listed features (or keywords, for skills). Flag a claim that goes beyond them, drops a qualifier a feature states, exaggerates, or uses a number that is not in them. The name and contact heading, the dates and titles, and the whole Education section are fixed text from the candidate's own template: do not check them against the features, only that they are present.
3. It reads like a normal good resume: clear plain English, no keyword soup, no repeated points, correct grammar, bullets that say what was built and what it achieved.
4. Nothing is missing: name and contact heading, summary, skills, experience, projects and education are all present and make sense.
The code already guarantees one full page. List every problem with where it is, what is wrong and a concrete fix. approved is false if there is any problem.`;

/** Plain text of an assembled document: what a reader sees, one section after another. */
export function pageText(tex: string): string {
  let text = tex.slice(tex.indexOf('\\begin{document}') + '\\begin{document}'.length, tex.indexOf('\\end{document}'));
  const group = '\\{([^{}]*)\\}';
  const rules: [RegExp, string][] = [
    [/\\section\{([^{}]*)\}/g, '\n\n$1\n'],
    [/\\resumeItem\{([^{}]*)\}(?!\{)/g, '\n- $1'],
    [/\\href\{[^{}]*\}\{([^{}]*)\}/g, '$1'],
    [/\\ghbutton\{[^{}]*\}/g, 'GitHub'],
    [new RegExp(`\\\\resume(?:Subheading|ProjectHeading)\\s*${group}\\s*${group}(?:\\s*${group}\\s*${group})?`, 'g'), '\n$1 | $2 | $3 | $4\n'],
    [/\\(?:textbf|textit|texttt|underline|emph)\{([^{}]*)\}/g, '$1'],
    [/\\(?:small|scshape|Huge|item|par)\b/g, ''],
    [/\\\\/g, '\n'],
  ];
  // Inner groups first, so repeat until nothing changes.
  for (let before = ''; before !== text; ) {
    before = text;
    for (const [re, to] of rules) text = text.replace(re, to);
  }
  return texToText(text)
    .replace(/\\ /g, ' ')
    .replace(/\\(?:vspace|begin|end)\{[^{}]*\}(?:\[[^\]]*\])?/g, '')
    .replace(/\\[a-zA-Z]+\*?/g, '')
    .replace(/[{}]/g, '')
    .replace(/ \| (?=\n| \|)|(?<=\| ) \|/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

export interface ReviewInput {
  companyInfo: string;
  /** From `pageText` of the final document. */
  text: string;
  pages: number;
  fill: number;
}

/** The facts of every entry on the page, as the reviewer sees them. */
export function featureDigest(spec: ResumeSpec, content: Content, rulesLogistics: string): string {
  const entries = visibleEntries(spec, content).map(
    ({ entry }) => `## ${entry.label}\n${entry.features.map((f) => `${f.id}: ${f.text}`).join('\n')}${entry.keywords.length ? `\nKeywords: ${entry.keywords.join(', ')}` : ''}`,
  );
  return [...entries, rulesLogistics && `## Logistics the summary may state\n${rulesLogistics}`].filter(Boolean).join('\n');
}

/** One LLM call: is this page fit to send? */
export async function reviewResume(input: ReviewInput, features: string, deps: LlmDeps): Promise<{ review: Review; usage: CallUsage }> {
  const prompt = [
    `Company:\n${input.companyInfo.trim()}`,
    `Page: ${input.pages} page, ${(input.fill * 100).toFixed(0)}% full.`,
    `Features and keywords (the only facts the page may state):\n${features}`,
    `Resume text:\n${input.text}`,
  ].join('\n\n');
  const { data, usage } = await callLlm(deps, 'review', { task: 'tailor', system: SYSTEM, prompt, schema: Review });
  return { review: data, usage };
}
