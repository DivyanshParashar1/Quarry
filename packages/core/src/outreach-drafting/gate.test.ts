import { describe, expect, it } from 'vitest';
import { checkDraft, wordCount, type GateInput } from './gate.js';
import { goodBody } from './testing.js';

const mail = (over: Partial<GateInput> = {}): GateInput => ({
  to: 'asha@acme.com',
  subject: 'Backend work at Acme',
  body: goodBody('Acme Inc'),
  companyName: 'Acme Inc',
  attachmentCount: 1,
  ...over,
});

describe('review gate', () => {
  it('passes a mail of 110-170 words with a greeting, a thank-you and exactly one ask', () => {
    expect(wordCount(goodBody('Acme Inc'))).toBeGreaterThanOrEqual(110);
    expect(wordCount(goodBody('Acme Inc'))).toBeLessThanOrEqual(170);
    expect(checkDraft(mail())).toEqual({ passed: true, problems: [] });
  });

  it('flags length: short, long and too long', () => {
    expect(checkDraft(mail({ body: 'Hi Asha, Acme looks great. Thank you. Could we talk?' })).problems[0]).toMatch(/too short: 10 words/);
    const base = wordCount(goodBody('Acme Inc'));
    const padded = (words: number) => `${goodBody('Acme Inc')}\n\n${'word '.repeat(words - base)}`;
    expect(checkDraft(mail({ body: padded(175) })).problems).toEqual(['long: 175 words (need 110-170)']);
    expect(checkDraft(mail({ body: padded(190) })).problems).toEqual(['too long: 190 words (need 110-170)']);
  });

  it('flags a missing greeting, thank-you or ask, and more than one question', () => {
    const body = goodBody('Acme Inc');
    expect(checkDraft(mail({ body: body.replace('Hi Asha,', 'Asha,') })).problems).toContain("no greeting with the person's name");
    expect(checkDraft(mail({ body: body.replace('Thank you', 'Cheers') })).problems).toContain('no thank-you');
    expect(checkDraft(mail({ body: body.replace(/Would you be open to a short call/, 'Is that ok? Would you be open to a short call') })).problems.join()).toMatch(/2 question marks/);
    expect(checkDraft(mail({ body: body.replace('?', '.').replace(/short call/, 'short note') })).problems.join()).toMatch(/0 question marks/);
  });

  it('flags a demanding tone, flattery, em dashes and emojis', () => {
    const body = goodBody('Acme Inc');
    expect(checkDraft(mail({ body: body.replace('Thank you', 'You should reply ASAP. Thank you') })).problems.join()).toMatch(/tone: "You should"/);
    expect(checkDraft(mail({ body: body.replace('I am Ada', "I love what you're building. I am Ada") })).problems.join()).toMatch(/filler/);
    expect(checkDraft(mail({ body: body.replace('Two things', 'Two things — ') })).problems.join()).toMatch(/filler/);
  });

  it('flags an opening that never says why this company, a long subject and a leftover placeholder', () => {
    expect(checkDraft(mail({ companyName: 'Globex' })).problems).toContain('the opening does not say why Globex');
    expect(checkDraft(mail({ subject: 'one two three four five six seven eight nine ten eleven twelve thirteen' })).problems).toContain('the subject is over 12 words');
    expect(checkDraft(mail({ body: goodBody('Acme Inc').replace('Asha', '[Name]') })).problems.join()).toMatch(/placeholder/);
  });
});
