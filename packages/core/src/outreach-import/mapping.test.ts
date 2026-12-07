import { describe, expect, it } from 'vitest';
import { assertMappingFits, mappingSchema, parseMapArg, suggestMapping } from './mapping.js';

const cols = [
  { key: 'c0', header: 'Email' },
  { key: 'c1', header: 'Website' },
  { key: 'c2', header: 'Remarks' },
  { key: 'c3', header: 'Company Name' },
  { key: 'c4', header: 'Contact' },
  { key: 'c5', header: 'Designation' },
];

describe('suggestMapping', () => {
  it('maps header synonyms in any column order', () => {
    expect(suggestMapping(cols)).toEqual({ companyName: 'c3', contactEmail: 'c0', contactName: 'c4', role: 'c5', website: 'c1', notes: ['c2'] });
  });

  it.each(['email', 'E-mail', 'Mail ID', 'Email Address', 'Work Email'])('reads "%s" as the email column', (header) => {
    expect(suggestMapping([{ key: 'a', header }, { key: 'b', header: 'Company' }])).toEqual({ companyName: 'b', contactEmail: 'a' });
  });

  it('is null when company or email cannot be placed', () => {
    expect(suggestMapping([{ key: 'a', header: 'Email' }, { key: 'b', header: 'Whatever' }])).toBeNull();
  });
});

describe('assertMappingFits', () => {
  it('rejects unknown columns and a column used for two fields', () => {
    expect(() => assertMappingFits({ companyName: 'c3', contactEmail: 'zz' }, cols)).toThrow(/unknown column.*zz/);
    expect(() => assertMappingFits({ companyName: 'c3', contactEmail: 'c3' }, cols)).toThrow(/two fields/);
    expect(() => assertMappingFits({ companyName: 'c3', contactEmail: 'c0', notes: ['c2', 'c1'] }, cols)).not.toThrow();
  });
});

describe('mappingSchema', () => {
  it('requires company and email and refuses unknown fields', () => {
    expect(mappingSchema.safeParse({ companyName: 'c1' }).success).toBe(false);
    expect(mappingSchema.safeParse({ companyName: 'c1', contactEmail: 'c2', phone: 'c3' }).success).toBe(false);
  });
});

describe('parseMapArg', () => {
  it('resolves headers (any case) and keys, with several notes columns joined by +', () => {
    expect(parseMapArg('companyName=company name,contactEmail=c0,notes=Remarks+Website', cols)).toEqual({ companyName: 'c3', contactEmail: 'c0', notes: ['c2', 'c1'] });
  });

  it('explains bad input', () => {
    expect(() => parseMapArg('companyName=Nope,contactEmail=Email', cols)).toThrow(/no column "Nope"/);
    expect(() => parseMapArg('companyName', cols)).toThrow(/field=column/);
    expect(() => parseMapArg('companyName=Company Name', cols)).toThrow(/contactEmail/);
  });
});
