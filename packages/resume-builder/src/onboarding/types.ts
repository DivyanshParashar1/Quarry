import { join } from 'node:path';
import { repoRoot } from '../context.js';

/** The caller gave something onboarding cannot use (or asked for something that is not there); `statusCode` is the HTTP answer. */
export class OnboardingError extends Error {
  constructor(
    message: string,
    readonly statusCode: 400 | 404 = 400,
  ) {
    super(message);
    this.name = 'OnboardingError';
  }
}

/** An uploaded resume. */
export interface Upload {
  name: string;
  data: Uint8Array;
}

export interface OnboardingInput {
  /** Free text: name, target roles, cities. */
  about: string;
  /** GitHub repo or profile URLs; any other URL is only recorded. */
  links: string[];
  files: Upload[];
}

/** What one onboarding found; also the staged `result.json`. */
export interface OnboardingResult {
  id: string;
  projects: { key: string; name: string; source: string }[];
  experience: { key: string; title: string; period: string }[];
  skills: string[];
  /** Everything left out because it could not be checked against the sources, one line each. */
  dropped: string[];
  /** Links that are not GitHub, kept as given. */
  links: string[];
}

export interface OnboardingPaths {
  /** `data/onboarding/`: one folder per run, holding `resume/` and `result.json`. */
  stagingRoot: string;
  /** `data/backups/`: where an existing `resume/` is copied before apply. */
  backupsRoot: string;
  /** The live `resume/` folder. */
  resumeDir: string;
  /** `resume.example/`: the template macros every new resume starts from. */
  exampleDir: string;
}

export function defaultOnboardingPaths(): OnboardingPaths {
  const root = repoRoot();
  return {
    stagingRoot: join(root, 'data', 'onboarding'),
    backupsRoot: join(root, 'data', 'backups'),
    resumeDir: join(root, 'resume'),
    exampleDir: join(root, 'resume.example'),
  };
}
