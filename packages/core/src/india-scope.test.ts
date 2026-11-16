import { describe, expect, it } from 'vitest';
import { removeCompaniesFromCsv } from './india-scope.js';

describe('removeCompaniesFromCsv', () => {
  it('drops rows by company name (first column, any case) and keeps everything else as is', () => {
    const csv = 'name,ats_type,board_token\nAirbnb,greenhouse,airbnb\n"Acme, Inc",lever,acme\nRazorpay,lever,razorpay\n\n';
    const r = removeCompaniesFromCsv(csv, ['airbnb', 'Acme, Inc']);
    expect(r).toEqual({ text: 'name,ats_type,board_token\nRazorpay,lever,razorpay\n\n', removed: 2 });
  });
});
