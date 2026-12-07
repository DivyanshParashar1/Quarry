import { describe, expect, it } from 'vitest';
import { bulletOf, fixtureContent, goodSpec } from './fixtures.js';
import { fitToPage, readFill, withProbe, type Measure, type Measurer } from './fit.js';
import type { ResumeSpec } from './spec.js';

const content = fixtureContent();
const count = (tex: string) => tex.match(/\\resumeItem\{/g)?.length ?? 0;

/** A page that holds `capacity` bullets (fill reaches 1 at `capacity` + `slack`); records every document it was asked to measure. */
function fakePage(capacity: number, slack = 0) {
  const seen: string[] = [];
  const measure: Measurer = async (tex) => {
    seen.push(tex);
    const n = count(tex);
    return { pages: n > capacity ? 2 : 1, fill: Math.min(n / (capacity + slack), 1.5) } satisfies Measure;
  };
  return { seen, measure };
}

/** screenify 1 + orangecat 1 (the coordinator is off the page, with one reserve bullet); alpha and delta get the given bullets and reserve. */
function specWith(alpha: number[], delta: number[], reserve: { alpha?: number[]; delta?: number[] } = {}): ResumeSpec {
  const spec = goodSpec();
  spec.experience[0]!.reserve = [];
  const project = (project: string, bullets: number[], reserved: number[] = []) => ({
    project,
    bullets: bullets.map((n) => bulletOf(content, project, n)),
    reserve: reserved.map((n) => bulletOf(content, project, n)),
  });
  return { ...spec, projects: [project('alpha', alpha, reserve.alpha), project('delta', delta, reserve.delta)] };
}

describe('fitToPage', () => {
  it('drops the last bullet of the entry with the most bullets on overflow, never below the minimums', async () => {
    const { measure } = fakePage(8);
    const r = await fitToPage(specWith([1, 2, 3, 4], [1, 2, 3]), content, measure, { target: 0.5 });
    expect(r.status).toBe('ok');
    expect(r.changes).toEqual(['dropped alpha "Wrote a cursor pagination layer...": 2 pages']);
    expect(r.spec.projects.map((p) => p.bullets.length)).toEqual([3, 3]);
  });

  it('reports overflow when nothing more can be dropped', async () => {
    const { measure } = fakePage(5);
    const r = await fitToPage(specWith([1, 2], [1, 2]), content, measure);
    expect(r.status).toBe('overflow');
    expect(r.pages).toBe(2);
  });

  it('adds reserve bullets in page order, then the entry that is not on the page, until the target is met', async () => {
    const { measure } = fakePage(10);
    const r = await fitToPage(specWith([1, 2], [1, 2], { alpha: [3, 4], delta: [3] }), content, measure, { target: 1 });
    expect(r.changes.map((c) => c.split(' "')[0])).toEqual(['added alpha', 'added alpha', 'added delta', 'added coordinator']);
    expect(r.status).toBe('ok');
    expect(r.spec.experience[2]!.bullets).toHaveLength(1);
  });

  it('throws away a reserve bullet that overflows and tries the next one', async () => {
    const { measure } = fakePage(6, 1);
    const r = await fitToPage(specWith([1, 2], [1, 2], { alpha: [3, 4], delta: [3] }), content, measure, { target: 1 });
    expect(r.changes.map((c) => c.split(' "')[0])).toEqual(['skipped alpha', 'skipped alpha', 'skipped delta', 'skipped coordinator']);
    expect(r.status).toBe('underfilled');
    expect(r.spec.projects.map((p) => p.reserve.length)).toEqual([0, 0]);
  });

  it('stops after maxIterations measurements', async () => {
    const { seen, measure } = fakePage(100);
    await fitToPage(specWith([1, 2], [1, 2], { alpha: [3, 4] }), content, measure, { target: 0.99, maxIterations: 2 });
    expect(seen).toHaveLength(3);
  });

  it('never changes anything before \\begin{document}: font, spacing and margins stay in the preamble', async () => {
    const { seen, measure } = fakePage(12);
    await fitToPage(specWith([1, 2], [1, 2], { alpha: [3, 4] }), content, measure, { target: 0.9 });
    expect(seen.length).toBeGreaterThan(1);
    expect(new Set(seen.map((t) => t.slice(0, t.indexOf('\\begin{document}')))).size).toBe(1);
    expect(seen.every((t) => !/\\linespread|\\fontsize|\\addtolength|\\geometry/.test(t))).toBe(true);
  });
});

describe('fill probe', () => {
  it('goes in before \\begin{document} and is read back from the PDF', () => {
    const tex = withProbe('\\documentclass{article}\n\\begin{document}x\\end{document}');
    expect(tex.indexOf('\\AtEndDocument')).toBeLessThan(tex.indexOf('\\begin{document}'));
    const pdf = new TextEncoder().encode('<< /QuarryFill (673.86218pt 751.60756pt)/Author(x) >>');
    expect(readFill(pdf)).toBeCloseTo(0.8966, 3);
    expect(() => readFill(new TextEncoder().encode('no probe'))).toThrow(/probe/);
  });
});
