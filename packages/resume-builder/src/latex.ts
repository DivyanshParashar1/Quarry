/** Small LaTeX helpers: brace-aware parsing of source files, escaping LLM text, plain-text views. */

const ITEM = '\\resumeItem{';
const LIST_START = '\\resumeItemListStart';

/** Index of the `}` closing the group opened at `open`, skipping escaped characters (`\{`, `\}`, `\\`). */
export function closingBrace(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i++;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  throw new Error('unbalanced braces in LaTeX source');
}

/** The inner text of every `\resumeItem{...}` in `tex`, in order. */
export function parseBullets(tex: string): string[] {
  const bullets: string[] = [];
  for (let at = tex.indexOf(ITEM); at !== -1; at = tex.indexOf(ITEM, at + 1)) {
    const open = at + ITEM.length - 1;
    const close = closingBrace(tex, open);
    bullets.push(tex.slice(open + 1, close));
    at = close;
  }
  return bullets;
}

/**
 * Everything up to and including the first `\resumeItemListStart`: the entry heading.
 * Blank lines are removed: in LaTeX one starts a new paragraph, which shows as a gap above the bullets.
 */
export function entryHead(tex: string): string {
  const at = tex.indexOf(LIST_START);
  if (at === -1) throw new Error(`no ${LIST_START} in LaTeX source`);
  return tex.slice(0, at + LIST_START.length).trim().replace(/\n\s*\n/g, '\n');
}

/** The inner text of up to `n` consecutive `{...}` groups at the start of `tex` (whitespace between them is skipped). */
export function groupArgs(tex: string, n: number): string[] {
  const args: string[] = [];
  let at = 0;
  while (args.length < n) {
    while (/\s/.test(tex[at] ?? '')) at++;
    if (tex[at] !== '{') break;
    const close = closingBrace(tex, at);
    args.push(tex.slice(at + 1, close));
    at = close + 1;
  }
  return args;
}

const ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '&': '\\&',
  '%': '\\%',
  $: '\\$',
  '#': '\\#',
  _: '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '$\\sim$',
  '^': '\\textasciicircum{}',
  // In the OT1 font encoding these print as ¡ ¿ and an em dash.
  '<': '$<$',
  '>': '$>$',
  '|': '$|$',
  // pdfLaTeX has no glyph for these; written out they stop the build.
  '<=': '$\\le$',
  '>=': '$\\ge$',
  '≤': '$\\le$',
  '≥': '$\\ge$',
  '≈': '$\\approx$',
  '×': '$\\times$',
  '→': '$\\rightarrow$',
};

/** Non-ASCII characters LLM text may use: the ones above plus what pdfLaTeX's utf8 input prints. */
export const ALLOWED_NON_ASCII = '≤≥≈×→–—‘’“”';

/** `text` with accents dropped and any other character pdfLaTeX cannot print removed (for names and other text the sources wrote). */
export const printable = (text: string): string =>
  [...text.normalize('NFD').replace(/\p{M}/gu, '')].filter((c) => c <= '~' || ALLOWED_NON_ASCII.includes(c)).join('');

/** Make LLM-written plain text safe to put inside a LaTeX argument. */
export function escapeLatex(text: string): string {
  return text.replace(/<=|>=|[\\&%$#_{}~^<>|≤≥≈×→]/g, (c) => ESCAPES[c]!);
}

/** LLM text with its `**bold**` spans as `\textbf{}`; everything else escaped. */
export function renderInline(text: string): string {
  return text
    .split('**')
    .map((part, i) => (i % 2 === 1 ? `\\textbf{${escapeLatex(part)}}` : escapeLatex(part)))
    .join('');
}

export const stripBold = (text: string): string => text.replaceAll('**', '');

/** An odd number of `**` leaves a bold span open. */
export const hasUnbalancedBold = (text: string): boolean => (text.split('**').length - 1) % 2 === 1;

/** Characters in LLM text that would stop the LaTeX build. */
export function unsupportedChars(text: string): string[] {
  return [...new Set([...text].filter((c) => c > '~' && !ALLOWED_NON_ASCII.includes(c)))];
}

/** Readable plain text of a source fragment (for prompts, number and skill checks). */
export function texToText(tex: string): string {
  return tex
    .replace(/\$\\sim\$|\$\\approx\$/g, '~')
    .replace(/\$\\le(?:q)?\$/g, '<=')
    .replace(/\$\\ge(?:q)?\$/g, '>=')
    .replace(/\$\\times\$/g, 'x')
    .replace(/\$\\rightarrow\$/g, '->')
    .replace(/\$([<>|])\$/g, '$1')
    .replace(/\\(?:href\{[^}]*\}|text\w+)\{([^{}]*)\}/g, '$1')
    .replace(/\\([&%$#_{}])/g, '$1')
    .replace(/``|''/g, '"');
}
