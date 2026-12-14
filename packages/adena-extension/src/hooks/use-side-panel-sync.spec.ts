import { diffFields } from './use-side-panel-sync';

const blob = (data: Record<string, unknown>): string => JSON.stringify({ version: 30, data });

describe('diffFields', () => {
  it('detects a changed watched field', () => {
    expect(
      diffFields(blob({ CURRENT_ACCOUNT_ID: 'a' }), blob({ CURRENT_ACCOUNT_ID: 'b' }), [
        'CURRENT_ACCOUNT_ID',
      ]),
    ).toBe(true);
  });

  it('ignores changes to other fields', () => {
    expect(
      diffFields(
        blob({ CURRENT_ACCOUNT_ID: 'a', ADDRESS_BOOK: [] }),
        blob({ CURRENT_ACCOUNT_ID: 'a', ADDRESS_BOOK: [1] }),
        ['CURRENT_ACCOUNT_ID'],
      ),
    ).toBe(false);
  });

  it('treats unreadable values as empty', () => {
    expect(diffFields(undefined, 'not json', ['SERIALIZED'])).toBe(false);
    expect(diffFields(undefined, blob({ SERIALIZED: 'x' }), ['SERIALIZED'])).toBe(true);
  });
});
