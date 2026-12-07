import { existsSync } from 'node:fs';
import { createLogger } from '@quarry/shared';
import { describe, expect, it } from 'vitest';
import { latexCompiler } from './build.js';
import { loadContent } from './content.js';
import { defaultPaths } from './context.js';
import { renderSelection, Selection } from './manual.js';

const { resumeDir } = defaultPaths();
const hasTools = existsSync(`${resumeDir}/rules.yaml`) && existsSync('/Library/TeX/texbin/latexmk');

const example = `${resumeDir}.example`;

describe.skipIf(!existsSync('/Library/TeX/texbin/latexmk'))('manual selection of resume.example/ (real latexmk)', () => {
  it('compiles the tracked sample to one page', async () => {
    const selection = Selection.parse({
      sections: ['summary', 'skills', 'experience', 'projects', 'education'],
      experience: [{ key: 'acme' }],
      projects: [{ key: 'ledgerly' }, { key: 'pulse' }],
    });
    const compile = latexCompiler(createLogger({ level: 'silent' }), new AbortController().signal);
    expect((await compile(renderSelection(selection, await loadContent(example)))).pages).toBe(1);
  }, 120_000);
});

describe.skipIf(!hasTools)('manual selection of the real resume/ content (real latexmk)', () => {
  it('compiles to a PDF without an LLM', async () => {
    const content = await loadContent(resumeDir);
    const selection = Selection.parse({
      sections: ['summary', 'skills', 'experience', 'projects', 'education'],
      experience: [{ key: 'orangecat' }],
      projects: [{ key: 'quarry', bullets: [1, 2] }],
    });
    const compile = latexCompiler(createLogger({ level: 'silent' }), new AbortController().signal);
    const { pdf, pages } = await compile(renderSelection(selection, content));
    expect(pages).toBe(1);
    expect(Buffer.from(pdf).subarray(0, 4).toString()).toBe('%PDF');
  }, 120_000);
});
