import { describe, expect, it } from 'vitest';
import type { ReviewItem, ReviewStatus } from '../api/review';
import {
  alreadyContacted,
  checkedSummary,
  contactStatus,
  draftChecks,
  groupByCompany,
  groupByContact,
  kindOf,
  matchesFilter,
  passesGate,
  progress,
  wordCount,
} from './outreachReview';

const words = (n: number, tail = ''): string =>
  `${Array.from({ length: n }, () => 'word').join(' ')}${tail}`;

function item(
  over: Partial<ReviewItem> & { email?: string; purpose?: string | null } = {},
): ReviewItem {
  const email = over.email ?? 'a@x.co';
  return {
    id: over.id ?? crypto.randomUUID(),
    kind: 'outreach',
    batchId: null,
    status: over.status ?? 'pending',
    decisionNote: null,
    createdAt: '2026-12-07T00:00:00Z',
    contactName: over.contactName ?? 'Ann',
    contactEmail: email,
    companyName: over.companyName ?? 'Acme',
    draft: {
      to: email,
      toName: 'Ann',
      subject: 's',
      body: 'b',
      attachments: [],
      purpose: over.purpose ?? null,
      sendAt: null,
    },
  };
}

describe('draftChecks', () => {
  it('passes a polite single-ask draft of the right length', () => {
    const c = draftChecks(`${words(125)} Would you be open to a call? Thank you.`);
    expect(passesGate(c)).toBe(true);
  });
  it('fails each check separately', () => {
    expect(draftChecks(words(50, '? thanks')).length).toBe(false);
    expect(draftChecks(`${words(130)}? and also? ok thanks`).oneAsk).toBe(false);
    expect(draftChecks(`${words(130)}?`).polite).toBe(false);
  });
  it('counts words', () => {
    expect(wordCount('  a  b\nc ')).toBe(3);
    expect(wordCount('')).toBe(0);
  });
});

describe('grouping', () => {
  it('puts a contact simple and researched drafts together', () => {
    const contacts = groupByContact([
      item({ email: 'A@x.co' }),
      item({ email: 'a@x.co', purpose: 'cold_researched' }),
    ]);
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.drafts.simple).toBeDefined();
    expect(contacts[0]?.drafts.researched).toBeDefined();
  });
  it('groups contacts by company in first-seen order', () => {
    const contacts = groupByContact([
      item({ email: 'a@x.co' }),
      item({ email: 'b@y.co', companyName: 'Beta' }),
      item({ email: 'c@x.co' }),
    ]);
    expect(groupByCompany(contacts).map((g) => [g.companyName, g.contacts.length])).toEqual([
      ['Acme', 2],
      ['Beta', 1],
    ]);
  });
  it('reads the draft kind from the purpose', () => {
    expect(kindOf(item({ purpose: 'cold_researched' }))).toBe('researched');
    expect(kindOf(item({ purpose: 'intro' }))).toBe('simple');
    expect(kindOf(item())).toBe('simple');
  });
});

describe('status, filters and progress', () => {
  const statuses: ReviewStatus[] = [
    'pending',
    'approved',
    'executed',
    'rejected',
    'failed',
    'cancelled',
  ];
  it('maps every review status', () => {
    expect(statuses.map(contactStatus)).toEqual([
      'ready',
      'approved',
      'scheduled',
      'rejected',
      'failed',
      'rejected',
    ]);
  });
  it('filters contacts', () => {
    const [ready, approved, rejected] = groupByContact([
      item({ email: 'r@x.co' }),
      item({ email: 'a@x.co', status: 'approved' }),
      item({ email: 'x@x.co', status: 'rejected' }),
    ]) as [
      ReturnType<typeof groupByContact>[number],
      ReturnType<typeof groupByContact>[number],
      ReturnType<typeof groupByContact>[number],
    ];
    const none = new Set<string>();
    expect(matchesFilter(ready, 'needs', none)).toBe(true);
    expect(matchesFilter(approved, 'needs', none)).toBe(false);
    expect(matchesFilter(approved, 'approved', none)).toBe(true);
    expect(matchesFilter(rejected, 'rejected', none)).toBe(true);
    expect(matchesFilter(ready, 'contacted', new Set(['r@x.co']))).toBe(true);
    expect(matchesFilter(ready, 'contacted', none)).toBe(false);
    expect(progress([ready, approved, rejected])).toEqual({ done: 2, total: 3 });
  });
  it('summarises checked contacts', () => {
    const contacts = groupByContact([
      item({ email: 'a@x.co' }),
      item({ email: 'b@x.co', contactName: 'Bo' }),
    ]);
    expect(checkedSummary(contacts, new Set(['b@x.co']))).toEqual(['Bo (Acme)']);
  });
});

describe('alreadyContacted', () => {
  const mail = (to: string, status: 'sent' | 'dry_run' | 'bounced') =>
    ({ id: to, status, toAddress: to.toUpperCase() }) as unknown as Parameters<
      typeof alreadyContacted
    >[0][number];
  it('marks addresses with live mail, except those this session already approved', () => {
    const contacts = groupByContact([
      item({ email: 'old@x.co' }),
      item({ email: 'new@x.co', status: 'approved' }),
      item({ email: 'fresh@x.co' }),
    ]);
    const set = alreadyContacted(
      [mail('old@x.co', 'sent'), mail('new@x.co', 'sent'), mail('fresh@x.co', 'dry_run')],
      contacts,
    );
    expect([...set]).toEqual(['old@x.co']);
  });
});
