import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  integer,
  real,
  boolean,
  type AnyPgColumn,
  index,
  vector,
  uniqueIndex,
  pgEnum,
  date,
  primaryKey,
} from 'drizzle-orm/pg-core';

// Phase 0/1: companies, company_sources, raw_postings, jobs, plugin_runs, events.
// Phase 2: jobs.embedding, profile_facts, profile_snapshots, match_results, llm_calls.
// Later phases add resume_variants, contacts, review_items, actions, outreach_threads
// (see PLAN.md section 7).

/** bge-small-en-v1.5 output size; must match @quarry/embeddings. */
export const EMBEDDING_DIM = 384;

export const atsTypeEnum = pgEnum('ats_type', [
  'greenhouse',
  'lever',
  'ashby',
  'careers_page',
  'other',
  // Phase 6/7: GCC-heavy ATSs.
  'workday',
  'smartrecruiters',
  'successfactors',
  'taleo',
]);

export const sourceStatusEnum = pgEnum('source_status', ['active', 'paused', 'error']);

export const companies = pgTable(
  'companies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    domain: text('domain'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    location: text('location'),
    notes: text('notes'),
    // Phase 3: where and how this company receives email (filled by the contacts enricher).
    emailDomain: text('email_domain'),
    mxHosts: text('mx_hosts').array(),
    mxCheckedAt: timestamp('mx_checked_at', { withTimezone: true }),
    emailPattern: text('email_pattern'),
    emailPatternConfidence: real('email_pattern_confidence'),
    // Phase 6: provenance for discovered companies (null = imported/manual).
    /** e.g. `list:yc`, `list:gcc-journal`, `csv`, `manual`. */
    discoveredVia: text('discovered_via'),
    // Phase 8: LinkedIn company identity (for people search).
    linkedinId: text('linkedin_id'),
    linkedinSlug: text('linkedin_slug'),
    discoveredAt: timestamp('discovered_at', { withTimezone: true }),
    /** Last time `discover_ats` looked at this company (hit or miss). */
    atsCheckedAt: timestamp('ats_checked_at', { withTimezone: true }),
    // Phase 26: the company universe. Companies created by a universe import are not
    // `tracked`: nothing automatic (ATS checks, discovery) touches them until the user
    // fetches their details or adds a board.
    tracked: boolean('tracked').notNull().default(true),
    /** Derived by `recomputeCompanyFacets` from legal entities + list memberships (see docs/companies.md). */
    segments: text('segments').array().notNull().default(sql`'{}'::text[]`),
    /** likely | possible | unknown — does this company employ software engineers? */
    tech: text('tech').notNull().default('unknown'),
    techReasons: text('tech_reasons').array().notNull().default(sql`'{}'::text[]`),
    industry: text('industry'),
    /** ISO-2 country of the group's headquarters (foreign parent, or IN). */
    hqCountry: text('hq_country'),
    parentName: text('parent_name'),
    foundedYear: integer('founded_year'),
    employees: integer('employees'),
    sizeBand: text('size_band'),
    fundingStage: text('funding_stage'),
    investors: text('investors').array().notNull().default(sql`'{}'::text[]`),
    listed: boolean('listed').notNull().default(false),
    indiaCities: text('india_cities').array().notNull().default(sql`'{}'::text[]`),
    indiaStates: text('india_states').array().notNull().default(sql`'{}'::text[]`),
    /** Every list that names this company (`gleif`, `yc`, `vc:peakxv`, `wikidata`, …). */
    lists: text('lists').array().notNull().default(sql`'{}'::text[]`),
    description: text('description'),
    /** The user's own priority: high | normal | low (null = not set). */
    priority: text('priority'),
    /** Entities that share this key (leading brand word or foreign parent) belong to this company. */
    groupKey: text('group_key'),
    /** Name came from a list or the user (not derived from a legal name): kept on re-import. */
    nameLocked: boolean('name_locked').notNull().default(false),
    facetsUpdatedAt: timestamp('facets_updated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    nameIdx: uniqueIndex('companies_name_uniq').on(t.name),
    domainIdx: index('companies_domain_idx').on(t.domain),
    groupKeyIdx: uniqueIndex('companies_group_key_uniq').on(t.groupKey),
    techIdx: index('companies_tech_idx').on(t.tech),
    segmentsIdx: index('companies_segments_idx').using('gin', t.segments),
    listsIdx: index('companies_lists_idx').using('gin', t.lists),
    citiesIdx: index('companies_cities_idx').using('gin', t.indiaCities),
    statesIdx: index('companies_states_idx').using('gin', t.indiaStates),
  }),
);

/**
 * Phase 26: registered legal entities in India (GLEIF today). One company has one or more
 * entities (PhonePe Lending, PhonePe Finance → PhonePe). `linkedBy` = 'user' links are never
 * changed by a re-import.
 */
