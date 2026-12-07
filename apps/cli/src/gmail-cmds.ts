import { findUp, gmailSlotEnvKey, type Env } from '@quarry/shared';
import { listSentEmails, type DB } from '@quarry/db';
import { DomainRateLimiter, type GmailAccountInfo, type GmailAccounts } from '@quarry/core';
import { resolve } from 'node:path';
import { gmailAuth, removeEnvVar, writeEnvVar } from './gmail-auth.js';
import { createGmailAccounts } from './runtime.js';
import { table } from './format.js';
import { CmdError } from './outreach-cmds.js';

// `quarry gmail auth [account] | list | status | default <account> | remove <account> [--force]`.
// Accounts are .env slots: user1 = GMAIL_REFRESH_TOKEN, userN = GMAIL_REFRESH_TOKEN_N.
// Refresh tokens are never printed.

export const GMAIL_SUBCOMMANDS = ['auth', 'list', 'status', 'default', 'remove'] as const;

function envPath(): string {
  return findUp('.env') ?? resolve('.env');
}

export function formatGmailAccounts(accounts: GmailAccountInfo[]): string {
  if (!accounts.length) return 'No Gmail account connected. Run `quarry gmail auth`.';
  return (
    table(accounts, [
      { header: '', value: (a) => (a.isDefault ? '*' : '') },
      { header: 'account', value: (a) => a.alias },
      { header: 'address', value: (a) => a.address ?? '—' },
      { header: 'status', value: (a) => (a.connected ? 'connected' : `error: ${a.error ?? 'not connected'}`), max: 100 },
    ]) + '\n* = default sending account (`quarry gmail default <account>` to change)'
  );
}

/** The account a `default` / `remove` argument names: alias, number or address. */
function pick(accounts: GmailAccounts, arg: string | undefined, usage: string) {
  if (!arg) throw new CmdError(`usage: ${usage}`);
  const a = accounts.find(arg);
  if (!a) throw new CmdError(`no Gmail account "${arg}"; \`quarry gmail list\` shows them`);
  return a;
}

/** Scheduled mails waiting in this account's Gmail drafts (rows with no sender belong to the default account). */
async function scheduledFrom(db: DB, a: GmailAccountInfo): Promise<number> {
  const rows = await listSentEmails(db, { status: ['scheduled'], limit: 10_000 });
  return rows.filter((r) => (r.fromAddress ? !!a.address && r.fromAddress.toLowerCase() === a.address.toLowerCase() : a.isDefault)).length;
}

export async function gmailCommand(
  sub: string | undefined,
  arg: string | undefined,
  values: { force?: boolean | undefined },
  c: { env: Env; db: DB; print?: (s: string) => void },
): Promise<number> {
  const print = c.print ?? ((s: string) => console.log(s));
  const path = envPath();
  if (sub === 'auth') {
    // Connect what's already there first, so an email argument can find its slot and duplicates are refused.
    const accounts = await createGmailAccounts(c.env, new DomainRateLimiter());
    const r = await gmailAuth(c.env, path, print, { ...(arg ? { account: arg } : {}), accounts: accounts.list() }).catch((err: Error) => {
      throw new CmdError(err.message);
    });
    print(`Connected ${r.address} as ${r.alias}. Token saved to ${path} (mode 600).`);
    if (!r.reauth && accounts.list().length) {
      print('Install the scheduled-send Apps Script in this account too (GET /api/compose/apps-script), and add it as a test user on the OAuth consent screen if you have not.');
    }
    print('Restart the server to pick it up.');
    return 0;
  }

  const accounts = await createGmailAccounts(c.env, new DomainRateLimiter());
  if (sub === 'list' || sub === 'status') {
    print(formatGmailAccounts(accounts.list()));
    if (sub === 'status') print(`mode ${c.env.MODE}`);
    return accounts.default() ? 0 : 1;
  }
  if (sub === 'default') {
    const a = pick(accounts, arg, 'quarry gmail default <user2|email>');
    // The address survives slots being renumbered; a disconnected account only has its alias.
    writeEnvVar(path, 'GMAIL_DEFAULT_ACCOUNT', a.address ?? a.alias);
    print(`Default sending account: ${a.alias}${a.address ? ` (${a.address})` : ''}.${a.connected ? '' : ` It is not connected (${a.error ?? 'no login'}); until it is, ${accounts.default()?.address ?? 'nothing'} sends.`} Restart the server to pick it up.`);
    return 0;
  }
  if (sub === 'remove') {
    const a = pick(accounts, arg, 'quarry gmail remove <user2|email> [--force]');
    if (!values.force) {
      if (!a.address) {
        throw new CmdError(`${a.alias} is not connected, so its address (and any mail scheduled from it) is unknown. Re-run with --force to remove it anyway.`);
      }
      const n = await scheduledFrom(c.db, a);
      if (n) {
        throw new CmdError(`${a.alias} (${a.address}) has ${n} scheduled mail${n === 1 ? '' : 's'} waiting in its Gmail drafts; without the account Quarry can't track or cancel them. Cancel them first, or re-run with --force.`);
      }
    }
    removeEnvVar(path, gmailSlotEnvKey(a.slot));
    const def = (process.env.GMAIL_DEFAULT_ACCOUNT ?? c.env.GMAIL_DEFAULT_ACCOUNT ?? '').trim().toLowerCase();
    if (def && (def === a.alias || def === String(a.slot) || (a.address && def === a.address.toLowerCase()))) {
      removeEnvVar(path, 'GMAIL_DEFAULT_ACCOUNT');
      print('It was the default account; the default is now the lowest remaining slot.');
    }
    print(`Removed ${a.alias}${a.address ? ` (${a.address})` : ''} from ${path}. Revoke Quarry's access at myaccount.google.com/permissions if you no longer use it. Restart the server to pick it up.`);
    return 0;
  }
  throw new CmdError(`unknown gmail command "${sub ?? ''}": auth [account] | list | default <account> | remove <account> [--force] | alerts | subscribe-template`);
}
