/** A hard requirement failed; `details` lists every problem found, not just the first. */
export class ResumeBuildError extends Error {
  constructor(
    message: string,
    readonly details: string[],
  ) {
    super(`${message}\n${details.map((d) => `  - ${d}`).join('\n')}`);
    this.name = 'ResumeBuildError';
  }
}

/** There is no `resume/` content to read yet. */
export class NoResumeError extends Error {
  readonly hint = 'Run onboarding (`quarry onboard`, or the Set up page) to create your resume content, or copy resume.example/ to resume/.';
  constructor(resumeDir: string) {
    super(`no resume content in ${resumeDir}`);
    this.name = 'NoResumeError';
  }
}
