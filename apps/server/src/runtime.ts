import { gmailAccountSlots, type AppConfig, type Env, type LLMClient, type Logger } from '@quarry/shared';
import { recordLlmCall, type DB } from '@quarry/db';
import { createLazyEmbedder } from '@quarry/embeddings';
import { createLLMFromConfig } from '@quarry/llm';
import { budgetGuardedLlm, connectGmailAccounts, createDnsResolver, GmailAccounts, type AutopilotRunDeps, type DomainRateLimiter, type OutreachDeps, type PluginRegistry, type TailorRunDeps } from '@quarry/core';
import type { GmailHandle } from '@quarry/plugin-sdk';

/**
 * Every Gmail account in .env (GMAIL_REFRESH_TOKEN = user1, GMAIL_REFRESH_TOKEN_N = userN).
 * One that fails to connect is listed with its error; the rest still work.
 * Numbered slots are read from process.env (the parsed Env only knows user1).
 */
export async function createGmailAccounts(env: Env, limiter: DomainRateLimiter, source: Record<string, string | undefined> = process.env): Promise<GmailAccounts> {
  if (!env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET) return new GmailAccounts([]);
  const slots = gmailAccountSlots({ ...source, ...(env.GMAIL_REFRESH_TOKEN ? { GMAIL_REFRESH_TOKEN: env.GMAIL_REFRESH_TOKEN } : {}) });
  return connectGmailAccounts({ clientId: env.GMAIL_CLIENT_ID, clientSecret: env.GMAIL_CLIENT_SECRET, redirectUri: env.GMAIL_REDIRECT_URI }, slots, limiter, {
    defaultAccount: env.GMAIL_DEFAULT_ACCOUNT ?? source.GMAIL_DEFAULT_ACCOUNT ?? null,
  });
}

/** Outreach deps built once, on first use (the LLM client and Gmail login are lazy). */
export function lazyOutreachDeps(o: {
  env: Env;
  config: AppConfig;
  db: DB;
  log: Logger;
  registry: PluginRegistry;
  limiter: DomainRateLimiter;
  gmail: GmailHandle | undefined;
  gmailAccounts?: GmailAccounts;
}): () => Promise<OutreachDeps> {
  let cached: OutreachDeps | null = null;
  return async () =>
    (cached ??= {
      db: o.db,
      registry: o.registry,
      log: o.log,
      limiter: o.limiter,
      dryRun: o.env.MODE !== 'live',
      policy: o.config.outreach,
      dns: createDnsResolver(),
      llm: createLLMFromConfig(o.env, o.config, { log: o.log, onCall: (rec) => recordLlmCall(o.db, rec) }),
      ...(o.gmail ? { gmail: o.gmail } : {}),
      ...(o.gmailAccounts ? { gmailAccounts: o.gmailAccounts } : {}),
    });
}

/** Tailor deps built once, on first use (needs the LLM and the Typst binary at render time). */
export function lazyTailorDeps(o: {
  env: Env;
  config: AppConfig;
  db: DB;
  log: Logger;
  registry: PluginRegistry;
  limiter: DomainRateLimiter;
}): () => Promise<TailorRunDeps> {
  let cached: TailorRunDeps | null = null;
  return async () =>
    (cached ??= {
      db: o.db,
      registry: o.registry,
      log: o.log,
      limiter: o.limiter,
      dryRun: o.env.MODE !== 'live',
      llm: createLLMFromConfig(o.env, o.config, { log: o.log, onCall: (rec) => recordLlmCall(o.db, rec) }),
      resumes: o.config.resumes,
      embed: createLazyEmbedder({
        model: o.config.embeddings.model,
        ...(o.config.embeddings.cacheDir ? { cacheDir: o.config.embeddings.cacheDir } : {}),
      }),
    });
}

/** Autopilot deps: wraps the lazy outreach + tailor deps so the LLM/Gmail clients stay shared. */
export function lazyAutopilotDeps(o: {
  env: Env;
  config: AppConfig;
  db: DB;
  log: Logger;
  outreachDeps: () => Promise<OutreachDeps>;
  tailorDeps: () => Promise<TailorRunDeps>;
}): () => Promise<AutopilotRunDeps> {
  return async () => ({
    db: o.db,
    log: o.log,
    policy: o.config.autopilot,
    outreachPolicy: o.config.outreach,
    outreachDeps: await o.outreachDeps(),
    tailorDeps: await o.tailorDeps(),
  });
}

/** LLM client built once, on first use (shared by /api/profile/fix and /import). */
export function lazyLLM(o: { env: Env; config: AppConfig; db: DB; log: Logger }): () => Promise<LLMClient> {
  let cached: LLMClient | null = null;
  return async () =>
    // Phase 22: every LLM call checks the orchestrator's budget pause first.
    (cached ??= budgetGuardedLlm(createLLMFromConfig(o.env, o.config, { log: o.log, onCall: (rec) => recordLlmCall(o.db, rec) }), o.db));
}
