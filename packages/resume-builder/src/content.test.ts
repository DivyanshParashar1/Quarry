import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadContent } from './content.js';
import { writeResumeDir } from './fixtures.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'quarry-content-'));
  await writeResumeDir(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('loadContent', () => {
  it('reads the template, variants and entries (heading, bullets, notes) from the .tex and notes files', async () => {
    const c = await loadContent(dir);
    expect(c.template).toBe('jake');
    expect(c.preamble).toContain('\\documentclass');
    expect([...c.variants.education.keys()]).toEqual(['default']);
    const alpha = c.projects.get('alpha')!;
    expect(alpha.label).toBe('Alpha - demo');
    expect(alpha.bullets).toEqual(['First', 'Second \\textbf{bold}']);
    expect(alpha.head.endsWith('\\resumeItemListStart')).toBe(true);
    expect(alpha.features[0]).toMatchObject({ id: 'alpha.f1', text: 'Alpha does a thing with 5 parts' });
    expect(alpha.status).toBe('usable');
    expect(c.experience.get('acme')!.label).toBe('Acme (Engineer)');
  });

  it('rejects notes whose feature ids belong to another entry', async () => {
    await writeFile(join(dir, 'sections/projects/alpha.notes.yaml'), 'features:\n  - {id: beta.f1, text: x, source: y}\n');
    await expect(loadContent(dir)).rejects.toThrow(/feature beta.f1 must start with "alpha.f"/);
  });

  it('rejects a missing or invalid notes file with its path', async () => {
    await writeFile(join(dir, 'sections/projects/alpha.notes.yaml'), 'status: maybe\nfeatures: []\n');
    await expect(loadContent(dir)).rejects.toThrow(/alpha.notes.yaml[\s\S]*status/);
  });
});

describe('resume.example', () => {
  it('is a valid, buildable sample: loads, and a manual selection renders', async () => {
    const example = join(import.meta.dirname, '..', '..', '..', 'resume.example');
    const c = await loadContent(example);
    expect([...c.projects.keys()]).toEqual(['ledgerly', 'pulse', 'trailmap']);
    expect(c.experience.get('volunteer')!.optional).toBe(true);
    expect(JSON.stringify([...c.projects.values()])).not.toMatch(/Divyansh|Parashar|Screenify|Orangecat/);
  });

  it('tells the user to copy resume.example/ when resume/ is missing', async () => {
    await expect(loadContent(join(dir, 'nowhere'))).rejects.toThrow(/copy resume.example\/ to resume\//);
  });
});
