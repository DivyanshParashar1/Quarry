import { describe, expect, it } from 'vitest';
import { fakeGmail } from '@quarry/plugin-sdk/testing';
import { GmailAccountError, GmailAccounts, connectGmailAccounts, parseGmailAlias } from './gmail-accounts.js';
import { DomainRateLimiter } from './rate-limiter.js';

const creds = { clientId: 'id', clientSecret: 'secret', redirectUri: 'http://127.0.0.1:1/cb' };
const slots = [
  { alias: 'user1', slot: 1, refreshToken: 'tok-1' },
  { alias: 'user2', slot: 2, refreshToken: 'tok-2' },
  { alias: 'user5', slot: 5, refreshToken: 'tok-5-revoked' },
];
/** No network: each token maps to a fake mailbox; the revoked one throws (mentioning the token, which must not leak). */
const fakeConnect = (async (c: { refreshToken: string }) => {
  if (c.refreshToken === 'tok-1') return fakeGmail('one@gmail.com');
  if (c.refreshToken === 'tok-2') return fakeGmail('Two@Gmail.com');
  throw new Error(`invalid_grant for ${c.refreshToken}`);
}) as never;

describe('connectGmailAccounts', () => {
  it('keeps a failing account in the list with its error, without the token', async () => {
    const accounts = await connectGmailAccounts(creds, slots, new DomainRateLimiter(), { connect: fakeConnect });
    const list = accounts.list();
    expect(list.map((a) => [a.alias, a.address, a.connected, a.isDefault])).toEqual([
      ['user1', 'one@gmail.com', true, true],
      ['user2', 'Two@Gmail.com', true, false],
      ['user5', null, false, false],
    ]);
    expect(list[2]!.error).toBe('invalid_grant for [token]');
    expect(JSON.stringify(list)).not.toMatch(/tok-/);
    expect(accounts.handles().map((h) => h.address)).toEqual(['one@gmail.com', 'Two@Gmail.com']);
  });

  it('honours GMAIL_DEFAULT_ACCOUNT by alias or address, falling back to user1 / the lowest connected slot', async () => {
    const by = async (d: string | null, s = slots) => (await connectGmailAccounts(creds, s, new DomainRateLimiter(), { connect: fakeConnect, defaultAccount: d })).default()?.address;
    expect(await by('user2')).toBe('Two@Gmail.com');
    expect(await by('two@gmail.com')).toBe('Two@Gmail.com');
    expect(await by('user5')).toBe('one@gmail.com'); // not connected → user1
    expect(await by('nobody@x.com')).toBe('one@gmail.com');
    expect(await by(null, slots.slice(1))).toBe('Two@Gmail.com'); // no user1 → lowest connected
    expect(await by(null, [slots[2]!])).toBeUndefined();
  });
});

describe('GmailAccounts', () => {
  const one = fakeGmail('one@gmail.com');
  const two = fakeGmail('two@gmail.com');
  const accounts = new GmailAccounts([
    { alias: 'user1', slot: 1, address: 'one@gmail.com', connected: true, error: null, handle: one },
    { alias: 'user2', slot: 2, address: 'two@gmail.com', connected: true, error: null, handle: two },
    { alias: 'user3', slot: 3, address: null, connected: false, error: 'invalid_grant', handle: null },
  ]);

  it('resolves an alias, a bare number or an address (case-insensitive)', () => {
    expect(accounts.resolve('user2').handle).toBe(two);
    expect(accounts.resolve('2').handle).toBe(two);
    expect(accounts.resolve('USER1').handle).toBe(one);
    expect(accounts.resolve('TWO@gmail.com').handle).toBe(two);
  });

  it('refuses unknown and disconnected accounts with a 400', () => {
    expect(() => accounts.resolve('user9')).toThrow(GmailAccountError);
    expect(() => accounts.resolve('x@y.com')).toThrow(/unknown Gmail account "x@y.com"/);
    expect(() => accounts.resolve('user3')).toThrow(/not connected: invalid_grant/);
    try {
      accounts.resolve('nope');
    } catch (err) {
      expect((err as GmailAccountError).statusCode).toBe(400);
    }
  });

  it('forAddress: legacy null / unknown rows go to the default; byAddress never falls back', () => {
    expect(accounts.forAddress(null)).toBe(one);
    expect(accounts.forAddress('two@gmail.com')).toBe(two);
    expect(accounts.forAddress('gone@gmail.com')).toBe(one);
    expect(accounts.byAddress('gone@gmail.com')).toBeUndefined();
  });

  it('parses aliases', () => {
    expect(parseGmailAlias('user12')).toBe(12);
    expect(parseGmailAlias('3')).toBe(3);
    expect(parseGmailAlias('user0')).toBeNull();
    expect(parseGmailAlias('bob')).toBeNull();
  });

  it('reader(): one search across accounts; other accounts get routable ids, thread ids untouched', async () => {
    one.receive({ threadId: 'ta', from: 'alerts@linkedin.com', subject: 'Jobs A' });
    two.receive({ threadId: 'tb', from: 'alerts@linkedin.com', subject: 'Jobs B', body: 'body b' });
    const r = accounts.reader()!;
    expect(r.address).toBe('one@gmail.com');
    const refs = await r.search!('from:alerts@linkedin.com');
    expect(refs.map((x) => x.threadId).sort()).toEqual(['ta', 'tb']);
    const b = refs.find((x) => x.threadId === 'tb')!;
    expect(b.id).toMatch(/^2~/);
    expect((await r.getMessage!(b.id)).headers.subject).toBe('Jobs B');
    expect((await r.getMessageBody!(b.id)).text).toBe('body b');
    expect(refs.find((x) => x.threadId === 'ta')!.id).not.toContain('~');
    // One account is just that account.
    expect(GmailAccounts.single(one).reader()).toBe(one);
  });
});
