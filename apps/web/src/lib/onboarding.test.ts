import { describe, expect, it } from 'vitest';
import type { OnboardingResult } from '@/api/onboarding';
import { experienceId, projectId, selectionOf, toggle } from './onboarding';

const result: OnboardingResult = {
  id: 'run',
  projects: [
    { key: 'a', name: 'A', source: 'resume.pdf' },
    { key: 'b', name: 'B', source: 'https://github.com/x/b' },
  ],
  experience: [{ key: 'acme', title: 'Engineer at Acme', period: '2024 -- Now' }],
  skills: [],
  dropped: [],
};

describe('selectionOf', () => {
  it('selects everything found when nothing is unticked', () => {
    expect(selectionOf(result, new Set())).toEqual({ projects: ['a', 'b'], experience: ['acme'] });
  });

  it('leaves out the unticked entries, per kind', () => {
    expect(selectionOf(result, new Set([projectId('b'), experienceId('acme')]))).toEqual({ projects: ['a'], experience: [] });
  });
});

describe('toggle', () => {
  it('unticks a ticked entry and ticks it again', () => {
    const once = toggle(new Set(), projectId('a'));
    expect([...once]).toEqual(['project:a']);
    expect([...toggle(once, projectId('a'))]).toEqual([]);
  });
});