export const legalEntities = pgTable(
  'legal_entities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    source: text('source').notNull().default('gleif'),
    lei: text('lei'),
    /** CIN for companies, LLPIN for LLPs. */
    registrationId: text('registration_id'),
    kind: text('kind').notNull(), // company | llp
    name: text('name').notNull(),
    otherNames: text('other_names').array().notNull().default(sql`'{}'::text[]`),
    /** CIN class: PTC private, PLC public, FTC/FLC subsidiary of a foreign company, OPC, GOI, SGC, NPL, … */
    cinClass: text('cin_class'),
    listed: boolean('listed').notNull().default(false),
    nicCode: text('nic_code'),
    industry: text('industry'),
    /** IT industry code (software, data processing, R&D, …). */
    itCode: boolean('it_code').notNull().default(false),
    /** rnd | electronics | telecom: industry codes that employ engineers, not always software. */
    techAdjacent: text('tech_adjacent'),
    incorporationYear: integer('incorporation_year'),
    state: text('state'),
    /** Headquarters and registered-office cities. */
    cities: text('cities').array().notNull().default(sql`'{}'::text[]`),
    postalCode: text('postal_code'),
    address: text('address'),
    parentLei: text('parent_lei'),
    parentName: text('parent_name'),
    parentCountry: text('parent_country'),
    ultimateParentLei: text('ultimate_parent_lei'),
    ultimateParentName: text('ultimate_parent_name'),
    ultimateParentCountry: text('ultimate_parent_country'),
    groupKey: text('group_key'),
    companyId: uuid('company_id').references(() => companies.id, { onDelete: 'set null' }),
    linkedBy: text('linked_by').notNull().default('auto'), // auto | user
    sourceUpdatedAt: timestamp('source_updated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    leiIdx: uniqueIndex('legal_entities_lei_uniq').on(t.lei),
    regIdx: index('legal_entities_registration_idx').on(t.registrationId),
    companyIdx: index('legal_entities_company_idx').on(t.companyId),
    groupIdx: index('legal_entities_group_idx').on(t.groupKey),
  }),
);

/**
 * Phase 26: provenance. One row per (list, entry): which public list names a company, with
 * what that list says about it (`data`).
 */
export const companyMemberships = pgTable(
  'company_memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    list: text('list').notNull(),
    externalId: text('external_id').notNull(),
    name: text('name').notNull(),
    url: text('url'),
    data: jsonb('data').notNull().default(sql`'{}'::jsonb`),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    entryIdx: uniqueIndex('company_memberships_entry_uniq').on(t.list, t.externalId),
    companyIdx: index('company_memberships_company_idx').on(t.companyId),
  }),
);

export const companySources = pgTable(
  'company_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    atsType: atsTypeEnum('ats_type').notNull(),
    boardToken: text('board_token'),
    status: sourceStatusEnum('status').notNull().default('active'),
    lastFetchedAt: timestamp('last_fetched_at', { withTimezone: true }),
    lastError: text('last_error'),
    /** Per-target plugin options (Workday searchText/locations, ...); passed through as SourceTarget.options. */
    config: jsonb('config').notNull().default(sql`'{}'::jsonb`),
    /** How the source was found: csv | discover_ats | manual. */
    detectedBy: text('detected_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    companyAtsUniq: uniqueIndex('company_sources_company_ats_token_uniq').on(
      t.companyId,
      t.atsType,
      t.boardToken,
    ),
  }),
);

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    normalizedTitle: text('normalized_title').notNull(),
    locations: text('locations').array().notNull().default(sql`'{}'::text[]`),
    remotePolicy: text('remote_policy'),
    seniority: text('seniority'),
    descriptionMd: text('description_md'),
    applyUrl: text('apply_url'),
    fingerprint: text('fingerprint').notNull(),
    // Cleared whenever the description changes so the job is re-embedded.
    embedding: vector('embedding', { dimensions: EMBEDDING_DIM }),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** Why the job closed: gone (left every board) | deadline (inferred deadline passed) | manual. */
    closedReason: text('closed_reason'),
    // Phase 10: deadline inference (LLM + web search).
    inferredDeadline: date('inferred_deadline'),
    deadlineConfidence: real('deadline_confidence'),
    deadlineRationale: text('deadline_rationale'),
    /** URLs the estimate cites. */
    deadlineSources: jsonb('deadline_sources'),
    deadlineInferredAt: timestamp('deadline_inferred_at', { withTimezone: true }),
    // Phase 25: India only. `india` jobs flow normally; `unclear` (remote, no country) wait for the user and are
    // not embedded or matched. Jobs outside India are never stored.
    locationScope: text('location_scope').notNull().default('india'),
    /** Who set the scope: null = the classifier; `user` (reviewed) or `manual` (added by hand) are kept on refetch. */
    scopeDecidedBy: text('scope_decided_by'),
  },
  (t) => ({
    fingerprintUniq: uniqueIndex('jobs_fingerprint_uniq').on(t.fingerprint),
    scopeIdx: index('jobs_location_scope_idx').on(t.locationScope),
    companyIdx: index('jobs_company_idx').on(t.companyId),
    embeddingIdx: index('jobs_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  }),
);

export const rawPostings = pgTable(
  'raw_postings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sourcePlugin: text('source_plugin').notNull(),
    companySourceId: uuid('company_source_id').references(() => companySources.id, { onDelete: 'set null' }),
    externalId: text('external_id').notNull(),
    url: text('url'),
    payload: jsonb('payload').notNull(),
    fingerprint: text('fingerprint').notNull(),
    canonicalJobId: uuid('canonical_job_id').references(() => jobs.id, { onDelete: 'set null' }),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    // Bumped every time a fetch sees this posting; used to close jobs that disappear from a board.
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    companySourceIdx: index('raw_postings_company_source_idx').on(t.companySourceId),
    canonicalJobIdx: index('raw_postings_canonical_job_idx').on(t.canonicalJobId),
    sourceExternalUniq: uniqueIndex('raw_postings_source_external_uniq').on(
      t.sourcePlugin,
      t.externalId,
    ),
    fingerprintIdx: index('raw_postings_fingerprint_idx').on(t.fingerprint),
  }),
);

