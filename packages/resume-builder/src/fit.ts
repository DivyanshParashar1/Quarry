import { assemble } from './assemble.js';
import type { Content } from './content.js';
import { stripBold } from './latex.js';
import { MIN_EXPERIENCE_BULLETS, MIN_PROJECT_BULLETS } from './lint.js';
import { entryRefs, withGroup, type Bullet, type EntryRef, type ResumeSpec } from './spec.js';

// The one-page loop. It only ever adds or drops whole bullets: font size,
// \linespread and margins live in the template preamble and are never touched.

export interface Measure {
  pages: number;
  /** Used height of the last page / its text height (0..1, can exceed 1 only on a multi-page overflow). */
  fill: number;
}
export type Measurer = (tex: string) => Promise<Measure>;
export type CompileFn = (tex: string) => Promise<{ pdf: Uint8Array; pages: number }>;

/**
 * At the end of the document (before the last page is shipped out) LaTeX knows
 * how full the last page is: \pagetotal of \pagegoal. compileLatex does not
 * hand back the .log, so the numbers go into the PDF's Info dictionary, which
 * pdfTeX writes as plain text.
 */
const PROBE = '\\AtEndDocument{\\pdfinfo{/QuarryFill (\\the\\pagetotal\\space\\the\\pagegoal)}}';

export const withProbe = (tex: string): string => tex.replace('\\begin{document}', `${PROBE}\n\\begin{document}`);

export function readFill(pdf: Uint8Array): number {
  const m = /\/QuarryFill \(([\d.]+)pt ([\d.]+)pt\)/.exec(Buffer.from(pdf).toString('latin1'));
  if (!m) throw new Error('the fill probe is missing from the compiled PDF');
  return Number(m[1]) / Number(m[2]);
}

export const latexMeasurer =
  (compile: CompileFn): Measurer =>
  async (tex) => {
    const { pdf, pages } = await compile(withProbe(tex));
    return { pages, fill: readFill(pdf) };
  };

export interface FitOptions {
  /** Minimum fill of the page (default 0.96). */
  target?: number;
  /** Most measurements after the first (default 8). */
  maxIterations?: number;
}

export interface FitResult {
  status: 'ok' | 'underfilled' | 'overflow';
  spec: ResumeSpec;
  tex: string;
  pages: number;
  fill: number;
  /** One line per change the loop made or tried. */
  changes: string[];
}

interface Step {
  spec: ResumeSpec;
  /** The bullet that moved, for the change log. */
  label: string;
}

const minBullets = (ref: EntryRef): number => (ref.section === 'projects' ? MIN_PROJECT_BULLETS : MIN_EXPERIENCE_BULLETS);
const labelOf = (ref: EntryRef, bullet: Bullet): string => `${ref.key} "${stripBold(bullet.text).slice(0, 40)}..."`;

/** Drop the last (lowest-priority) bullet of the entry with the most bullets; the later entry wins a tie. */
function dropLowest(spec: ResumeSpec): Step | null {
  const droppable = entryRefs(spec).filter((r) => r.bullets.length > minBullets(r));
  const most = Math.max(...droppable.map((r) => r.bullets.length));
  const ref = droppable.findLast((r) => r.bullets.length === most);
  const dropped = ref?.bullets.at(-1);
  if (!ref || !dropped) return null;
  return { spec: withGroup(spec, ref, { bullets: ref.bullets.slice(0, -1), reserve: ref.reserve }), label: labelOf(ref, dropped) };
}

interface Candidate {
  ref: EntryRef;
  bullet: Bullet;
}

/** The next reserve bullet in page order; an entry that is not on the page yet (the optional one) comes last. */
function nextReserve(spec: ResumeSpec): Candidate | null {
  const withReserve = entryRefs(spec).filter((r) => r.reserve.length > 0);
  const ref = withReserve.find((r) => r.bullets.length > 0) ?? withReserve[0];
  const bullet = ref?.reserve[0];
  return ref && bullet ? { ref, bullet } : null;
}

/** The candidate's reserve bullet moves onto the page (`add`) or is thrown away. */
const useReserve = (spec: ResumeSpec, { ref, bullet }: Candidate, add: boolean): ResumeSpec =>
  withGroup(spec, ref, { bullets: add ? [...ref.bullets, bullet] : ref.bullets, reserve: ref.reserve.slice(1) });

const pct = (fill: number) => `${(fill * 100).toFixed(1)}%`;

/** Shrink until the page count is 1, then grow until the page is at least `target` full. */
export async function fitToPage(spec: ResumeSpec, content: Content, measure: Measurer, opts: FitOptions = {}): Promise<FitResult> {
  const target = opts.target ?? 0.96;
  let budget = opts.maxIterations ?? 8;
  const changes: string[] = [];
  let current = spec;
  let tex = assemble(current, content);
  let m = await measure(tex);

  while (m.pages > 1 && budget-- > 0) {
    const step = dropLowest(current);
    if (!step) break;
    changes.push(`dropped ${step.label}: ${m.pages} pages`);
    current = step.spec;
    tex = assemble(current, content);
    m = await measure(tex);
  }

  while (m.pages === 1 && m.fill < target && budget-- > 0) {
    const candidate = nextReserve(current);
    if (!candidate) break;
    const label = labelOf(candidate.ref, candidate.bullet);
    const trialSpec = useReserve(current, candidate, true);
    const trialTex = assemble(trialSpec, content);
    const trial = await measure(trialTex);
    if (trial.pages > 1) {
      changes.push(`skipped ${label}: it overflows the page`);
      current = useReserve(current, candidate, false);
    } else {
      changes.push(`added ${label}: fill ${pct(m.fill)} -> ${pct(trial.fill)}`);
      current = trialSpec;
      tex = trialTex;
      m = trial;
    }
  }

  const status = m.pages > 1 ? 'overflow' : m.fill < target ? 'underfilled' : 'ok';
  return { status, spec: current, tex, pages: m.pages, fill: m.fill, changes };
}
