import type { ApplySelection, OnboardingResult } from '@/api/onboarding';

/** Found entries start ticked; the user unticks the ones to leave out. */
export type Skipped = ReadonlySet<string>;

export const projectId = (key: string) => `project:${key}`;
export const experienceId = (key: string) => `experience:${key}`;

export const toggle = (skipped: Skipped, id: string): Skipped =>
  new Set(skipped.has(id) ? [...skipped].filter((s) => s !== id) : [...skipped, id]);

/** The keys to apply: everything found except what was unticked. */
export const selectionOf = (result: OnboardingResult, skipped: Skipped): ApplySelection => ({
  projects: result.projects.filter((p) => !skipped.has(projectId(p.key))).map((p) => p.key),
  experience: result.experience.filter((e) => !skipped.has(experienceId(e.key))).map((e) => e.key),
});
