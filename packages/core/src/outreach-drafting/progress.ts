import { listSessionCompanies, type DB, type OutreachSessionRow } from '@quarry/db';
import { requireOutreachSession } from '../outreach-import/session.js';

export interface CompanyProgress {
  companyId: string;
  name: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  researched: boolean;
  /** The resume built for this company; its PDF is `/api/resume-variants/<id>/pdf`. */
  resumeVariantId: string | null;
  drafts: number;
  error: string | null;
}

export interface SessionProgress extends OutreachSessionRow {
  companies: CompanyProgress[];
}

/** The session with where each of its companies stands, for the UI, the CLI and the chatbot. */
export async function sessionProgress(db: DB, id: string): Promise<SessionProgress> {
  const session = await requireOutreachSession(db, id);
  const rows = await listSessionCompanies(db, id);
  return {
    ...session,
    companies: rows.map((r) => ({
      companyId: r.companyId,
      name: r.companyName,
      status: r.status,
      researched: r.research !== null,
      resumeVariantId: r.resumeVariantId,
      drafts: r.drafts,
      error: r.error,
    })),
  };
}
