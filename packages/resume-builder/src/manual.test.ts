import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadContent } from './content.js';
import { writeResumeDir } from './fixtures.js';
import { previewSelection, renderSelection, Selection, selectionErrors } from './manual.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'quarry-manual-'));
  await writeResumeDir(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const selection = (patch: object = {}) =>
  Selection.parse({ sections: ['summary', 'experience', 'projects', 'education'], experience: [{ key: 'acme' }], projects: [{ key: 'alpha' }], ...patch });

describe('renderSelection', () => {
  it('assembles the chosen sections in the chosen order, verbatim from the files', async () => {
    const tex = renderSelection(selection({ sections: ['projects', 'summary'] }), await loadContent(dir));
    expect(tex.indexOf('\\section{Projects}')).toBeLessThan(tex.indexOf('\\section{Summary}'));
    expect(tex).not.toContain('\\section{Education}');
    expect(tex).toContain('\\resumeItem{Second \\textbf{bold}}');
    expect(tex).toContain('A summary.');
    expect(tex).not.toContain('Skills: TeX.');
  });

  it('keeps only the ticked bullets', async () => {
    const tex = renderSelection(selection({ projects: [{ key: 'alpha', bullets: [2] }] }), await loadContent(dir));
    expect(tex).toContain('Second');
    expect(tex).not.toContain('\\resumeItem{First}');
  });

  it('reports every problem at once', async () => {
    const sel = selection({ template: 'other', sections: ['projects', 'projects', 'experience'], summary: 'x', experience: [], projects: [{ key: 'nope' }, { key: 'alpha', bullets: [3] }] });
    const content = await loadContent(dir);
    expect(selectionErrors(sel, content)).toEqual([
      'template other is not the loaded template jake',
      'a section is listed twice',
      'unknown project "nope"; have: alpha',
      'alpha has 2 bullets, not 3',
      'experience is listed but nothing is selected for it',
    ]);
    expect(() => renderSelection(sel, content)).toThrow(/invalid resume selection/);
  });

  it('rejects a template name that could leave the templates folder', () => {
    expect(() => selection({ template: '../x' })).toThrow();
  });
});

describe('previewSelection', () => {
  it('compiles and overwrites one preview file instead of piling up files', async () => {
    const compile = async (tex: string) => ({ pdf: new TextEncoder().encode(`PDF ${tex.length} /QuarryFill (350pt 700pt)`), pages: 1 });
    const first = await previewSelection(selection(), { resumeDir: dir, compile });
    const second = await previewSelection(selection({ sections: ['summary'] }), { resumeDir: dir, compile });
    expect(second.pdfPath).toBe(first.pdfPath);
    expect(second.fill).toBe(0.5);
    expect(await readdir(join(dir, 'builds', '_preview'))).toEqual(['preview.pdf', 'preview.tex']);
    expect(await readFile(second.texPath, 'utf8')).not.toContain('\\section{Projects}');
    expect(new TextDecoder().decode(second.pdf)).toBe(await readFile(second.pdfPath, 'utf8'));
  });
});
