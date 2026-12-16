import { stripMarkdownTables } from '../../../src/utils/markdown';

describe('stripMarkdownTables', () => {
  it('keeps the prose around a table and drops the table with its separator row', () => {
    const text = 'Most active:\n\n| Collection | Events |\n|---|---:|\n| GNFT | 49 |\n\nEvents are mints, transfers and burns.';

    expect(stripMarkdownTables(text)).toBe('Most active:\n\nEvents are mints, transfers and burns.');
  });

  it('drops a table row that is still streaming in and leaves other text alone', () => {
    expect(stripMarkdownTables('Intro\n  | Collection | Ev')).toBe('Intro');
    expect(stripMarkdownTables('a | b is not a table')).toBe('a | b is not a table');
    expect(stripMarkdownTables('| only | table |')).toBe('');
  });
});
