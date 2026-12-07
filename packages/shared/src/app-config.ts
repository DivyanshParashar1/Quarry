import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { ConfigError } from './errors.js';

// Optional config.yaml at the repo root: per-task LLM routing and per-plugin
// config. Secrets never go here; they stay in .env.

export const LLM_PROVIDERS = ['claude-code', 'openrouter', 'codex', 'antigravity'] as const;
export type LLMProviderName = (typeof LLM_PROVIDERS)[number];

const routeSchema = z
  .object({ provider: z.enum(LLM_PROVIDERS).optional(), model: z.string().min(1).optional() })
  .strict();
export type LLMRouteOverride = z.infer<typeof routeSchema>;

export const benchmarkCategorySchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    label: z.string().min(1),
    titleKeywords: z.array(z.string().min(1)).min(1),
    excludeKeywords: z.array(z.string().min(1)).default([]),
  })
  .strict();
export type BenchmarkCategoryConfig = z.infer<typeof benchmarkCategorySchema>;

export const DEFAULT_BENCHMARK_CATEGORIES: BenchmarkCategoryConfig[] = [
  {
    id: 'swe-intern',
    label: 'SWE intern',
    titleKeywords: ['software engineer intern', 'software engineering intern', 'software developer intern', 'swe intern', 'sde intern', 'backend intern', 'full stack intern', 'full-stack intern'],
    excludeKeywords: ['senior', 'staff', 'principal', 'manager'],
  },
  {
    id: 'ai-engineer',
    label: 'AI/ML engineer',
    titleKeywords: ['ai engineer', 'ml engineer', 'machine learning engineer', 'llm engineer', 'applied ai', 'genai', 'generative ai', 'ai/ml'],
    excludeKeywords: ['senior', 'staff', 'principal', 'manager', 'director', 'phd', 'architect'],
  },
];

export const resumesConfigSchema = z
  .object({
    /** Projects in every library combo (every subset of exactly this many). */
    projectsPerResume: z.number().int().min(1).max(10).default(3),
    selector: z
      .object({
        /** Combined score = similarity·w + ats·(1−w); similarity rescaled to 0–100. */
        similarityWeight: z.number().min(0).max(1).default(0.4),
        /** Cosine at/below `low` → 0, at/above `high` → 100. */
        similarityLow: z.number().min(-1).max(1).default(0.5),
        similarityHigh: z.number().min(-1).max(1).default(0.9),
        /** Below this, the decision is flagged as a weak fit (nothing is blocked). */
        threshold: z.number().min(0).max(100).default(75),
        /** Scores within this many points count as a tie; benchmark averages break it. */
        tieMargin: z.number().min(0).max(20).default(1),
      })
      .strict()
      .default({}),
    benchmarks: z
      .object({
        perCategory: z.number().int().min(1).max(20).default(5),
        /** Seeded into the DB once; edit them on the Resumes page afterwards. */
        categories: z.array(benchmarkCategorySchema).default(DEFAULT_BENCHMARK_CATEGORIES),
      })
      .strict()
      .default({}),
  })
  .strict();
export type ResumesConfig = z.infer<typeof resumesConfigSchema>;

