import {
  contactsOfImport,
  listReviewItems,
  listSessionCompanies,
  transitionOutreachSession,
  updateSessionCompany,
  type DB,
  type OutreachSessionRow,
  type SessionCompanyProgress,
} from '@quarry/db';
import type { LLMClient, Logger } from '@quarry/shared';
import type { PageFetcher } from '../discovery/page-fetcher.js';
import { loadCompanyContext, writeContactDrafts } from './drafts.js';
import { companyResearchSchema, researchForOutreach } from './research.js';
import { companyInfoFor, recordCompanyResume, type ResumeStep } from './resume.js';

export interface DraftingDeps {
  db: DB;
  llm: LLMClient;
  pages: PageFetcher;
  resume: ResumeStep;
  log: Logger;
}

export interface DraftingSummary {
  done: number;
  failed: number;
}

const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 1000);

/** The notes the user's sheet carries about the company's contacts. */
const notesOf = (contacts: { notes: string | null }[]): string[] => [...new Set(contacts.flatMap((c) => (c.notes ? [c.notes] : [])))];

/**
 * One company: research, resume, then the drafts of every contact. Each step is saved before the
 * next starts and skipped when it is already saved, so running it again after a crash continues.
 */
async function draftCompany(deps: DraftingDeps, session: OutreachSessionRow, row: SessionCompanyProgress): Promise<void> {
  const { db } = deps;
  const { id: sessionId } = session;
  const contacts = (await contactsOfImport(db, session.importId, [row.companyId])).filter((c) => c.status === 'active' && c.email);
  if (!contacts.length) throw new Error('no active contact with an email address');
  await updateSessionCompany(db, sessionId, row.companyId, { status: 'running', error: null });

  const saved = companyResearchSchema.safeParse(row.research);
  const research = saved.success
    ? saved.data
    : await researchForOutreach(deps, { name: row.companyName, domain: row.domain, notes: notesOf(contacts), contactEmails: contacts.map((c) => c.email!) });
  if (!saved.success) await updateSessionCompany(db, sessionId, row.companyId, { research });
  if (!row.resumeVariantId) {
    const resume = await deps.resume(companyInfoFor(row.companyName, research, notesOf(contacts)));
    const variant = await recordCompanyResume(db, row.companyName, resume);
    await updateSessionCompany(db, sessionId, row.companyId, { resumeVariantId: variant.id });
  }

  const context = await loadCompanyContext(db, sessionId, row.companyId);
  const existing = await listReviewItems(db, { outreachSessionId: sessionId, companyId: row.companyId, kind: ['outreach'], limit: 1000 });
  for (const contact of contacts) await writeContactDrafts(deps, sessionId, context, contact, existing);
  await updateSessionCompany(db, sessionId, row.companyId, { status: 'done' });
}

/**
 * Draft a whole session, one company after another. A company that fails is marked failed with the
 * reason and the next one goes on; when none is left to do the session becomes `ready`.
 */
export async function runSessionDrafting(deps: DraftingDeps, session: OutreachSessionRow): Promise<DraftingSummary> {
  const { db, log } = deps;
  for (const row of await listSessionCompanies(db, session.id)) {
    if (row.status === 'done' || row.status === 'failed') continue;
    try {
      await draftCompany(deps, session, row);
    } catch (err) {
      log.warn({ sessionId: session.id, company: row.companyName, err: reason(err) }, 'drafting failed for a company');
      await updateSessionCompany(db, session.id, row.companyId, { status: 'failed', error: reason(err) });
    }
  }
  await transitionOutreachSession(db, session.id, 'drafting', 'ready');
  const rows = await listSessionCompanies(db, session.id);
  return { done: rows.filter((r) => r.status === 'done').length, failed: rows.filter((r) => r.status === 'failed').length };
}
