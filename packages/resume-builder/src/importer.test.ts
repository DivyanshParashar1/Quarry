import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { loadContent } from './content.js';
import { fakeLlm, silentLog } from './fake-llm.js';
import { importContent, splitTemplate } from './importer.js';
import { parseKeywords, parseKit, projectName } from './import-kit.js';
import { entriesOf } from './import-sources.js';

const doc = (body: string) => `\\documentclass{article}\n\\newcommand{\\resumeProjectHeading}[2]{x \\resumeItemListStart}\n\\begin{document}\nNAME\n${body}\n\\end{document}\n`;
const item = (t: string) => `\\resumeItem{${t}}`;
const alphaHead = '\\resumeProjectHeading\n {\\textbf{Alpha - Demo}}{\\href{https://example.com/a}{Github}}\n \\resumeItemListStart';
const screenifyHead = '\\resumeSubheading\n {Screenify Inc}{2026 -- Now}\n {Founding Engineer}{}\n \\resumeItemListStart';

const template = doc(
  `\\section{Summary}\n{\\small Hello.\\par}\n\\section{Technical Skills}\nSKILLS\n\\section{Experience}\nignored\n\\section{Education}\n\\resumeSubHeadingListStart EDU \\resumeSubHeadingListEnd`,
);

const kit = `# Kit\n\n---\n\n# Alpha\n\n### LaTeX\n\`\`\`latex\n${alphaHead}\n${item('x')}\n\\resumeItemListEnd\n\`\`\`\n\n### Summary\nAlpha does things.\n\n### Keywords\n- Languages: TypeScript, SQL\n- Concepts: queues (fifo, lifo), tests\n\n### Honesty notes\n- Tests: 97 files, not 95.\n\n---\n\n# Cairn (WIP)\n\n> **STATUS: INCOMPLETE — do not use on any resume.**\n\n### LaTeX\n\`\`\`latex\n\\resumeProjectHeading\n {\\textbf{Cairn - Thing}}{}\n \\resumeItemListStart\n${item('c')}\n\\resumeItemListEnd\n\`\`\`\n\n### Keywords\nGo\n`;

async function writePile(dir: string): Promise<void> {
  const put = async (path: string, text: string) => {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), text);
  };
  await put('Divyansh_Project_Kit.md', kit);
  await put('projects/alpha.tex', `${alphaHead}\n${item('Old alpha wording with 5 parts')}\n\\resumeItemListEnd`);
  await put('projects/cairn.tex', '\\resumeProjectHeading\n {\\textbf{Cairn - Thing}}{}\n \\resumeItemListStart\n\\resumeItem{Cairn bullet}\n\\resumeItemListEnd');
  await put('experience/screenify.tex', `${screenifyHead}\n${item('Old screenify')}\n\\resumeItemListEnd`);
  await put('experience/orangecat.tex', '\\resumeSubheading\n {Orangecat}{2025}\n {Intern}{}\n \\resumeItemListStart\n\\resumeItem{Built 10 APIs}\n\\resumeItemListEnd');
  await put('extracurriculars/tnp_coordinator.tex', '\\resumeSubheading\n {Training and Placement Coordinator}{2024}\n {RGIPT}{}\n \\resumeItemListStart\n\\resumeItem{Coordinate}\n\\resumeItemListEnd');
  await put('resumes/dodge/Divyansh_Parashar_Dodge.tex', template);
  const newer = `${alphaHead}\n${item('New alpha wording, 97 test files')}\n${item('Second new alpha')}\n\\resumeItemListEnd\n${screenifyHead}\n${item('Reached 40,000+ screens')}\n\\resumeItemListEnd`;
  await put('resumes/acme/Acme.tex', doc(newer));
  await put('resumes/old/Old.tex', doc(`${alphaHead}\n${item('One bullet only')}\n\\resumeItemListEnd`));
  const now = Date.now() / 1000;
  await utimes(join(dir, 'resumes/acme/Acme.tex'), now, now);
  await utimes(join(dir, 'resumes/old/Old.tex'), now - 1000, now - 1000);
  await put('rules.yaml', 'bannedProjects: [cairn]\nbannedPhrases:\n  alpha: [production]\nsummaryEnding: "The end."\n');
}

let pile: string;
let out: string;
beforeEach(async () => {
  pile = await mkdtemp(join(tmpdir(), 'quarry-pile-'));
  out = join(await mkdtemp(join(tmpdir(), 'quarry-out-')), 'resume');
  await writePile(pile);
});
afterEach(() => Promise.all([rm(pile, { recursive: true, force: true }), rm(join(out, '..'), { recursive: true, force: true })]));

/** The features call answers by entry; screenify drafts one feature with a number no source has. */
const llmFor = () =>
  fakeLlm((req) => {
    if (req.prompt.includes('Entry: Alpha - Demo')) {
      return {
        features: [{ text: 'Alpha has 5 parts and 97 test files', source: 'kit' }],
        conflicts: [{ fact: 'Alpha test count', values: [{ value: '95', source: 'kit honesty notes' }, { value: '97', source: 'recent resumes' }] }],
      };
    }
    if (req.prompt.includes('Entry: Screenify')) {
      return {
        features: [
          { text: 'Platform reaching 40,000+ screens', source: 'resumes/acme/Acme.tex' },
          { text: 'Handled 9999 requests', source: 'invented' },
          { text: 'A bug still caused failures', source: 'x' },
        ],
        conflicts: [],
      };
    }
    return { features: [{ text: 'Does one thing', source: 'x' }], conflicts: [] };
  });

