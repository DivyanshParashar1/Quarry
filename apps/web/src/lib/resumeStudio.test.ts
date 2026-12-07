import { describe, expect, it } from 'vitest';
import type { CatalogEntry, ResumeCatalog } from '@/api/resume';
import {
  applyTailor,
  initialState,
  keptBullets,
  projectCountOk,
  toggleBullet,
  toggleEntry,
  toggleSection,
  toSelection,
} from './resumeStudio';

const entry = (key: string, extra: Partial<CatalogEntry> = {}): CatalogEntry => ({
  key,
  label: key,
  status: 'usable',
  optional: false,
  bullets: ['a', 'b', 'c'],
  ...extra,
});
const catalog: ResumeCatalog = {
  templates: ['jake'],
  variants: { summary: ['default'], skills: ['default', 'ml'], education: ['default'] },
  experience: [entry('acme'), entry('side', { optional: true })],
  projects: [
    entry('p1'),
    entry('p2'),
    entry('p3'),
    entry('p4'),
    entry('banned', { status: 'banned' }),
  ],
};

describe('initialState', () => {
  it('ticks required experience and the first three usable projects', () => {
    const s = initialState(catalog);
    expect(s.experience).toEqual(['acme']);
    expect(s.projects).toEqual(['p1', 'p2', 'p3']);
    expect(s.template).toBe('jake');
    expect(projectCountOk(s)).toBe(true);
  });
});

describe('toSelection', () => {
  it('lists sections in page order with their picks', () => {
    const sel = toSelection(initialState(catalog));
    expect(sel?.sections).toEqual(['summary', 'skills', 'experience', 'projects', 'education']);
    expect(sel?.projects).toEqual([{ key: 'p1' }, { key: 'p2' }, { key: 'p3' }]);
  });

  it('leaves out an entries section with nothing ticked', () => {
    let s = initialState(catalog);
    s = toggleEntry(s, 'experience', 'acme');
    expect(toSelection(s)?.sections).not.toContain('experience');
  });

  it('is null when every section is off', () => {
    let s = initialState(catalog);
    for (const name of ['summary', 'skills', 'experience', 'projects', 'education'] as const)
      s = toggleSection(s, name);
    expect(toSelection(s)).toBeNull();
  });
});

describe('bullets', () => {
  it('sends positions only when some are unticked, and never allows none', () => {
    let s = initialState(catalog);
    s = toggleBullet(s, 'p1', 2, 3);
    expect(keptBullets(s, 'p1', 3)).toEqual([1, 3]);
    expect(toSelection(s)?.projects[0]).toEqual({ key: 'p1', bullets: [1, 3] });
    s = toggleBullet(s, 'p1', 2, 3);
    expect(s.bullets).toEqual({});
    s = toggleBullet(toggleBullet(toggleBullet(s, 'p2', 1, 3), 'p2', 2, 3), 'p2', 3, 3);
    expect(keptBullets(s, 'p2', 3)).toEqual([3]);
  });
});

describe('applyTailor', () => {
  it('adopts the model picks, dropping unknown and banned keys', () => {
    const s = applyTailor(
      initialState(catalog),
      {
        company: 'X',
        experience: [{ entry: 'acme' }, { entry: 'ghost' }],
        projects: [{ project: 'p4' }, { project: 'banned' }, { project: 'p1' }],
      },
      catalog,
    );
    expect(s.experience).toEqual(['acme']);
    expect(s.projects).toEqual(['p4', 'p1']);
  });
});
