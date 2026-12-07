import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from '../context.js';
import { fakeLlm, silentLog } from '../fake-llm.js';
import { startOnboarding } from './start.js';
import type { OnboardingInput, OnboardingPaths } from './types.js';

/** Helpers for the onboarding tests: recorded GitHub answers, a fictional resume PDF, temp folders. */

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
export const fixture = (name: string): Promise<Buffer> => readFile(join(FIXTURES, name));

/** Recorded from the real API (`vercel/ms`, and `vercel`'s repos, trimmed to the fields read); every README is ms's. */
export function githubFetch(calls: string[] = []): typeof fetch {
  return async (input) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    const file = url.pathname === '/repos/vercel/ms' ? 'repo.json' : url.pathname === '/users/vercel/repos' ? 'user-repos.json' : /^\/repos\/vercel\/[^/]+\/readme$/.test(url.pathname) ? 'readme.json' : undefined;
    return file ? new Response(await fixture(file), { status: 200 }) : new Response('{"message":"Not Found"}', { status: 404 });
  };
}

/** Staging, backups and resume/ in a fresh temp folder; the template macros come from the tracked resume.example/. */
export async function tempPaths(): Promise<OnboardingPaths & { root: string }> {
  const root = await mkdtemp(join(tmpdir(), 'quarry-onboarding-'));
  return { root, stagingRoot: join(root, 'onboarding'), backupsRoot: join(root, 'backups'), resumeDir: join(root, 'resume'), exampleDir: join(repoRoot(), 'resume.example') };
}

export const MS_URL = 'https://github.com/vercel/ms';

/**
 * What an LLM could answer for resume.pdf (Jane Doe) + the vercel/ms repo. It also tries to sneak in
 * invented things: a skill, a number, a project, a source that was never given.
 */
export const janeAnswer = () => ({
  name: 'Jane Doe',
  email: 'jane.doe@example.com',
  phone: '+1 555 123 4567',
  links: ['linkedin.com/in/janedoe', 'https://github.com/jane-fake'],
  summary: 'Backend engineer working in Python, TypeScript and PostgreSQL.',
  skills: [
    { label: 'Languages', items: ['Python', 'TypeScript', 'SQL', 'Haskell'] },
    { label: 'Tools', items: ['Docker', 'Redis'] },
  ],
  education: [{ school: 'State University', period: 'Aug 2019 -- May 2023', degree: 'B.S. in Computer Science', detail: '' }],
  experience: [
    {
      organization: 'Acme Financial',
      role: 'Software Engineer',
      period: 'Jun 2023 -- Present',
      location: '',
      keywords: ['Python', 'PostgreSQL', 'Kubernetes'],
      features: [
        { text: 'Built a workflow for financial filings in Python and PostgreSQL, cutting reconciliation time by 40 percent.', source: 'resume.pdf' },
        { text: 'Cut report latency by 65 percent with an offline queue.', source: 'resume.pdf' },
        { text: 'Shifted batch jobs to an offline queue with Redis.', source: 'resume.pdf' },
      ],
    },
    {
      organization: 'Fluent Labs',
      role: 'Software Engineering Intern',
      period: 'Jun 2022 -- Aug 2022',
      location: '',
      keywords: ['TypeScript', 'React'],
      features: [{ text: 'Shipped a TypeScript and React dashboard for officers to file reports.', source: 'resume.pdf' }],
    },
    { organization: 'Globex Corporation', role: 'Director', period: '2020 -- 2022', location: '', keywords: [], features: [{ text: 'Led a team.', source: 'resume.pdf' }] },
  ],
  projects: [
    {
      name: 'ms',
      tagline: 'Time string converter',
      url: MS_URL,
      keywords: ['TypeScript'],
      features: [
        { text: 'Converts time strings such as "2 days" to milliseconds and back.', source: MS_URL },
        { text: 'Supports 99 units of time.', source: MS_URL },
        { text: 'Used by everyone.', source: 'a-blog-post' },
      ],
    },
    { name: 'Phantom', tagline: '', url: '', keywords: [], features: [{ text: 'Did a thing.', source: MS_URL }] },
  ],
});

/** Jane's resume, the vercel/ms repo and a plain link. */
export const janeInput = async (extra: Partial<OnboardingInput> = {}): Promise<OnboardingInput> => ({
  about: 'Jane Doe, backend roles in Bangalore',
  links: [MS_URL, 'https://example.com/blog'],
  files: [{ name: 'resume.pdf', data: await fixture('resume.pdf') }],
  ...extra,
});

/** Run onboarding over Jane's material with a scripted LLM and recorded GitHub answers. */
export async function stageJane(paths: OnboardingPaths, answer: unknown = janeAnswer(), extra: Partial<OnboardingInput> = {}) {
  const { llm, requests } = fakeLlm(() => answer);
  const result = await startOnboarding(await janeInput(extra), { paths, llm, log: silentLog, github: { fetch: githubFetch() } });
  return { result, requests };
}