export const pluginRuns = pgTable(
  'plugin_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pluginId: text('plugin_id').notNull(),
    stage: text('stage').notNull(),
    status: text('status').notNull(), // started | succeeded | failed
    targetKey: text('target_key'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    itemsIn: integer('items_in').notNull().default(0),
    itemsOut: integer('items_out').notNull().default(0),
    error: text('error'),
    meta: jsonb('meta'),
  },
  (t) => ({
    pluginIdx: index('plugin_runs_plugin_idx').on(t.pluginId),
    startedIdx: index('plugin_runs_started_idx').on(t.startedAt),
  }),
);

export const events = pgTable(
  'events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: text('kind').notNull(),
    subjectType: text('subject_type'),
    subjectId: text('subject_id'),
    payload: jsonb('payload'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    kindIdx: index('events_kind_idx').on(t.kind),
    createdIdx: index('events_created_idx').on(t.createdAt),
  }),
);

// ---------------------------------------------------------------------------
// Phase 2: profile, matching, LLM call log
// ---------------------------------------------------------------------------

export const factKindEnum = pgEnum('fact_kind', ['project', 'experience', 'education', 'skill', 'achievement']);

/**
 * One row per fact in profile/facts.yaml, keyed by the fact's own stable id so
 * tailored bullets can cite it. Facts removed from the YAML are retired, not deleted.
 */
export const profileFacts = pgTable(
  'profile_facts',
  {
    id: text('id').primaryKey(),
    kind: factKindEnum('kind').notNull(),
    content: text('content').notNull(),
    metrics: jsonb('metrics').notNull().default(sql`'{}'::jsonb`),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    /** Optional long description (project summary) used as email context. */
    details: text('details'),
    /** Bumped whenever content/metrics/tags change. */
    version: integer('version').notNull().default(1),
    contentHash: text('content_hash').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIM }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    kindIdx: index('profile_facts_kind_idx').on(t.kind),
  }),
);

/**
 * A loaded profile (facts + preferences), keyed by a content hash. Match results
 * reference the version they were scored against; the active profile is the one
 * loaded most recently.
 */
export const profileSnapshots = pgTable('profile_snapshots', {
  version: text('version').primaryKey(),
  preferences: jsonb('preferences').notNull(),
  factIds: text('fact_ids').array().notNull().default(sql`'{}'::text[]`),
  /** The text that was embedded for the job-similarity prefilter. */
  summary: text('summary').notNull(),
  embedding: vector('embedding', { dimensions: EMBEDDING_DIM }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  loadedAt: timestamp('loaded_at', { withTimezone: true }).notNull().defaultNow(),
});

export const matchMethodEnum = pgEnum('match_method', ['filtered', 'prefilter', 'llm', 'keyword']);

export const matchResults = pgTable(
  'match_results',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    profileVersion: text('profile_version').notNull(),
    pluginId: text('plugin_id').notNull(),
    /** filtered = failed a hard filter; prefilter = cut by embedding similarity; llm = scored by the rubric. */
    method: matchMethodEnum('method').notNull(),
    score: integer('score').notNull(),
    similarity: real('similarity'),
    rubric: jsonb('rubric').notNull().default(sql`'{}'::jsonb`),
    reasons: text('reasons').notNull(),
    provider: text('provider'),
    model: text('model'),
    /** Self-reported LLM confidence 0..1; the autopilot gates on this. */
    confidence: real('confidence'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    jobProfileUniq: uniqueIndex('match_results_job_profile_uniq').on(t.jobId, t.profileVersion),
    profileScoreIdx: index('match_results_profile_score_idx').on(t.profileVersion, t.score),
  }),
);

export const llmCalls = pgTable(
  'llm_calls',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    task: text('task').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    success: boolean('success').notNull(),
    attempts: integer('attempts').notNull().default(1),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    costUsd: real('cost_usd'),
    latencyMs: integer('latency_ms').notNull(),
    error: text('error'),
    meta: jsonb('meta'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    createdIdx: index('llm_calls_created_idx').on(t.createdAt),
    taskIdx: index('llm_calls_task_idx').on(t.task),
  }),
);

