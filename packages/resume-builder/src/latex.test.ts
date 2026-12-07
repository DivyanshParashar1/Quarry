import { describe, expect, it } from 'vitest';
import { entryHead, escapeLatex, groupArgs, hasUnbalancedBold, parseBullets, renderInline, stripBold, texToText, unsupportedChars } from './latex.js';

describe('parseBullets', () => {
  it('reads nested and escaped braces', () => {
    const tex = [
      '\\resumeItemListStart',
      '\\resumeItem{Built \\textbf{a {deep} thing} with \\texttt{a\\_b} and \\{literal\\}}',
      '\\resumeItem{Second, 100\\% sure}',
      '\\resumeItemListEnd',
    ].join('\n');
    expect(parseBullets(tex)).toEqual(['Built \\textbf{a {deep} thing} with \\texttt{a\\_b} and \\{literal\\}', 'Second, 100\\% sure']);
  });

  it('does not mistake \\resumeItemListStart for a bullet', () => {
    expect(parseBullets('\\resumeItemListStart\\resumeItemListEnd')).toEqual([]);
  });

  it('throws on unbalanced braces', () => {
    expect(() => parseBullets('\\resumeItem{open {')).toThrow(/unbalanced/);
  });
});

describe('entryHead', () => {
  it('drops blank lines, which LaTeX would typeset as a gap', () => {
    expect(entryHead('\\resumeSubheading\n  {A}{B}\n\n\\resumeItemListStart')).toBe('\\resumeSubheading\n  {A}{B}\n\\resumeItemListStart');
  });
  it('keeps everything up to the list start', () => {
    expect(entryHead('\\resumeSubheading{A}{B}\n  \\resumeItemListStart\n\\resumeItem{x}')).toBe('\\resumeSubheading{A}{B}\n  \\resumeItemListStart');
  });
});

describe('escapeLatex', () => {
  it('turns math symbols pdfLaTeX cannot print into math mode', () => {
    expect(escapeLatex('p ≤ 3e-5, p<=1, x>=2, ≈4, 3×, a → b')).toBe('p $\\le$ 3e-5, p$\\le$1, x$\\ge$2, $\\approx$4, 3$\\times$, a $\\rightarrow$ b');
  });
  it('lists characters that would stop the build', () => {
    expect(unsupportedChars('ok – “quoted” ≤ ✓ 🚀 ✓')).toEqual(['✓', '🚀']);
  });

  it('escapes every special character once', () => {
    expect(escapeLatex('a & b % c $ d # e _ f { g } h ~ i ^ j \\ k')).toBe(
      'a \\& b \\% c \\$ d \\# e \\_ f \\{ g \\} h $\\sim$ i \\textasciicircum{} j \\textbackslash{} k',
    );
  });

  it('keeps arrows and bars out of OT1 text mode', () => {
    expect(escapeLatex('a -> b | c')).toBe('a -$>$ b $|$ c');
  });
});

describe('texToText', () => {
  it('turns the symbols escapeLatex writes back into readable text', () => {
    expect(texToText(escapeLatex('~3×, a → b, p<=1 | c'))).toBe('~3x, a -> b, p<=1 | c');
  });

  it('strips markup', () => {
    expect(texToText('Cut \\textbf{$\\sim$15s} on \\texttt{a\\_b} 100\\%')).toBe('Cut ~15s on a_b 100%');
  });
});

describe('groupArgs', () => {
  it('reads consecutive brace groups, skipping whitespace, and stops at the first non-group', () => {
    expect(groupArgs(' {A {x}}\n  {B}  {C} text {D}', 4)).toEqual(['A {x}', 'B', 'C']);
    expect(groupArgs('{A}{B}{C}', 2)).toEqual(['A', 'B']);
  });
});

describe('bold', () => {
  it('renders ** spans as \\textbf with everything escaped, and detects an open span', () => {
    expect(renderInline('Cut **16.3 s & more** now_')).toBe('Cut \\textbf{16.3 s \\& more} now\\_');
    expect(stripBold('a **b** c')).toBe('a b c');
    expect(hasUnbalancedBold('a **b c')).toBe(true);
    expect(hasUnbalancedBold('a **b** c')).toBe(false);
  });
});
