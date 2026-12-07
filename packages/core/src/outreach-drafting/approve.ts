import { randomUUID } from 'node:crypto';
import { emailDraftSchema } from '@quarry/plugin-sdk';
import {
  appendEvent,
  releaseLease,
  tryLease,
  contactHistoryByEmail,
  getReviewItem,
  listReviewItems,
  recordSentEmail,
  sentEmailForReviewItem,
  transitionReviewItem,
  updatePendingDraft,
  updateSentEmail,
  type ReviewItemRow,
} from '@quarry/db';
import { composeRecipientChecks, defaultSenderAddress, planComposeSchedule, resolveComposeSender } from '../compose.js';
import { checkCompanyCap, OutreachError, sendApprovedNow, withSessionSiblings, type OutreachDeps } from '../outreach.js';
import { requireOutreachSession } from '../outreach-import/session.js';

// Approving a session draft = scheduling exactly that one mail through the same paced path a compose
// batch uses (same windows, ceilings and domain rules, from the session's account, as a Gmail draft the
// user's Apps Script sends). It is never an immediate send, and a dry run only logs.

export interface SessionApproval {
  item: ReviewItemRow;
  /** ISO time of the reserved slot; null in a dry run. */
  scheduledFor: string | null;
  /** The contact's other draft(s), cancelled because one person gets one email. */
  cancelled: string[];
}

const blocked = (message: string) => new OutreachError(message, 'invalid_state');

/** The first account that mailed this address is the only one that may mail it again. */
async function assertSameAccount(deps: OutreachDeps, to: string, account: string): Promise<void> {
  const first = (await contactHistoryByEmail(deps.db, [to])).get(to.toLowerCase());
  const from = first && (first.fromAddress ?? defaultSenderAddress(deps));
  if (from && from.toLowerCase() !== account.toLowerCase()) {
    throw new OutreachError(`${to} was first emailed from ${from}; this session sends from ${account}`, 'account_conflict');
  }
}

/**
 * Approvals run one at a time (a lease shared by every process): the slot is planned from the mail
 * already queued, so two approvals at once could both take the same slot, and two clicks on a
 * contact's two variants could both pass the "one person gets one email" check.
 */
const APPROVE_LEASE = 'outreach.session.approve';

export async function approveSessionDraft(deps: OutreachDeps, id: string): Promise<SessionApproval> {
  const owner = randomUUID();
  for (let i = 0; !(await tryLease(deps.db, APPROVE_LEASE, owner, 5 * 60_000)); i++) {
    if (i >= 20) throw blocked('another approval is in progress; try again in a minute');
    await new Promise((res) => setTimeout(res, 500));
  }
  try {
    return await approveLocked(deps, id);
  } finally {
    await releaseLease(deps.db, APPROVE_LEASE, owner);
  }
}

async function approveLocked(deps: OutreachDeps, id: string): Promise<SessionApproval> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const item = await getReviewItem(db, id);
  if (!item?.outreachSessionId) throw new OutreachError(`review item ${id} is not a session draft`, 'not_found');
  if (item.status !== 'pending') throw blocked(`item is ${item.status}, not pending`);
  const draft = emailDraftSchema.parse(item.draft);
  const session = await requireOutreachSession(db, item.outreachSessionId);
  const sender = resolveComposeSender(deps, session.sendingAccount);
  if (!sender.address) throw blocked('the session\'s sending account has no address (is it connected?)');

  const draftIds = await withSessionSiblings(db, item);
  const siblings = (await listReviewItems(db, { ids: draftIds })).filter((s) => s.id !== id);
  if (siblings.some((s) => s.status === 'approved' || s.status === 'executed')) throw blocked('another draft for this person is already approved');
  await assertSameAccount(deps, draft.to, sender.address);
  const checks = await composeRecipientChecks(deps, { to: draft.to, subject: draft.subject, body: draft.body, attachmentCount: draft.attachments.length, purpose: 'intro' }, now, { excludeItemId: draftIds });
  const problems = [...checks.blocking, ...checks.warnings];
  if (problems.length) throw blocked(problems.join('; '));
  const cap = await checkCompanyCap(db, item, deps.policy, now);
  if (!cap.ok) throw new OutreachError(`already emailed ${cap.emailedThisWeek} people at this company in the last 7 days (limit ${cap.limit})`, 'company_cap');

  let sendAt: string | null = null;
  if (!deps.dryRun) {
    // A live approval must land in a paced slot; with pacing off there is no safe slot, so nothing is approved.
    if (!deps.policy.pacing.enabled) throw blocked('send pacing (outreach.pacing) is off; session drafts are only ever scheduled through it');
    const slot = (await planComposeSchedule(deps, [{ to: draft.to }], undefined, sender.address)).slots[0];
    if (!slot?.at) throw blocked(`no send slot free within ${deps.policy.pacing.maxDaysAhead} days: ${slot?.reason ?? 'pacing limits reached'}`);
    sendAt = slot.at.toISOString();
  }

  if (!(await updatePendingDraft(db, id, emailDraftSchema.parse({ ...draft, sendAt })))) throw blocked('item changed state while approving');
  const note = sendAt ? `outreach session: scheduled for ${sendAt} (paced)` : 'outreach session: dry run';
  const approved = await transitionReviewItem(db, id, ['pending'], 'approved', { decided: true, decidedBy: 'human', decisionNote: note, error: null });
  if (!approved) throw blocked('item changed state while approving');
  await appendEvent(db, { kind: 'review.approved', subjectType: 'review_item', subjectId: id, payload: { session: session.id, sendAt } });
  const log = await recordSentEmail(db, {
    reviewItemId: id,
    source: 'outreach',
    status: 'queued',
    toAddress: draft.to,
    toName: draft.toName || null,
    subject: draft.subject,
    body: draft.body,
    contactId: item.contactId,
    companyId: item.companyId,
    batchKey: session.id,
    scheduledFor: sendAt ? new Date(sendAt) : null,
    fromAddress: sender.address,
    input: { session: session.id, purpose: draft.purpose, research: draft.research, gate: draft.gate },
    original: item.originalDraft,
  });

  try {
    await sendApprovedNow({ ...deps, ...(sender.gmail ? { gmail: sender.gmail } : {}) }, id);
  } catch (err) {
    // Thrown before the send started (e.g. Gmail not connected): never leave an approved mail for the send loop.
    const error = (err as Error).message;
    await transitionReviewItem(db, id, ['approved'], 'failed', { error });
    if ((await sentEmailForReviewItem(db, id))?.status === 'queued') await updateSentEmail(db, log.id, { status: 'failed', error });
  }
  const after = (await getReviewItem(db, id))!;
  const cancelled = after.status === 'executed' ? await cancelSiblings(deps, siblings, id) : [];
  return { item: after, scheduledFor: sendAt, cancelled };
}

/** One person gets one email: the contact's other pending drafts are cancelled, with the reason. */
async function cancelSiblings(deps: OutreachDeps, siblings: ReviewItemRow[], approvedId: string): Promise<string[]> {
  const cancelled: string[] = [];
  for (const s of siblings.filter((x) => x.status === 'pending')) {
    const done = await transitionReviewItem(deps.db, s.id, ['pending'], 'cancelled', {
      decided: true,
      decidedBy: 'human',
      decisionNote: `another draft for this contact was approved (${approvedId}); one person gets one email`,
    });
    if (done) cancelled.push(s.id);
  }
  return cancelled;
}
