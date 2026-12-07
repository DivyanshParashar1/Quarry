import { getJson } from './http';

/** A sending Gmail account (alias user1, user2, ...). One is the default. */
export interface GmailAccount {
  alias: string;
  address: string | null;
  connected: boolean;
  error: string | null;
  isDefault: boolean;
  /** Mails this account sent today / has scheduled for today. */
  sentToday: number;
  scheduledToday: number;
}

/** `outreach.pacing`: the hard sending window and the ceilings (fixed; shown, never edited here). */
export interface Pacing {
  enabled: boolean;
  timezone: string;
  windowLocal: [string, string];
  /** ISO weekdays, 1 = Monday. */
  days: number[];
  maxPerDay: number;
  maxPerHour: number;
  perDomainPerDay: number;
}

export interface SendingContext {
  mode: 'live' | 'dry_run';
  gmail: { connected: boolean; address: string | null; accounts?: GmailAccount[] };
  pacing: Pacing;
}

export const getGmailAccounts = (): Promise<GmailAccount[]> =>
  getJson<{ accounts: GmailAccount[] }>('/api/gmail/accounts').then((r) => r.accounts);

export const getSendingContext = (): Promise<SendingContext> =>
  getJson<SendingContext>('/api/compose/context');

/** Accounts from the compose context; an older server only knows the default address. */
export function accountsOf(gmail: SendingContext['gmail'] | undefined): GmailAccount[] {
  if (!gmail) return [];
  if (gmail.accounts?.length) return gmail.accounts;
  if (!gmail.address && !gmail.connected) return [];
  return [
    {
      alias: 'default',
      address: gmail.address,
      connected: gmail.connected,
      error: null,
      isDefault: true,
      sentToday: 0,
      scheduledToday: 0,
    },
  ];
}
