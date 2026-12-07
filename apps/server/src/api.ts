import { existsSync } from 'node:fs';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import {
  appendEvent,
  decideJobScope,
  getActiveProfile,
  getJobDetail,
  lastEvent,
  listCompanyNames,
  listRankedJobs,
  llmUsageSummary,
  matchStats,
  type DB,
} from '@quarry/db';
import { ConfigError, logger, parseAppConfig, type AppConfig, type LLMClient, type Logger } from '@quarry/shared';
import { emitStage, OutreachError, type SweepResult, type SequencerDeps, type ApplyDeps, type DeadlineDeps, type LinkedInDeps, type PageFetcher, type AutopilotRunDeps, type OutreachDeps, type OutreachErrorCode, type TailorRunDeps } from '@quarry/core';
import { registerContactRoutes } from './routes-contacts.js';
import { registerLibraryRoutes } from './routes-library.js';
import { registerOutreachRoutes } from './routes-outreach.js';
import { registerProfileRoutes } from './routes-profile.js';
import { registerResumeRoutes } from './routes-resume.js';
import { registerOnboardingRoutes } from './routes-onboarding.js';
import { registerResumeBuilderRoutes } from './routes-resume-builder.js';
import { registerDiscoveryRoutes } from './routes-discovery.js';
import { registerUniverseRoutes } from './routes-universe.js';
import { registerReferralRoutes } from './routes-referrals.js';
import { registerApplyRoutes } from './routes-apply.js';
import { registerPipelineRoutes } from './routes-pipeline.js';
import { registerHealthRoutes } from './routes-health.js';
import { registerManualJobRoutes } from './routes-jobs-manual.js';
import { registerChatRoutes } from './chat-routes.js';
import { registerComposeRoutes } from './routes-compose.js';
import { registerOutreachImportRoutes } from './routes-outreach-import.js';
import type { ChatRunner } from './chat-runner.js';
import type { TickResult } from '@quarry/orchestrator';

// Read-only dashboard API (Phase 2). Nothing here causes an external side effect.

const csv = <T extends z.ZodTypeAny>(item: T) =>
  z
    .string()
    .optional()
    .transform((s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : undefined))
    .pipe(z.array(item).optional());

export const jobsQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    company: z.string().trim().max(200).optional(),
    location: z.string().trim().max(200).optional(),
    remote: csv(z.enum(['remote', 'hybrid', 'onsite'])),
    seniority: csv(z.string().max(20)),
    method: csv(z.enum(['llm', 'keyword', 'prefilter', 'filtered', 'unscored'])),
    minScore: z.coerce.number().int().min(0).max(100).optional(),
    sort: z.enum(['score', 'posted']).default('score'),
    closed: z
      .enum(['0', '1', 'true', 'false'])
      .optional()
      .transform((v) => v === '1' || v === 'true'),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
    /** Phase 25: India jobs (default) or the unclear-location review bucket. */
    scope: z.enum(['india', 'unclear']).default('india'),
  })
  .strict();
export type JobsQuery = z.input<typeof jobsQuerySchema>;

