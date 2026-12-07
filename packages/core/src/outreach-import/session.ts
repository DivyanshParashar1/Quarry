import { contactHistoryByEmail, contactsOfImport, createOutreachSession, ensureSessionCompanies, getOutreachSession, transitionOutreachSession, type DB, type OutreachSessionRow } from '@quarry/db';
import { defaultSenderAddress, resolveComposeSender } from '../compose.js';
import type { OutreachDeps } from '../outreach.js';
import { OutreachImportError } from './errors.js';

// A drafting session: some companies of an import, all mailed from ONE Gmail
// account. A person who was emailed before is always mailed from the account
// that first emailed them.

export interface SessionInput {
  importId: string;
  companyIds: string[];
  /** Account alias (`user2`) or address; must be a connected Gmail account. */
  sendingAccount: string;
}

export interface SessionConflict {
  contactId: string;
  contactName: string;
  email: string;
  companyId: string;
  companyName: string;
  /** The account that first emailed this person: the only one they may be mailed from. */
  firstEmailedFrom: string;
  firstEmailedAt: string;
}

export interface SessionResult {
  /** Null when `conflicts` is not empty: nothing is created then. */
  session: OutreachSessionRow | null;
  conflicts: SessionConflict[];
}

type SessionDeps = Pick<OutreachDeps, 'db' | 'gmail' | 'gmailAccounts'>;

export async function startOutreachSession(deps: SessionDeps, input: SessionInput): Promise<SessionResult> {
  const { db } = deps;
  const sender = resolveComposeSender(deps, input.sendingAccount);
  if (!sender.address) throw new OutreachImportError('the sending account has no address (is it connected?)');
  const chosen = sender.address.toLowerCase();
  const companyIds = [...new Set(input.companyIds)];

  const contacts = await contactsOfImport(db, input.importId, companyIds);
  const withoutContacts = companyIds.filter((id) => !contacts.some((c) => c.companyId === id));
  if (withoutContacts.length) throw new OutreachImportError(`no contact from this import at companies: ${withoutContacts.join(', ')}`);

  const history = await contactHistoryByEmail(db, contacts.flatMap((c) => (c.email ? [c.email] : [])));
  const fallback = defaultSenderAddress(deps);
  const conflicts = contacts.flatMap((c): SessionConflict[] => {
    const h = c.email ? history.get(c.email.toLowerCase()) : undefined;
    const first = h && (h.fromAddress ?? fallback);
    if (!h || !first || first.toLowerCase() === chosen) return [];
    return [{ contactId: c.id, contactName: c.name, email: c.email!, companyId: c.companyId, companyName: c.companyName, firstEmailedFrom: first, firstEmailedAt: h.at.toISOString() }];
  });
  if (conflicts.length) return { session: null, conflicts };
  return { session: await createOutreachSession(db, { importId: input.importId, sendingAccount: sender.address, companyIds }), conflicts };
}

export async function requireOutreachSession(db: DB, id: string): Promise<OutreachSessionRow> {
  const session = await getOutreachSession(db, id);
  if (!session) throw new OutreachImportError(`no outreach session ${id}`, 404);
  return session;
}

/**
 * The one place that moves a session from `draft` to `drafting` (409 otherwise) and gives each of
 * its companies a progress row. The drafting worker (`outreach-drafting/`) does the work and moves
 * the session on to `ready`.
 */
export async function startDrafting(db: DB, sessionId: string): Promise<OutreachSessionRow> {
  const started = await transitionOutreachSession(db, sessionId, 'draft', 'drafting');
  if (started) {
    await ensureSessionCompanies(db, sessionId, started.companyIds);
    return started;
  }
  const session = await requireOutreachSession(db, sessionId);
  throw new OutreachImportError(`session is already ${session.status}`, 409);
}
