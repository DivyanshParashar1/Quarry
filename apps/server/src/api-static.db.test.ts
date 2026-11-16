import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestDb, testDbAdminUrl, type TestDb } from '@quarry/db/testing';
import { buildApi } from './api.js';

const adminUrl = testDbAdminUrl();

describe.skipIf(!adminUrl)('dashboard static files (postgres)', () => {
  let t: TestDb;
  let app: FastifyInstance;
  const webDir = mkdtempSync(join(tmpdir(), 'quarry-web-'));

  beforeAll(async () => {
    mkdirSync(join(webDir, 'assets'));
    writeFileSync(join(webDir, 'index.html'), '<!doctype html><script type="module" src="/assets/index-old.js"></script>');
    writeFileSync(join(webDir, 'assets', 'index-old.js'), 'console.log(1)');
    t = await createTestDb(adminUrl!);
    app = await buildApi({ db: t.db, webDir });
  });
  afterAll(async () => {
    await app?.close();
    await t?.drop();
    rmSync(webDir, { recursive: true, force: true });
  });

  it('serves bundles built after the server started, and 404s missing ones instead of index.html', async () => {
    // `pnpm web:build` while the server runs: new hashed name.
    writeFileSync(join(webDir, 'assets', 'index-new.js'), 'console.log(2)');
    const fresh = await app.inject({ method: 'GET', url: '/assets/index-new.js' });
    expect(fresh.statusCode).toBe(200);
    expect(fresh.headers['content-type']).toMatch(/javascript/);

    const missing = await app.inject({ method: 'GET', url: '/assets/index-gone.js' });
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['content-type']).not.toMatch(/html/);

    const route = await app.inject({ method: 'GET', url: '/compose' });
    expect(route.statusCode).toBe(200);
    expect(route.body).toContain('<!doctype html>');
  });
});