export interface ApiOptions {
  db: DB;
  log?: Logger;
  /** Built SPA (apps/web/dist); served at / when present. */
  webDir?: string;
  policy?: AppConfig['outreach'];
  outreachDeps?: () => Promise<OutreachDeps>;
  tailorDeps?: () => Promise<TailorRunDeps>;
  autopilotDeps?: () => Promise<AutopilotRunDeps>;
  /** LLM client built lazily for /api/profile/fix and /api/profile/import. */
  llm?: () => Promise<LLMClient>;
  /** Phase 18: run one sweep now (the server passes its sweep deps). */
  sweep?: () => Promise<SweepResult>;
  enqueueFetch?: (companySourceIds: string[]) => Promise<string[]>;
  profileDir?: string;
  /** Directory containing the resume manifest.yaml + blocks/*.tex. */
  resumeDir?: string;
  /** Full app config (discovery settings etc.); defaults when absent. */
  config?: AppConfig;
  /** Page fetcher for company discovery (robots-respecting). */
  pages?: () => PageFetcher;
  linkedinDeps?: () => Promise<LinkedInDeps>;
  linkedinEnabled?: boolean;
  deadlineDeps?: () => Promise<DeadlineDeps>;
  applyDeps?: () => Promise<ApplyDeps>;
  sequencerDeps?: () => Promise<SequencerDeps>;
  /** "Open prefilled form": a headed browser window on this machine. */
  openVisibleBrowser?: () => Promise<{ newPage(): Promise<import('@quarry/plugin-sdk').BrowserPage> }>;
  /** Where browser screenshots live (served read-only). */
  screenshotRoot?: string;
  /** Failed apply steps captured by the wizard actors (Phase 21; served read-only on attention items). */
  failureRoot?: string;
  /** Phase 22: one orchestrator pass. */
  runOrchestrator?: () => Promise<TickResult>;
  /** The chatbot (absent = chat API answers 503). */
  chat?: ChatRunner;
  /** Phase 24: where Compose uploads are kept (default data/compose-attachments). */
  composeAttachmentsDir?: string;
  /** Where outreach-import uploads are kept (default data/imports). */
  outreachImportsDir?: string;
  /** Queue the drafting job of an outreach session (the server's pg-boss). */
  enqueueDrafting?: (sessionId: string) => Promise<unknown>;
  /** MODE=live (the Compose page shows "Dry run" otherwise). */
  live?: boolean;
}