// ---------------------------------------------------------------------------
// Phase 3: contacts, review queue, actions, outreach threads
// ---------------------------------------------------------------------------

export const contactStatusEnum = pgEnum('contact_status', ['active', 'bounced', 'do_not_contact']);

export const contacts = pgTable(
  'contacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    role: text('role'),
    email: text('email'),
    /** 0..1. 1 = user-supplied or proven by a reply; inferred addresses are lower. */
    emailConfidence: real('email_confidence'),
    /** manual | pattern:<pattern> | provider:<plugin id> */
    emailSource: text('email_source'),
    linkedinUrl: text('linkedin_url'),
    /** Who added the contact: manual | pattern | linkedin | <plugin id>. */
    source: text('source').notNull().default('manual'),
    // Phase 8: referral targeting hints (from the LinkedIn headline / manual entry).
    /** engineer | manager | recruiter | leader | other */
    roleHint: text('role_hint'),
    /** junior | mid | senior | staff | exec */
    seniorityHint: text('seniority_hint'),
    department: text('department'),
    /** Ranked alternative addresses [{ email, confidence, pattern }] from the pattern enricher. */
    emailCandidates: jsonb('email_candidates').notNull().default(sql`'[]'::jsonb`),
    /** Addresses that bounced; never set again (the enricher would otherwise re-pick its top guess). */
    bouncedEmails: text('bounced_emails').array().notNull().default(sql`'{}'::text[]`),
    status: contactStatusEnum('status').notNull().default('active'),
    notes: text('notes'),
    // Phase 17: imported contacts.
    /** 1 = a connection of the user's LinkedIn account (from the Connections export); null = unknown. */
    linkedinDegree: integer('linkedin_degree'),
    connectedOn: date('connected_on'),
    phone: text('phone'),
    /** The contact_imports row that last touched this contact. */
    importId: uuid('import_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    // A LinkedIn profile identifies a person; the name only does when there is no profile
    // (two "Rahul Sharma"s at one company are two contacts).
    companyNameUniq: uniqueIndex('contacts_company_name_uniq')
      .on(t.companyId, sql`lower(${t.name})`)
      .where(sql`${t.linkedinUrl} is null`),
    companyLinkedinUniq: uniqueIndex('contacts_company_linkedin_uniq')
      .on(t.companyId, t.linkedinUrl)
      .where(sql`${t.linkedinUrl} is not null`),
    emailIdx: index('contacts_email_idx').on(sql`lower(${t.email})`),
  }),
);

/**
 * Phase 19: answers to application questions the user approved (or wrote), reused
 * first for a similar question on a later form. preferences.yaml answers still win.
 */
export const answerBank = pgTable(
  'answer_bank',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    question: text('question').notNull(),
    /** Normalised question (lower case, no punctuation): the lookup key. */
    questionKey: text('question_key').notNull(),
    answer: text('answer').notNull(),
    /** text | choice */
    kind: text('kind').notNull(),
    /** Where the approved answer first came from: llm | human | bank. */
    origin: text('origin').notNull(),
    uses: integer('uses').notNull().default(0),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ keyUniq: uniqueIndex('answer_bank_key_uniq').on(t.questionKey, t.kind) }),
);

/**
 * Phase 17: one uploaded contact sheet. `preview` holds the analysis (EDA report +
 * normalised rows) until the user confirms; `committed` records what was written.
 */
export const contactImportStatusEnum = pgEnum('contact_import_status', ['preview', 'committed', 'discarded']);

export const contactImports = pgTable('contact_imports', {
  id: uuid('id').defaultRandom().primaryKey(),
  filename: text('filename').notNull(),
  /** linkedin_connections | generic */
  format: text('format').notNull(),
  status: contactImportStatusEnum('status').notNull().default('preview'),
  report: jsonb('report').notNull(),
  rows: jsonb('rows').notNull(),
  /** { contactsCreated, contactsUpdated, companiesCreated, skipped: [{ line, reason }] } */
  result: jsonb('result'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  committedAt: timestamp('committed_at', { withTimezone: true }),
});

/**
 * attention (Phase 9): a human must fix something (e.g. a LinkedIn checkpoint) before a paused loop resumes.
 * compose (Phase 24): a mail the user wrote on the Compose page; created already approved by their Send click.
 */
export const reviewKindEnum = pgEnum('review_kind', ['application', 'outreach', 'followup', 'referral_ask', 'attention', 'compose']);

export const batchStatusEnum = pgEnum('referral_batch_status', ['drafting', 'pending_review', 'sending', 'sent', 'replied', 'closed']);

/**
 * Phase 8: one referral fan-out per job — N `referral_ask` review items to
 * distinct contacts (email and LinkedIn). A reply on any item marks the batch
 * `replied` and stops that batch's follow-ups.
 */
export const jobReferralBatches = pgTable(
  'job_referral_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    requestedCount: integer('requested_count').notNull().default(10),
    draftedCount: integer('drafted_count').notNull().default(0),
    sentCount: integer('sent_count').notNull().default(0),
    repliedCount: integer('replied_count').notNull().default(0),
    status: batchStatusEnum('status').notNull().default('drafting'),
    firstSentAt: timestamp('first_sent_at', { withTimezone: true }),
    repliedAt: timestamp('replied_at', { withTimezone: true }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    jobUniq: uniqueIndex('job_referral_batches_job_uniq').on(t.jobId),
  }),
);
export const reviewStatusEnum = pgEnum('review_status', [
  'pending',
  'approved',
  'rejected',
  'executed',
  'failed',
  'cancelled',
]);

