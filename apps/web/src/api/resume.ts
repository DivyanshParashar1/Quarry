import { getJson, send, sendForBlob } from './http';

// Resume studio: the content catalog (what can go on a resume), the no-LLM live render, and "tailor for a company".

export const SECTION_NAMES = ['summary', 'skills', 'experience', 'projects', 'education'] as const;
export type SectionName = (typeof SECTION_NAMES)[number];
export type VariantSection = 'summary' | 'skills' | 'education';

export interface CatalogEntry {
  /** File stem of the entry's .tex; what a selection refers to. */
  key: string;
  label: string;
  /** `banned` entries never appear on a resume. */
  status: 'usable' | 'banned';
  /** May be left off; the fit loop adds it when the page has room. */
  optional: boolean;
  /** The entry's default bullets as plain text, in order. */
  bullets: string[];
}

export interface ResumeCatalog {
  templates: string[];
  variants: Record<VariantSection, string[]>;
  experience: CatalogEntry[];
  projects: CatalogEntry[];
}

export interface EntryPick {
  key: string;
  /** 1-based positions among the entry's default bullets; all of them when left off. */
  bullets?: number[];
}

/** Body of POST /api/resume/render. */
export interface Selection {
  template: string;
  sections: SectionName[];
  summary: string;
  skills: string;
  education: string;
  experience: EntryPick[];
  projects: EntryPick[];
}

export interface RenderResult {
  blob: Blob;
  pages: number | null;
  /** 0-100 when the server reports how full the last page is (it sends 0-1 in `x-resume-fill`). */
  fillPercent: number | null;
}

/** What the model decided for one company (POST /api/resume-builder/spec); only the picks matter to the studio. */
export interface TailorSpec {
  company: string;
  experience: Array<{ entry: string }>;
  projects: Array<{ project: string }>;
}

export const getCatalog = (): Promise<ResumeCatalog> =>
  getJson<ResumeCatalog>('/api/resume/content');

const numberHeader = (h: Headers, name: string): number | null => {
  const raw = h.get(name);
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) ? n : null;
};

export async function renderResume(
  selection: Selection,
  signal: AbortSignal,
): Promise<RenderResult> {
  const { blob, headers } = await sendForBlob('/api/resume/render', selection, signal);
  const fill = numberHeader(headers, 'x-resume-fill');
  return {
    blob,
    pages: numberHeader(headers, 'x-resume-pages'),
    fillPercent: fill === null ? null : fill * 100,
  };
}

export const tailorFor = (company: string): Promise<TailorSpec> =>
  send<TailorSpec>('/api/resume-builder/spec', 'POST', { company });
