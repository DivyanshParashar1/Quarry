import { getJson, send, sendForm } from './http';

// One-time setup: the user's answers, resumes and GitHub links go in; what Quarry found comes back,
// staged until the user applies it to their resume/ folder.

export interface OnboardingInput {
  /** Free text: name, target roles, cities. */
  about: string;
  links: string[];
  files: File[];
}

export interface FoundProject {
  /** File stem the entry gets in resume/. */
  key: string;
  name: string;
  /** Where it was found (a resume file name or a GitHub URL). */
  source: string;
}

export interface FoundExperience {
  key: string;
  title: string;
  period: string;
}

export interface OnboardingResult {
  /** The staging id `applyOnboarding` takes. */
  id: string;
  projects: FoundProject[];
  experience: FoundExperience[];
  skills: string[];
  /** Things left out because the sources do not back them, one line each. */
  dropped: string[];
}

export interface ApplySelection {
  projects: string[];
  experience: string[];
}

export interface ApplyReport {
  /** Where the previous resume/ was copied; null when there was none. */
  backup: string | null;
  projects: string[];
  experience: string[];
}

export function startOnboarding(input: OnboardingInput): Promise<OnboardingResult> {
  const form = new FormData();
  form.append('about', input.about);
  for (const link of input.links) form.append('links[]', link);
  for (const file of input.files) form.append('files[]', file);
  return sendForm<OnboardingResult>('/api/onboarding/start', form);
}

export const applyOnboarding = (id: string, selection: ApplySelection): Promise<ApplyReport> =>
  send<ApplyReport>(`/api/onboarding/${id}/apply`, 'POST', selection);

export const getOnboardingStatus = (): Promise<{ resumeReady: boolean }> =>
  getJson<{ resumeReady: boolean }>('/api/onboarding/status');