/**
 * The human approval queue. Nothing with an external side effect runs without
 * an `approved` row here; the core builds the ApprovedDraft from it.
 */
export const reviewItems = pgTable(
  'review_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: reviewKindEnum('kind').notNull(),
    status: reviewStatusEnum('status').notNull().default('pending'),
    /** The actor that will execute it. */
    pluginId: text('plugin_id').notNull(),
    jobId: uuid('job_id').references(() => jobs.id, { onDelete: 'set null' }),
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    companyId: uuid('company_id').references(() => companies.id, { onDelete: 'set null' }),
    /** Follow-ups point at the outreach thread they continue. */
    threadId: uuid('thread_id').references((): AnyPgColumn => outreachThreads.id, { onDelete: 'set null' }),
    /** Phase 8: the referral fan-out this item belongs to. */
    batchId: uuid('batch_id').references((): AnyPgColumn => jobReferralBatches.id, { onDelete: 'set null' }),
    /** Outreach import: the drafting session this cold email was written for. */
    outreachSessionId: uuid('outreach_session_id').references((): AnyPgColumn => outreachSessions.id, { onDelete: 'set null' }),
    draft: jsonb('draft').notNull(),
    /** As the actor prepared it, before human edits. */
    originalDraft: jsonb('original_draft').notNull(),
    /** Explicit per-item override of the "2 people per company per week" cap. */
    overrideCompanyCap: boolean('override_company_cap').notNull().default(false),
    /** Not sent before this time (follow-ups). */
    notBefore: timestamp('not_before', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    /** 'human' | 'autopilot' — who approved/rejected this item. Null while pending. */
    decidedBy: text('decided_by'),
    /** Composite LLM confidence 0..1 used by the autopilot (min across match, tailor, draft). */
    confidence: real('confidence'),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    statusIdx: index('review_items_status_idx').on(t.status, t.createdAt),
    contactIdx: index('review_items_contact_idx').on(t.contactId),
    batchIdx: index('review_items_batch_idx').on(t.batchId),
    sessionIdx: index('review_items_outreach_session_idx').on(t.outreachSessionId),
  }),
);

export const actionStatusEnum = pgEnum('action_status', ['started', 'succeeded', 'failed']);

/** One row per execute() attempt. The idempotency key makes a completed side effect unrepeatable. */
export const actions = pgTable(
  'actions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reviewItemId: uuid('review_item_id')
      .notNull()
      .references(() => reviewItems.id, { onDelete: 'cascade' }),
    pluginId: text('plugin_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    status: actionStatusEnum('status').notNull(),
    dryRun: boolean('dry_run').notNull(),
    result: jsonb('result'),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    executedAt: timestamp('executed_at', { withTimezone: true }),
  },
  (t) => ({
    keyUniq: uniqueIndex('actions_idempotency_key_uniq').on(t.idempotencyKey),
    reviewIdx: index('actions_review_item_idx').on(t.reviewItemId),
    executedIdx: index('actions_executed_idx').on(t.executedAt),
  }),
);

export const threadStateEnum = pgEnum('thread_state', ['sent', 'replied', 'bounced', 'closed']);

export const outreachThreads = pgTable(
  'outreach_threads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id').references(() => companies.id, { onDelete: 'set null' }),
    jobId: uuid('job_id').references(() => jobs.id, { onDelete: 'set null' }),
    /** The review item of the first email. */
    reviewItemId: uuid('review_item_id').references((): AnyPgColumn => reviewItems.id, { onDelete: 'set null' }),
    /** Gmail thread id, or `linkedin:<profile>` for LinkedIn conversations (see `channel`). */
    gmailThreadId: text('gmail_thread_id').notNull(),
    /** Phase 8/9: email | linkedin */
    channel: text('channel').notNull().default('email'),
    subject: text('subject').notNull(),
    /** RFC 5322 Message-IDs we sent, oldest first (for In-Reply-To / References). */
    messageIds: text('message_ids').array().notNull().default(sql`'{}'::text[]`),
    state: threadStateEnum('state').notNull().default('sent'),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }).notNull(),
    followupsSent: integer('followups_sent').notNull().default(0),
    nextFollowupAt: timestamp('next_followup_at', { withTimezone: true }),
    repliedAt: timestamp('replied_at', { withTimezone: true }),
    bouncedAt: timestamp('bounced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    gmailThreadUniq: uniqueIndex('outreach_threads_gmail_thread_uniq').on(t.gmailThreadId),
    stateIdx: index('outreach_threads_state_idx').on(t.state, t.nextFollowupAt),
  }),
);

