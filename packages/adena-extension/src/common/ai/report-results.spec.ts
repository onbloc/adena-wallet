import { AdenaAi, AiServiceError, ProposalResult } from '@adena-wallet/ai-sdk';
import type { AiAccount } from '@common/provider/ai/ai-context';

import { AiActivity, AiActivityState } from './ai-activity';
import { reportAiResults } from './report-results';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

const HASH = 'ab'.repeat(32);
const identity = { chainId: 'onyx-1', owner: 'g1a', signer: 'g1a' };

describe('reportAiResults', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  const report = vi.fn<AdenaAi['reportProposalResult']>();
  const sendMessage = vi.fn(async () => undefined);
  const session = { expectsResult: vi.fn(() => false), followUp: vi.fn(), dropResult: vi.fn(), reportFailed: vi.fn() };
  const account = {
    ai: { reportProposalResult: report } as unknown as AdenaAi,
    identity,
    session: session as unknown as AiAccount['session'],
  };
  const run = (): Promise<void> => reportAiResults(account, new AbortController().signal);

  const recordOf = (proposalId: string, state: AiActivityState, patch: Partial<AiActivity> = {}): AiActivity => ({
    id: proposalId,
    proposalId,
    chainId: identity.chainId,
    owner: identity.owner,
    state,
    items: [],
    expiresAt: 0,
    createdAt: Date.now(),
    updatedAt: 0,
    threadId: 't1',
    ...patch,
  });
  const store = (...records: AiActivity[]): void => void areas.local.set('ADENA_AI_ACTIVITY', records);
  const sent = (): [string, ProposalResult][] => report.mock.calls.map(([, { proposalId }, result]) => [proposalId, result]);

  beforeEach(() => {
    areas = installFakeChrome();
    Object.assign(chrome.runtime, { sendMessage });
    sendMessage.mockClear();
    report.mockReset().mockResolvedValue({ canFollowUp: true });
    session.expectsResult.mockReset().mockReturnValue(false);
    session.followUp.mockClear();
    session.dropResult.mockClear();
    session.reportFailed.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    removeFakeChrome();
  });

  it('sends only final outcomes of this account that the service does not have', async () => {
    store(
      recordOf('rejected', 'rejected'),
      recordOf('confirmed', 'confirmed', { hash: HASH, reported: 'rejected' }),
      recordOf('failed', 'failed', { hash: HASH }),
      recordOf('reviewing', 'reviewing'),
      recordOf('submitted', 'submitted', { hash: HASH }),
      recordOf('unknown', 'unknown', { hash: HASH }),
      recordOf('no-thread', 'rejected', { threadId: undefined }),
      recordOf('known', 'rejected', { reported: 'rejected' }),
      recordOf('old', 'rejected', { createdAt: Date.now() - 8 * 24 * 60 * 60 * 1000 }),
      recordOf('other-owner', 'rejected', { owner: 'g1b' }),
      recordOf('other-chain', 'rejected', { chainId: 'gnoland-1' }),
    );
    await run();
    expect(sent().sort()).toEqual([
      ['confirmed', { status: 'confirmed', txHash: HASH }],
      ['failed', { status: 'failed', txHash: HASH }],
      ['rejected', { status: 'rejected' }],
    ]);
    expect(sendMessage).toHaveBeenCalledWith({ type: 'ADENA_AI_ACTIVITY_REPORTED', id: 'confirmed', state: 'confirmed' });
    expect(sendMessage).toHaveBeenCalledTimes(3);
  });

  it('goes on only from a transaction sent here, also when another window reported it', async () => {
    store(recordOf('a', 'confirmed', { hash: HASH }), recordOf('b', 'confirmed', { hash: HASH, reported: 'confirmed' }));
    await run();
    expect(sent().map(([id]) => id)).toEqual(['a']);
    expect(session.followUp).not.toHaveBeenCalled();
    session.expectsResult.mockReturnValue(true);
    await run();
    expect(session.followUp.mock.calls).toEqual([['a'], ['b']]);
  });

  it('does not go on when the service cannot, or after a rejection', async () => {
    session.expectsResult.mockReturnValue(true);
    report.mockResolvedValue({ canFollowUp: false });
    store(recordOf('a', 'failed', { hash: HASH }), recordOf('b', 'rejected'));
    await run();
    expect(session.followUp).not.toHaveBeenCalled();
    expect(session.dropResult.mock.calls).toEqual([['a']]);
  });

  it.each([
    new AiServiceError('unavailable', '', { status: 503 }),
    new Error('DeviceLoginRequiredError'),
  ])('ends the wait for every settled result after %o, also of an earlier one', async (error) => {
    session.expectsResult.mockReturnValue(true);
    store(
      recordOf('old', 'failed', { hash: HASH }), recordOf('new', 'confirmed', { hash: HASH }),
      recordOf('open', 'submitted', { hash: HASH }), recordOf('no', 'rejected'),
    );
    report.mockRejectedValue(error);
    await expect(run()).rejects.toBe(error);
    expect(report).toHaveBeenCalledTimes(1);
    expect(session.reportFailed.mock.calls).toEqual([['old'], ['new']]);
  });

  it('ends the wait for a result that cannot be reported', async () => {
    session.expectsResult.mockReturnValue(true);
    store(recordOf('a', 'confirmed'));
    await run();
    expect(report).not.toHaveBeenCalled();
    expect(session.reportFailed.mock.calls).toEqual([['a']]);
  });

  it.each([404, 409])('is done with a proposal after %s', async (status) => {
    store(recordOf('a', 'rejected'));
    report.mockRejectedValue(new AiServiceError(status === 404 ? 'not_found' : 'rejected', '', { status }));
    await run();
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it.each([
    new AiServiceError('network', ''),
    new AiServiceError('unavailable', '', { status: 503 }),
    new AiServiceError('rate_limited', '', { status: 429 }),
    new AiServiceError('unauthorized', '', { status: 401 }),
    new Error('DeviceLoginRequiredError'),
  ])('stops and marks nothing after %o', async (error) => {
    store(recordOf('a', 'rejected'), recordOf('b', 'rejected'));
    report.mockRejectedValue(error);
    await expect(run()).rejects.toBe(error);
    expect(report).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('goes on after a refused body and leaves that one unmarked', async () => {
    store(recordOf('a', 'failed', { hash: HASH }), recordOf('b', 'rejected'));
    report.mockImplementation(async (_identity, { proposalId }) => {
      if (proposalId === 'a') throw new AiServiceError('rejected', '', { status: 422 });
      return { canFollowUp: true };
    });
    await run();
    expect(sendMessage.mock.calls).toEqual([[{ type: 'ADENA_AI_ACTIVITY_REPORTED', id: 'b', state: 'rejected' }]]);
  });
});
