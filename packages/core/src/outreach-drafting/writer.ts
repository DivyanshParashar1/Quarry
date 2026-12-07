import { z } from 'zod';
import type { LLMClient } from '@quarry/shared';
import type { EmailDraftResearch } from '@quarry/plugin-sdk';
import { MAX_WORDS, MIN_WORDS } from './gate.js';
import type { CompanyResearch } from './research.js';

// The LLM side of drafting: the two cold-email variants, and rewrites of a draft (to fix what the
// gate found, or to apply a note from the person reviewing it). The sender's facts come only from the
// features of the entries on that company's resume; facts about the company only from its research.

export type DraftVariant = 'simple' | 'researched';

export interface Sender {
  name: string;
  /** The features of the resume's entries (`id: text` lines) plus the logistics the resume may state. */
  facts: string;
}

export interface Recipient {
  name: string;
  role: string | null;
  companyName: string;
}

export interface WrittenMail {
  subject: string;
  body: string;
  /** Researched drafts only: what the mail is built on. */
  research: EmailDraftResearch | null;
}

const mailFields = { subject: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(4000) };
const simpleSchema = z.object(mailFields);
const researchedSchema = z.object({
  ...mailFields,
  research: z.object({ whatTheyDo: z.string().trim().min(1).max(600), connectingProject: z.string().trim().min(1).max(600), theirProblem: z.string().trim().min(1).max(600) }),
});
const rewriteSchema = z.object({ subject: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(4000) });

const RULES = `Rules for the mail:
- ${MIN_WORDS}-${MAX_WORDS} words in the body (greeting and sign-off count). A subject of at most 12 words.
- Plain, direct, first person, warm and confident. No flattery ("I love what you're building" is banned), no "I hope this finds you well", no em dashes, no emojis, no demands or deadlines, no "you should".
- Start "Hi <first name>,". In the first two sentences say who the sender is and why this company.
- Say the resume is attached (it is). End with exactly ONE small, courteous ask written as a single question (a short call, being considered, or the right person to talk to), and thank them once. Use no other question mark anywhere.
- Facts about the sender come ONLY from the sender facts below; never add a project, number, employer or skill that is not there. Facts about the company come ONLY from the company research below. Never invent either.
- Sign off with the sender's name. Plain text, short paragraphs, "- " bullets only if they help.`;

const SIMPLE_SYSTEM = `You write one cold email from a job seeker to a person at a company. ${RULES}
This is the simple variant: who the sender is, one or two things they built that fit what the company does, then the ask.`;

const RESEARCHED_SYSTEM = `You write one cold email from a job seeker to a person at a company, showing real homework. ${RULES}
This is the researched variant: state what the company does, connect ONE of the sender's projects or jobs to it, and speak to ONE real problem, bug or well-known feature from the research that the sender's work addresses, then the ask.
Fill "research": whatTheyDo (as you used it), connectingProject (the sender's entry you connected), theirProblem (the research item you used, in your words).`;

const REWRITE_SYSTEM = `You edit a cold email without changing its meaning. Keep every fact, name, project, number and the single ask as they are; never add a claim. Fix only what is asked, keep the voice, and keep it within the rules below.
${RULES}`;

const facts = (s: Sender) => `# Sender facts (the only things you may say about the sender)\nName: ${s.name}\n${s.facts}`;

const companyResearch = (r: CompanyResearch) =>
  `# Company research\nWhat they do: ${r.whatTheyDo}\nKnown problems or features:\n${r.knownProblemsOrFeatures.map((p) => `- ${p}`).join('\n') || '(none found)'}`;

const person = (r: Recipient) => `# Recipient\n${r.name}${r.role ? `, ${r.role}` : ''} at ${r.companyName}`;

export async function writeMail(llm: LLMClient, variant: DraftVariant, input: { sender: Sender; recipient: Recipient; research: CompanyResearch }): Promise<WrittenMail> {
  const prompt = [person(input.recipient), facts(input.sender), companyResearch(input.research)].join('\n\n');
  if (variant === 'simple') {
    const res = await llm.generate({ task: 'outreach', system: SIMPLE_SYSTEM, prompt, schema: simpleSchema, maxTokens: 1500 });
    return { ...res.data, research: null };
  }
  const res = await llm.generate({ task: 'outreach', system: RESEARCHED_SYSTEM, prompt, schema: researchedSchema, maxTokens: 1800 });
  return res.data;
}

/** The mail with `instruction` applied (gate problems, or a note from the reviewer); the research stays. */
export async function rewriteMail(llm: LLMClient, mail: WrittenMail, instruction: string, input: { sender: Sender; recipient: Recipient; research: CompanyResearch }): Promise<WrittenMail> {
  const prompt = [person(input.recipient), facts(input.sender), companyResearch(input.research), `# Current mail\nSubject: ${mail.subject}\n\n${mail.body}`, `# What to change\n${instruction}`].join('\n\n');
  const res = await llm.generate({ task: 'outreach', system: REWRITE_SYSTEM, prompt, schema: rewriteSchema, maxTokens: 1500 });
  return { ...res.data, research: mail.research };
}