/** Small key/value store for scheduler state (e.g. the next allowed send time). Never secrets. */
export const appState = pgTable('app_state', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Phase 4: tailored resumes
// ---------------------------------------------------------------------------

/** `overflow` (Phase 15): compiled but still > 1 page after every fit step; kept, never auto-used. */
export const resumeStatusEnum = pgEnum('resume_status', ['rendered', 'validation_failed', 'render_failed', 'overflow']);

/**
 * A grounded resume variant for one job. Bullets cite the profile fact ids they
 * came from; the validator rejects any claim not present in the source fact.
 * `pdfPath` is null when Typst wasn't available (or render failed) but the
 * bullets + validation report still live here so the user can see why.
 */
/**
 * Phase 16: what a variant is.
 *   generated = per-job tailor (Phase 15 path; also the fallback when the library is empty)
 *   combo     = a library resume: one project combination, skills tailored to its projects
 *   base      = a library resume from profile/resume/base/*.yaml (fixed selection, original skills)
 *   tailored  = a combo with the Technical Skills rewritten for one job
 */
export const resumeKindEnum = pgEnum('resume_kind', ['generated', 'combo', 'base', 'tailored']);

export const resumeVariants = pgTable(
  'resume_variants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Null for library resumes (combo/base), which belong to no job. */
    jobId: uuid('job_id').references(() => jobs.id, { onDelete: 'cascade' }),
    profileVersion: text('profile_version').notNull(),
    pluginId: text('plugin_id').notNull(),
    templateId: text('template_id').notNull(),
    /** Facts the LLM selected, in display order. */
    factIds: text('fact_ids').array().notNull().default(sql`'{}'::text[]`),
    /** Rendered bullets: [{ factId, text, section }, ...] (jsonb for forward compat). */
    bullets: jsonb('bullets').notNull(),
    /** Headline fields (summary, headline, selected skills) the LLM wrote. */
    header: jsonb('header').notNull(),
    /** [{ factId, text, status: ok|warning|error, issues: string[] }, ...]. */
    validationReport: jsonb('validation_report').notNull(),
    status: resumeStatusEnum('status').notNull(),
    /** Absolute PDF path on disk (served through the API). Null when render failed or Typst missing. */
    pdfPath: text('pdf_path'),
    pdfBytes: integer('pdf_bytes'),
    provider: text('provider'),
    model: text('model'),
    error: text('error'),
    /** Self-reported LLM confidence 0..1 (penalised by the validator); the autopilot gates on this. */
    confidence: real('confidence'),
    /** Phase 15 one-page fit: { fontPt, linespread, shortenedBullets[], rounds, compiles, pages }. */
    fit: jsonb('fit'),
    // Phase 16: resume library.
    kind: resumeKindEnum('kind').notNull().default('generated'),
    /** Sorted selected block ids joined with '+' (combo/base/tailored). */
    comboKey: text('combo_key'),
    /** Human label: "FlashSeat + CRDT + DrillMirror", or the base resume's name. */
    label: text('label'),
    /** tailored → the combo it was built from. */
    parentVariantId: uuid('parent_variant_id').references((): AnyPgColumn => resumeVariants.id, { onDelete: 'set null' }),
    /** Retired library resumes are never reused; rows and PDFs stay so past sends still resolve. */
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    /** AtsScore against its own job (generated/tailored), under that job's ATS. */
    atsScore: jsonb('ats_score'),
    /** Text extracted from the PDF (what an ATS sees); cached for scoring. */
    resumeText: text('resume_text'),
    /** Embedding of resumeText (bge, normalised). */
    embedding: vector('embedding', { dimensions: EMBEDDING_DIM }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    jobIdx: index('resume_variants_job_idx').on(t.jobId, t.createdAt),
    libraryIdx: index('resume_variants_library_idx').on(t.kind, t.retiredAt),
  }),
);

/**
 * Phase 16: the resume the selector decided a job should use (library combo
 * as-is, or its per-job tailored version). Every consumer (apply, outreach
 * attachments, sequencer) resolves a job's resume through this row first.
 */
export const jobResume = pgTable('job_resume', {
  jobId: uuid('job_id')
    .primaryKey()
    .references(() => jobs.id, { onDelete: 'cascade' }),
  variantId: uuid('variant_id')
    .notNull()
    .references(() => resumeVariants.id, { onDelete: 'cascade' }),
  /** The library resume the decision started from (null when generated from scratch). */
  comboVariantId: uuid('combo_variant_id').references(() => resumeVariants.id, { onDelete: 'set null' }),
  selectorScore: real('selector_score'),
  /** { candidates: [{ variantId, similarity, ats, score }], comboAts, tailoredAts, kept, weakFit } */
  decision: jsonb('decision').notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Phase 16: job categories the library is benchmarked against ("SWE intern", "AI/ML engineer"). */
export const resumeBenchmarkCategories = pgTable('resume_benchmark_categories', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  /** A job title must contain one of these (case-insensitive) to be auto-picked. */
  titleKeywords: text('title_keywords').array().notNull().default(sql`'{}'::text[]`),
  /** …and none of these. */
  excludeKeywords: text('exclude_keywords').array().notNull().default(sql`'{}'::text[]`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Phase 16: the benchmark JDs per category. `pinned` = chosen by the user (auto-pick never replaces it). */
export const resumeBenchmarkJobs = pgTable(
  'resume_benchmark_jobs',
  {
    categoryId: text('category_id')
      .notNull()
      .references(() => resumeBenchmarkCategories.id, { onDelete: 'cascade' }),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    pinned: boolean('pinned').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.categoryId, t.jobId] }) }),
);

