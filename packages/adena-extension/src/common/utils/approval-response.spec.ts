import { keepingApprovalOpen, takeKeepApprovalOpen } from './approval-response';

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
