// Response shapes of apps/server/src/api.ts (dates arrive as ISO strings).

export type MatchMethod = 'llm' | 'keyword' | 'prefilter' | 'filtered';

export interface JobRow {
  id: string;
  company: string;
  title: string;
  locations: string[];
  remotePolicy: string | null;
  seniority: string | null;
  applyUrl: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  closedAt: string | null;
  score: number | null;
  method: MatchMethod | null;
  similarity: number | null;
  reasons: string | null;
  inferredDeadline?: string | null;
  deadlineConfidence?: number | null;
}

export interface JobsPage {
  total: number;
  profileVersion: string | null;
  rows: JobRow[];
}

export interface Rubric {
  stack_fit?: number;
  seniority_fit?: number;
  location_fit?: number;
  eligibility?: number;
  concerns?: string[];
  stage?: string;
  rank?: number;
}

export interface JobDetail {
  id: string;
  company: { id: string; name: string; domain: string | null; tags: string[] };
  title: string;
  locations: string[];
  remotePolicy: string | null;
  seniority: string | null;
  descriptionMd: string | null;
  applyUrl: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  closedAt: string | null;
  closedReason?: string | null;
  /** Phase 25: `india`, or `unclear` (remote with no country; waiting for the user). */
  locationScope?: 'india' | 'unclear';
  deadline?: { date: string | null; confidence: number | null; rationale: string | null; sources: string[]; inferredAt: string | null } | null;
  match: {
    profileVersion: string;
    method: MatchMethod;
    score: number;
    similarity: number | null;
    rubric: Rubric;
    reasons: string;
    provider: string | null;
    model: string | null;
    createdAt: string;
  } | null;
  sources: { sourcePlugin: string; externalId: string; url: string | null; lastSeenAt: string }[];
}

export interface Stats {
  profile: { version: string; facts: number; roles: string[] } | null;
  match: { openJobs: number; embedded: number; scored: Record<MatchMethod, number>; unscored: number };
  llm24h: { calls: number; failed: number; costUsd: number; promptTokens: number; completionTokens: number };
}