export const orchestratorConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    /** Run a monitor pass this often (plus on failure events). */
    intervalMinutes: z.number().int().min(1).max(240).default(15),
    /** LLM spend per calendar day (UTC); above it LLM steps pause until tomorrow and experts stop. null = no budget (e.g. a Claude Code subscription). */
    dailyLlmBudgetUsd: z.number().min(0).nullable().default(5),
    /** Gated code fixes (Claude Code in a worktree; typecheck + lint + tests; protected paths refused). */
    autoFix: z.boolean().default(true),
    maxCodeFixesPerDay: z.number().int().min(0).max(20).default(3),
    /** After a merged fix, watch the failing check this long; a regression reverts the merge. */
    verifyWindowMin: z.number().int().min(1).default(60),
    /** Thresholds of the deterministic monitor. */
    checks: z
      .object({
        /** Consecutive failed fetches of one board. */
        sourceErrorStreak: z.number().int().min(1).default(3),
        /** Failed / unrecognised applications of one actor in 24 h. */
        applyFailures: z.number().int().min(1).default(2),
        /** Hours a job may sit in a pipeline state before it is "stuck". */
        stuckHours: z
          .object({ referral_pending: z.number().positive().default(96), ready_to_apply: z.number().positive().default(48) })
          .strict()
          .default({}),
        /** Pending review items. */
        reviewBacklog: z.number().int().min(1).default(300),
        /** Bounces / sends over 7 days (with at least minSends sends). */
        bounceRate: z.number().min(0).max(1).default(0.15),
        minSends: z.number().int().min(1).default(10),
        /** Plugin errors of one kind in 24 h (resume fit, tailoring). */
        stageFailures: z.number().int().min(1).default(5),
      })
      .strict()
      .default({}),
    codeFix: z
      .object({
        /** The Claude Code CLI. */
        command: z.string().default('claude'),
        model: z.string().optional(),
        timeoutMin: z.number().int().min(1).max(180).default(30),
        /** Run in the worktree before Claude (dependencies). */
        setup: z.array(z.array(z.string()).min(1)).default([['pnpm', 'install', '--frozen-lockfile', '--prefer-offline']]),
        /** All must pass before a merge. */
        gates: z.array(z.array(z.string()).min(1)).default([['pnpm', 'typecheck'], ['pnpm', 'lint'], ['pnpm', 'test']]),
      })
      .strict()
      .default({}),
  })
  .strict();
export type OrchestratorConfig = z.infer<typeof orchestratorConfigSchema>;

/** The chatbot: Claude Code with the product's MCP tools, the web, scripts, and gated code changes. */
export const chatConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    /** Claude Code model for chat (default: the CLI's default). */
    model: z.string().optional(),
    timeoutMin: z.number().int().min(1).max(240).default(30),
    maxConcurrent: z.number().int().min(1).max(10).default(2),
    /** Merge code changes that pass the gates (false = keep them on a branch for you). */
    mergeCodeChanges: z.boolean().default(true),
    /** Run once in a new chat's working copy. */
    setup: z.array(z.array(z.string()).min(1)).default([['pnpm', 'install', '--frozen-lockfile', '--prefer-offline']]),
    gates: z.array(z.array(z.string()).min(1)).default([['pnpm', 'typecheck'], ['pnpm', 'lint'], ['pnpm', 'test']]),
  })
  .strict();
export type ChatConfig = z.infer<typeof chatConfigSchema>;

