import { readdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { loadContent } from '../content.js';
import { fakeLlm, silentLog } from '../fake-llm.js';
import { stagingDir } from './stage.js';
import { startOnboarding } from './start.js';
import { janeAnswer, MS_URL, stageJane, tempPaths } from './test-support.js';
import { OnboardingError, type OnboardingInput, type OnboardingPaths } from './types.js';

let paths: OnboardingPaths & { root: string };
beforeEach(async () => {
  paths = await tempPaths();
});
afterEach(() => rm(paths.root, { recursive: true, force: true }));

const run = (answer?: unknown, extra?: Partial<OnboardingInput>) => stageJane(paths, answer, extra);

describe('startOnboarding', () => {
  it('stages the entries the sources back, and nothing else', async () => {
    const { result } = await run();
    expect(result).toMatchObject({
      projects: [{ key: 'ms', name: 'ms', source: MS_URL }],
      experience: [
        { key: 'acme_financial', title: 'Software Engineer at Acme Financial', period: 'Jun 2023 -- Present' },
        { key: 'fluent_labs', title: 'Software Engineering Intern at Fluent Labs', period: 'Jun 2022 -- Aug 2022' },
      ],
      skills: ['Python', 'TypeScript', 'SQL', 'Docker', 'Redis'],
      links: ['https://example.com/blog'],
    });
    expect(result.dropped).toEqual([
      'heading link: "https://github.com/jane-fake" is not in your sources',
      'skills Languages: "Haskell" is not in your sources',
      'Acme Financial: "Cut report latency by 65 percent with an offline queue." has number 65 that resume.pdf does not contain',
      'Acme Financial: "Kubernetes" is not in your sources',
      'Globex Corporation: entry dropped, its name is not in your sources',
      `ms: "Supports 99 units of time." has number 99 that ${MS_URL} does not contain`,
      'ms: "Used by everyone." cites "a-blog-post", which is not one of your sources',
      'Phantom: entry dropped, its name is not in your sources',
    ]);
  });

  it('writes a staged resume/ folder the builder can load, and result.json, without touching resume/', async () => {
    const { result } = await run();
    const dir = stagingDir(paths, result.id);
    expect(JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))).toEqual(result);
    expect(existsSync(paths.resumeDir)).toBe(false);

    const content = await loadContent(join(dir, 'resume'));
    expect([...content.projects.keys()]).toEqual(['ms']);
    expect([...content.experience.keys()]).toEqual(['acme_financial', 'fluent_labs']);
    expect(content.heading).toContain('{\\Huge \\scshape Jane Doe}');
    expect(content.heading).toContain('mailto:jane.doe@example.com');
    expect(content.heading).not.toContain('jane-fake');
    expect(content.projects.get('ms')!.head).toContain('\\ghbutton{https://github.com/vercel/ms}');
    expect(content.experience.get('acme_financial')!.bullets).toEqual([
      'Built a workflow for financial filings in Python and PostgreSQL, cutting reconciliation time by 40 percent.',
      'Shifted batch jobs to an offline queue with Redis.',
    ]);
    expect(content.variants.skills.get('default')).toContain('\\textbf{Languages}{: Python, TypeScript, SQL}');
  });

  it('records, per feature, the source it came from, under ids of the entry', async () => {
    const { result } = await run();
    const notes = parseYaml(await readFile(join(stagingDir(paths, result.id), 'resume', 'sections', 'projects', 'ms.notes.yaml'), 'utf8')) as { features: unknown[]; keywords: string[] };
    expect(notes.features).toEqual([{ id: 'ms.f1', text: 'Converts time strings such as "2 days" to milliseconds and back.', source: MS_URL }]);
    expect(notes.keywords).toEqual(['TypeScript']);
  });

  it('gives the LLM the labeled sources: files, repositories and what the user wrote', async () => {
    const { requests } = await run();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ task: 'tailor' });
    expect(requests[0]!.prompt).toContain('### Source: resume.pdf');
    expect(requests[0]!.prompt).toContain(`### Source: ${MS_URL}`);
    expect(requests[0]!.prompt).toContain('Description: Tiny millisecond conversion utility');
    expect(requests[0]!.prompt).toContain('### Source: about\nJane Doe, backend roles in Bangalore');
  });

  it('keeps every entry under a distinct key', async () => {
    const answer = janeAnswer();
    answer.projects = [answer.projects[0]!, { ...answer.projects[0]!, name: 'MS' }];
    const { result } = await run(answer);
    expect(result.projects.map((p) => p.key)).toEqual(['ms', 'ms_2']);
  });

  it('refuses when the name is not in the sources', async () => {
    await expect(run({ ...janeAnswer(), name: 'John Smith' })).rejects.toThrow('Could not find your name');
  });

  it('refuses unusable input before calling the LLM', async () => {
    const { llm, requests } = fakeLlm(janeAnswer);
    const deps = { paths, llm, log: silentLog };
    await expect(startOnboarding({ about: ' ', links: ['https://example.com/x'], files: [] }, deps)).rejects.toThrow(OnboardingError);
    await expect(startOnboarding({ about: 'x', links: [], files: [{ name: 'a.docx', data: new Uint8Array([1]) }] }, deps)).rejects.toThrow('not supported');
    await expect(startOnboarding({ about: 'x', links: [], files: [{ name: 'a.txt', data: new Uint8Array([65]) }, { name: 'a.txt', data: new Uint8Array([66]) }] }, deps)).rejects.toThrow('two sources are both called "a.txt"');
    expect(requests).toHaveLength(0);
    expect(await readdir(paths.root)).toEqual([]);
  });
});
