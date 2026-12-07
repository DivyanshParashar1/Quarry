import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { gmailSlotEnvKey, type Env } from '@quarry/shared';
import { DomainRateLimiter, createGmailClient, exchangeGmailCode, gmailAuthUrl, parseGmailAlias, type GmailAccountInfo, type GmailCredentials } from '@quarry/core';

// `quarry gmail auth`: local OAuth (installed-app flow) against the user's own
// Google OAuth client. The refresh token goes into .env (gitignored, 0600)
// and is never printed or logged.

export function gmailCredentials(env: Env): GmailCredentials {
  if (!env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET) {
    throw new Error('Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env (Google Cloud OAuth client, type "Desktop app").');
  }
  return { clientId: env.GMAIL_CLIENT_ID, clientSecret: env.GMAIL_CLIENT_SECRET, redirectUri: env.GMAIL_REDIRECT_URI };
}

/** Wait for Google to redirect back to our loopback URI; resolves with the code once the state matches. */
export function waitForAuthCode(redirectUri: string, state: string, timeoutMs = 5 * 60_000): Promise<string> {
  const u = new URL(redirectUri);
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) {
    return Promise.reject(new Error(`GMAIL_REDIRECT_URI must be an http loopback URL, got ${redirectUri}`));
  }
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', redirectUri);
      if (url.pathname !== u.pathname) {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const ok = !error && code && url.searchParams.get('state') === state;
      res.writeHead(ok ? 200 : 400, { 'content-type': 'text/plain', connection: 'close' });
      res.end(ok ? 'Quarry is connected to Gmail. You can close this tab.' : `Authorization failed: ${error ?? 'state mismatch'}`);
      finish(() => (ok ? resolve(code) : reject(new Error(`authorization failed: ${error ?? 'state mismatch'}`))));
    });
    const timer = setTimeout(() => finish(() => reject(new Error('timed out waiting for the Google redirect'))), timeoutMs);
    const finish = (fn: () => void) => {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      fn();
    };
    server.on('error', (err) => finish(() => reject(err)));
    server.listen(Number(u.port || 80), u.hostname.replace(/^\[|\]$/g, ''));
  });
}

/** Set KEY=value in a dotenv file (replacing an existing line) and make the file owner-only. */
export function writeEnvVar(path: string, key: string, value: string): void {
  if (/[\r\n]/.test(value)) throw new Error('refusing to write a multi-line env value');
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split('\n') : [];
  const re = new RegExp(`^\\s*${key}\\s*=`);
  const i = lines.findIndex((l) => re.test(l));
  if (i >= 0) lines[i] = `${key}=${value}`;
  else {
    if (lines.length && lines[lines.length - 1] !== '') lines.push('');
    lines.splice(lines.length - 1, 0, `${key}=${value}`);
  }
  writeFileSync(path, lines.join('\n'), { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** Remove KEY's line(s) from a dotenv file (keeps it owner-only). True when something was removed. */
export function removeEnvVar(path: string, key: string): boolean {
  if (!existsSync(path)) return false;
  const lines = readFileSync(path, 'utf8').split('\n');
  const re = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
  const kept = lines.filter((l) => !re.test(l));
  if (kept.length === lines.length) return false;
  writeFileSync(path, kept.join('\n'), { mode: 0o600 });
  chmodSync(path, 0o600);
  return true;
}

/** Which slot `quarry gmail auth [account]` writes, and which address it must end up with. */
export interface GmailAuthTarget {
  slot: number;
  alias: string;
  /** The Google account the user must sign in with (an email argument); null = any. */
  expectAddress: string | null;
  /** Re-authorising a slot that already has a token. */
  reauth: boolean;
}

const lowestFreeSlot = (taken: number[]) => {
  let n = 1;
  while (taken.includes(n)) n++;
  return n;
};

/**
 * `quarry gmail auth [account]` → slot. No argument: user1 when there are no
 * accounts, else the lowest free slot (a new account). `userN` / `N`: that slot
 * (re-auth when it exists). An email: the slot already connected with that
 * address, else the lowest free slot, and the signed-in account must be that address.
 */
export function gmailAuthTarget(arg: string | undefined, accounts: Pick<GmailAccountInfo, 'slot' | 'address'>[]): GmailAuthTarget {
  const taken = accounts.map((a) => a.slot);
  const at = (slot: number, expectAddress: string | null): GmailAuthTarget => ({ slot, alias: `user${slot}`, expectAddress, reauth: taken.includes(slot) });
  const a = arg?.trim();
  if (!a) return at(lowestFreeSlot(taken), null);
  if (a.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a)) throw new Error(`"${a}" is not an email address`);
    const hit = accounts.find((x) => x.address?.toLowerCase() === a.toLowerCase());
    return at(hit ? hit.slot : lowestFreeSlot(taken), a);
  }
  const slot = parseGmailAlias(a);
  if (slot === null) throw new Error(`unknown account "${a}": use user1, user2, … (or 2, 3), or an email address`);
  return at(slot, null);
}

/** After OAuth: why the signed-in address must not be saved into `target`'s slot, or null when it's fine. */
export function gmailAuthProblem(target: GmailAuthTarget, address: string, accounts: Pick<GmailAccountInfo, 'slot' | 'alias' | 'address'>[]): string | null {
  if (target.expectAddress && target.expectAddress.toLowerCase() !== address.toLowerCase()) {
    return `You signed in as ${address}, not ${target.expectAddress}. Nothing was saved; run it again and pick ${target.expectAddress} in Google's account chooser.`;
  }
  const other = accounts.find((a) => a.slot !== target.slot && a.address?.toLowerCase() === address.toLowerCase());
  if (other) return `${address} is already connected as ${other.alias}. Nothing was saved; to re-authorise it run \`quarry gmail auth ${other.alias}\`.`;
  return null;
}

/**
 * `quarry gmail auth [account]`: OAuth in the browser, check the signed-in
 * address, then write that slot's refresh token to .env (0600). The token is
 * never printed. `accounts` are the slots already in .env (with their addresses).
 */
export async function gmailAuth(
  env: Env,
  envPath: string,
  print: (s: string) => void,
  o: { account?: string; accounts?: GmailAccountInfo[] } = {},
): Promise<{ address: string; alias: string; reauth: boolean }> {
  const creds = gmailCredentials(env);
  const accounts = o.accounts ?? [];
  const target = gmailAuthTarget(o.account, accounts);
  const state = randomBytes(16).toString('hex');
  const who = target.expectAddress ? ` with ${target.expectAddress}` : '';
  print(`${target.reauth ? 'Re-authorising' : 'Adding'} ${target.alias}. Open this URL in your browser, sign in${who} and allow access (send + read + drafts):\n\n  ${gmailAuthUrl(creds, state)}\n`);
  print(`Waiting for the redirect to ${creds.redirectUri} …`);
  const code = await waitForAuthCode(creds.redirectUri, state);
  const { refreshToken } = await exchangeGmailCode(creds, code);
  const client = await createGmailClient({ ...creds, refreshToken }, new DomainRateLimiter());
  const problem = gmailAuthProblem(target, client.address, accounts);
  if (problem) throw new Error(problem);
  writeEnvVar(envPath, gmailSlotEnvKey(target.slot), refreshToken);
  return { address: client.address, alias: target.alias, reauth: target.reauth };
}