const OUTREACH_STATUS: Record<OutreachErrorCode, number> = {
  not_found: 404,
  invalid_state: 409,
  duplicate: 409,
  company_cap: 409,
  cooldown: 409,
  job_cap: 409,
  no_email: 422,
  contact_inactive: 422,
  no_profile: 422,
  job_closed: 422,
  account_conflict: 409,
};

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The API is for the local dashboard and MCP server only. Requests must name a
 * loopback host (defeats DNS rebinding), and anything that changes state must
 * carry `x-quarry: 1` from the same origin (defeats cross-site requests: a
 * foreign page can't set that header without a CORS preflight we never allow).
 */
export function requestGuard(host: string | undefined, method: string, origin: string | undefined, marker: unknown): string | null {
  const hostname = (host ?? '').replace(/:\d+$/, '');
  if (!LOOPBACK.has(hostname)) return 'host_not_allowed';
  if (method === 'GET' || method === 'HEAD') return null;
  if (marker !== '1') return 'missing_x_quarry_header';
  if (origin) {
    let o: URL;
    try {
      o = new URL(origin);
    } catch {
      return 'bad_origin';
    }
    const devServer = LOOPBACK.has(o.hostname) && o.port === '5173';
    if (o.host !== host && !devServer) return 'cross_origin';
  }
  return null;
}

export async function buildApi(opts: ApiOptions): Promise<FastifyInstance> {
  const app = Fastify({
    ...(opts.log ? { loggerInstance: opts.log as unknown as FastifyBaseLogger } : {}),
    disableRequestLogging: true,
  });
  const { db } = opts;

  app.addHook('onRequest', async (req, reply) => {
    const why = requestGuard(req.headers.host, req.method, req.headers.origin, req.headers['x-quarry']);
    if (why) return reply.status(403).send({ error: 'forbidden', reason: why });
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) {
      return reply.status(400).send({ error: 'bad_request', issues: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    }
    if (err instanceof OutreachError) return reply.status(OUTREACH_STATUS[err.code]).send({ error: err.code, message: err.message });
    if (err instanceof ConfigError) return reply.status(422).send({ error: 'invalid', message: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.status(status).send({ error: 'bad_request', message: (err as Error).message });
    if (status === 503) return reply.status(503).send({ error: 'unavailable', message: (err as Error).message });
    app.log.error({ err }, 'request failed');
    return reply.status(500).send({ error: 'internal_error' });
  });

  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/stats', async () => {
    const profile = await getActiveProfile(db);
    return {
      profile: profile ? { version: profile.version, facts: profile.facts.length, roles: profile.preferences.roles } : null,
      match: await matchStats(db, profile?.version ?? null),
      llm24h: await llmUsageSummary(db, new Date(Date.now() - 24 * 3600_000)),
    };
  });

  app.get('/api/profile', async (_req, reply) => {
    const p = await getActiveProfile(db);
    if (!p) return reply.status(404).send({ error: 'no_profile' });
    const { embedding: _e, ...rest } = p;
    return rest;
  });

  app.get('/api/companies', async () => ({ companies: await listCompanyNames(db) }));

  app.get('/api/jobs', async (req) => {
    const q = jobsQuerySchema.parse(req.query);
    const profile = await getActiveProfile(db);
    const { rows, total } = await listRankedJobs(db, {
      profileVersion: profile?.version ?? null,
      ...(q.q ? { q: q.q } : {}),
      ...(q.company ? { company: q.company } : {}),
      ...(q.location ? { location: q.location } : {}),
      ...(q.remote ? { remotePolicy: q.remote } : {}),
      ...(q.seniority ? { seniority: q.seniority } : {}),
      ...(q.method ? { methods: q.method } : {}),
      ...(q.minScore !== undefined ? { minScore: q.minScore } : {}),
      includeClosed: q.closed,
      sort: q.sort,
      limit: q.limit,
      offset: q.offset,
      scope: q.scope,
    });
    return { total, profileVersion: profile?.version ?? null, rows };
  });

  // Phase 25: keep an unclear-location job as an India job, or drop it for good.
  app.post('/api/jobs/:id/scope', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { decision } = z.object({ decision: z.enum(['india', 'drop']) }).strict().parse(req.body ?? {});
    const r = await decideJobScope(db, id, decision);
    if (!r) return reply.status(404).send({ error: 'not_found' });
    await appendEvent(db, { kind: `job.scope.${r}`, subjectType: 'job', subjectId: id, payload: { decision } });
    if (r === 'kept') emitStage({ kind: 'jobs.new', jobIds: [id] });
    return { result: r };
  });

  app.get('/api/jobs/:id', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const profile = await getActiveProfile(db);
    const job = await getJobDetail(db, id, profile?.version ?? null);
    if (!job) return reply.status(404).send({ error: 'not_found' });
    return job;
  });

  // 10MB cap on PDF uploads; small since we only accept resumes.
  await app.register(fastifyMultipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

  registerProfileRoutes(app, {
    db,
    ...(opts.profileDir ? { profileDir: opts.profileDir } : {}),
    ...(opts.llm ? { llm: opts.llm } : {}),
  });

  registerResumeRoutes(app, {
    ...(opts.resumeDir ? { resumeDir: opts.resumeDir } : {}),
  });

  registerResumeBuilderRoutes(app, { ...(opts.llm ? { llm: opts.llm } : {}), log: opts.log ?? logger });
  registerOnboardingRoutes(app, { ...(opts.llm ? { llm: opts.llm } : {}), log: opts.log ?? logger });

  registerOutreachRoutes(app, {
    db,
    policy: opts.policy ?? parseAppConfig({}).outreach,
    ...(opts.outreachDeps ? { outreachDeps: opts.outreachDeps } : {}),
    ...(opts.tailorDeps ? { tailorDeps: opts.tailorDeps } : {}),
    ...(opts.autopilotDeps ? { autopilotDeps: opts.autopilotDeps } : {}),
    ...(opts.deadlineDeps ? { deadlineDeps: opts.deadlineDeps } : {}),
    ...(opts.sequencerDeps ? { sequencerDeps: opts.sequencerDeps } : {}),
    strategy: (opts.config ?? parseAppConfig({})).autopilot.strategy,
    ...(opts.enqueueFetch ? { enqueueFetch: opts.enqueueFetch } : {}),
    ...(opts.profileDir ? { profileDir: opts.profileDir } : {}),
  });

  registerLibraryRoutes(app, { db, ...(opts.tailorDeps ? { tailorDeps: opts.tailorDeps } : {}) });

  registerComposeRoutes(app, {
    db,
    config: opts.config ?? parseAppConfig({}),
    ...(opts.outreachDeps ? { outreachDeps: opts.outreachDeps } : {}),
    ...(opts.llm ? { llm: opts.llm } : {}),
    ...(opts.pages ? { pages: opts.pages } : {}),
    attachmentsDir: opts.composeAttachmentsDir ?? 'data/compose-attachments',
    live: !!opts.live,
  });

  registerOutreachImportRoutes(app, {
    db,
    importsDir: opts.outreachImportsDir ?? 'data/imports',
    ...(opts.outreachDeps ? { outreachDeps: opts.outreachDeps } : {}),
    ...(opts.enqueueDrafting ? { enqueueDrafting: opts.enqueueDrafting } : {}),
  });

  registerContactRoutes(app, {
    db,
    policy: opts.policy ?? parseAppConfig({}).outreach,
    ...(opts.llm ? { llm: opts.llm } : {}),
    ...(opts.outreachDeps ? { outreachDeps: opts.outreachDeps } : {}),
  });

  // Phase 18: the sweeper — last run and "run now".
  app.get('/api/sweep', async () => ({ last: (await lastEvent(db, 'sweeper.ran')) ?? null, available: !!opts.sweep }));
  app.post('/api/sweep', async (_req, reply) => {
    if (!opts.sweep) return reply.status(503).send({ error: 'unavailable', message: 'the sweeper runs in the server process only' });
    return opts.sweep();
  });

  registerReferralRoutes(app, {
    db,
    config: opts.config ?? parseAppConfig({}),
    ...(opts.outreachDeps ? { outreachDeps: opts.outreachDeps } : {}),
    ...(opts.linkedinDeps ? { linkedinDeps: opts.linkedinDeps } : {}),
    linkedinEnabled: !!opts.linkedinEnabled,
  });

  registerPipelineRoutes(app, { db, ...(opts.sequencerDeps ? { sequencerDeps: opts.sequencerDeps } : {}), ...(opts.openVisibleBrowser ? { openVisibleBrowser: opts.openVisibleBrowser } : {}) });

  registerApplyRoutes(app, {
    db,
    ...(opts.applyDeps ? { applyDeps: opts.applyDeps } : {}),
    screenshotRoot: opts.screenshotRoot ?? 'data/screenshots',
    failureRoot: opts.failureRoot ?? 'data/apply-failures',
  });

  registerUniverseRoutes(app, { db });
  registerDiscoveryRoutes(app, {
    db,
    config: (opts.config ?? parseAppConfig({})).discovery,
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.pages ? { pages: opts.pages } : {}),
    ...(opts.llm ? { llm: opts.llm } : {}),
    ...(opts.enqueueFetch ? { enqueueFetch: opts.enqueueFetch } : {}),
  });

  registerManualJobRoutes(app, { db });
  registerChatRoutes(app, { db, ...(opts.chat ? { runner: opts.chat } : {}) });

  registerHealthRoutes(app, {
    db,
    budgetUsd: (opts.config ?? parseAppConfig({})).orchestrator.dailyLlmBudgetUsd,
    ...(opts.runOrchestrator ? { runOrchestrator: opts.runOrchestrator } : {}),
  });

  app.all('/api/*', async (_req, reply) => reply.status(404).send({ error: 'not_found' }));

  if (opts.webDir && existsSync(opts.webDir)) {
    // wildcard: files are looked up per request, so a `pnpm web:build` while the
    // server runs (new hashed bundle names) is picked up without a restart.
    await app.register(fastifyStatic, { root: opts.webDir, wildcard: true });
    // SPA fallback: every other non-API GET serves index.html. A missing bundle
    // must 404, not get index.html (the browser rejects HTML as a script: white screen).
    app.setNotFoundHandler((req, reply) =>
      req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/assets/')
        ? reply.sendFile('index.html')
        : reply.status(404).send({ error: 'not_found' }),
    );
  }
  return app;
}
