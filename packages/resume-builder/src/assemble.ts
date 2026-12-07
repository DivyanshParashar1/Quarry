import type { Content } from './content.js';
import type { Entry } from './content-schema.js';
import { DEFAULT_ORDER, DEFAULT_VARIANT, experienceBody, projectsBody, renderDocument, renderEntry, variant } from './document.js';
import { escapeLatex, renderInline } from './latex.js';
import type { Bullet, ResumeSpec } from './spec.js';

function renderSkills(skills: ResumeSpec['skills']): string {
  const lines = skills.map((s) => `\\textbf{${escapeLatex(s.label)}}{: ${escapeLatex(s.items)}}`);
  return [
    ' \\begin{itemize}[leftmargin=0.15in, label={}]',
    `    \\small{\\item{\n     ${lines.join(' \\\\\n     ')}\n    }}`,
    ' \\end{itemize}',
  ].join('\n');
}

/** `\ ` after "Tech." keeps it from being typeset as a sentence end. */
const renderSummary = (summary: string): string => `{\\small ${renderInline(summary).replace('B.Tech. CS', 'B.Tech.\\ CS')}\\par}`;

function entryOf(entries: Map<string, Entry>, key: string): Entry {
  const entry = entries.get(key);
  if (!entry) throw new Error(`unknown entry ${key}; lint the spec before assembling it`);
  return entry;
}

const renderBullets = (entry: Entry, bullets: Bullet[]): string =>
  renderEntry(
    entry.head,
    bullets.map((b) => renderInline(b.text)),
  );

/** The full .tex for a (linted) spec. Headings come from the entry files; only LLM text is escaped. */
export function assemble(spec: ResumeSpec, content: Content): string {
  const experience = spec.experience.filter((e) => e.bullets.length > 0).map((e) => renderBullets(entryOf(content.experience, e.entry), e.bullets));
  const projects = spec.projects.map((p) => renderBullets(entryOf(content.projects, p.project), p.bullets));
  return renderDocument(content, DEFAULT_ORDER, {
    summary: renderSummary(spec.summary),
    skills: renderSkills(spec.skills),
    experience: experienceBody(experience),
    projects: projectsBody(projects),
    education: variant(content, 'education', DEFAULT_VARIANT.education),
  });
}
