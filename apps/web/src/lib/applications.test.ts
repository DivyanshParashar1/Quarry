import { describe, expect, it } from 'vitest';
import { stateNote, stateTone } from './applications';

describe('stateTone', () => {
  it('flags only the ends of the pipeline', () => {
    expect(stateTone('applied')).toBe('ok');
    expect(stateTone('failed')).toBe('error');
    expect(stateTone('candidate')).toBe('neutral');
  });
});

describe('stateNote', () => {
  it('prefers the apply error for failed jobs', () => {
    expect(stateNote({ state: 'failed', metadata: { applyError: 'captcha', reason: 'x' } })).toBe(
      'captcha',
    );
  });
  it('says when a job needs a manual apply', () => {
    expect(stateNote({ state: 'ready_to_apply', metadata: { manualApply: true } })).toBe(
      'Apply by hand',
    );
  });
  it('falls back to the recorded reason, or nothing', () => {
    expect(stateNote({ state: 'candidate', metadata: { reason: 'new match' } })).toBe('new match');
    expect(stateNote({ state: 'candidate', metadata: {} })).toBe('');
  });
});
