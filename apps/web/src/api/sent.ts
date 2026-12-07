import { getJson, send } from './http';

export type SentStatus =
  'queued' | 'sent' | 'dry_run' | 'scheduled' | 'cancelled' | 'failed' | 'bounced' | 'standby';

export interface SentAttachment {
  filename: string;
  contentType: string;
}

export interface SentEmail {
  id: string;
  status: SentStatus;
  fromAddress: string | null;
  toAddress: string;
  toName: string | null;
  subject: string;
  attachments: SentAttachment[];
  scheduledFor: string | null;
  sentAt: string | null;
  createdAt: string;
  contactName: string | null;
  companyName: string | null;
  /** Gmail thread state once tracked: sent | replied | bounced | closed. */
  threadState: string | null;
  repliedAt: string | null;
  bouncedAt?: string | null;
  bounceReason?: string | null;
}

export interface SentPage {
  items: SentEmail[];
  counts: Record<SentStatus, number>;
}

export const listSent = (q: string, limit = 300): Promise<SentPage> => {
  const params = new URLSearchParams({ limit: String(limit) });
  if (q) params.set('q', q);
  return getJson<SentPage>(`/api/sent-emails?${params}`);
};

export const cancelScheduled = (id: string): Promise<unknown> =>
  send(`/api/sent-emails/${id}/cancel`, 'POST', {});

/** Where a logged attachment can be fetched (it answers `attachment`; PdfView reads it as bytes). */
export const attachmentUrl = (id: string, n: number): string =>
  `/api/sent-emails/${id}/attachments/${n}`;

export const isPdf = (a: SentAttachment): boolean => a.contentType === 'application/pdf';
