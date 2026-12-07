import { describe, expect, it } from 'vitest';
import { assemble } from './assemble.js';
import { fixtureContent, goodSpec } from './fixtures.js';

const content = fixtureContent();

describe('assemble', () => {
  it('wraps the template preamble and heading around the sections, in order', () => {
    const tex = assemble(goodSpec(), content);
    expect(tex.startsWith(`${content.preamble}\n\\begin{document}\n${content.heading}`)).toBe(true);
    expect(tex.endsWith('\\end{document}\n')).toBe(true);
    const order = ['Summary', 'Technical Skills', 'Experience', 'Projects', 'Education'].map((s) => tex.indexOf(`\\section{${s}}`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((i) => i > 0)).toBe(true);
    expect(tex).toContain('\\section{Education}\nEDU');
  });

  it('takes headings verbatim from the entry files and bullets from the spec', () => {
    const tex = assemble(goodSpec(), content);
    expect(tex).toContain(content.projects.get('alpha')!.head);
    expect(tex).toContain(content.experience.get('screenify')!.head);
    expect(tex).toContain('\\resumeItem{Built a Fastify API with 20 tests}');
    expect(tex).not.toContain('Third alpha');
  });

  it('puts \\vspace{-13pt} between projects but not after the last', () => {
    const tex = assemble(goodSpec(), content);
    const projects = tex.slice(tex.indexOf('\\section{Projects}'), tex.indexOf('\\section{Education}'));
    expect(projects.match(/\\vspace\{-13pt\}/g)).toHaveLength(2);
    expect(projects.lastIndexOf('\\vspace{-13pt}')).toBeLessThan(projects.indexOf('epsilon'));
  });

  it('renders ** as \\textbf and escapes the rest of LLM text (summary, bullets, skills)', () => {
    const spec = goodSpec();
    spec.summary = 'R&D at 100% for **C#_x**. Final-year B.Tech. CS (May 2027).';
    spec.skills = [{ label: 'A&B', items: 'C#, a_b' }, ...spec.skills.slice(1)];
    spec.projects[0]!.bullets[0] = { text: 'Cut **16.3s & more_** now', features: ['alpha.f2'] };
    const tex = assemble(spec, content);
    expect(tex).toContain('R\\&D at 100\\% for \\textbf{C\\#\\_x}. Final-year B.Tech.\\ CS');
    expect(tex).toContain('\\textbf{A\\&B}{: C\\#, a\\_b}');
    expect(tex).toContain('\\resumeItem{Cut \\textbf{16.3s \\& more\\_} now}');
  });

  it('leaves out an experience entry that has no bullets yet', () => {
    expect(assemble(goodSpec(), content)).not.toContain('coordinator Inc');
    const spec = goodSpec();
    spec.experience[2]!.bullets = spec.experience[2]!.reserve;
    expect(assemble(spec, content)).toContain('coordinator Inc');
  });
});
