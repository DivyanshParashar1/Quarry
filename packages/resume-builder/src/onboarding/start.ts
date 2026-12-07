import { randomUUID } from 'node:crypto';
import type { LlmDeps } from '../llm-call.js';
import { draftResume } from './draft.js';
import { fetchGithub, parseGithubUrl, type GithubDeps, type RepoInfo } from './github.js';
import { stageDraft } from './stage.js';
import { OnboardingError, type OnboardingInput, type OnboardingPaths, type OnboardingResult } from './types.js';
import { readUpload, type SourceText } from './uploads.js';
import { verifyDraft } from './verify.js';

export interface StartOptions extends LlmDeps {
  paths: OnboardingPaths;
  github?: GithubDeps;
}

/** A source longer than this is cut before the LLM and the checks see it: the head of a README or resume carries the facts. */
const MAX_SOURCE_CHARS = 12_000;

const repoSource = (r: RepoInfo): SourceText => ({
  label: r.url,
  text: [
    `Repository: ${r.name} (${r.url})`,
    r.description && `Description: ${r.description}`,
    r.language && `Language: ${r.language}`,
    r.topics.length > 0 && `Topics: ${r.topics.join(', ')}`,
    r.readme && `README:\n${r.readme}`,
  ]
    .filter(Boolean)
    .join('\n'),
});

/** The user's own words and links are sources too: the name and handles they give may go on the resume. */
const personalSources = (input: OnboardingInput): SourceText[] => [
  ...(input.about.trim() ? [{ label: 'about', text: input.about.trim() }] : []),
  ...(input.links.length > 0 ? [{ label: 'links', text: input.links.join('\n') }] : []),
];

function assertDistinct(labels: string[]): void {
  const repeated = labels.find((l, i) => labels.indexOf(l) !== i);
  if (repeated) throw new OnboardingError(`two sources are both called "${repeated}"; rename one`);
}

/**
 * Read the resumes and GitHub links, have the LLM draft a resume from them, drop whatever the sources
 * do not back, and stage the rest under `<stagingRoot>/<id>/`. `resume/` is not touched.
 */
export async function startOnboarding(input: OnboardingInput, o: StartOptions): Promise<OnboardingResult> {
  const refs = input.links.map((link) => ({ link, ref: parseGithubUrl(link) }));
  if (!input.about.trim() && input.files.length === 0 && refs.every((r) => !r.ref)) {
    throw new OnboardingError('Give at least one resume file, a GitHub link, or a few lines about you');
  }
  const files = await Promise.all(input.files.map(readUpload));
  const repos = (await Promise.all(refs.flatMap((r) => (r.ref ? [fetchGithub(r.ref, o.github)] : [])))).flat();
  const material = [...files, ...repos.map(repoSource)].map((s) => ({ ...s, text: s.text.slice(0, MAX_SOURCE_CHARS) }));
  const sources = [...material, ...personalSources(input)];
  assertDistinct(sources.map((s) => s.label));

  const { draft } = await draftResume(sources, o);
  const { draft: verified, dropped } = verifyDraft(draft, {
    sources: new Map(sources.map((s) => [s.label, s.text])),
    all: sources.map((s) => s.text).join('\n'),
  });
  const plainLinks = refs.filter((r) => !r.ref).map((r) => r.link);
  return stageDraft(verified, { id: randomUUID(), dropped, links: plainLinks }, o.paths);
}
