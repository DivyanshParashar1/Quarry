import { z } from 'zod';

/** One resume bullet: plain text (`**bold**` allowed) and the facts it states. */
export const Bullet = z.object({
  /** At most ~220 characters (2 lines), written for this company; every number comes from the cited features. */
  text: z.string().min(1),
  /** Ids of features of the bullet's own entry (e.g. "quarry.f3"). */
  features: z.array(z.string()),
});
export type Bullet = z.infer<typeof Bullet>;

const Group = {
  /** Priority order: the last one is dropped first when the page overflows. */
  bullets: z.array(Bullet),
  /** 1-2 more bullets the fit loop may add, best first, if the page has room. */
  reserve: z.array(Bullet),
};

/**
 * The only thing the LLM decides. Counts and honesty are checked by lint.ts,
 * so a spec that is wrong still parses and every problem is reported at once.
 */
export const ResumeSpec = z.object({
  company: z.string().min(1),
  /** Output folder name: lower-case letters, digits, `-`, `_`. */
  slug: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/),
  /** 2-3 lines of concrete claims taken from the selected features. */
  summary: z.string().min(1),
  /** 4-6 lines: label + comma-separated items. */
  skills: z.array(z.object({ label: z.string().min(1), items: z.string().min(1) })),
  /** In page order. An optional entry with no `bullets` stays off the page until the fit loop adds it. */
  experience: z.array(z.object({ entry: z.string().min(1), ...Group })),
  /** In page order. */
  projects: z.array(z.object({ project: z.string().min(1), ...Group })),
});
export type ResumeSpec = z.infer<typeof ResumeSpec>;

export type Section = 'experience' | 'projects';

/** One entry of the spec, wherever it sits. */
export interface EntryRef {
  section: Section;
  index: number;
  key: string;
  bullets: Bullet[];
  reserve: Bullet[];
}

/** Every entry in page order: experience, then projects. */
export function entryRefs(spec: ResumeSpec): EntryRef[] {
  return [
    ...spec.experience.map((e, index) => ({ section: 'experience' as const, index, key: e.entry, bullets: e.bullets, reserve: e.reserve })),
    ...spec.projects.map((p, index) => ({ section: 'projects' as const, index, key: p.project, bullets: p.bullets, reserve: p.reserve })),
  ];
}

/** `spec` with the bullets and reserve of the entry at `ref` replaced. */
export function withGroup(spec: ResumeSpec, ref: Pick<EntryRef, 'section' | 'index'>, group: Pick<EntryRef, 'bullets' | 'reserve'>): ResumeSpec {
  const patch = <T extends object>(list: T[]): T[] => list.map((g, i) => (i === ref.index ? { ...g, ...group } : g));
  return ref.section === 'projects' ? { ...spec, projects: patch(spec.projects) } : { ...spec, experience: patch(spec.experience) };
}
