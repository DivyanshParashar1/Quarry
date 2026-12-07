import { texToText } from './latex.js';

/** One project's section of `Divyansh_Project_Kit.md`. */
export interface KitSection {
  /** The `> **STATUS: ...**` line, if any. */
  status: string;
  keywords: string[];
  honesty: string;
  /** Header and every subsection except the LaTeX block and the honesty notes (facts, numbers, summary). */
  facts: string;
}

/** `quarry` from `\textbf{Quarry - Self-Hosted ...}`: the name the kit and the .tex files share. */
export function projectName(tex: string): string {
  const title = /\\textbf\{([^}]+)\}/.exec(tex)?.[1];
  if (!title) throw new Error('project .tex has no \\textbf{title}');
  return texToText(title).split(' - ')[0]!.trim().toLowerCase();
}

/** Comma/line separated keywords, dropping "Label:" prefixes and bullets; commas inside parentheses stay. */
export function parseKeywords(text: string): string[] {
  const items: string[] = [];
  for (const line of text.split('\n')) {
    let depth = 0;
    let item = '';
    for (const c of line.replace(/^\s*[-*]\s*[^:,()]+:\s*/, '')) {
      if (c === '(') depth++;
      if (c === ')') depth--;
      if (c === ',' && depth === 0) {
        items.push(item);
        item = '';
      } else item += c;
    }
    items.push(item);
  }
  return [...new Set(items.map((i) => i.trim()).filter(Boolean))];
}

/** Kit sections by project name. */
export function parseKit(md: string): Map<string, KitSection> {
  const kit = new Map<string, KitSection>();
  for (const section of md.split(/^# /m).slice(2)) {
    const [header = '', ...subs] = section.split(/^### /m);
    const parts = new Map(
      subs.map((s) => {
        const nl = s.indexOf('\n');
        return [s.slice(0, nl).trim(), s.slice(nl + 1).trim()] as const;
      }),
    );
    const latex = parts.get('LaTeX');
    if (!latex) continue;
    const facts = [header, ...[...parts].filter(([k]) => k !== 'LaTeX' && k !== 'Honesty notes').map(([k, v]) => `${k}:\n${v}`)].join('\n').trim();
    kit.set(projectName(latex), {
      status: /^> \*\*STATUS:.*$/m.exec(header)?.[0] ?? '',
      keywords: parseKeywords(parts.get('Keywords') ?? ''),
      honesty: parts.get('Honesty notes') ?? '',
      facts,
    });
  }
  return kit;
}
