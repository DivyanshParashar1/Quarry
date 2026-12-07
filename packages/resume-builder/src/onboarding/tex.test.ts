import { describe, expect, it } from 'vitest';
import { parseBullets } from '../latex.js';
import { educationTex, EMPTY_SECTION, experienceTex, projectTex, skillsTex, slug, summaryTex, uniqueKeys } from './tex.js';

const feature = (text: string) => ({ text, source: 's' });

describe('slug and uniqueKeys', () => {
  it('make file-name and feature-id safe keys', () => {
    expect(slug('Acme, Inc. (R&D)')).toBe('acme_inc_r_d');
    expect(slug('Café Münch')).toBe('cafe_munch');
    expect(slug('!!!')).toBe('entry');
  });

  it('numbers repeated names', () => {
    expect(uniqueKeys(['Acme', 'Beta', 'acme', 'ACME'])).toEqual(['acme', 'beta', 'acme_2', 'acme_3']);
  });
});

describe('entry .tex', () => {
  const features = ['One 1.', 'Two & 2.', 'Three.', 'Four.'].map(feature);

  it('prints a project with a GitHub button, escaped bullets and the first three features', () => {
    const tex = projectTex({ name: 'Ledger_X', tagline: 'Payments', url: 'https://github.com/a/b', keywords: [], features });
    expect(tex).toContain('{\\textbf{Ledger\\_X - Payments}}{\\ghbutton{https://github.com/a/b}}');
    expect(parseBullets(tex)).toEqual(['One 1.', 'Two \\& 2.', 'Three.']);
    expect(tex).toContain('\\resumeItemListEnd');
  });

  it('leaves the button empty without a url and omits an empty tagline', () => {
    expect(projectTex({ name: 'Solo', tagline: '', url: '', keywords: [], features })).toContain('{\\textbf{Solo}}{}');
  });

  it('prints a job as a four-argument subheading', () => {
    const tex = experienceTex({ organization: 'Acme', role: 'Engineer', period: '2024 -- Now', location: 'Remote', keywords: [], features });
    expect(tex).toContain('\\resumeSubheading\n      {Acme}{2024 -- Now}\n      {Engineer}{Remote}');
  });
});

describe('fixed sections', () => {
  it('prints education, skills and the summary in the template format', () => {
    expect(educationTex([{ school: 'State U', period: '2019 -- 2023', degree: 'B.S.', detail: 'CPI: 8.0' }])).toContain('{State U}{2019 -- 2023}\n      {B.S.}{CPI: 8.0}');
    const skills = skillsTex([{ label: 'Languages', items: ['C++', 'Go'] }, { label: 'Tools', items: ['Git'] }]);
    expect(skills).toContain('\\textbf{Languages}{: C++, Go} \\\\\n     \\textbf{Tools}{: Git}');
    expect(summaryTex('Builds things.')).toBe('{\\small Builds things.\\par}');
  });

  it('prints an empty section as nothing at all', () => {
    expect([educationTex([]), skillsTex([]), summaryTex('')]).toEqual([EMPTY_SECTION, EMPTY_SECTION, EMPTY_SECTION]);
  });
});
