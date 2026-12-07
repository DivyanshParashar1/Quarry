import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadContent } from '../content.js';
import { applyOnboarding, isResumeReady } from './apply.js';
import { stageJane, tempPaths } from './test-support.js';
import { OnboardingError, type OnboardingPaths } from './types.js';

let paths: OnboardingPaths & { root: string };
let id: string;
beforeEach(async () => {
  paths = await tempPaths();
  id = (await stageJane(paths)).result.id;
});
afterEach(() => rm(paths.root, { recursive: true, force: true }));

const keysOf = async (section: 'projects' | 'experience') => [...(await loadContent(paths.resumeDir))[section].keys()];

describe('applyOnboarding into a new resume/', () => {
  it('writes everything staged, with empty rules, and makes the resume ready', async () => {
    expect(await isResumeReady(paths)).toBe(false);
    const report = await applyOnboarding(id, {}, paths);
    expect(report).toEqual({ backup: null, projects: ['ms'], experience: ['acme_financial', 'fluent_labs'] });
    expect(await keysOf('projects')).toEqual(['ms']);
    expect(await keysOf('experience')).toEqual(['acme_financial', 'fluent_labs']);
    expect(await readFile(join(paths.resumeDir, 'rules.yaml'), 'utf8')).toContain('bannedProjects: []');
    expect(await readFile(join(paths.resumeDir, 'rules.yaml'), 'utf8')).not.toContain('summaryEnding:');
    expect(await isResumeReady(paths)).toBe(true);
  });

  it('writes only the selected entries; an empty list selects none', async () => {
    await applyOnboarding(id, { projects: [], experience: ['fluent_labs'] }, paths);
    expect(await keysOf('projects')).toEqual([]);
    expect(await keysOf('experience')).toEqual(['fluent_labs']);
  });

  it('rejects an unknown key before writing anything', async () => {
    await expect(applyOnboarding(id, { projects: ['nope'] }, paths)).rejects.toThrow('unknown project nope; this onboarding found: ms');
    expect(existsSync(paths.resumeDir)).toBe(false);
  });

  it('answers 404 for an id that was never staged, and refuses ids that are not ids', async () => {
    await expect(applyOnboarding('11111111-1111-4111-8111-111111111111', {}, paths)).rejects.toMatchObject({ statusCode: 404 });
    await expect(applyOnboarding('../../etc', {}, paths)).rejects.toThrow(OnboardingError);
  });
});

const OLD_TEX = '\\resumeProjectHeading\n {\\textbf{Old - kept}}{}\n \\resumeItemListStart\n \\resumeItem{Old.}\n \\resumeItemListEnd\n';

describe('applyOnboarding over an existing resume/', () => {
  beforeEach(async () => {
    await mkdir(join(paths.resumeDir, 'sections', 'projects'), { recursive: true });
    await mkdir(join(paths.resumeDir, 'builds'), { recursive: true });
    await writeFile(join(paths.resumeDir, 'rules.yaml'), 'bannedProjects: [old]\n');
    await writeFile(join(paths.resumeDir, 'sections', 'projects', 'old.tex'), OLD_TEX);
    await writeFile(join(paths.resumeDir, 'sections', 'projects', 'old.notes.yaml'), 'features: []\n');
    await writeFile(join(paths.resumeDir, 'builds', 'big.pdf'), 'pdf');
  });

  it('copies the old folder (without builds/) to data/backups first', async () => {
    const { backup } = await applyOnboarding(id, {}, paths);
    expect(backup).toMatch(/backups\/resume-\d{4}-\d{2}-\d{2}T[\d-]+Z$/);
    expect(await readFile(join(backup!, 'sections', 'projects', 'old.tex'), 'utf8')).toBe(OLD_TEX);
    expect(await readdir(backup!)).not.toContain('builds');
  });

  it('keeps its rules and the entries it already had', async () => {
    await applyOnboarding(id, {}, paths);
    expect(await readFile(join(paths.resumeDir, 'rules.yaml'), 'utf8')).toBe('bannedProjects: [old]\n');
    expect(await readFile(join(paths.resumeDir, 'sections', 'projects', 'old.tex'), 'utf8')).toBe(OLD_TEX);
    expect(existsSync(join(paths.resumeDir, 'sections', 'projects', 'ms.tex'))).toBe(true);
  });
});
