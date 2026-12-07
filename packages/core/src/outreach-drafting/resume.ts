import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { z } from 'zod';
import type { EmailAttachment } from '@quarry/plugin-sdk';
import { getResumeVariant, insertResumeVariant, type DB, type ResumeVariantRow } from '@quarry/db';
import type { CompanyResearch } from './research.js';
import type { Sender } from './writer.js';

// One approved one-page resume per company. The builder itself (spec, lint, fit, review) lives in
// @quarry/resume-builder and is handed in as a `ResumeStep`, so the core never depends on LaTeX.

export interface CompanyResume {
  pdfPath: string;
  /** The resume owner's name, from its heading. */
  candidateName: string;
  /** The features of the entries on this resume (what mails to this company may say about the sender). */
  facts: string;
}

/** Builds and writes the resume for a company described by `companyInfo`; throws when no resume is approved. */
export type ResumeStep = (companyInfo: string) => Promise<CompanyResume>;

/** What the variant row keeps beyond the PDF, so a restarted run can write mails without rebuilding. */
const headerSchema = z.object({ candidateName: z.string(), facts: z.string() });

export function companyInfoFor(name: string, research: CompanyResearch, notes: string[]): string {
  return [
    name,
    research.whatTheyDo,
    research.knownProblemsOrFeatures.length ? `Known: ${research.knownProblemsOrFeatures.join('; ')}` : '',
    ...notes,
  ]
    .filter(Boolean)
    .join('\n');
}

export async function recordCompanyResume(db: DB, companyName: string, resume: CompanyResume): Promise<ResumeVariantRow> {
  return insertResumeVariant(db, {
    jobId: null,
    profileVersion: 'resume-builder',
    pluginId: 'resume-builder',
    templateId: 'jake',
    factIds: [],
    bullets: [],
    header: { candidateName: resume.candidateName, facts: resume.facts },
    validationReport: [],
    status: 'rendered',
    pdfPath: resume.pdfPath,
    pdfBytes: (await stat(resume.pdfPath)).size,
    provider: null,
    model: null,
    error: null,
    confidence: null,
    label: `Outreach: ${companyName}`,
  });
}

/** The saved resume of a company: its variant row, the sender facts it carries and the mail attachment. */
export async function loadCompanyResume(db: DB, variantId: string): Promise<{ sender: Sender; attachment: EmailAttachment }> {
  const variant = await getResumeVariant(db, variantId);
  if (!variant?.pdfPath) throw new Error(`resume variant ${variantId} has no PDF`);
  const header = headerSchema.parse(variant.header);
  return {
    sender: { name: header.candidateName, facts: header.facts },
    attachment: { filename: basename(variant.pdfPath), contentType: 'application/pdf', path: variant.pdfPath, resumeVariantId: variant.id },
  };
}
