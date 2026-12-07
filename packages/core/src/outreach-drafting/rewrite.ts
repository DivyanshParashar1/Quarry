import { emailDraftSchema, type EmailDraft } from '@quarry/plugin-sdk';
import { createReviewItem, getContact, getReviewItem, updatePendingDraft, type DB, type ReviewItemRow } from '@quarry/db';
import type { LLMClient } from '@quarry/shared';
import { editDraft, OutreachError, rejectReviewItem } from '../outreach.js';
import { gateMail, loadCompanyContext } from './drafts.js';
import { checkDraft } from './gate.js';

// Changing a session draft after it was written: an edit by hand is re-checked by the gate; a note
// (from a rejection, or the chatbot's instruction) is applied by an LLM rewrite that goes through the
// gate again. The research and resume of the company stay as they were.

interface RewriteDeps {
  db: DB;
  llm?: LLMClient | undefined;
}

type LlmDeps = { db: DB; llm: LLMClient };

async function pendingSessionItem(db: DB, id: string, sessionId?: string): Promise<ReviewItemRow & { outreachSessionId: string; companyId: string }> {
  const item = await getReviewItem(db, id);
  if (!item) throw new OutreachError(`review item ${id} not found`, 'not_found');
  if (!item.outreachSessionId || !item.companyId) throw new OutreachError(`review item ${id} is not an outreach session draft`, 'invalid_state');
  if (sessionId && item.outreachSessionId !== sessionId) throw new OutreachError(`review item ${id} is not in this session`, 'not_found');
  if (item.status !== 'pending') throw new OutreachError(`only pending drafts can be rewritten (this one is ${item.status})`, 'invalid_state');
  return item as ReviewItemRow & { outreachSessionId: string; companyId: string };
}

/** The draft with `instruction` applied and the gate run again on the result. */
async function rewrittenDraft(deps: LlmDeps, item: Awaited<ReturnType<typeof pendingSessionItem>>, instruction: string): Promise<EmailDraft> {
  const draft = emailDraftSchema.parse(item.draft);
  const company = await loadCompanyContext(deps.db, item.outreachSessionId, item.companyId);
  const role = item.contactId ? ((await getContact(deps.db, item.contactId))?.role ?? null) : null;
  const to = { email: draft.to, name: draft.toName, role };
  const { mail, gate } = await gateMail(deps.llm, { subject: draft.subject, body: draft.body, research: draft.research ?? null }, company, to, instruction);
  return emailDraftSchema.parse({ ...draft, subject: mail.subject, body: mail.body, gate });
}

function requireLlm(deps: RewriteDeps): LlmDeps {
  if (!deps.llm) throw new OutreachError('no LLM is configured on this server', 'invalid_state');
  return { db: deps.db, llm: deps.llm };
}

/** Apply an instruction to a pending draft of the session, in place. */
async function rewriteInPlace(deps: RewriteDeps, sessionId: string, id: string, instruction: string): Promise<ReviewItemRow> {
  const draft = await rewrittenDraft(requireLlm(deps), await pendingSessionItem(deps.db, id, sessionId), instruction);
  const updated = await updatePendingDraft(deps.db, id, draft);
  if (!updated) throw new OutreachError('item changed state while rewriting', 'invalid_state');
  return updated;
}

export interface RewriteOutcome {
  id: string;
  ok: boolean;
  error?: string;
}

/** The chatbot's edit: one instruction applied to several drafts of a session; one failing never stops the others. */
export async function rewriteSessionDrafts(deps: RewriteDeps, sessionId: string, ids: string[], instruction: string): Promise<RewriteOutcome[]> {
  const out: RewriteOutcome[] = [];
  for (const id of ids) {
    try {
      await rewriteInPlace(deps, sessionId, id, instruction);
      out.push({ id, ok: true });
    } catch (err) {
      out.push({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}

/**
 * Reject a session draft with a note: the draft is rewritten with the note (same variant, same
 * contact, through the gate) as a new pending item, and the old one is rejected with the note.
 * The rewrite comes first, so a failing LLM leaves the draft pending.
 */
export async function rejectWithRewrite(deps: RewriteDeps, id: string, note: string): Promise<ReviewItemRow & { replacement: ReviewItemRow }> {
  const item = await pendingSessionItem(deps.db, id);
  const draft = await rewrittenDraft(requireLlm(deps), item, note);
  const replacement = await createReviewItem(deps.db, {
    kind: 'outreach',
    pluginId: item.pluginId,
    jobId: null,
    contactId: item.contactId,
    companyId: item.companyId,
    outreachSessionId: item.outreachSessionId,
    draft,
  });
  const rejected = await rejectReviewItem(deps.db, id, note);
  return { ...rejected, replacement };
}

/** A hand edit of a draft; a session draft's gate verdict is recomputed for the new text. */
export async function editReviewDraft(db: DB, id: string, patch: unknown): Promise<ReviewItemRow> {
  const edited = await editDraft(db, id, patch);
  if (!edited.outreachSessionId || !edited.companyId) return edited;
  const d = emailDraftSchema.parse(edited.draft);
  const company = await loadCompanyContext(db, edited.outreachSessionId, edited.companyId);
  const gate = checkDraft({ to: d.to, subject: d.subject, body: d.body, companyName: company.companyName, attachmentCount: d.attachments.length });
  return (await updatePendingDraft(db, id, { ...d, gate })) ?? edited;
}