/** Phase 16: one library resume × one benchmark JD, scored under every ATS profile. */
export const resumeBenchmarkScores = pgTable(
  'resume_benchmark_scores',
  {
    variantId: uuid('variant_id')
      .notNull()
      .references(() => resumeVariants.id, { onDelete: 'cascade' }),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    /** { [atsType]: { score, coverage, hardMissing[] } } */
    scores: jsonb('scores').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.variantId, t.jobId] }) }),
);

// ---------------------------------------------------------------------------
// Phase 12: autopilot sequencing (referral-first, apply-on-deadline)
// ---------------------------------------------------------------------------

export const pipelineStateEnum = pgEnum('pipeline_state', ['candidate', 'referral_pending', 'ready_to_apply', 'applied', 'expired', 'failed']);

/**
 * One row per job the sequencer has taken on. Transitions are guarded
 * (`where state = from`) so a restarted run never repeats a step; the full
 * history lives in `events` (kind = pipeline.transition, subject = job).
 */
export const jobPipelineState = pgTable(
  'job_pipeline_state',
  {
    jobId: uuid('job_id')
      .primaryKey()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    state: pipelineStateEnum('state').notNull(),
    enteredStateAt: timestamp('entered_state_at', { withTimezone: true }).notNull().defaultNow(),
    /** Last transition reason, counts, review item ids, manual flags. */
    metadata: jsonb('metadata').notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    stateIdx: index('job_pipeline_state_state_idx').on(t.state, t.enteredStateAt),
  }),
);

// ---------------------------------------------------------------------------
// Phase 22: orchestrator incidents
// ---------------------------------------------------------------------------

/**
 * One problem the monitor found, from detection to resolution. `fingerprint` is
 * "<check>:<subject>"; at most one unresolved incident per fingerprint. The
 * actions taken, expert plans and code fixes are appended to `log`.
 */
export const incidents = pgTable(
  'incidents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    checkId: text('check_id').notNull(),
    fingerprint: text('fingerprint').notNull(),
    /** open | acting | verifying | resolved | escalated */
    status: text('status').notNull().default('open'),
    severity: text('severity').notNull(),
    summary: text('summary').notNull(),
    expert: text('expert'),
    diagnosis: text('diagnosis'),
    /** The finding's latest data (counts, ids, failure capture paths). */
    data: jsonb('data').notNull().default(sql`'{}'::jsonb`),
    /** Append-only: plans, actions and their results, code fixes, reverts. */
    log: jsonb('log').notNull().default(sql`'[]'::jsonb`),
    /** Failed fix attempts (a second one escalates to the user). */
    attempts: integer('attempts').notNull().default(0),
    /** Newest evidence the check saw (e.g. the latest failure). */
    evidenceAt: timestamp('evidence_at', { withTimezone: true }),
    /** When the last action was taken; evidence newer than this means it didn't help. */
    actedAt: timestamp('acted_at', { withTimezone: true }),
    /** A merged code fix is watched until this moment. */
    verifyUntil: timestamp('verify_until', { withTimezone: true }),
    llmCostUsd: real('llm_cost_usd').notNull().default(0),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => ({
    openFingerprint: uniqueIndex('incidents_open_fingerprint_uniq').on(t.fingerprint).where(sql`status <> 'resolved'`),
    statusIdx: index('incidents_status_idx').on(t.status, t.updatedAt),
  }),
);

// ---------------------------------------------------------------------------
// Chatbot: conversations with the Claude Code-powered assistant
// ---------------------------------------------------------------------------

export const chatSessions = pgTable('chat_sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: text('title').notNull(),
  /** Claude Code's own session id, for --resume. */
  claudeSessionId: text('claude_session_id'),
  /** idle | running */
  status: text('status').notNull().default('idle'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    /** user | assistant | tool | system */
    role: text('role').notNull(),
    content: text('content').notNull(),
    /** tool name + input, cost, code-change result, … */
    meta: jsonb('meta').notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    sessionIdx: index('chat_messages_session_idx').on(t.sessionId, t.createdAt),
  }),
);

// ---------------------------------------------------------------------------
// Phase 24: the sent-mail log
// ---------------------------------------------------------------------------

export const sentEmailStatusEnum = pgEnum('sent_email_status', ['queued', 'sent', 'dry_run', 'scheduled', 'cancelled', 'failed', 'bounced', 'standby']);

