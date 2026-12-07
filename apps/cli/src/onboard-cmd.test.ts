import { describe, expect, it } from 'vitest';
import { describeApply, describeOnboarding } from './onboard-cmd.js';

describe('describeOnboarding', () => {
  const result = {
    id: '11111111-1111-4111-8111-111111111111',
    projects: [{ key: 'ms', name: 'ms', source: 'https://github.com/vercel/ms' }],
    experience: [{ key: 'acme', title: 'Engineer at Acme', period: '2024 -- Now' }],
    skills: ['Python', 'SQL'],
    dropped: ['Acme: "Kubernetes" is not in your sources'],
    links: ['https://example.com/me'],
  };

  it('lists the entries with their keys, the staging id and everything left out', () => {
    expect(describeOnboarding(result)).toEqual([
      'onboarding 11111111-1111-4111-8111-111111111111',
      'projects (1): ms [ms, from https://github.com/vercel/ms]',
      'experience (1): acme [Engineer at Acme, 2024 -- Now]',
      'skills: Python, SQL',
      'links kept as given: https://example.com/me',
      '  left out (not in your sources): Acme: "Kubernetes" is not in your sources',
    ]);
  });

  it('says "none" instead of printing empty lists', () => {
    expect(describeOnboarding({ ...result, projects: [], experience: [], skills: [], dropped: [], links: [] }).slice(1)).toEqual(['projects (0): none', 'experience (0): none', 'skills: none']);
  });
});

describe('describeApply', () => {
  it('tells where the old resume/ went', () => {
    expect(describeApply({ backup: '/b/resume-1', projects: ['ms'], experience: [] })).toEqual(['backed up the previous resume/ to /b/resume-1', 'wrote projects: ms; experience: none']);
    expect(describeApply({ backup: null, projects: [], experience: ['a'] })[0]).toBe('no previous resume/ to back up');
  });
});
