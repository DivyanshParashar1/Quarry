import { z } from 'zod';

/** Quarry's own copy of the resume content (`profile/content/`). The builder reads nothing else. */

/** One fact an entry's bullets may state. Never contains anything negative; never invented. */
export const Feature = z.object({
  /** `<entry key>.f<n>`; bullets cite features by id. */
  id: z.string().regex(/^[a-z0-9_]+\.f\d+$/, 'feature id looks like "quarry.f3"'),
  text: z.string().min(1),
  /** Where the fact came from (kit section, source file, or resume), for the user's review. */
  source: z.string().min(1),
});
export type Feature = z.infer<typeof Feature>;

/** Sources disagree on a fact (e.g. a test count). The fact is kept out of `features` until the user decides. */
export const Conflict = z.object({
  fact: z.string().min(1),
  values: z.array(z.object({ value: z.string().min(1), source: z.string().min(1) })).min(2),
});
export type Conflict = z.infer<typeof Conflict>;

/** `<key>.notes.yaml`, next to the entry's .tex: what the LLM may draft bullets from. */
export const Notes = z.object({
  /** `banned` entries never appear on a resume. */
  status: z.enum(['usable', 'banned']).default('usable'),
  /** May be left off a resume; the fit loop adds it when the page has room. */
  optional: z.boolean().default(false),
  /** Skills and tools the entry backs (for the skills lint). */
  keywords: z.array(z.string()).default([]),
  features: z.array(Feature),
  /** What the entry must not claim, as the user wrote it. Shown to the LLM. */
  honesty: z.string().default(''),
  /** Whole words/phrases LLM-written text about the entry must not use. */
  bannedPhrases: z.array(z.string()).default([]),
  conflicts: z.array(Conflict).default([]),
});
export type Notes = z.infer<typeof Notes>;

/** A project or job: its notes plus the default rendering from its .tex. */
export interface Entry extends Notes {
  /** File stem of the .tex and notes files. */
  key: string;
  /** Heading LaTeX up to `\resumeItemListStart`, verbatim. */
  head: string;
  /** Inner LaTeX of the default `\resumeItem`s, verbatim. */
  bullets: string[];
  /** Readable name for prompts: the project title or "company (role)". */
  label: string;
}

/** Feature ids belong to the entry and are unique. */
export const featureIdErrors = (key: string, features: Feature[]): string[] => [
  ...features.filter((f) => !f.id.startsWith(`${key}.f`)).map((f) => `feature ${f.id} must start with "${key}.f"`),
  ...features.filter((f, i) => features.findIndex((g) => g.id === f.id) !== i).map((f) => `feature id ${f.id} is repeated`),
];
