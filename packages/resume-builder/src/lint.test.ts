import { describe, expect, it } from 'vitest';
import { bulletOf, fixtureContent, fixtureRules, goodSpec } from './fixtures.js';
import { inventedNumbers, lintSpec, MAX_BULLET_CHARS } from './lint.js';
import type { Bullet, ResumeSpec } from './spec.js';

const content = fixtureContent();
const lint = (spec: ResumeSpec, rules = fixtureRules) => lintSpec(spec, content, rules);
const errorsOf = (patch: Partial<ResumeSpec>) => lint({ ...goodSpec(), ...patch });

/** goodSpec with alpha's first bullet replaced. */
const withAlphaBullet = (bullet: Bullet): ResumeSpec => {
  const spec = goodSpec();
  spec.projects[0]!.bullets[0] = bullet;
  return spec;
};
const alphaBullet = (text: string, features = ['alpha.f1']): Bullet => ({ text, features });

describe('inventedNumbers', () => {
  it('does not count LaTeX lengths as evidence', () => {
    expect(inventedNumbers('cut latency by 13x', 'Built X \\vspace{-13pt} with 280+ tests')).toEqual(['13']);
    expect(inventedNumbers('280 tests', 'Built X \\vspace{-13pt} with 280+ tests')).toEqual([]);
  });
});

