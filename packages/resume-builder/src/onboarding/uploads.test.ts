import { describe, expect, it } from 'vitest';
import { fixture } from './test-support.js';
import { OnboardingError } from './types.js';
import { readUpload } from './uploads.js';

const upload = (name: string, text: string) => ({ name, data: new TextEncoder().encode(text) });

describe('readUpload', () => {
  it.each(['resume.tex', 'resume.txt', 'notes.md', 'RESUME.TXT'])('reads %s as written', async (name) => {
    expect(await readUpload(upload(name, 'Jane Doe\nPython'))).toEqual({ label: name, text: 'Jane Doe\nPython' });
  });

  it('reads the text of a PDF', async () => {
    const source = await readUpload({ name: 'resume.pdf', data: await fixture('resume.pdf') });
    expect(source.label).toBe('resume.pdf');
    expect(source.text).toContain('Jane Doe');
    expect(source.text).toContain('reconciliation time by 40 percent');
  });

  it('labels a file by its name, not its path', async () => {
    expect((await readUpload(upload('../../etc/resume.md', 'x'))).label).toBe('resume.md');
  });

  it('refuses other types and says which are supported', async () => {
    await expect(readUpload(upload('resume.docx', 'x'))).rejects.toThrow(new OnboardingError('"resume.docx" is not supported: upload a .pdf, .tex, .txt, .md resume'));
  });

  it('refuses a file with no text, and a PDF that is not one', async () => {
    await expect(readUpload(upload('empty.txt', '  \n'))).rejects.toThrow('has no text to read');
    await expect(readUpload(upload('fake.pdf', 'not a pdf'))).rejects.toThrow('could not be read as a pdf file');
  });
});
