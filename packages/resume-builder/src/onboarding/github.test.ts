import { describe, expect, it } from 'vitest';
import { fetchGithub, fetchProfileRepos, fetchRepo, MAX_PROFILE_REPOS, parseGithubUrl } from './github.js';
import { githubFetch } from './test-support.js';
import { OnboardingError } from './types.js';

describe('parseGithubUrl', () => {
  it.each([
    ['https://github.com/vercel/ms', { kind: 'repo', owner: 'vercel', repo: 'ms' }],
    ['github.com/vercel/ms.git', { kind: 'repo', owner: 'vercel', repo: 'ms' }],
    ['https://www.github.com/vercel/ms/tree/main/src', { kind: 'repo', owner: 'vercel', repo: 'ms' }],
    ['https://github.com/vercel', { kind: 'profile', owner: 'vercel' }],
    ['github.com/vercel/', { kind: 'profile', owner: 'vercel' }],
  ])('reads %s', (url, ref) => expect(parseGithubUrl(url)).toEqual(ref));

  it.each(['https://linkedin.com/in/jane', 'https://example.com/vercel/ms', 'https://github.com/', 'not a url at all'])('does not take %s for GitHub', (url) =>
    expect(parseGithubUrl(url)).toBeUndefined(),
  );
});

describe('fetchRepo', () => {
  it('reads the repository facts and decodes the README', async () => {
    const repo = await fetchRepo('vercel', 'ms', { fetch: githubFetch(), token: undefined });
    expect(repo).toMatchObject({ url: 'https://github.com/vercel/ms', name: 'vercel/ms', description: 'Tiny millisecond conversion utility', language: 'TypeScript', topics: ['conversion', 'milliseconds', 'utility'] });
    expect(repo.readme).toContain('convert various time formats to milliseconds');
  });

  it('sends the token when there is one', async () => {
    let authorization: string | null = null;
    const fetchWithHeaders: typeof fetch = async (input, init) => {
      authorization = new Headers(init?.headers).get('authorization');
      return githubFetch()(input, init);
    };
    await fetchRepo('vercel', 'ms', { fetch: fetchWithHeaders, token: 'tok' });
    expect(authorization).toBe('Bearer tok');
  });

  it('is a clear input error for a repository that does not exist', async () => {
    await expect(fetchRepo('vercel', 'nope', { fetch: githubFetch() })).rejects.toThrow(new OnboardingError('GitHub repository vercel/nope was not found (is it public?)'));
  });

  it('fails on any other HTTP error', async () => {
    const down: typeof fetch = async () => new Response('', { status: 503 });
    await expect(fetchRepo('vercel', 'ms', { fetch: down })).rejects.toThrow('GitHub answered 503');
  });

  it('gives up after the per-call timeout', async () => {
    const hang: typeof fetch = (_input, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    await expect(fetchRepo('vercel', 'ms', { fetch: hang, timeoutMs: 20 })).rejects.toThrow();
  });
});

describe('fetchProfileRepos', () => {
  it('takes the 8 most recently pushed repositories that are not forks', async () => {
    const calls: string[] = [];
    const repos = await fetchProfileRepos('vercel', { fetch: githubFetch(calls) });
    expect(repos).toHaveLength(MAX_PROFILE_REPOS);
    expect(repos.map((r) => r.name)).not.toContain('vercel/remix');
    expect(repos[0]!.name).toBe('vercel/sandbox');
    expect(calls.filter((c) => c.endsWith('/readme'))).toHaveLength(MAX_PROFILE_REPOS);
  });

  it('treats a repository without a README as having an empty one', async () => {
    const noReadme: typeof fetch = async (input, init) => (String(input).endsWith('/repos/vercel/sandbox/readme') ? new Response('', { status: 404 }) : githubFetch()(input, init));
    const repos = await fetchProfileRepos('vercel', { fetch: noReadme });
    expect(repos[0]).toMatchObject({ name: 'vercel/sandbox', readme: '' });
    expect(repos[1]!.readme).toContain('milliseconds');
  });
});

describe('fetchGithub', () => {
  it('reads one repo for a repo link and the profile\'s repos for a profile link', async () => {
    const deps = { fetch: githubFetch() };
    expect(await fetchGithub({ kind: 'repo', owner: 'vercel', repo: 'ms' }, deps)).toHaveLength(1);
    expect(await fetchGithub({ kind: 'profile', owner: 'vercel' }, deps)).toHaveLength(MAX_PROFILE_REPOS);
  });
});
