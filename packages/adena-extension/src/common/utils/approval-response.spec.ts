import {
  isApprovalActedOn,
  isResultAnswered,
  keepingApprovalOpen,
  markApprovalActedOn,
  markResultAnswered,
  takeKeepApprovalOpen,
} from './approval-response';

describe('approval response keep-open flag', () => {
  it('round-trips an answer and removes the flag before it reaches the dApp', () => {
    const answer = { key: 'k1', status: 'success', data: { hash: 'h' } };

    expect(takeKeepApprovalOpen(keepingApprovalOpen(answer))).toEqual({ response: answer, keepOpen: true });
  });

  it('leaves an ordinary answer as it is', () => {
    const answer = { key: 'k1', status: 'success' };

    expect(takeKeepApprovalOpen(answer)).toEqual({ response: answer, keepOpen: false });
    expect(takeKeepApprovalOpen(undefined)).toEqual({ response: undefined, keepOpen: false });
  });
});

describe('window records', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('remembers acted-on requests and answered result entries for the window, across a reload', () => {
    expect(isApprovalActedOn('k1')).toBe(false);

    markApprovalActedOn('k1');
    markApprovalActedOn('k1');
    markResultAnswered('entry-1');

    expect(isApprovalActedOn('k1')).toBe(true);
    expect(isApprovalActedOn('k2')).toBe(false);
    expect(isResultAnswered('entry-1')).toBe(true);
    expect(isResultAnswered('k1')).toBe(false);
    expect(JSON.parse(window.sessionStorage.getItem('ADENA_ACTED_APPROVALS') ?? '[]')).toEqual(['k1']);
  });

  it('ignores a missing key and unreadable storage', () => {
    markApprovalActedOn(undefined);
    expect(isApprovalActedOn(undefined)).toBe(false);

    window.sessionStorage.setItem('ADENA_ACTED_APPROVALS', '{broken');
    expect(isApprovalActedOn('k1')).toBe(false);
  });
});
