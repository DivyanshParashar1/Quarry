import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadCatalog } from './catalog.js';
import { NoResumeError } from './errors.js';
import { writeResumeDir } from './fixtures.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'quarry-catalog-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('loadCatalog', () => {
  it('lists templates, variants and entries with plain-text bullets', async () => {
    await writeResumeDir(dir);
    expect(await loadCatalog(dir)).toEqual({
      templates: ['jake'],
      variants: { summary: ['default'], skills: ['default'], education: ['default'] },
      experience: [{ key: 'acme', label: 'Acme (Engineer)', status: 'usable', optional: false, bullets: ['Worked'] }],
      projects: [{ key: 'alpha', label: 'Alpha - demo', status: 'usable', optional: false, bullets: ['First', 'Second bold'] }],
    });
  });

  it('throws NoResumeError when the folder has no content', async () => {
    await expect(loadCatalog(join(dir, 'missing'))).rejects.toBeInstanceOf(NoResumeError);
  });
});
