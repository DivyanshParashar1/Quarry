import { describe, expect, it } from 'vitest';
import { filterCommands } from './commands';

const commands = [
  { label: 'Go to Jobs', keywords: 'postings roles' },
  { label: 'Import a list', keywords: 'excel csv outreach' },
  { label: 'Open Assistant' },
];

describe('filterCommands', () => {
  it('returns everything for an empty query', () => {
    expect(filterCommands(commands, '  ')).toHaveLength(3);
  });
  it('matches labels and keywords, all words required', () => {
    expect(filterCommands(commands, 'excel').map((c) => c.label)).toEqual(['Import a list']);
    expect(filterCommands(commands, 'go jobs')).toHaveLength(1);
    expect(filterCommands(commands, 'go excel')).toHaveLength(0);
  });
  it('ignores case', () => {
    expect(filterCommands(commands, 'ASSIST')).toHaveLength(1);
  });
});