const run = (llm: ReturnType<typeof llmFor>['llm'], force = false) =>
  importContent({ from: pile, out, rulesPath: join(pile, 'rules.yaml'), force, llm, log: silentLog });

describe('importContent', () => {
  it('writes the template, sections, notes and rules, and the result loads', async () => {
    const { llm, requests } = llmFor();
    const summary = await run(llm);
    const content = await loadContent(out);

    expect(content.heading.trim()).toBe('NAME');
    expect(content.preamble).toContain('\\documentclass');
    expect(content.variants.summary.get('default')?.trim()).toBe('{\\small Hello.\\par}');
    expect(content.variants.education.get('default')).toContain('EDU');
    expect([...content.projects.keys()]).toEqual(['alpha', 'cairn']);
    expect([...content.experience.keys()]).toEqual(['coordinator', 'orangecat', 'screenify']);
    expect(content.experience.get('coordinator')!.optional).toBe(true);
    expect(parseYaml(await readFile(join(out, 'rules.yaml'), 'utf8'))).toEqual({ bannedProjects: ['cairn'], summaryEnding: 'The end.', logistics: '' });
    expect(requests.some((r) => r.prompt.includes('Entry: Cairn'))).toBe(false);
    expect(summary.map((s) => [s.key, s.features])).toEqual([['alpha', 1], ['cairn', 0], ['screenify', 2], ['orangecat', 1], ['coordinator', 1]]);
  });

  it('takes the fullest recent wording as the default .tex, keeping the source heading, and the kit facts as notes', async () => {
    await run(llmFor().llm);
    const alpha = (await loadContent(out)).projects.get('alpha')!;
    expect(alpha.bullets).toEqual(['New alpha wording, 97 test files', 'Second new alpha']);
    expect(alpha.head).toContain('https://example.com/a');
    expect(alpha.keywords).toEqual(['TypeScript', 'SQL', 'queues (fifo, lifo)', 'tests']);
    expect(alpha.honesty).toContain('97 files, not 95');
    expect(alpha.bannedPhrases).toEqual(['production']);
    expect(alpha.status).toBe('usable');
    const screenify = (await loadContent(out)).experience.get('screenify')!;
    expect(screenify.bullets).toEqual(['Reached 40,000+ screens']);
    expect((await loadContent(out)).projects.get('cairn')!.status).toBe('banned');
  });

  it('keeps conflicting facts out of features, drops features with invented numbers and reports negative ones', async () => {
    const summary = await run(llmFor().llm);
    const alpha = summary.find((s) => s.key === 'alpha')!;
    expect(alpha.conflicts).toEqual([{ fact: 'Alpha test count', values: expect.any(Array) }]);
    const screenify = summary.find((s) => s.key === 'screenify')!;
    expect(screenify.dropped).toEqual(['Handled 9999 requests']);
    expect(screenify.flagged).toEqual(['A bug still caused failures']);
    expect((await loadContent(out)).experience.get('screenify')!.features.map((f) => f.id)).toEqual(['screenify.f1', 'screenify.f2']);
  });

  it('never overwrites an existing folder without force', async () => {
    await run(llmFor().llm);
    await expect(run(llmFor().llm)).rejects.toThrow(/already exists; pass --force/);
    await expect(run(llmFor().llm, true)).resolves.toHaveLength(5);
    expect(await readdir(out)).toContain('rules.yaml');
  });
});

describe('import helpers', () => {
  it('splits the template resume into preamble, heading and sections', () => {
    expect(splitTemplate(template)).toMatchObject({ heading: 'NAME', summary: '{\\small Hello.\\par}', skills: 'SKILLS' });
  });

  it('parses the kit: status, keywords with parentheses, honesty', () => {
    const k = parseKit(kit);
    expect([...k.keys()]).toEqual(['alpha', 'cairn']);
    expect(k.get('cairn')!.status).toMatch(/do not use/);
    expect(k.get('alpha')!.facts).toContain('Alpha does things.');
    expect(k.get('alpha')!.facts).not.toContain('not 95');
    expect(parseKeywords('- Frameworks: A, B (c, d)\nplain one, two')).toEqual(['A', 'B (c, d)', 'plain one', 'two']);
    expect(projectName('\\textbf{Quarry - Self-Hosted}')).toBe('quarry');
  });

  it('reads entries from a resume body only, not the command definitions', () => {
    const entries = entriesOf(doc(`${alphaHead}\n${item('One')}${item('Two')}\n\\resumeItemListEnd`), 'x.tex');
    expect(entries).toHaveLength(1);
    expect(entries[0]!.bullets).toEqual(['One', 'Two']);
  });
});
