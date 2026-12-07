import type { GmailMessageMeta } from './capabilities.js';

// Bounce / auto-reply classification of an inbound Gmail message, from its
// headers (and snippet) only. Shared by the Gmail tracker plugin (outreach
// threads) and the core's compose bounce detection, so both use one rule set.

const BOUNCE_FROM = /(mailer-daemon|postmaster|mail delivery (sub)?system)/i;
const BOUNCE_SUBJECT =
  /(undeliver|delivery status notification|delivery (has )?failed|failure notice|returned mail|could not be delivered|address not found)/i;
const AUTO_SUBJECT =
  /^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office|ooo\b|away from|on leave)/i;
/** A delay notice ("Delivery incomplete", "(Delay)") is not a bounce: the server keeps trying. */
const DELAY =
  /\(delay\)|delivery incomplete|delivery delayed|temporar(y|ily)|will (keep )?(retry|trying)|still trying/i;

export type GmailClassification = 'reply' | 'bounce' | 'auto_reply';

/** Decide what an inbound message on a thread means, from headers only. */
export function classifyGmailMessage(m: Pick<GmailMessageMeta, 'headers'>): GmailClassification {
  const h = m.headers;
  const from = h.from ?? '';
  const subject = h.subject ?? '';
  if (
    h['x-failed-recipients'] ||
    BOUNCE_FROM.test(from) ||
    (BOUNCE_SUBJECT.test(subject) && /daemon|postmaster|google|microsoft/i.test(from))
  ) {
    return 'bounce';
  }
  const auto = (h['auto-submitted'] ?? '').toLowerCase();
  if ((auto && auto !== 'no') || AUTO_SUBJECT.test(subject.trim())) return 'auto_reply';
  return 'reply';
}

export interface BounceInfo {
  /** Lower-cased addresses from X-Failed-Recipients (empty when the header is missing). */
  failedRecipients: string[];
  /** Short human reason, e.g. "Address not found". */
  reason: string;
}

const REASONS: Array<[RegExp, string]> = [
  [
    /address not found|couldn'?t be found|could not be found|does not exist|no such user|user unknown|unknown user|recipient (address )?rejected|invalid recipient|mailbox unavailable|account (has been )?disabled/i,
    'Address not found',
  ],
  [/mailbox (is )?full|over quota|quota exceeded/i, 'Mailbox full'],
  [/domain not found|dns|host not found|no mx/i, 'Domain not found'],
  [/blocked|rejected|policy|spam/i, 'Rejected by the recipient server'],
  [
    /message not delivered|wasn'?t delivered|not delivered|undeliverable|delivery (has )?failed/i,
    'Message not delivered',
  ],
];

/**
 * A permanent delivery failure (DSN) and what it says, or null when the
 * message is not one: replies, auto-replies and delay notices are null.
 */
export function bounceInfo(m: Pick<GmailMessageMeta, 'headers' | 'snippet'>): BounceInfo | null {
  if (classifyGmailMessage(m) !== 'bounce') return null;
  const text = `${m.headers.subject ?? ''} ${m.snippet ?? ''}`;
  if (DELAY.test(text) && !m.headers['x-failed-recipients']) return null;
  const failedRecipients = (m.headers['x-failed-recipients'] ?? '')
    .split(',')
    .map((s) => s.trim().replace(/^<|>$/g, '').toLowerCase())
    .filter((s) => s.includes('@'));
  const reason =
    REASONS.find(([re]) => re.test(text))?.[1] ??
    ((m.headers.subject ?? '').trim().slice(0, 120) || 'Bounced');
  return { failedRecipients, reason };
}
