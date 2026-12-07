import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createLogger } from '@quarry/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { latexCompiler } from '../build.js';
import { loadContent } from '../content.js';
import { renderSelection, Selection } from '../manual.js';
import { applyOnboarding } from './apply.js';
import { stageJane, tempPaths } from './test-support.js';
import type { OnboardingPaths } from './types.js';

let paths: OnboardingPaths & { root: string };
beforeEach(async () => {
  paths = await tempPaths();
});
afterEach(() => rm(paths.root, { recursive: true, force: true }));

describe.skipIf(!existsSync('/Library/TeX/texbin/latexmk'))('an onboarded resume (real latexmk)', () => {
  it('compiles to one page with every section', async () => {
    const { result } = await stageJane(paths);
    await applyOnboarding(result.id, {}, paths);
    const selection = Selection.parse({
      sections: ['summary', 'skills', 'experience', 'projects', 'education'],
      experience: result.experience.map((e) => ({ key: e.key })),
      projects: result.projects.map((p) => ({ key: p.key })),
    });
    const compile = latexCompiler(createLogger({ level: 'silent' }), new AbortController().signal);
    expect((await compile(renderSelection(selection, await loadContent(paths.resumeDir)))).pages).toBe(1);
  }, 120_000);
});
