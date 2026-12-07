import { gmailAccountSlots, type AppConfig, type Env, type Logger } from '@quarry/shared';
import { recordLlmCall, type DB } from '@quarry/db';
import { createLLMFromConfig } from '@quarry/llm';
import { createLazyEmbedder, createLocalEmbedder } from '@quarry/embeddings';
import { connectGmailAccounts, createDnsResolver, DomainRateLimiter, GmailAccounts, type OutreachDeps, type TailorRunDeps } from '@quarry/core';
import type { GmailHandle } from '@quarry/plugin-sdk';
import { createRegistry } from '@quarry/plugins';

/** The configured LLM client; every call is logged to llm_calls. */
export function createLLM(env: Env, config: AppConfig, db: DB, log: Logger) {
  return createLLMFromConfig(env, config, { log, onCall: (rec) => recordLlmCall(db, rec) });
}

export function createEmbedder(config: AppConfig) {
  return createLocalEmbedder({
    model: config.embeddings.model,
    ...(config.embeddings.cacheDir ? { cacheDir: config.embeddings.cacheDir } : {}),
  });
}

/**
 * Every Gmail account in .env (user1 = GMAIL_REFRESH_TOKEN, userN = GMAIL_REFRESH_TOKEN_N).
 * A slot that fails to connect is listed with its error instead of throwing.
 */
export async function createGmailAccounts(env: Env, limiter: DomainRateLimiter, source: Record<string, string | undefined> = process.env): Promise<GmailAccounts> {
  if (!env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET) return new GmailAccounts([]);
  const slots = gmailAccountSlots({ ...source, ...(env.GMAIL_REFRESH_TOKEN ? { GMAIL_REFRESH_TOKEN: env.GMAIL_REFRESH_TOKEN } : {}) });
  return connectGmailAccounts({ clientId: env.GMAIL_CLIENT_ID, clientSecret: env.GMAIL_CLIENT_SECRET, redirectUri: env.GMAIL_REDIRECT_URI }, slots, limiter, {
    defaultAccount: env.GMAIL_DEFAULT_ACCOUNT ?? source.GMAIL_DEFAULT_ACCOUNT ?? null,
  });
}

/**
 * The user's default Gmail account, or undefined when `quarry gmail auth` hasn't been run.
 * Throws when accounts are configured but none could connect (the old single-account behaviour).
 */
export async function createGmail(env: Env, limiter: DomainRateLimiter): Promise<GmailHandle | undefined> {
  const accounts = await createGmailAccounts(env, limiter);
  const g = accounts.default();
  const failed = accounts.list().find((a) => !a.connected);
  if (!g && failed) throw new Error(`Gmail login failed for ${failed.alias}: ${failed.error}`);
  return g;
}

/** Read handle over every connected account (job alerts, tracking), or undefined. */
export async function createGmailReader(env: Env, limiter: DomainRateLimiter): Promise<GmailHandle | undefined> {
  const accounts = await createGmailAccounts(env, limiter);
  if (!accounts.default()) {
    const failed = accounts.list().find((a) => !a.connected);
    if (failed) throw new Error(`Gmail login failed for ${failed.alias}: ${failed.error}`);
  }
  return accounts.reader();
}

/**
 * Everything the outreach engine needs. dryRun stays true unless the caller
 * passes live=true (from --live) or MODE=live (PLAN.md §9).
 */
export async function outreachDeps(
  o: { env: Env; config: AppConfig; db: DB; log: Logger; live?: boolean; gmail?: boolean; llm?: boolean },
): Promise<OutreachDeps> {
  const limiter = new DomainRateLimiter();
  const gmailAccounts = o.gmail ? await createGmailAccounts(o.env, limiter) : undefined;
  if (gmailAccounts && !gmailAccounts.default()) {
    const failed = gmailAccounts.list().find((a) => !a.connected);
    if (failed) throw new Error(`Gmail login failed for ${failed.alias}: ${failed.error}`);
  }
  const gmail = gmailAccounts?.default();
  return {
    db: o.db,
    registry: createRegistry(o.config),
    log: o.log,
    limiter,
    dryRun: !(o.live || o.env.MODE === 'live'),
    policy: o.config.outreach,
    dns: createDnsResolver(),
    ...(o.llm ? { llm: createLLM(o.env, o.config, o.db, o.log) } : {}),
    ...(gmail ? { gmail } : {}),
    ...(gmailAccounts ? { gmailAccounts } : {}),
  };
}

/** Tailor deps for the CLI: shares the LLM client with the rest of the pipeline. */
export function tailorDeps(
  o: { env: Env; config: AppConfig; db: DB; log: Logger; live?: boolean },
): TailorRunDeps {
  return {
    db: o.db,
    registry: createRegistry(o.config),
    log: o.log,
    limiter: new DomainRateLimiter(),
    dryRun: !(o.live || o.env.MODE === 'live'),
    llm: createLLM(o.env, o.config, o.db, o.log),
    resumes: o.config.resumes,
    embed: createLazyEmbedder({
      model: o.config.embeddings.model,
      ...(o.config.embeddings.cacheDir ? { cacheDir: o.config.embeddings.cacheDir } : {}),
    }),
  };
}
