import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { findCompanyByName, listContacts } from '@quarry/db';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { loadEnv, parseAppConfig } from '@quarry/shared';
import type { CmdCtx, CmdValues } from './outreach-cmds.js';
import { outreachImportCommand } from './outreach-import-cmd.js';

const adminUrl = testDbAdminUrl();
const FIXTURE = fileURLToPath(new URL('../../../packages/core/src/fixtures/outreach/startups.csv', import.meta.url));
const MAP = 'companyName=Company Name,contactEmail=email,contactName=Contact,role=Designation,notes=Remarks+Website';

describe.skipIf(!adminUrl)('quarry outreach import (postgres)', () => {
  let t: TestDb;
  let lines: string[];
  let ctx: CmdCtx;
  const run = (file: string | undefined, v: CmdValues) => outreachImportCommand(file, v, ctx);

  beforeAll(async () => {
    t = await createTestDb(adminUrl!);
    lines = [];
    ctx = { env: loadEnv({ DATABASE_URL: adminUrl! }), config: parseAppConfig({}), db: t.db, log: pino({ level: 'silent' }), out: (s) => lines.push(s) };
  });
  afterAll(async () => t?.drop());

  it('--dry-run prints every row with its status and writes nothing', async () => {
    expect(await run(FIXTURE, { map: MAP, 'dry-run': true })).toBe(0);
    const text = lines.join('\n');
    expect(text).toContain('rows: 7 · ok 3 · missing_company 1 · missing_email 1 · invalid_email 1 · duplicate_in_file 1 · already_contacted 0');
    expect(text).toContain('Dry run: nothing written.');
    expect(await findCompanyByName(t.db, 'Acme')).toBeNull();
  });

  it('writes the importable rows by default', async () => {
    lines.length = 0;
    expect(await run(FIXTURE, { map: MAP })).toBe(0);
    expect(lines.at(-1)).toContain('imported: 3 new, 0 updated contacts · 3 new, 0 existing companies · 4 rows skipped');
    const acme = (await findCompanyByName(t.db, 'Acme'))!;
    expect((await listContacts(t.db, { companyId: acme.id }))[0]).toMatchObject({ name: 'Asha Rao', email: 'asha@acme.com', role: 'CEO' });
  });

  it('explains usage mistakes', async () => {
    await expect(run(undefined, {})).rejects.toThrow(/usage: quarry outreach import/);
    await expect(run(FIXTURE, {})).rejects.toThrow(/columns of "startups.csv": Email, Website, Remarks, Company Name, Contact, Designation/);
    await expect(run(FIXTURE, { map: 'companyName=Nope,contactEmail=Email' })).rejects.toThrow(/no column "Nope"/);
    await expect(run(FIXTURE, { map: MAP, sheet: 'x' })).rejects.toThrow(/no sheet "x"/);
  });
});
