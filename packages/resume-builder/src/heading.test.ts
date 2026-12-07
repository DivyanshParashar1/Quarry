import { describe, expect, it } from 'vitest';
import { fileNameOf, headingName, renderHeading } from './heading.js';

describe('renderHeading', () => {
  const tex = renderHeading({ name: 'Alex Rivera', email: 'alex@example.com', phone: '+00 000', links: ['https://github.com/alex-example'] });

  it('prints the jake heading with contact items separated by bars', () => {
    expect(tex).toContain('{\\Huge \\scshape Alex Rivera}');
    expect(tex).toContain('+00 000 $|$');
    expect(tex).toContain('\\href{mailto:alex@example.com}{\\underline{alex@example.com}}');
    expect(tex).toContain('\\href{https://github.com/alex-example}{\\underline{github.com/alex-example}}');
  });

  it('escapes LaTeX characters and leaves out missing fields', () => {
    const plain = renderHeading({ name: 'R&D Lee' });
    expect(plain).toContain('R\\&D Lee');
    expect(plain).not.toContain('$|$');
  });
});

describe('headingName', () => {
  it('reads the name back out of a rendered heading', () => {
    expect(headingName(renderHeading({ name: 'Alex Rivera' }))).toBe('Alex Rivera');
  });

  it('is undefined for a heading with no name line', () => {
    expect(headingName('\\begin{center}hello\\end{center}')).toBeUndefined();
  });
});

describe('fileNameOf', () => {
  it('uses the first and last word of the name', () => {
    expect(fileNameOf('Alex Q. Rivera')).toBe('Alex_Rivera');
  });

  it('needs at least two words', () => {
    expect(fileNameOf('Alex')).toBeUndefined();
    expect(fileNameOf(undefined)).toBeUndefined();
  });
});