export async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${path}`);
  return (await res.json()) as T;
}

/** Writes carry x-quarry: 1; the server refuses state changes without it (CSRF guard). */
export async function send<T>(path: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', body: unknown = {}): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json', accept: 'application/json', 'x-quarry': '1' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string; issues?: string[] };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data.message ?? data.issues?.join('; ') ?? res.statusText);
  return data;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Multipart upload (same CSRF guard as `send`). */
export async function upload<T>(path: string, file: File, field = 'file'): Promise<T> {
  const form = new FormData();
  form.append(field, file);
  const res = await fetch(path, { method: 'POST', headers: { accept: 'application/json', 'x-quarry': '1' }, body: form });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data.message ?? res.statusText);
  return data;
}

export interface EmailDraft {
  to: string;
  toName: string;
  subject: string;
  body: string;
  factIds: string[];
  gmailThreadId: string | null;
  resumeBulletId?: string | null;
}

/** Phase 8/9: a LinkedIn connection request with a note. */
export interface LinkedInNoteDraft {
  channel: 'linkedin';
  profileUrl: string;
  toName: string;
  note: string;
  jobUrl: string | null;
  confidence: number | null;
}

/** Phase 9: something a human must fix (e.g. a LinkedIn checkpoint). */
export interface AttentionDraft {
  title: string;
  message: string;
  reason: string;
  url: string | null;
  /** Phase 21: where an apply actor stopped (unrecognised page). */
  screenshots?: string[];
  /** The application this item hands over to you (captcha, unknown page, missing code). */
  applicationItemId?: string;
}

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

export type AnyDraft = EmailDraft | LinkedInNoteDraft | LinkedInManualDraft | AttentionDraft | Record<string, unknown>;

export const isLinkedInDraft = (d: AnyDraft): d is LinkedInNoteDraft => (d as LinkedInNoteDraft).channel === 'linkedin';
export const isLinkedInManualDraft = (d: AnyDraft): d is LinkedInManualDraft => (d as LinkedInManualDraft).channel === 'linkedin_manual';
export const LINKEDIN_MANUAL_ACTOR = 'actor-linkedin-manual';
export const isEmailDraft = (d: AnyDraft): d is EmailDraft => typeof (d as EmailDraft).to === 'string' && typeof (d as EmailDraft).body === 'string';

export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'executed' | 'failed' | 'cancelled';

export type ReviewKind = 'application' | 'outreach' | 'followup' | 'referral_ask' | 'attention';

/** An email review item (the common case); see ReviewItemAny for the other drafts. */
export interface ReviewItem extends Omit<ReviewItemAny, 'draft' | 'originalDraft'> {
  draft: EmailDraft;
  originalDraft: EmailDraft;
}

export interface ReviewItemAny {
  id: string;
  kind: ReviewKind;
  pluginId: string;
  batchId: string | null;
  decidedBy: string | null;
  status: ReviewStatus;
  draft: AnyDraft;
  originalDraft: AnyDraft;
  overrideCompanyCap: boolean;
  decisionNote: string | null;
  error: string | null;
  editedAt: string | null;
  createdAt: string;
  contactName: string | null;
  contactEmail: string | null;
  contactEmailConfidence: number | null;
  companyName: string | null;
  jobTitle: string | null;
  jobId: string | null;
}

export interface Contact {
  id: string;
  companyId: string;
  name: string;
  role: string | null;
  email: string | null;
  emailConfidence: number | null;
  emailSource: string | null;
  status: 'active' | 'bounced' | 'do_not_contact';
}

export interface Thread {
  id: string;
  state: 'sent' | 'replied' | 'bounced' | 'closed';
  subject: string;
  sentAt: string;
  followupsSent: number;
  nextFollowupAt: string | null;
  contactName: string;
  contactEmail: string | null;
}

export interface JobOutreach {
  company: { id: string; name: string; domain: string | null; emailDomain: string | null; emailPattern: string | null; emailPatternConfidence: number | null };
  contacts: Contact[];
  reviewItems: ReviewItem[];
  threads: Thread[];
}

export interface Pipeline {
  review: Record<ReviewStatus, number>;
  threads: Record<Thread['state'], number>;
}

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

// Resume variants moved to a block-based model: the tailor plugin assembles
// LaTeX fragments from profile/resume/blocks/ and only an LLM-authored rewrite
// changes individual bullet text. The server still returns the pre-migration
// row shape (fact_ids/bullets/header columns reused as metadata carriers)
// until the Phase 2 DB migration lands.
// Resume block editor (GET/POST/PUT/DELETE /api/resume/*).

export interface ResumeBullet {
  id: string;
  tags?: string[];
}

export interface ResumeBlock {
  id: string;
  file: string;
  section: string;
  title?: string;
  always_include?: boolean;
  tags?: string[];
  tech_stack_line?: string;
  bullets?: ResumeBullet[];
}

export interface ResumeSectionWrapper {
  header: string;
  inner_start: string;
  inner_end: string;
  separator: string;
}

export interface ResumeManifest {
  sections_order: string[];
  sections: Record<string, ResumeSectionWrapper>;
  header_block: string;
  blocks: ResumeBlock[];
  budget: {
    experience_blocks?: { min: number; max: number };
    project_blocks?: { min: number; max: number };
    total_bullets_hint?: number;
  };
}

export interface ResumeData {
  manifest: ResumeManifest;
  fragments: Record<string, string>;
  preamble: string;
}

export type ResumeStatus = 'rendered' | 'validation_failed' | 'render_failed' | 'overflow';

/** Phase 15 one-page fit result. */
export interface ResumeFit {
  fontPt: number;
  linespread: number;
  shortenedBullets: string[];
  rounds: number;
  compiles: number;
  pages: number;
}

export interface GuardrailIssue {
  kind: 'invented_number' | 'invented_term' | 'too_long' | 'empty' | 'unknown_bullet_id' | 'unknown_block_id';
  detail: string;
}

export interface RewriteValidation {
  bullet_id: string;
  original: string;
  rewritten: string;
  status: 'ok' | 'warning' | 'error';
  issues: GuardrailIssue[];
  reverted: boolean;
}

export interface BulletRewrite {
  bullet_id: string;
  original: string;
  rewritten: string;
  reason: string;
}

export interface ResumeVariantMeta {
  selectedBlockIds: string[];
  texPath: string;
  pages: number | null;
}

export interface ResumeVariantRewrites {
  rewrites: BulletRewrite[];
  techStackRewrites: { block_id: string; original: string; rewritten: string }[];
  skillsReorder: { group: string; ordered: string[] }[];
  rationale: string;
}

export type ResumeKind = 'generated' | 'combo' | 'base' | 'tailored';

export interface ResumeVariant {
  id: string;
  /** Null for library resumes (combo/base). */
  jobId: string | null;
  profileVersion: string;
  pluginId: string;
  templateId: string;
  /** Retired column; always empty under the block-based tailor. */
  factIds: string[];
  /** Reused `bullets` jsonb column — now carries block/path/page metadata. */
  bullets: ResumeVariantMeta;
  /** Reused `header` jsonb column — now carries the selection's rewrites. */
  header: ResumeVariantRewrites;
  validationReport: RewriteValidation[];
  status: ResumeStatus;
  pdfPath: string | null;
  pdfBytes: number | null;
  provider: string | null;
  model: string | null;
  error: string | null;
  fit: ResumeFit | null;
  kind: ResumeKind;
  comboKey: string | null;
  label: string | null;
  parentVariantId: string | null;
  retiredAt: string | null;
  atsScore: AtsScore | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Phase 16: ATS score, resume library, selector
// ---------------------------------------------------------------------------

export const ATS_TYPES = ['greenhouse', 'lever', 'ashby', 'workday', 'smartrecruiters', 'successfactors', 'taleo', 'generic'] as const;
export type AtsType = (typeof ATS_TYPES)[number];

export interface ParseCheck {
  id: string;
  score: number;
  pass: boolean;
  detail: string;
}

export interface AtsScore {
  score: number;
  atsType: AtsType;
  parse: { score: number; checks: ParseCheck[] };
  keywords: { coverage: number | null; matched: string[]; missing: string[]; hardMissing: string[] };
  notes: string[];
}

export interface SelectorCandidate {
  variantId: string;
  label: string | null;
  similarity: number | null;
  ats: number;
  score: number;
  benchmark: number | null;
}

export interface SelectorDecision {
  atsType: AtsType;
  category: string | null;
  candidates: SelectorCandidate[];
  comboVariantId: string | null;
  comboAts: AtsScore | null;
  tailoredVariantId: string | null;
  tailoredAts: AtsScore | null;
  kept: 'tailored' | 'combo' | 'generated';
  weakFit: boolean;
  note: string | null;
}

export interface JobResumeSelection {
  jobId: string;
  variantId: string;
  comboVariantId: string | null;
  selectorScore: number | null;
  decision: SelectorDecision;
  decidedAt: string;
  chosen: ResumeVariant | null;
  combo: ResumeVariant | null;
}

export interface JobResumes {
  variants: ResumeVariant[];
  selection: JobResumeSelection | null;
}

export interface SelectResponse {
  variant: ResumeVariant;
  decision: SelectorDecision | null;
  cached: boolean;
}

export interface BenchmarkCategory {
  id: string;
  label: string;
  titleKeywords: string[];
  excludeKeywords: string[];
}

export interface BenchmarkJob {
  categoryId: string;
  jobId: string;
  pinned: boolean;
  title: string;
  companyId: string;
  closedAt: string | null;
}

export interface LibraryRunItem {
  key: string;
  label: string;
  kind: 'combo' | 'base';
  variantId?: string;
  status: 'created' | 'skipped' | 'failed';
  resumeStatus?: string;
  error?: string;
}

export interface LibraryRun {
  running: boolean;
  retire: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  done: number;
  total: number;
  items: LibraryRunItem[];
  retired: number;
  benchmarks: { resumes: number; jobs: number; scored: number } | null;
  error: string | null;
}

export interface BenchmarkCell {
  score: number;
  coverage: number | null;
  hardMissing: string[];
}

export interface LibraryPage {
  resumes: ResumeVariant[];
  categories: BenchmarkCategory[];
  benchmarkJobs: BenchmarkJob[];
  /** variantId → categoryId → averages */
  matrix: Record<string, Record<string, { avg: number; byAts: Record<string, number>; jobs: number }>>;
  scores: Array<{ variantId: string; jobId: string; scores: Record<string, BenchmarkCell> }>;
  run: LibraryRun;
}

// ---------------------------------------------------------------------------
// Phase 8: referral fan-out
// ---------------------------------------------------------------------------

export type BatchStatus = 'drafting' | 'pending_review' | 'sending' | 'sent' | 'replied' | 'closed';

export interface ReferralBatch {
  id: string;
  jobId: string;
  requestedCount: number;
  draftedCount: number;
  sentCount: number;
  repliedCount: number;
  status: BatchStatus;
  firstSentAt: string | null;
  repliedAt: string | null;
  note: string | null;
}

export interface ReferralItem {
  id: string;
  status: ReviewStatus;
  pluginId: string;
  channel: 'email' | 'linkedin';
  contactId: string | null;
  contactName: string | null;
  contactRole: string | null;
  contactEmail: string | null;
  linkedinUrl: string | null;
  threadState: 'sent' | 'replied' | 'bounced' | 'closed' | null;
  decidedBy: string | null;
  error: string | null;
  createdAt: string;
  /** Manual LinkedIn drafts: message | note. */
  linkedinKind: 'message' | 'note' | null;
  /** A full message was drafted after this note was accepted. */
  acceptedMessage: boolean;
}

export interface ReferralPanelData {
  batch: ReferralBatch | null;
  items: ReferralItem[];
}

export interface FanOutResponse {
  drafted: { reviewItemId: string; contactId: string; channel: 'email' | 'linkedin_manual'; kind?: 'message' | 'note' }[];
  skipped: { contactId: string; name: string; reason: string }[];
  shortBy: number;
  foundContacts: number;
  panel: ReferralPanelData;
}

// ---------------------------------------------------------------------------
// Phase 12: sequencer / applications page
// ---------------------------------------------------------------------------

export const PIPELINE_STATES = ['candidate', 'referral_pending', 'ready_to_apply', 'applied', 'expired', 'failed'] as const;
export type PipelineState = (typeof PIPELINE_STATES)[number];

export interface ApplicationRow {
  jobId: string;
  title: string;
  company: string;
  applyUrl: string | null;
  state: PipelineState;
  enteredStateAt: string;
  metadata: { reason?: string; manualApply?: boolean; applyError?: string; applyReviewItemId?: string } & Record<string, unknown>;
  inferredDeadline: string | null;
  deadlineConfidence: number | null;
  closedAt: string | null;
  batch: { status: string; requested: number; drafted: number; sent: number; replied: number; firstSentAt: string | null } | null;
  applicationStatus: string | null;
}

export interface ApplicationsPage {
  rows: ApplicationRow[];
  total: number;
  counts: Record<PipelineState, number>;
}

export interface TimelineEntry {
  at: string;
  kind: string;
  summary: string;
  data: Record<string, unknown>;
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
  | 'full_name' | 'first_name' | 'last_name' | 'email' | 'linkedin_url' | 'company' | 'title' | 'phone' | 'location' | 'connected_on' | 'notes' | 'ignore';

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
  nameFormats: { firstLast: number; lastCommaFirst: number; singleWord: number; allCaps: number; splitColumns: number };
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

export interface SweepStep {
  name: string;
  ok: boolean;
  skipped?: string;
  ms: number;
  result?: unknown;
  error?: string;
}

export interface SweepStatus {
  available: boolean;
  last: { createdAt: string; payload: { reason: string; steps: Array<{ name: string; ok: boolean; skipped: string | null; ms: number }> } } | null;
}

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

// ---------------------------------------------------------------------------
// Phase 24: Compose + the sent-mail log
// ---------------------------------------------------------------------------

export type ComposePurpose = 'referral' | 'intro' | 'followup' | 'thanks' | 'chat' | 'apply';

export interface ComposeContext {
  mode: 'live' | 'dry_run';
  gmail: { connected: boolean; address: string | null };
  signature: string;
  purposes: ComposePurpose[];
  projects: Array<{ id: string; content: string; tags: string[]; details?: string }>;
  cooldownDays: number;
}

export interface ComposeForm {
  purpose: ComposePurpose;
  about: string;
  projectIds: string[];
  projectNotes: string;
  /** What the receiver's company does (from "Research company", editable). */
  companyInfo: string;
  /** Direct application: the job title, the posting's link and its text. */
  role: string;
  jobLink: string;
  jobPosting: string;
  tone: 'formal' | 'neutral' | 'casual';
  length: 'short' | 'medium' | 'full';
}

/** POST /api/compose/job-posting: the posting's text, or why it couldn't be read. */
export interface ComposeJobPosting {
  url: string;
  ok: boolean;
  error?: string;
  text?: string;
}

/** POST /api/compose/research: web search + the user's links; suggests projects to tick. */
export interface ComposeResearch {
  company: string;
  summary: string;
  products: string[];
  techStack: string[];
  recentNews: string[];
  suggestedProjects: Array<{ id: string; reason: string }>;
  sources: string[];
  searched: boolean;
  links: Array<{ url: string; ok: boolean; error?: string }>;
  companyInfo: string;
  model: string;
}

export interface ComposeVariant {
  angle: string;
  subject: string;
  body: string;
}

export interface ComposeUpload {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  sha256: string;
}

export type ComposeSendStatus = 'sent' | 'dry_run' | 'scheduled' | 'blocked' | 'warnings' | 'failed';

export interface ComposeSendResponse {
  batchKey: string;
  mode: 'live' | 'dry_run';
  results: Array<{ to: string; status: ComposeSendStatus; blocking: string[]; warnings: string[]; reviewItemId?: string; sentEmailId?: string; error?: string }>;
}

export type SentEmailStatus = 'queued' | 'sent' | 'dry_run' | 'scheduled' | 'cancelled' | 'failed';

export interface SentEmail {
  id: string;
  reviewItemId: string | null;
  source: string;
  status: SentEmailStatus;
  fromAddress: string | null;
  toAddress: string;
  toName: string | null;
  subject: string;
  body: string;
  attachments: Array<{ filename: string; contentType: string; size?: number; sha256?: string; path?: string }>;
  messageId: string | null;
  gmailId: string | null;
  gmailThreadId: string | null;
  gmailDraftId: string | null;
  scheduledFor: string | null;
  contactId: string | null;
  companyId: string | null;
  jobId: string | null;
  threadId: string | null;
  batchKey: string | null;
  input: {
    form?: ComposeForm;
    recipient?: { toName: string; company: string; receiverInfo: string; notes: string };
    variants?: ComposeVariant[];
    chosenVariant?: number | null;
    editedAfterPick?: boolean | null;
    recipientsInBatch?: number;
    [k: string]: unknown;
  };
  original: { subject?: string; body?: string; angle?: string } | null;
  dryRun: boolean;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  contactName: string | null;
  companyName: string | null;
  threadState: string | null;
  repliedAt: string | null;
}

export interface SentEmailsPage {
  items: SentEmail[];
  counts: Record<SentEmailStatus, number>;
}
