import type { ReviewItem, ReviewStatus } from '../api/review';
import type { SentEmail, SentStatus } from '../api/sent';

// Pure logic of the Review drafts screen: the review-gate checks, contacts per company and the filters.

export const MIN_WORDS = 110;
export const MAX_WORDS = 170;

export const wordCount = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

export interface DraftChecks {
  length: boolean;
  oneAsk: boolean;
  polite: boolean;
}

/** The checks the email-reviewer enforces: 110-170 words, a single question, a thank-you. */
export function draftChecks(body: string): DraftChecks {
  const words = wordCount(body);
  return {
    length: words >= MIN_WORDS && words <= MAX_WORDS,
    oneAsk: (body.match(/\?/g) ?? []).length === 1,
    polite: /thank/i.test(body),
  };
}

export const passesGate = (c: DraftChecks): boolean => c.length && c.oneAsk && c.polite;

export type DraftKind = 'simple' | 'researched';

/** One contact's drafts: a simple cold email and, when it exists, the researched one. */
export interface ContactDrafts {
  key: string;
  contactName: string;
  contactEmail: string;
  companyName: string;
  drafts: Partial<Record<DraftKind, ReviewItem>>;
}

export const kindOf = (item: ReviewItem): DraftKind =>
  item.draft.purpose?.includes('research') ? 'researched' : 'simple';

/** Items grouped per contact (by address), keeping the first company name and display name seen. */
export function groupByContact(items: ReviewItem[]): ContactDrafts[] {
  const byKey = new Map<string, ContactDrafts>();
  for (const item of items) {
    const email = (item.contactEmail ?? item.draft.to).toLowerCase();
    const entry = byKey.get(email) ?? {
      key: email,
      contactName: item.contactName ?? item.draft.toName,
      contactEmail: email,
      companyName: item.companyName ?? 'Unknown company',
      drafts: {},
    };
    entry.drafts[kindOf(item)] ??= item;
    byKey.set(email, entry);
  }
  return [...byKey.values()];
}

export interface CompanyContacts {
  companyName: string;
  contacts: ContactDrafts[];
}

export function groupByCompany(contacts: ContactDrafts[]): CompanyContacts[] {
  const groups = new Map<string, CompanyContacts>();
  for (const c of contacts) {
    const group = groups.get(c.companyName) ?? { companyName: c.companyName, contacts: [] };
    group.contacts.push(c);
    groups.set(c.companyName, group);
  }
  return [...groups.values()];
}

export type ReviewFilter = 'all' | 'needs' | 'approved' | 'rejected' | 'contacted';

/** The draft the contact row stands for: the simple one, else whichever exists. */
export const primary = (c: ContactDrafts): ReviewItem | undefined =>
  c.drafts.simple ?? c.drafts.researched;

export type ContactStatus = 'ready' | 'approved' | 'scheduled' | 'rejected' | 'failed';

export function contactStatus(status: ReviewStatus): ContactStatus {
  switch (status) {
    case 'approved':
      return 'approved';
    case 'executed':
      return 'scheduled';
    case 'rejected':
    case 'cancelled':
      return 'rejected';
    case 'failed':
      return 'failed';
    case 'pending':
      return 'ready';
  }
}

export function matchesFilter(
  c: ContactDrafts,
  filter: ReviewFilter,
  contactedEmails: ReadonlySet<string>,
): boolean {
  const item = primary(c);
  if (!item) return false;
  const status = contactStatus(item.status);
  switch (filter) {
    case 'all':
      return true;
    case 'needs':
      return status === 'ready' || status === 'failed';
    case 'approved':
      return status === 'approved' || status === 'scheduled';
    case 'rejected':
      return status === 'rejected';
    case 'contacted':
      return contactedEmails.has(c.contactEmail);
  }
}

/** How many contacts have been decided (approved, scheduled or rejected) out of all. */
export function progress(contacts: ContactDrafts[]): { done: number; total: number } {
  const done = contacts.filter((c) => {
    const item = primary(c);
    return item && ['approved', 'scheduled', 'rejected'].includes(contactStatus(item.status));
  }).length;
  return { done, total: contacts.length };
}

/** The item ids a bulk action to the Assistant refers to, for the checked contacts. */
export const checkedSummary = (contacts: ContactDrafts[], checked: ReadonlySet<string>): string[] =>
  contacts.filter((c) => checked.has(c.key)).map((c) => `${c.contactName} (${c.companyName})`);

const CONTACTED_STATUSES: ReadonlySet<SentStatus> = new Set([
  'sent',
  'scheduled',
  'queued',
  'bounced',
]);

/**
 * Addresses emailed before. A mail this session's own approved draft produced does not count,
 * so only contacts whose draft is still undecided (or was rejected) can be "already contacted".
 */
export function alreadyContacted(sent: SentEmail[], contacts: ContactDrafts[]): Set<string> {
  const mailed = new Set(
    sent.filter((e) => CONTACTED_STATUSES.has(e.status)).map((e) => e.toAddress.toLowerCase()),
  );
  const decided = new Set(
    contacts
      .filter((c) =>
        ['approved', 'scheduled'].includes(contactStatus(primary(c)?.status ?? 'pending')),
      )
      .map((c) => c.contactEmail),
  );
  return new Set([...mailed].filter((email) => !decided.has(email)));
}
