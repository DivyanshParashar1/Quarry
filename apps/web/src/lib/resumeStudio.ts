import {
  SECTION_NAMES,
  type CatalogEntry,
  type EntryPick,
  type ResumeCatalog,
  type SectionName,
  type Selection,
  type TailorSpec,
  type VariantSection,
} from '../api/resume';

// Pure state of the resume studio: what is ticked, and the render request that follows from it.

export type EntrySection = 'experience' | 'projects';

export interface StudioState {
  template: string;
  sections: Record<SectionName, boolean>;
  variants: Record<VariantSection, string>;
  /** Selected entry keys, in the order they were ticked (page order). */
  experience: string[];
  projects: string[];
  /** Entry key -> the 1-based bullet positions kept; absent means all of them. */
  bullets: Record<string, number[]>;
}

export const SECTION_LABELS: Record<SectionName, string> = {
  summary: 'Summary',
  skills: 'Skills',
  experience: 'Experience',
  projects: 'Projects',
  education: 'Education',
};

const usable = (entries: CatalogEntry[]): CatalogEntry[] =>
  entries.filter((e) => e.status === 'usable');
const pickVariant = (names: string[]): string =>
  names.includes('default') ? 'default' : (names[0] ?? 'default');

/** The starting point: every section on, the required experience, and the first three projects. */
export function initialState(catalog: ResumeCatalog): StudioState {
  return {
    template: catalog.templates[0] ?? 'jake',
    sections: Object.fromEntries(SECTION_NAMES.map((s) => [s, true])) as Record<
      SectionName,
      boolean
    >,
    variants: {
      summary: pickVariant(catalog.variants.summary),
      skills: pickVariant(catalog.variants.skills),
      education: pickVariant(catalog.variants.education),
    },
    experience: usable(catalog.experience)
      .filter((e) => !e.optional)
      .map((e) => e.key),
    projects: usable(catalog.projects)
      .filter((e) => !e.optional)
      .slice(0, 3)
      .map((e) => e.key),
    bullets: {},
  };
}

export const toggleSection = (s: StudioState, section: SectionName): StudioState => ({
  ...s,
  sections: { ...s.sections, [section]: !s.sections[section] },
});

export function toggleEntry(s: StudioState, section: EntrySection, key: string): StudioState {
  const current = s[section];
  const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
  return { ...s, [section]: next };
}

/** Tick or untick one default bullet of an entry. Keeps at least one bullet. */
export function toggleBullet(
  s: StudioState,
  key: string,
  position: number,
  total: number,
): StudioState {
  const all = Array.from({ length: total }, (_, i) => i + 1);
  const kept = s.bullets[key] ?? all;
  const next = kept.includes(position)
    ? kept.filter((n) => n !== position)
    : [...kept, position].sort((a, b) => a - b);
  if (next.length === 0) return s;
  const bullets = { ...s.bullets };
  if (next.length === total) delete bullets[key];
  else bullets[key] = next;
  return { ...s, bullets };
}

export const keptBullets = (s: StudioState, key: string, total: number): number[] =>
  s.bullets[key] ?? Array.from({ length: total }, (_, i) => i + 1);

function picks(s: StudioState, keys: string[]): EntryPick[] {
  return keys.map((key) => {
    const kept = s.bullets[key];
    return kept ? { key, bullets: kept } : { key };
  });
}

/**
 * The render request, or null when there is nothing to render. A section that needs entries but has
 * none ticked is left out rather than sent (the server rejects it).
 */
export function toSelection(s: StudioState): Selection | null {
  const sections = SECTION_NAMES.filter((name) => {
    if (!s.sections[name]) return false;
    if (name === 'experience') return s.experience.length > 0;
    if (name === 'projects') return s.projects.length > 0;
    return true;
  });
  if (sections.length === 0) return null;
  return {
    template: s.template,
    sections,
    summary: s.variants.summary,
    skills: s.variants.skills,
    education: s.variants.education,
    experience: picks(s, s.experience),
    projects: picks(s, s.projects),
  };
}

/** Adopt the entries the model chose for a company; unknown or banned keys are ignored. */
export function applyTailor(s: StudioState, spec: TailorSpec, catalog: ResumeCatalog): StudioState {
  const allowed = (entries: CatalogEntry[]) => new Set(usable(entries).map((e) => e.key));
  const experience = allowed(catalog.experience);
  const projects = allowed(catalog.projects);
  return {
    ...s,
    experience: spec.experience.map((e) => e.entry).filter((k) => experience.has(k)),
    projects: spec.projects.map((p) => p.project).filter((k) => projects.has(k)),
    bullets: {},
  };
}

/** The project count the builder always holds to (3 or 4). */
export const projectCountOk = (s: StudioState): boolean =>
  s.projects.length === 3 || s.projects.length === 4;
