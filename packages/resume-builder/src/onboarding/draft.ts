import { z } from 'zod';
import { callLlm, type CallUsage, type LlmDeps } from '../llm-call.js';
import type { SourceText } from './uploads.js';

/** What the LLM reads out of the sources. Everything is checked against them afterwards (verify.ts). */

/** One fact, with the label of the source it was read from. */
const Fact = z.object({ text: z.string().min(1), source: z.string().min(1) });
export type Fact = z.infer<typeof Fact>;

const Draft = z.object({
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  links: z.array(z.string()),
  summary: z.string(),
  skills: z.array(z.object({ label: z.string().min(1), items: z.array(z.string().min(1)) })),
  education: z.array(z.object({ school: z.string().min(1), period: z.string(), degree: z.string(), detail: z.string() })),
  experience: z.array(
    z.object({ organization: z.string().min(1), role: z.string().min(1), period: z.string(), location: z.string(), keywords: z.array(z.string()), features: z.array(Fact) }),
  ),
  projects: z.array(z.object({ name: z.string().min(1), tagline: z.string(), url: z.string(), keywords: z.array(z.string()), features: z.array(Fact) })),
});
export type Draft = z.infer<typeof Draft>;

const SYSTEM = `You read a person's resumes, notes and GitHub READMEs and extract what a resume needs. You write nothing the sources do not say.
- name, email, phone, links: exactly as written in the sources; "" / [] when absent. links: profile links only (LinkedIn, GitHub, website).
- summary: 2 to 3 plain sentences built only from the sources; "" when they say too little.
- skills: 3 to 6 groups (e.g. Languages, Frameworks, Tools); each item a skill, language or tool the sources name.
- education: each school, with the period and degree as written; detail is a grade or one short line from the sources, or "".
- experience: jobs, internships, roles. period like "June 2025 -- Present"; location or "".
- projects: personal or open-source projects, including the repositories given. name is the project's name; tagline is a few words on what it is, or "".
- url: the repository or project URL if the sources give one, else "".
- features (per project and job): atomic, positive, factual statements, one sentence under 200 characters, plain text, self-contained (name the tool or system). 3 to 8 per entry, most important first. Copy numbers exactly as the source writes them; never round or estimate.
- source on each feature: the label of the one source it came from, copied exactly from the "### Source:" line.
- keywords: skills and tools the entry itself uses.
- The same project or job in several sources is one entry; take facts from whichever source states them.
- Leave out anything negative (failures, limitations, "not yet"). Never invent, infer or embellish.`;

const section = (s: SourceText) => `### Source: ${s.label}\n${s.text}`;

/** One LLM call that turns the sources into a draft resume. */
export async function draftResume(sources: SourceText[], deps: LlmDeps): Promise<{ draft: Draft; usage: CallUsage }> {
  const { data, usage } = await callLlm(deps, 'onboarding', { task: 'tailor', system: SYSTEM, prompt: sources.map(section).join('\n\n'), schema: Draft });
  return { draft: data, usage };
}
