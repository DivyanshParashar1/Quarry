import { z } from 'zod';
import { OnboardingError } from './types.js';

const API = 'https://api.github.com';
const TIMEOUT_MS = 15_000;
export const MAX_PROFILE_REPOS = 8;

export type GithubRef = { kind: 'repo'; owner: string; repo: string } | { kind: 'profile'; owner: string };

export interface GithubDeps {
  fetch?: typeof fetch;
  /** Raises the rate limit; defaults to `GITHUB_TOKEN` from the environment. */
  token?: string | undefined;
  /** Per call (default 15 s). */
  timeoutMs?: number;
}

/** A repository as onboarding reads it: facts from the API plus its README. */
export interface RepoInfo {
  url: string;
  name: string;
  description: string;
  language: string;
  topics: string[];
  readme: string;
}

const Repo = z.object({
  full_name: z.string(),
  html_url: z.string(),
  description: z.string().nullable(),
  language: z.string().nullable(),
  topics: z.array(z.string()).default([]),
  fork: z.boolean(),
  pushed_at: z.string().nullable(),
});
type Repo = z.infer<typeof Repo>;
const Readme = z.object({ content: z.string(), encoding: z.literal('base64') });

/** `github.com/<owner>/<repo>` is a repo (extra path like /tree/main is ignored), `github.com/<owner>` a profile; anything else is not GitHub. */
export function parseGithubUrl(raw: string): GithubRef | undefined {
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return undefined;
  }
  if (!['github.com', 'www.github.com'].includes(url.hostname.toLowerCase())) return undefined;
  const [owner, repo] = url.pathname.split('/').filter(Boolean);
  if (!owner) return undefined;
  return repo ? { kind: 'repo', owner, repo: repo.replace(/\.git$/, '') } : { kind: 'profile', owner };
}

async function getJson<T>(path: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, what: string, deps: GithubDeps): Promise<T | undefined> {
  const token = deps.token ?? process.env.GITHUB_TOKEN;
  const res = await (deps.fetch ?? fetch)(`${API}${path}`, {
    headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
  });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${what}`);
  return schema.parse(await res.json());
}

const readmeOf = async (fullName: string, deps: GithubDeps): Promise<string> => {
  const readme = await getJson(`/repos/${fullName}/readme`, Readme, `the README of ${fullName}`, deps);
  return readme ? Buffer.from(readme.content, 'base64').toString('utf8') : '';
};

const infoOf = async (repo: Repo, deps: GithubDeps): Promise<RepoInfo> => ({
  url: repo.html_url,
  name: repo.full_name,
  description: repo.description ?? '',
  language: repo.language ?? '',
  topics: repo.topics,
  readme: await readmeOf(repo.full_name, deps),
});

/** One repository; a missing or private one is the caller's mistake. */
export async function fetchRepo(owner: string, repo: string, deps: GithubDeps = {}): Promise<RepoInfo> {
  const found = await getJson(`/repos/${owner}/${repo}`, Repo, `${owner}/${repo}`, deps);
  if (!found) throw new OnboardingError(`GitHub repository ${owner}/${repo} was not found (is it public?)`);
  return infoOf(found, deps);
}

/** The user's public repositories that are not forks, the 8 pushed most recently. */
export async function fetchProfileRepos(owner: string, deps: GithubDeps = {}): Promise<RepoInfo[]> {
  const repos = await getJson(`/users/${owner}/repos?type=owner&sort=pushed&direction=desc&per_page=100`, z.array(Repo), `the repositories of ${owner}`, deps);
  if (!repos) throw new OnboardingError(`GitHub user ${owner} was not found`);
  const newest = repos
    .filter((r) => !r.fork)
    .sort((a, b) => (b.pushed_at ?? '').localeCompare(a.pushed_at ?? ''))
    .slice(0, MAX_PROFILE_REPOS);
  return Promise.all(newest.map((r) => infoOf(r, deps)));
}

/** The repositories a GitHub link stands for. */
export const fetchGithub = (ref: GithubRef, deps: GithubDeps = {}): Promise<RepoInfo[]> =>
  ref.kind === 'repo' ? fetchRepo(ref.owner, ref.repo, deps).then((r) => [r]) : fetchProfileRepos(ref.owner, deps);
