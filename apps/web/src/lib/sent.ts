import type { Tone } from '../ui/Pill';
import type { SentEmail } from '../api/sent';

// Pure helpers for showing the sent-mail log: status wording, filters and times.

export type SentFilter = 'all' | 'scheduled' | 'sent' | 'replied' | 'bounced';

export const SENT_FILTERS: ReadonlyArray<{ value: SentFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'sent', label: 'Sent' },
  { value: 'replied', label: 'Replied' },
  { value: 'bounced', label: 'Bounced' },
];

export const hasReplied = (e: SentEmail): boolean => e.threadState === 'replied' || !!e.repliedAt;

export type SentKind = 'replied' | SentEmail['status'];

/** Replied wins over sent: a mail that got an answer reads as Replied. */
export function kindOf(e: SentEmail): SentKind {
  return hasReplied(e) ? 'replied' : e.status;
}

const LABELS: Record<SentKind, string> = {
  replied: 'Replied',
  sent: 'Sent',
  scheduled: 'Scheduled',
  bounced: 'Bounced',
  queued: 'Queued',
  failed: 'Failed',
  cancelled: 'Cancelled',
  dry_run: 'Dry run',
  standby: 'Standby',
};

export const kindLabel = (k: SentKind): string => LABELS[k];

export function kindTone(k: SentKind): Tone {
  if (k === 'replied') return 'ok';
  if (k === 'bounced' || k === 'failed') return 'error';
  return 'neutral';
}

export function matchesSentFilter(e: SentEmail, filter: SentFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'replied') return hasReplied(e);
  return e.status === filter && !hasReplied(e);
}

/** What happens next, from facts the log has. */
export function nextStep(e: SentEmail): string {
  const kind = kindOf(e);
  if (kind === 'bounced') return 'Find a new address';
  if (kind === 'replied') return 'Reply to them';
  if (kind === 'failed') return 'Check the error';
  return 'None yet';
}

/** When the mail went (or will go) out. */
export const emailTime = (e: SentEmail): string => e.sentAt ?? e.scheduledFor ?? e.createdAt;

function parts(iso: string, timeZone: string): Intl.DateTimeFormatPart[] {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
}

const part = (ps: Intl.DateTimeFormatPart[], type: string): string =>
  ps.find((p) => p.type === type)?.value ?? '';

/** `09:30` in the given zone. */
export const clockTime = (iso: string, timeZone: string): string => {
  const ps = parts(iso, timeZone);
  return `${part(ps, 'hour')}:${part(ps, 'minute')}`;
};

/** `Mon 09:30` in the given zone. */
export const dayAndTime = (iso: string, timeZone: string): string =>
  `${part(parts(iso, timeZone), 'weekday')} ${clockTime(iso, timeZone)}`;

const dayKey = (d: Date | string, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(d));

export const isSameDay = (iso: string, day: Date, timeZone: string): boolean =>
  dayKey(iso, timeZone) === dayKey(day, timeZone);

/** The zone's short name (IST) for the given instant. */
export function zoneLabel(timeZone: string, at: Date = new Date()): string {
  return (
    new Intl.DateTimeFormat('en-IN', { timeZone, timeZoneName: 'short' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value ?? timeZone
  );
}