/**
 * Every email Quarry sends (compose, outreach, referral asks, follow-ups), with
 * what went out and, for compose mails, everything the user put in. One row per
 * review item; a scheduled mail moves scheduled -> sent | cancelled.
 */
export const sentEmails = pgTable(
  'sent_emails',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reviewItemId: uuid('review_item_id').references(() => reviewItems.id, { onDelete: 'set null' }),
    /** The review kind that produced it: compose | outreach | referral_ask | followup. */
    source: text('source').notNull(),
    status: sentEmailStatusEnum('status').notNull(),
    fromAddress: text('from_address'),
    toAddress: text('to_address').notNull(),
    toName: text('to_name'),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    /** [{ filename, contentType, size, sha256, path }] — `path` is the kept copy. */
    attachments: jsonb('attachments').notNull().default(sql`'[]'::jsonb`),
    /** RFC 5322 Message-ID we set. */
    messageId: text('message_id'),
    gmailId: text('gmail_id'),
    gmailThreadId: text('gmail_thread_id'),
    /** Scheduled mails: the Gmail draft the Apps Script sends. */
    gmailDraftId: text('gmail_draft_id'),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    companyId: uuid('company_id').references(() => companies.id, { onDelete: 'set null' }),
    jobId: uuid('job_id').references(() => jobs.id, { onDelete: 'set null' }),
    threadId: uuid('thread_id').references(() => outreachThreads.id, { onDelete: 'set null' }),
    /** Compose: one id per Send click, shared by every recipient of a batch. */
    batchKey: uuid('batch_key'),
    /** What the user gave: the compose form, notes, both variants, the pick. Outreach: the draft's grounding. */
    input: jsonb('input').notNull().default(sql`'{}'::jsonb`),
    /** The draft as generated, before the user's edits. */
    original: jsonb('original'),
    dryRun: boolean('dry_run').notNull().default(false),
    error: text('error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** Bounce backfill: when the recipient's server refused it (DSN found in Gmail). */
    bouncedAt: timestamp('bounced_at', { withTimezone: true }),
    /** Short reason from the bounce (e.g. "Address not found"). */
    bounceReason: text('bounce_reason'),
    /** The standby mail that was scheduled in this bounced mail's slot. */
    replacedBy: uuid('replaced_by'),
    /** On a promoted standby mail: the bounced mail it replaced. */
    replaces: uuid('replaces'),
    /** Standby: preferred when a mail to this recipient domain bounces (lower-case). */
    standbyForDomain: text('standby_for_domain'),
    /** Standby: lower goes first; ties by created_at. */
    standbyRank: integer('standby_rank'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    reviewUniq: uniqueIndex('sent_emails_review_item_uniq').on(t.reviewItemId),
    bouncedIdx: index('sent_emails_bounced_at_idx').on(t.bouncedAt),
    createdIdx: index('sent_emails_created_idx').on(t.createdAt),
    toIdx: index('sent_emails_to_idx').on(sql`lower(${t.toAddress})`),
    statusIdx: index('sent_emails_status_idx').on(t.status),
  }),
);

/** Phase 25: postings the user dropped from the unclear-location bucket; ingest skips these fingerprints. */
export const dismissedJobs = pgTable('dismissed_jobs', {
  fingerprint: text('fingerprint').primaryKey(),
  company: text('company').notNull(),
  title: text('title').notNull(),
  locations: text('locations').array().notNull().default(sql`'{}'::text[]`),
  dismissedAt: timestamp('dismissed_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Outreach import: drafting sessions over an imported list
// ---------------------------------------------------------------------------

export const outreachSessionStatusEnum = pgEnum('outreach_session_status', ['draft', 'drafting', 'review', 'done', 'ready']);

/**
 * One drafting session over companies from an outreach import: every mail in it
 * goes out from one Gmail account (`sending_account`, an address).
 * `import_id` names a folder under `data/imports/`, not a row, so it has no FK.
 */
export const outreachSessions = pgTable('outreach_sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  importId: uuid('import_id').notNull(),
  sendingAccount: text('sending_account').notNull(),
  companyIds: uuid('company_ids').array().notNull(),
  status: outreachSessionStatusEnum('status').notNull().default('draft'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const outreachSessionCompanyStatusEnum = pgEnum('outreach_session_company_status', ['pending', 'running', 'done', 'failed']);

/**
 * Drafting progress of one company in a session: what the research found, which
 * resume was built for it and why it failed. A restart continues from these rows.
 */
export const outreachSessionCompanies = pgTable(
  'outreach_session_companies',
  {
    sessionId: uuid('session_id')
      .notNull()
      .references(() => outreachSessions.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    status: outreachSessionCompanyStatusEnum('status').notNull().default('pending'),
    /** The company research (website pages + web search); null until done. */
    research: jsonb('research'),
    resumeVariantId: uuid('resume_variant_id').references(() => resumeVariants.id, { onDelete: 'set null' }),
    error: text('error'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.sessionId, t.companyId] }) }),
);