export const appConfigSchema = z
  .object({
    llm: z
      .object({
        tasks: z
          .object({
            match: routeSchema.optional(),
            tailor: routeSchema.optional(),
            outreach: routeSchema.optional(),
            extract: routeSchema.optional(),
            research: routeSchema.optional(),
            orchestrator: routeSchema.optional(),
          })
          .strict()
          .default({}),
      })
      .strict()
      .default({}),
    embeddings: z
      .object({
        model: z.string().default('Xenova/bge-small-en-v1.5'),
        /** Where model files are cached; defaults to transformers.js' own cache. */
        cacheDir: z.string().optional(),
      })
      .strict()
      .default({}),
    /**
     * Outreach policy. PLAN-phases-6-13 (user-approved): no global daily cap and
     * no per-company weekly cap by default; the product throttles are the
     * per-contact cooldown and the per-job referral cap, plus the sender's own
     * technical limit. Setting dailyCap / perCompanyPerWeek re-enables those caps.
     */
    outreach: z
      .object({
        /** Optional product cap on real emails per rolling 24h. null = no cap. */
        dailyCap: z.number().int().min(0).nullable().default(null),
        /** Optional cap on distinct people emailed at one company per 7 days. null = no cap. */
        perCompanyPerWeek: z.number().int().min(1).nullable().default(null),
        /** Technical sender limit (Gmail allows ~500/day on consumer accounts); not a product cap. */
        senderDailyLimit: z.number().int().min(1).default(400),
        /** Default number of referral asks per job (a batch can override it). */
        perJobReferralCap: z.number().int().min(1).max(100).default(10),
        /** A person is never asked twice within this many days, across all jobs and channels. */
        perContactCooldownDays: z.number().int().min(0).default(30),
        /** Below this email confidence a contact is asked on LinkedIn instead (if they have a profile). */
        referralMinEmailConfidence: z.number().min(0).max(1).default(0.3),
        /** Random gap between two real sends, in minutes [min, max]. */
        spacingMinutes: z
          .tuple([z.number().min(0), z.number().min(0)])
          .default([4, 11])
          .refine(([a, b]) => a <= b, 'min must be <= max'),
        /** Days to wait before follow-up 1, 2, ... (length caps the number of follow-ups). Phase 18: one, after 24 h. */
        followupDays: z.array(z.number().positive()).max(5).default([1]),
        /** Hard ceiling on follow-ups per thread. */
        maxFollowups: z.number().int().min(0).max(5).default(1),
        /**
         * Pacing for scheduled sends (deliverability, user-approved 2026-11-17).
         * A hard local-time window, ceilings per hour / day / recipient domain,
         * and a random gap between mails; slots are picked at random inside the
         * window, never outside it. See `packages/core/src/pacing.ts`.
         */
        pacing: z
          .object({
            /**
             * Off by default, like the other product caps: the shipped
             * behaviour stays `spacingMinutes` with no window. This machine's
             * `config.yaml` turns it on. On, it governs both send paths.
             */
            enabled: z.boolean().default(false),
            /** IANA zone the window below is written in. */
            timezone: z.string().min(1).default('Asia/Kolkata'),
            /** Hard boundary, local `HH:MM`. Nothing is ever scheduled outside it. */
            windowLocal: z
              .tuple([z.string().regex(/^\d{2}:\d{2}$/), z.string().regex(/^\d{2}:\d{2}$/)])
              .default(['09:30', '18:30'])
              .refine(([a, b]) => a < b, 'the window must open before it closes'),
            /** Allowed weekdays, 1 = Monday … 7 = Sunday. */
            days: z.array(z.number().int().min(1).max(7)).min(1).default([1, 2, 3, 4, 5]),
            /** Ceiling on mails per local day. */
            maxPerDay: z.number().int().min(1).default(30),
            /** Ceiling on mails in any rolling 60 minutes. */
            maxPerHour: z.number().int().min(1).default(5),
            /** Random gap between consecutive mails, in minutes [min, max]. */
            gapMinutes: z
              .tuple([z.number().min(1), z.number().min(1)])
              .default([8, 24])
              .refine(([a, b]) => a <= b, 'min must be <= max'),
            /** Ceiling on mails to one recipient domain per local day. */
            perDomainPerDay: z.number().int().min(1).default(3),
            /** Minimum gap between two mails to the same recipient domain, in minutes. */
            perDomainGapMinutes: z.number().int().min(0).default(45),
            /** Slots round up to this; match the Apps Script trigger interval (5 min). */
            gridMinutes: z.number().int().min(1).max(60).default(5),
            /** Daily ceilings for the first sending days, lowest first. Empty = no ramp. */
            warmupPerDay: z.array(z.number().int().min(1)).max(30).default([15, 18, 21, 24, 27]),
            /** A slot is never less than this many minutes from now. */
            leadMinutes: z.number().int().min(0).default(10),
            /** How many days ahead a batch may spill before the rest is refused. */
            maxDaysAhead: z.number().int().min(0).max(30).default(7),
          })
          .strict()
          .default({}),
        /**
         * Bounce backfill: when a compose mail bounces (address not found), one
         * pre-approved standby mail is scheduled in its place from the same
         * account, under the same pacing. Off by default.
         */
        backfill: z
          .object({
            enabled: z.boolean().default(false),
            /** Ceiling on backfills per local day per sending account. */
            maxPerDay: z.number().int().min(0).default(10),
          })
          .strict()
          .default({}),
      })
      .strict()
      .default({}),
    /** Headline shown on tailored resumes (name, contact line, headline). Never auto-invented. */
    resume: z
      .object({
        name: z.string().default(''),
        contact: z.string().default(''),
        headline: z.string().default(''),
      })
      .strict()
      .default({}),
    /** Autopilot: LLM-in-the-loop runner. Only confused items (below the floors) escalate to review. */
    autopilot: z
      .object({
        enabled: z.boolean().default(false),
        /** Min overall match score; below this the autopilot ignores the job. */
        minMatchScore: z.number().int().min(0).max(100).default(70),
        /** Per-stage self-reported confidence floors; failing any one escalates (pending in review). */
        confidenceFloor: z
          .object({
            match: z.number().min(0).max(1).default(0.75),
            tailor: z.number().min(0).max(1).default(0.75),
            outreach: z.number().min(0).max(1).default(0.8),
            /** LLM-written application answers: every one must clear this for the application to auto-approve. */
            answers: z.number().min(0).max(1).default(0.85),
          })
          .strict()
          .default({}),
        /** Min contact.email_confidence before the autopilot will auto-approve to that address. */
        minEmailConfidence: z.number().min(0).max(1).default(0.6),
        /** Max review items the autopilot may auto-approve per rolling 24h. */
        maxAutoApprovesPerDay: z.number().int().min(0).max(100).default(10),
        /** How many top-ranked candidates to walk per run. */
        candidateBatch: z.number().int().min(1).max(100).default(20),
        /**
         * Phase 12: `referrals` = the sequencer (match → tailor → fan out referral
         * asks → wait → apply); `single_email` = the Phase 4.5 one-email-per-job loop.
         */
        strategy: z.enum(['referrals', 'single_email']).default('referrals'),
        /** Wait this long after the first ask before moving on to applying (unless someone replies first). */
        referralWaitDays: z.number().min(0).default(2),
        /** Apply right away when the inferred deadline is closer than this. */
        deadlineImminentDays: z.number().min(0).default(3),
        /** Jobs allowed in referral_pending at once (high: volume is the goal). */
        maxConcurrentJobs: z.number().int().min(1).default(50),
        /** Asks per job the sequencer fans out (defaults to outreach.perJobReferralCap when null). */
        referralsPerJob: z.number().int().min(1).max(50).nullable().default(null),
        /** Auto-approve referral asks whose draft confidence clears confidenceFloor.outreach. */
        autoApproveReferrals: z.boolean().default(true),
        /** Budget for auto-approved referral asks per rolling 24h (an autopilot budget, not a send cap). */
        maxAutoApprovedAsksPerDay: z.number().int().min(0).default(200),
        /** Never auto-submit applications by default: the apply item waits for you. */
        autoApproveApplications: z.boolean().default(false),
        /**
         * Phase 14 backpressure: while this many review items are pending, the
         * sequencer admits no new jobs and fans out no new asks (everything
         * already in flight keeps moving). null = never pause.
         */
        maxPendingReviews: z.number().int().min(1).nullable().default(300),
      })
      .strict()
      .default({}),
    /** Deadline inference (Phase 10). Each estimate is one web-searching LLM call. */
    deadlines: z
      .object({
        /** Only jobs the matcher scored at least this high get an estimate. */
        minMatchScore: z.number().int().min(0).max(100).default(60),
        /** Re-estimate after this many days. */
        staleDays: z.number().int().min(1).default(14),
        /** Max estimates per run. */
        batchSize: z.number().int().min(1).max(200).default(20),
        /** A passed deadline closes the job only at or above this confidence… */
        expireMinConfidence: z.number().min(0).max(1).default(0.6),
        /** …and only this many days after the date. */
        expireGraceDays: z.number().int().min(0).default(1),
        /** Server: run the estimator daily (costs LLM calls). */
        nightly: z.boolean().default(false),
      })
      .strict()
      .default({}),
    /** LinkedIn (Phase 8/9). Also gated by LINKEDIN_ENABLED=true and a live run. */
    linkedin: z
      .object({
        /** Technical safeguard for a new account (LinkedIn's soft limit); not a product cap. */
        dailyConnectionCap: z.number().int().min(1).max(100).default(25),
        /** Minimum gap between two people searches. */
        searchIntervalSeconds: z.number().int().min(10).default(60),
        /** Random pause between actions, seconds [min, max]. */
        actionGapSeconds: z
          .tuple([z.number().min(0), z.number().min(0)])
          .default([45, 120])
          .refine(([a, b]) => a <= b, 'min must be <= max'),
        /** First cool-down after a warning/captcha page; doubles on each repeat. */
        cooldownMinutes: z.number().int().min(1).default(60),
        /** People-search title keywords for referral candidates. */
        searchKeywords: z.array(z.string()).default(['software engineer', 'SDE', 'developer']),
        /** Profiles to collect per company per run. */
        profilesPerCompany: z.number().int().min(1).max(50).default(15),
      })
      .strict()
      .default({}),
    /** Company discovery (Phase 6/13): list crawlers + discover_ats. */
    discovery: z
      .object({
        /** Detections below this confidence are reported but not saved as boards. */
        minConfidence: z.number().min(0).max(1).default(0.5),
        /** Per-list settings, keyed by list id (yc, gcc-journal, wellfound, internshala, hirect). */
        lists: z
          .record(
            z.string(),
            z
              .object({
                enabled: z.boolean().default(true),
                /** Pages to crawl (LLM-extracted lists) or the JSON feed (yc). */
                urls: z.array(z.string().url()).optional(),
                /** yc: keep companies whose regions include one of these. */
                regions: z.array(z.string()).optional(),
                /** Max new companies per run from this list. */
                maxNew: z.number().int().positive().optional(),
              })
              .strict(),
          )
          .default({}),
        /** Phase 13: show a dashboard banner when one day adds more than this many companies. */
        alertThreshold: z.number().int().positive().default(40),
        /** Phase 13: re-check each company's ATS this often. */
        recheckDays: z.number().int().positive().default(30),
        /** Phase 13: run the nightly discovery loop (server, MODE=live not required: it only reads public pages). On since Phase 18. */
        nightly: z.boolean().default(true),
      })
      .strict()
      .default({}),
    /**
     * Phase 18: the sweeper — one idempotent pass on server start and hourly. Free steps (board
     * fetch, alerts, reply tracking, deadline expiry) always run; LLM steps only with autopilot.enabled.
     */
    sweeper: z
      .object({
        /** Run the sweep every this many minutes (a divisor of 60, or 60). */
        intervalMinutes: z
          .number()
          .int()
          .refine((n) => n === 60 || (n > 0 && n < 60 && 60 % n === 0), 'must be 60 or divide 60 (1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30)')
          .default(60),
        /** Re-fetch a board when its last fetch is older than this. */
        fetchEveryHours: z.number().positive().max(168).default(6),
        /** Run one sweep as soon as the server starts (catch-up after downtime). */
        runOnStart: z.boolean().default(true),
        /** Max jobs scored by the LLM matcher per sweep. */
        matchLimit: z.number().int().min(1).max(1000).default(150),
      })
      .strict()
      .default({}),
    /** Phase 16: resume library (combos up front), per-job selector, benchmarks. */
    resumes: resumesConfigSchema.default({}),
    /** Phase 22: the orchestrator — health checks, expert diagnosis, ops actions, gated code fixes. */
    orchestrator: orchestratorConfigSchema.default({}),
    chat: chatConfigSchema.default({}),
    /** Keyed by plugin id; validated by each plugin's own configSchema at load time. */
    plugins: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  })
  .strict();
export type AppConfig = z.infer<typeof appConfigSchema>;

export function parseAppConfig(raw: unknown, source = 'config'): AppConfig {
  const parsed = appConfigSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '<root>'}: ${i.message}`).join('\n');
    throw new ConfigError(`Invalid ${source}:\n${issues}`);
  }
  return parsed.data;
}

/** Load config.yaml (or the given path). A missing file means all defaults. */
export function loadAppConfig(path: string | null = findUp('config.yaml')): AppConfig {
  if (!path || !existsSync(path)) return parseAppConfig({});
  return parseAppConfig(parseYaml(readFileSync(path, 'utf8')), path);
}

/** Nearest file with this name in cwd or above, or null. */
export function findUp(name: string, from = process.cwd()): string | null {
  for (let dir = from; ; dir = dirname(dir)) {
    const f = join(dir, name);
    if (existsSync(f)) return f;
    if (dirname(dir) === dir) return null;
  }
}