describe('lintSpec', () => {
  it('accepts a good spec', () => {
    expect(lint(goodSpec())).toEqual([]);
  });

  it('needs 3 or 4 projects', () => {
    const projects = goodSpec().projects;
    expect(errorsOf({ projects: projects.slice(0, 2) })).toContain('needs 3-4 projects, has 2');
    expect(errorsOf({ projects: [...projects, { ...projects[0]!, project: 'beta' }, projects[1]!] })).toContain('needs 3-4 projects, has 5');
  });

  it('rejects unknown entries, listing the valid keys', () => {
    const spec = goodSpec();
    spec.projects[0]!.project = 'nope';
    expect(lint(spec)).toContain('unknown project "nope"; use a key: alpha, beta, gamma, delta, epsilon');
  });

  it('rejects banned projects (rules file and status)', () => {
    const spec = goodSpec();
    spec.projects[0] = { ...spec.projects[0]!, project: 'beta' };
    spec.projects[1] = { ...spec.projects[1]!, project: 'gamma' };
    const errors = lint(spec);
    expect(errors).toContain('beta: banned, never use it');
    expect(errors).toContain('gamma: banned, never use it');
  });

  it('requires every bullet to cite a feature of its own entry', () => {
    expect(lint(withAlphaBullet(alphaBullet('Built an API', [])))).toEqual(['alpha "Built an API...": cites no feature']);
    const errors = lint(withAlphaBullet(alphaBullet('Built an API', ['alpha.f9', 'delta.f1'])));
    expect(errors).toContain('alpha "Built an API...": feature alpha.f9 is not a feature of alpha');
    expect(errors).toContain('alpha "Built an API...": feature delta.f1 is not a feature of alpha');
  });

  it('checks reserve bullets like bullets, and caps them at 2', () => {
    const spec = goodSpec();
    spec.projects[0]!.reserve = [alphaBullet('One', []), bulletOf(content, 'alpha', 3), bulletOf(content, 'alpha', 4)];
    const errors = lint(spec);
    expect(errors).toContain('alpha "One...": cites no feature');
    expect(errors).toContain('alpha: has 3 reserve bullets, the most is 2');
  });

  it('rejects a number the cited features do not state, and accepts comma formatting', () => {
    expect(lint(withAlphaBullet(alphaBullet('Cut latency by **99** percent across 20 tests')))).toEqual(['alpha "Cut latency by 99 percent across 20 test...": number 99 is not in the features it cites']);
    const spec = withAlphaBullet(alphaBullet('Served **42** users in 16.3 s', ['alpha.f3', 'alpha.f2']));
    expect(lint(spec)).toEqual([]);
    const screens = goodSpec();
    screens.experience[0]!.bullets[0] = { text: 'Reached **50,000** screens', features: ['screenify.f1'] };
    screens.experience[0]!.bullets[1] = { text: 'Reached **40000+** screens', features: ['screenify.f1'] };
    expect(lint(screens)).toEqual(['screenify "Reached 50,000 screens...": number 50000 is not in the features it cites']);
  });

  it('limits a bullet to 220 characters, not counting ** markers', () => {
    const long = `Built ${'x'.repeat(MAX_BULLET_CHARS)} with 20 tests`;
    expect(lint(withAlphaBullet(alphaBullet(long)))[0]).toMatch(/characters, the most is 220/);
    const bold = `**${'x'.repeat(MAX_BULLET_CHARS - 2)}**`;
    expect(lint(withAlphaBullet(alphaBullet(bold)))).toEqual([]);
  });

  it('rejects an unclosed ** and characters pdfLaTeX cannot print', () => {
    expect(lint(withAlphaBullet(alphaBullet('Built **20 tests')))).toEqual(['alpha "Built 20 tests..." has an unclosed ** (bold) marker']);
    expect(lint(withAlphaBullet(alphaBullet('Built 20 tests ✓')))[0]).toContain('unsupported character(s) ✓');
  });

  it('rejects banned phrases in bullets as whole words only', () => {
    expect(lint(withAlphaBullet(alphaBullet('Ran in Production with 20 tests')))).toEqual(['alpha "Ran in Production with 20 tests...": uses banned phrase "production"']);
    expect(lint(withAlphaBullet(alphaBullet('A specific 20 tests case')))).toEqual([]);
  });

  it('allows a banned phrase in the summary when a selected feature uses it', () => {
    const withSource = fixtureContent();
    withSource.experience.get('screenify')!.features[2]!.text = 'Took the platform to production on Cloud Run';
    const summary = goodSpec().summary.replace('careful', 'production');
    expect(lintSpec({ ...goodSpec(), summary }, withSource, fixtureRules)).toEqual([]);
    expect(errorsOf({ summary })).toContain('summary uses banned phrase "production"');
  });

  it('checks the summary ending, length and numbers; logistics may add a place but the ending adds no numbers', () => {
    const errors = errorsOf({ summary: 'I have 77 years of experience.' });
    expect(errors).toContain('summary must end with "Final-year B.Tech. CS (May 2027)."');
    expect(errors.some((e) => e.startsWith('summary is 30 characters'))).toBe(true);
    expect(errors).toContain('summary has number 77, which is not in any selected feature');
    expect(errorsOf({ summary: goodSpec().summary.replace('careful backends', 'backends and a move to Pune') })).toEqual([]);
  });

  it('does not require an ending when the rules set none', () => {
    const summary = goodSpec().summary.replace(' Final-year B.Tech. CS (May 2027).', '');
    expect(lint({ ...goodSpec(), summary }, { ...fixtureRules, summaryEnding: undefined })).toEqual([]);
  });

  it('requires 4 to 6 skill lines, each item backed by a selected entry', () => {
    const line = (items: string) => ({ label: 'L', items });
    expect(errorsOf({ skills: [line('Fastify')] })).toEqual(['skills must have 4-6 lines, has 1']);
    expect(errorsOf({ skills: Array.from({ length: 7 }, () => line('Fastify')) })).toEqual(['skills must have 4-6 lines, has 7']);
    expect(errorsOf({ skills: Array.from({ length: 6 }, () => line('Fastify')) })).toEqual([]);
    const four = goodSpec().skills.map((s) => ({ ...s, items: 'Fastify, Zig (Cloud Run, Tree-sitter)' }));
    expect(errorsOf({ skills: four })).toEqual(['skill "Zig" is not in the selected entries\' features or keywords']);
  });

  it('keeps each skills line to one printed line', () => {
    const long = goodSpec().skills.map((s, i) => ({ ...s, items: i === 0 ? `Fastify, ${'Fastify, '.repeat(20)}Fastify` : s.items }));
    expect(errorsOf({ skills: long })).toEqual(['skills line "Languages" is 207 characters, the most is 125 (one printed line)']);
  });

  it('counts an entry\'s keywords as backing for skills', () => {
    const withKeywords = fixtureContent();
    withKeywords.projects.get('alpha')!.keywords = ['Zig'];
    const four = goodSpec().skills.map((s) => ({ ...s, items: 'Zig' }));
    expect(lintSpec({ ...goodSpec(), skills: four }, withKeywords, fixtureRules)).toEqual([]);
  });

  it('requires the required experience entries but not the optional one', () => {
    const spec = goodSpec();
    expect(lint({ ...spec, experience: spec.experience.filter((e) => e.entry !== 'coordinator') })).toEqual([]);
    expect(lint({ ...spec, experience: spec.experience.filter((e) => e.entry !== 'orangecat') })).toContain('experience entry orangecat is required');
    const empty = goodSpec();
    empty.experience[1]!.bullets = [];
    expect(lint(empty)).toContain('orangecat: needs at least 1 bullet(s), has 0');
  });

  it('reports every problem at once', () => {
    const spec = goodSpec();
    spec.projects = [{ ...spec.projects[0]!, bullets: [alphaBullet('x', [])] }, spec.projects[0]!];
    const errors = lint({ ...spec, summary: 'x' });
    expect(errors).toEqual(expect.arrayContaining(['alpha: needs at least 2 bullet(s), has 1', 'alpha is listed twice', 'needs 3-4 projects, has 2']));
    expect(errors.length).toBeGreaterThan(4);
  });
});
