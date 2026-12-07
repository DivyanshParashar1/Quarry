import { emailDraftSchema, type EmailAttachment, type EmailDraft, type EmailDraftGate } from '@quarry/plugin-sdk';
import { createReviewItem, listSessionCompanies, type DB, type ImportContactRow, type ReviewItemRow } from '@quarry/db';
import type { LLMClient } from '@quarry/shared';
import { OUTREACH_ACTOR } from '../outreach.js';
import { checkDraft } from './gate.js';
import { loadCompanyResume } from './resume.js';
import { companyResearchSchema, type CompanyResearch } from './research.js';
import { rewriteMail, writeMail, type DraftVariant, type Recipient, type Sender, type WrittenMail } from './writer.js';

// Writing the mails of one company's contacts, and putting each through the gate: the code checks
// first, then one LLM rewrite that fixes what they found. A mail that still fails is kept, flagged.

/** Everything a mail to this company is written from. */
export interface CompanyContext {
  companyId: string;
  companyName: string;
  research: CompanyResearch;
  sender: Sender;
  attachment: EmailAttachment;
}

export const PURPOSE: Record<DraftVariant, string> = { simple: 'cold_simple', researched: 'cold_research' };
export const variantOf = (purpose: string | null | undefined): DraftVariant => (purpose?.includes('research') ? 'researched' : 'simple');

/** A company's saved research and resume, once its drafting got that far. */
export async function loadCompanyContext(db: DB, sessionId: string, companyId: string): Promise<CompanyContext> {
  const row = (await listSessionCompanies(db, sessionId)).find((c) => c.companyId === companyId);
  if (!row?.research || !row.resumeVariantId) throw new Error(`${row?.companyName ?? companyId} has no research or resume yet`);
  return { companyId, companyName: row.companyName, research: companyResearchSchema.parse(row.research), ...(await loadCompanyResume(db, row.resumeVariantId)) };
}

export interface Addressee {
  email: string;
  name: string;
  role: string | null;
}

const recipientOf = (c: CompanyContext, to: Addressee): Recipient => ({ name: to.name, role: to.role, companyName: c.companyName });

/** Apply the reviewer's note (if any), run the checks, and rewrite once more if they fail. */
export async function gateMail(llm: LLMClient, mail: WrittenMail, c: CompanyContext, to: Addressee, note?: string): Promise<{ mail: WrittenMail; gate: EmailDraftGate }> {
  const input = { sender: c.sender, recipient: recipientOf(c, to), research: c.research };
  const check = (m: WrittenMail) => checkDraft({ to: to.email, subject: m.subject, body: m.body, companyName: c.companyName, attachmentCount: 1 });
  let current = note ? await rewriteMail(llm, mail, note, input) : mail;
  let gate = check(current);
  if (!gate.passed) {
    current = await rewriteMail(llm, current, `Fix exactly these problems and change nothing else:\n${gate.problems.map((p) => `- ${p}`).join('\n')}`, input);
    gate = check(current);
  }
  return { mail: current, gate };
}

export function toDraft(mail: WrittenMail, gate: EmailDraftGate, to: Addressee, c: CompanyContext, variant: DraftVariant): EmailDraft {
  return emailDraftSchema.parse({
    to: to.email,
    toName: to.name,
    subject: mail.subject,
    body: mail.body,
    attachments: [c.attachment],
    purpose: PURPOSE[variant],
    research: mail.research,
    gate,
  });
}

/** The variants worth writing: a researched mail needs something real to speak to. */
const variantsFor = (r: CompanyResearch): DraftVariant[] => (r.knownProblemsOrFeatures.length ? ['simple', 'researched'] : ['simple']);

/**
 * The pending drafts of one contact that do not exist yet (a restarted run continues where it
 * stopped). Returns how many were written.
 */
export async function writeContactDrafts(
  deps: { db: DB; llm: LLMClient },
  sessionId: string,
  c: CompanyContext,
  contact: ImportContactRow,
  existing: ReviewItemRow[],
): Promise<number> {
  const to: Addressee = { email: contact.email!, name: contact.name, role: contact.role };
  const done = new Set(existing.filter((i) => i.contactId === contact.id).map((i) => variantOf((i.draft as EmailDraft).purpose)));
  let written = 0;
  for (const variant of variantsFor(c.research).filter((v) => !done.has(v))) {
    const raw = await writeMail(deps.llm, variant, { sender: c.sender, recipient: recipientOf(c, to), research: c.research });
    const { mail, gate } = await gateMail(deps.llm, raw, c, to);
    await createReviewItem(deps.db, {
      kind: 'outreach',
      pluginId: OUTREACH_ACTOR,
      jobId: null,
      contactId: contact.id,
      companyId: c.companyId,
      outreachSessionId: sessionId,
      draft: toDraft(mail, gate, to, c, variant),
    });
    written++;
  }
  return written;
}
