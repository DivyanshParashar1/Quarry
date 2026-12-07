import { describe, it, expect, beforeEach } from 'vitest';
import { gmailAccountSlots, gmailSlotEnvKey, loadEnv, resetEnvCache } from './config.js';

describe('loadEnv', () => {
  beforeEach(() => resetEnvCache());

  it('parses valid env', () => {
    const env = loadEnv({ DATABASE_URL: 'postgres://u:p@localhost:5432/db' } as NodeJS.ProcessEnv);
    expect(env.PORT).toBe(3000);
    expect(env.LLM_PROVIDER).toBe('claude-code');
    expect(env.MODE).toBe('dev');
  });

  it('throws on missing DATABASE_URL', () => {
    expect(() => loadEnv({} as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL/);
  });

  it('rejects invalid LLM_PROVIDER', () => {
    expect(() =>
      loadEnv({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        LLM_PROVIDER: 'nope',
      } as NodeJS.ProcessEnv),
    ).toThrow(/LLM_PROVIDER/);
  });
});

describe('gmailAccountSlots', () => {
  it('reads user1 from the legacy key and userN from GMAIL_REFRESH_TOKEN_N, lowest first', () => {
    const slots = gmailAccountSlots({ GMAIL_REFRESH_TOKEN_5: 'e', GMAIL_REFRESH_TOKEN: 'a', GMAIL_REFRESH_TOKEN_2: 'b', OTHER: 'x' });
    expect(slots).toEqual([
      { alias: 'user1', slot: 1, refreshToken: 'a' },
      { alias: 'user2', slot: 2, refreshToken: 'b' },
      { alias: 'user5', slot: 5, refreshToken: 'e' },
    ]);
  });

  it('skips empty values, slot 1 written as _1, and non-canonical spellings', () => {
    expect(gmailAccountSlots({ GMAIL_REFRESH_TOKEN: '  ', GMAIL_REFRESH_TOKEN_3: 'c', GMAIL_REFRESH_TOKEN_4: '', GMAIL_REFRESH_TOKEN_1: 'x', GMAIL_REFRESH_TOKEN_03: 'y' })).toEqual([
      { alias: 'user3', slot: 3, refreshToken: 'c' },
    ]);
    expect(gmailAccountSlots({})).toEqual([]);
  });

  it('maps slots to env keys', () => {
    expect(gmailSlotEnvKey(1)).toBe('GMAIL_REFRESH_TOKEN');
    expect(gmailSlotEnvKey(7)).toBe('GMAIL_REFRESH_TOKEN_7');
    expect(() => gmailSlotEnvKey(0)).toThrow();
  });
});
