// Response shapes the kept "More" pages (Companies, Contacts, Health, Profile) read.
// The new pages use the typed modules in `@/api/*`; the transport is shared.
import { getJson, send, sendForm } from '@/api/http';

export { getJson, send };

/** Multipart upload of one file (contact imports). */
export const upload = <T>(path: string, file: File, field = 'file'): Promise<T> => {
  const form = new FormData();
  form.append(field, file);
  return sendForm<T>(path, form);
};

/** Phase 17: a LinkedIn message (to a connection) or connection note the user sends by hand. */
export interface LinkedInManualDraft {
  channel: 'linkedin_manual';
  kind: 'message' | 'note';
  purpose?: 'ask' | 'after_accept' | 'followup';
  profileUrl: string;
  toName: string;
  text: string;
  jobTitle: string | null;
  jobUrl: string | null;
  resumeVariantId: string | null;
  resumeBulletId: string | null;
  confidence: number | null;
}
export type ReviewStatus =
  'pending' | 'approved' | 'rejected' | 'executed' | 'failed' | 'cancelled';
export const FACT_KINDS = ['project', 'experience', 'education', 'skill', 'achievement'] as const;
export type FactKind = (typeof FACT_KINDS)[number];
export interface ProfileFact {
  id: string;
  kind: FactKind;
  content: string;
  metrics: Record<string, string | number | boolean>;
  tags: string[];
  details?: string;
}
export interface Preferences {
  roles: string[];
  seniority: string[];
  locations: string[];
  remote_policy: ('remote' | 'hybrid' | 'onsite')[];
  stack: string[];
  salary_floor: { amount: number; currency: string; period: 'year' | 'month' } | null;
  experience_years: number | null;
  graduation_year: number | null;
  exclusions: { companies: string[]; title_keywords: string[]; description_keywords: string[] };
  notes: string | null;
}
export interface FullProfile {
  facts: ProfileFact[];
  preferences: Preferences;
}
export interface FactDraft {
  id: string;
  kind: FactKind;
  content: string;
  metrics: Record<string, string | number | boolean>;
  tags: string[];
}
export interface DiscoveredCompany {
  id: string;
  name: string;
  domain: string | null;
  tags: string[];
  discoveredVia: string | null;
  discoveredAt: string | null;
  sources: { atsType: string; boardToken: string | null; status: string }[];
}
export interface DiscoveredPage {
  days: number;
  companies: DiscoveredCompany[];
  lastDay: number;
  alertThreshold: number;
  alert: boolean;
  running: string | null;
}
// ---------------------------------------------------------------------------
// Phase 17: contact import + manual LinkedIn
// ---------------------------------------------------------------------------
export type ImportColumnType =
  | 'full_name'
  | 'first_name'
  | 'last_name'
  | 'email'
  | 'linkedin_url'
  | 'company'
  | 'title'
  | 'phone'
  | 'location'
  | 'connected_on'
  | 'notes'
  | 'ignore';
export interface ImportColumn {
  index: number;
  header: string;
  type: ImportColumnType;
  via: 'header' | 'values' | 'llm' | 'none';
  fillRate: number;
  distinct: number;
  sample: string[];
}
export interface ImportRow {
  line: number;
  name: string;
  email: string | null;
  linkedinUrl: string | null;
  company: string | null;
  title: string | null;
  phone: string | null;
  location: string | null;
  connectedOn: string | null;
  notes: string | null;
  fixes: string[];
  problems: string[];
  action: 'import' | 'skip';
}
export interface EdaReport {
  format: 'linkedin_connections' | 'generic';
  sheets: Array<{ name: string; rows: number; columns: number; mergedRanges: number }>;
  sheet: string;
  headerRow: number;
  groupHeaderRows: number[];
  columns: ImportColumn[];
  rows: { total: number; importable: number; skipped: number };
  duplicates: { byLinkedin: number; byEmail: number; byNameCompany: number };
  invalidEmails: { count: number; examples: string[] };
  nameFormats: {
    firstLast: number;
    lastCommaFirst: number;
    singleWord: number;
    allCaps: number;
    splitColumns: number;
  };
  missing: { company: number; email: number; linkedin: number; reachable: number };
  companies: { distinct: number; top: Array<{ name: string; count: number }> };
  warnings: string[];
}
export interface CompanyMatch {
  name: string;
  companyId: string | null;
  matchedName: string | null;
  via: 'name' | 'email_domain' | null;
  rows: number;
}
export interface ImportPreview {
  importId: string;
  filename: string;
  report: EdaReport;
  companies: CompanyMatch[];
  sample: ImportRow[];
  problems: ImportRow[];
}
export interface ImportResult {
  contactsCreated: number;
  contactsUpdated: number;
  companiesCreated: number;
  skipped: Array<{ line: number; reason: string }>;
}
export interface ContactImportSummary {
  id: string;
  filename: string;
  format: string;
  status: 'preview' | 'committed' | 'discarded';
  report: EdaReport;
  result: ImportResult | null;
  createdAt: string;
  committedAt: string | null;
}
export interface LinkedInDraftEntry {
  id: string;
  status: ReviewStatus;
  jobId: string | null;
  contactId: string | null;
  contactName: string | null;
  companyName: string | null;
  createdAt: string;
  linkedin: LinkedInManualDraft;
  resumePdf: string | null;
  job: { title: string; company: string; resumePdf: string | null } | null;
}
// ---------------------------------------------------------------------------
// Phase 18: sweeper
// ---------------------------------------------------------------------------
/** Phase 19: an application answer you approved, reused for similar questions. */
export interface BankAnswer {
  id: string;
  question: string;
  answer: string;
  kind: 'text' | 'choice';
  origin: string;
  uses: number;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
// Phase 26: the company universe.
export interface UniverseCompany {
  id: string;
  name: string;
  domain: string | null;
  tech: 'likely' | 'possible' | 'unknown';
  segments: string[];
  industry: string | null;
  hqCountry: string | null;
  parentName: string | null;
  foundedYear: number | null;
  sizeBand: string | null;
  investors: string[];
  listed: boolean;
  indiaCities: string[];
  indiaStates: string[];
  lists: string[];
  priority: 'high' | 'normal' | 'low' | null;
  tags: string[];
  tracked: boolean;
  openJobs: number;
  contacts: number;
  boards: number;
  entities: number;
}
export interface UniversePage {
  total: number;
  rows: UniverseCompany[];
}
export interface UniverseFacets {
  total: number;
  tech: Record<string, number>;
  segments: Record<string, number>;
  lists: Record<string, number>;
  states: Record<string, number>;
  cities: Record<string, number>;
  industries: Record<string, number>;
  investors: Record<string, number>;
}
export interface UniverseCompanyDetail extends UniverseCompany {
  techReasons: string[];
  employees: number | null;
  fundingStage: string | null;
  description: string | null;
  notes: string | null;
  linkedinSlug: string | null;
  discoveredVia: string | null;
  legalEntities: Array<{
    id: string;
    name: string;
    registrationId: string | null;
    lei: string | null;
    kind: string;
    cinClass: string | null;
    industry: string | null;
    incorporationYear: number | null;
    state: string | null;
    cities: string[];
    parentName: string | null;
    parentCountry: string | null;
    ultimateParentName: string | null;
    ultimateParentCountry: string | null;
    linkedBy: string;
  }>;
  memberships: Array<{
    list: string;
    name: string;
    url: string | null;
    data: Record<string, unknown>;
    firstSeenAt: string;
  }>;
  sources: Array<{ atsType: string; boardToken: string | null; status: string }>;
}
