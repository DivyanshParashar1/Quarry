import type { PgBoss } from 'pg-boss';
import { getOutreachSession, listSessionsByStatus, type DB } from '@quarry/db';
import { runSessionDrafting, type DraftingDeps, type DraftingSummary } from './run.js';

export const DRAFTING_QUEUE = 'outreach.draft';

export interface DraftingJob {
  sessionId: string;
}

async function createDraftingQueue(boss: PgBoss): Promise<void> {
  if (await boss.getQueue(DRAFTING_QUEUE).catch(() => null)) return;
  // A session can take hours (research, a resume and several mails per company); a crashed run is retried.
  await boss.createQueue(DRAFTING_QUEUE, { retryLimit: 3, retryDelay: 60, expireInSeconds: 6 * 60 * 60 });
}

/** One job per session at a time (the singleton key), so a click and a restart never run it twice. */
export async function enqueueDrafting(boss: PgBoss, sessionId: string): Promise<string | null> {
  await createDraftingQueue(boss);
  return boss.send(DRAFTING_QUEUE, { sessionId } satisfies DraftingJob, { singletonKey: sessionId });
}

/** Sessions that were drafting when the server stopped: queue them again; finished companies are skipped. */
export async function resumeDrafting(boss: PgBoss, db: DB): Promise<number> {
  const sessions = await listSessionsByStatus(db, 'drafting');
  for (const s of sessions) await enqueueDrafting(boss, s.id);
  return sessions.length;
}

export async function registerDraftingWorker(boss: PgBoss, deps: () => Promise<DraftingDeps>, db: DB): Promise<string> {
  await createDraftingQueue(boss);
  return boss.work<DraftingJob, DraftingSummary | null>(DRAFTING_QUEUE, { localConcurrency: 1, batchSize: 1 }, async ([job]) => {
    const session = await getOutreachSession(db, job!.data.sessionId);
    return session?.status === 'drafting' ? runSessionDrafting(await deps(), session) : null;
  });
}
