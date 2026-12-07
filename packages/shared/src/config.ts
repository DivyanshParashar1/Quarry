import { z } from 'zod';
import { LLM_PROVIDERS } from './app-config.js';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url(),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  MODE: z.enum(['dev', 'live']).default('dev'),

  LLM_PROVIDER: z.enum(LLM_PROVIDERS).default('claude-code'),

  CLAUDE_CLI_PATH: z.string().default('claude'),
  CLAUDE_DEFAULT_MODEL: z.string().default('claude-sonnet-4-6'),
  CLAUDE_CONCURRENCY: z.coerce.number().int().positive().default(2),
  CLAUDE_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),

  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
  OPENROUTER_DEFAULT_MODEL: z.string().default('anthropic/claude-sonnet-4'),

  OPENROUTER_CONCURRENCY: z.coerce.number().int().positive().default(4),
  OPENROUTER_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),

  /** OpenAI Codex CLI (`codex exec`). Model `default` = whatever ~/.codex/config.toml picks. */
  CODEX_CLI_PATH: z.string().default('codex'),
  CODEX_DEFAULT_MODEL: z.string().min(1).default('default'),
  CODEX_CONCURRENCY: z.coerce.number().int().positive().default(2),
  CODEX_TIMEOUT_MS: z.coerce.number().int().positive().default(180_000),

  /** Google Antigravity CLI (`agy -p`). Model `default` = the CLI's own pick (`agy models` lists slugs). */
  ANTIGRAVITY_CLI_PATH: z.string().default('agy'),
  ANTIGRAVITY_DEFAULT_MODEL: z.string().min(1).default('default'),
  ANTIGRAVITY_CONCURRENCY: z.coerce.number().int().positive().default(2),
  ANTIGRAVITY_TIMEOUT_MS: z.coerce.number().int().positive().default(180_000),

  GMAIL_CLIENT_ID: z.string().optional(),
  GMAIL_CLIENT_SECRET: z.string().optional(),
  GMAIL_REDIRECT_URI: z.string().url().default('http://127.0.0.1:53682/oauth2callback'),
  /**
   * Written by `quarry gmail auth`. Never logged. This is account `user1`;
   * further accounts live in GMAIL_REFRESH_TOKEN_2, _3, … (read with
   * `gmailAccountSlots`, since a zod object can't list open-ended keys).
   */
  GMAIL_REFRESH_TOKEN: z.string().optional(),
  /** Sending account when none is picked: an alias (`user2`) or an address. Default: user1 / the lowest slot. */
  GMAIL_DEFAULT_ACCOUNT: z.string().optional(),

  /**
   * Phase 8/9: LinkedIn automation runs only when this is true AND the run is
   * live (--live or MODE=live). Use a dedicated account (PLAN-phases-6-13).
   */
  LINKEDIN_ENABLED: z
    .enum(['true', 'false', '1', '0', ''])
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  /** Where the encrypted LinkedIn session lives (default data/linkedin/state.enc). */
  LINKEDIN_STATE_PATH: z.string().optional(),
  /** Key for the session file when no OS keychain is available (32+ chars). Never logged. */
  QUARRY_SESSION_KEY: z.string().min(32).optional(),
  /** Pre-rename name of QUARRY_SESSION_KEY, still honoured. */
  JOBFORGE_SESSION_KEY: z.string().min(32).optional(),
  /** Phase 22: ntfy topic URL (e.g. https://ntfy.sh/<secret-topic>) for problems only a human can fix. Never logged. */
  NTFY_URL: z.string().url().optional(),
  /** Show the browser (debugging / first login). */
  BROWSER_HEADLESS: z
    .enum(['true', 'false', '1', '0', ''])
    .default('true')
    .transform((v) => !(v === 'false' || v === '0')),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}

export function resetEnvCache(): void {
  cached = null;
}

/** One connected-or-configured Gmail account slot in .env (never log `refreshToken`). */
export interface GmailAccountSlot {
  /** `user1`, `user2`, … */
  alias: string;
  slot: number;
  refreshToken: string;
}

const SLOT_KEY_RE = /^GMAIL_REFRESH_TOKEN_(\d+)$/;

/** The .env key that holds slot `n`'s refresh token (`user1` keeps the original key). */
export function gmailSlotEnvKey(slot: number): string {
  if (!Number.isInteger(slot) || slot < 1) throw new Error(`invalid Gmail account slot ${slot}`);
  return slot === 1 ? 'GMAIL_REFRESH_TOKEN' : `GMAIL_REFRESH_TOKEN_${slot}`;
}

/**
 * Every Gmail account in the environment, lowest slot first: `user1` is
 * GMAIL_REFRESH_TOKEN, `userN` (N >= 2) is GMAIL_REFRESH_TOKEN_N. Gaps are
 * fine (1, 2, 5); empty values are skipped. Pass `process.env` (the parsed
 * Env drops the numbered keys).
 */
export function gmailAccountSlots(source: Record<string, string | undefined> = process.env): GmailAccountSlot[] {
  const out: GmailAccountSlot[] = [];
  const first = source.GMAIL_REFRESH_TOKEN?.trim();
  if (first) out.push({ alias: 'user1', slot: 1, refreshToken: first });
  for (const [key, value] of Object.entries(source)) {
    const m = SLOT_KEY_RE.exec(key);
    if (!m) continue;
    const slot = Number(m[1]);
    const token = value?.trim();
    // `_02` is not a second spelling of `_2`: only the canonical key counts.
    if (!Number.isSafeInteger(slot) || slot < 2 || !token || key !== gmailSlotEnvKey(slot)) continue;
    out.push({ alias: `user${slot}`, slot, refreshToken: token });
  }
  return out.sort((a, b) => a.slot - b.slot);
}
