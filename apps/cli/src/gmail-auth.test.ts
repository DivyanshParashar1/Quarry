import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gmailAuthProblem, gmailAuthTarget, removeEnvVar, waitForAuthCode, writeEnvVar } from './gmail-auth.js';

describe('writeEnvVar', () => {
  it('replaces an existing key, appends a missing one, and makes the file owner-only', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'quarry-env-')), '.env');
    writeFileSync(f, 'A=1\nGMAIL_REFRESH_TOKEN=\nB=2\n', { mode: 0o644 });
    writeEnvVar(f, 'GMAIL_REFRESH_TOKEN', 'tok');
    expect(readFileSync(f, 'utf8')).toBe('A=1\nGMAIL_REFRESH_TOKEN=tok\nB=2\n');
    writeEnvVar(f, 'NEW', 'x');
    expect(readFileSync(f, 'utf8')).toBe('A=1\nGMAIL_REFRESH_TOKEN=tok\nB=2\nNEW=x\n');
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(() => writeEnvVar(f, 'X', 'a\nB=evil')).toThrow(/multi-line/);
  });
});

describe('waitForAuthCode', () => {
  const uri = 'http://127.0.0.1:53999/oauth2callback';

  it('resolves with the code when the state matches', async () => {
    const p = waitForAuthCode(uri, 'st8', 5000);
    await new Promise((r) => setTimeout(r, 50));
    expect((await fetch(`${uri}?code=abc&state=st8`)).status).toBe(200);
    await expect(p).resolves.toBe('abc');
  });

  it('rejects a mismatched state or an error redirect', async () => {
    const p = waitForAuthCode(uri, 'st8', 5000);
    const caught = p.catch((e: Error) => e);
    await new Promise((r) => setTimeout(r, 50));
    expect((await fetch(`${uri}?code=abc&state=evil`)).status).toBe(400);
    expect(((await caught) as Error).message).toMatch(/state mismatch/);
  });

  it('refuses non-loopback redirect URIs', async () => {
    await expect(waitForAuthCode('https://example.com/cb', 's')).rejects.toThrow(/loopback/);
  });
});

describe('removeEnvVar', () => {
  it('deletes only that key (an `export` prefix too) and keeps the file owner-only', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'quarry-env-')), '.env');
    writeFileSync(f, 'GMAIL_REFRESH_TOKEN=a\nGMAIL_REFRESH_TOKEN_2=b\nexport GMAIL_REFRESH_TOKEN_22=c\nB=2\n', { mode: 0o644 });
    expect(removeEnvVar(f, 'GMAIL_REFRESH_TOKEN_2')).toBe(true);
    expect(readFileSync(f, 'utf8')).toBe('GMAIL_REFRESH_TOKEN=a\nexport GMAIL_REFRESH_TOKEN_22=c\nB=2\n');
    expect(removeEnvVar(f, 'GMAIL_REFRESH_TOKEN_22')).toBe(true);
    expect(readFileSync(f, 'utf8')).toBe('GMAIL_REFRESH_TOKEN=a\nB=2\n');
    expect(removeEnvVar(f, 'MISSING')).toBe(false);
    expect(statSync(f).mode & 0o777).toBe(0o600);
  });
});

describe('gmailAuthTarget', () => {
  const existing = [
    { slot: 1, alias: 'user1', address: 'one@gmail.com' },
    { slot: 2, alias: 'user2', address: 'two@gmail.com' },
    { slot: 5, alias: 'user5', address: null },
  ];

  it('no argument: user1 when empty, else the lowest free slot (a new account)', () => {
    expect(gmailAuthTarget(undefined, [])).toEqual({ slot: 1, alias: 'user1', expectAddress: null, reauth: false });
    expect(gmailAuthTarget(undefined, existing)).toEqual({ slot: 3, alias: 'user3', expectAddress: null, reauth: false });
  });

  it('userN or N: that slot, re-auth when it exists', () => {
    expect(gmailAuthTarget('user2', existing)).toMatchObject({ slot: 2, reauth: true });
    expect(gmailAuthTarget('5', existing)).toMatchObject({ slot: 5, alias: 'user5', reauth: true });
    expect(gmailAuthTarget('user7', existing)).toMatchObject({ slot: 7, reauth: false });
    expect(() => gmailAuthTarget('bob', existing)).toThrow(/unknown account/);
  });

  it('an email: its existing slot, else the next free one; the signed-in address must match', () => {
    expect(gmailAuthTarget('TWO@gmail.com', existing)).toEqual({ slot: 2, alias: 'user2', expectAddress: 'TWO@gmail.com', reauth: true });
    expect(gmailAuthTarget('new@gmail.com', existing)).toEqual({ slot: 3, alias: 'user3', expectAddress: 'new@gmail.com', reauth: false });
    expect(() => gmailAuthTarget('not@an', existing)).toThrow(/not an email/);
  });

  it('refuses the wrong Google account, and one already connected in another slot', () => {
    const t = gmailAuthTarget('new@gmail.com', existing);
    expect(gmailAuthProblem(t, 'other@gmail.com', existing)).toMatch(/signed in as other@gmail.com, not new@gmail.com/);
    expect(gmailAuthProblem(t, 'New@Gmail.com', existing)).toBeNull();
    const fresh = gmailAuthTarget(undefined, existing);
    expect(gmailAuthProblem(fresh, 'one@gmail.com', existing)).toMatch(/already connected as user1/);
    // Re-authorising user1 with its own address is fine.
    expect(gmailAuthProblem(gmailAuthTarget('user1', existing), 'one@gmail.com', existing)).toBeNull();
  });
});
