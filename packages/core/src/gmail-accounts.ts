import type { GmailAccountSlot } from '@quarry/shared';
import type { GmailHandle } from '@quarry/plugin-sdk';
import { createGmailClient, type GmailCredentials } from './gmail.js';
import type { DomainRateLimiter } from './rate-limiter.js';

// Several Gmail accounts (user1, user2, …) on one OAuth client. Each slot's
// refresh token lives in .env (GMAIL_REFRESH_TOKEN, GMAIL_REFRESH_TOKEN_N).
// Code that just needs "the" Gmail keeps getting one handle: the default
// account. Sending picks an account; reading (alerts, verification codes,
// reply/bounce tracking) looks at every connected account.

export interface GmailAccountInfo {
  alias: string;
  slot: number;
  /** From the Gmail profile; null when the account could not connect. */
  address: string | null;
  connected: boolean;
  /** Why it is not connected (revoked token, …). Never contains the token. */
  error: string | null;
  isDefault: boolean;
}

export interface GmailAccount extends GmailAccountInfo {
  handle: GmailHandle | null;
}

/** 400 for an unknown or disconnected account (the API maps statusCode). */
export class GmailAccountError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'GmailAccountError';
  }
}

const sameAddress = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** `user3` / `3` → 3; anything else → null. */
export function parseGmailAlias(s: string): number | null {
  const m = /^(?:user)?(\d+)$/i.exec(s.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

export class GmailAccounts {
  private readonly accounts: GmailAccount[];
  private readonly defaultIndex: number;
  private merged: GmailHandle | undefined;

  constructor(accounts: Array<Omit<GmailAccount, 'isDefault'>>, opts: { defaultAccount?: string | null } = {}) {
    const sorted = [...accounts].sort((a, b) => a.slot - b.slot);
    this.defaultIndex = pickDefault(sorted, opts.defaultAccount ?? null);
    this.accounts = sorted.map((a, i) => ({ ...a, isDefault: i === this.defaultIndex }));
  }

  /** One already-connected handle as `user1` (tests, and callers with a single Gmail). */
  static single(handle: GmailHandle | undefined): GmailAccounts {
    return new GmailAccounts(handle ? [{ alias: 'user1', slot: 1, address: handle.address, connected: true, error: null, handle }] : []);
  }

  /** What the UI / CLI may show (no handles, no tokens). */
  list(): GmailAccountInfo[] {
    return this.accounts.map(({ handle: _h, ...info }) => info);
  }

  /** The default sending account's handle (what single-Gmail code gets). */
  default(): GmailHandle | undefined {
    return this.accounts[this.defaultIndex]?.handle ?? undefined;
  }

  defaultAccount(): GmailAccount | undefined {
    return this.accounts[this.defaultIndex];
  }

  /** Every connected handle, default first. */
  handles(): GmailHandle[] {
    const d = this.default();
    return [...(d ? [d] : []), ...this.accounts.filter((a) => a.handle && a.handle !== d).map((a) => a.handle!)];
  }

  /** The account named by `user2`, `2` or an address (case-insensitive), or undefined. */
  find(aliasOrEmail: string): GmailAccount | undefined {
    const s = aliasOrEmail.trim();
    if (s.includes('@')) return this.accounts.find((a) => sameAddress(a.address, s));
    const slot = parseGmailAlias(s);
    return slot === null ? undefined : this.accounts.find((a) => a.slot === slot);
  }

  /** Like `find`, but the account must exist and be connected (else a 400-style GmailAccountError). */
  resolve(aliasOrEmail: string): GmailAccount & { handle: GmailHandle; address: string } {
    const a = this.find(aliasOrEmail);
    const known = this.accounts.map((x) => `${x.alias}${x.address ? ` (${x.address})` : ''}`).join(', ') || 'none';
    if (!a) throw new GmailAccountError(`unknown Gmail account "${aliasOrEmail}"; connected accounts: ${known}`);
    if (!a.handle || !a.address) throw new GmailAccountError(`Gmail account ${a.alias}${a.address ? ` (${a.address})` : ''} is not connected: ${a.error ?? 'no login'}; run \`quarry gmail auth ${a.alias}\``);
    return a as GmailAccount & { handle: GmailHandle; address: string };
  }

  /** The connected handle whose address is exactly `address`; undefined otherwise (no fallback). */
  byAddress(address: string): GmailHandle | undefined {
    return this.accounts.find((a) => a.handle && sameAddress(a.address, address))?.handle ?? undefined;
  }

  /** For logged rows: the account with that address; null or unknown → the default. */
  forAddress(address: string | null | undefined): GmailHandle | undefined {
    return (address ? this.byAddress(address) : undefined) ?? this.default();
  }

  /**
   * One read handle over every connected account (job alerts, verification
   * codes, reply/bounce tracking). Messages of the default account keep their
   * Gmail ids; others get `<slot>~` prefixed so getMessage can route them.
   * Thread ids are left as Gmail gives them (they're matched against the log).
   * Writes (send / drafts) go to the default account. With one account this is
   * just that account's handle.
   */
  reader(): GmailHandle | undefined {
    const connected = this.accounts.filter((a) => a.handle);
    const d = this.defaultAccount();
    if (connected.length <= 1 || !d?.handle) return this.default() ?? connected[0]?.handle ?? undefined;
    return (this.merged ??= mergedReader(d.handle, connected.filter((a) => a !== d).map((a) => ({ slot: a.slot, handle: a.handle! }))));
  }
}

function pickDefault(accounts: Array<Omit<GmailAccount, 'isDefault'>>, wanted: string | null): number {
  const ok = (i: number) => i >= 0 && !!accounts[i]!.handle;
  if (wanted?.trim()) {
    const w = wanted.trim();
    const slot = w.includes('@') ? null : parseGmailAlias(w);
    const i = accounts.findIndex((a) => (slot !== null ? a.slot === slot : sameAddress(a.address, w)));
    if (ok(i)) return i;
  }
  const one = accounts.findIndex((a) => a.slot === 1);
  if (ok(one)) return one;
  const firstConnected = accounts.findIndex((a) => a.handle);
  return firstConnected >= 0 ? firstConnected : accounts.length ? 0 : -1;
}

const SEP = '~';

function mergedReader(primary: GmailHandle, others: Array<{ slot: number; handle: GmailHandle }>): GmailHandle {
  const route = (id: string): { handle: GmailHandle; id: string } => {
    const i = id.indexOf(SEP);
    if (i > 0) {
      const slot = Number(id.slice(0, i));
      const o = others.find((x) => x.slot === slot);
      if (o) return { handle: o.handle, id: id.slice(i + 1) };
    }
    return { handle: primary, id };
  };
  const all = [{ slot: 0, handle: primary }, ...others];
  return {
    ...primary,
    address: primary.address,
    ...(primary.search
      ? {
          async search(q: string, max?: number) {
            // One revoked account must not stop the others; fail only when every account fails.
            const res = await Promise.allSettled(all.map((a) => (a.handle.search ? a.handle.search(q, max) : Promise.resolve([]))));
            if (res.every((r) => r.status === 'rejected')) throw (res[0] as PromiseRejectedResult).reason;
            return res.flatMap((r, i) =>
              r.status === 'fulfilled' ? r.value.map((m) => (i === 0 ? m : { id: `${all[i]!.slot}${SEP}${m.id}`, threadId: m.threadId })) : [],
            );
          },
        }
      : {}),
    ...(primary.getMessage
      ? {
          async getMessage(id: string) {
            const r = route(id);
            const m = await r.handle.getMessage!(r.id);
            return { ...m, id };
          },
        }
      : {}),
    ...(primary.threadMessages
      ? {
          // Thread ids are per mailbox: ask every account, keep what each one has (ids routed like search).
          async threadMessages(threadId: string) {
            const res = await Promise.allSettled(all.map((a) => (a.handle.threadMessages ? a.handle.threadMessages(threadId) : Promise.resolve([]))));
            if (res.every((r) => r.status === 'rejected')) throw (res[0] as PromiseRejectedResult).reason;
            return res.flatMap((r, i) => (r.status === 'fulfilled' ? r.value.map((m) => (i === 0 ? m : { ...m, id: `${all[i]!.slot}${SEP}${m.id}` })) : []));
          },
        }
      : {}),
    ...(primary.getMessageBody
      ? {
          async getMessageBody(id: string) {
            const r = route(id);
            return r.handle.getMessageBody!(r.id);
          },
        }
      : {}),
  };
}

/**
 * Connect every slot. A slot that fails (revoked token, network) stays in the
 * list with its error instead of failing the rest. Tokens never appear in errors.
 */
export async function connectGmailAccounts(
  creds: GmailCredentials,
  slots: GmailAccountSlot[],
  limiter: DomainRateLimiter,
  opts: { defaultAccount?: string | null; connect?: typeof createGmailClient } = {},
): Promise<GmailAccounts> {
  const connect = opts.connect ?? createGmailClient;
  const accounts = await Promise.all(
    slots.map(async (s): Promise<Omit<GmailAccount, 'isDefault'>> => {
      try {
        const handle = await connect({ ...creds, refreshToken: s.refreshToken }, limiter);
        return { alias: s.alias, slot: s.slot, address: handle.address, connected: true, error: null, handle };
      } catch (err) {
        const msg = (err instanceof Error ? err.message : String(err)).split(s.refreshToken).join('[token]');
        return { alias: s.alias, slot: s.slot, address: null, connected: false, error: msg, handle: null };
      }
    }),
  );
  return new GmailAccounts(accounts, { defaultAccount: opts.defaultAccount ?? null });
}
