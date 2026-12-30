import { WalletIdentity } from '../identity';
import { readProposal } from '../proposal/read-proposal';
import { TransactionRequest } from '../proposal/transaction';
import { identity, NOW, OTHER, OWNER, toolMessage } from '../testing/fixtures';
import { executeAction } from './execute';
import { WalletActionHandlers } from './registry';

const reading = readProposal(toolMessage, identity);
const params = (reading?.status === 'valid' ? reading.request : null) as TransactionRequest;
const request = { name: 'requestTransaction', version: 1, params };
const context = { identity, now: NOW };

const setup = (): { handler: ReturnType<typeof vi.fn>; handlers: WalletActionHandlers } => {
  const handler = vi.fn().mockResolvedValue({ status: 'started' });
  return { handler, handlers: { requestTransaction: handler } };
};

describe('executeAction', () => {
  it('passes a checked copy to the handler', async () => {
    const { handler, handlers } = setup();
    await expect(executeAction(handlers, request, context)).resolves.toEqual({ status: 'started' });
    expect(handler).toHaveBeenCalledExactlyOnceWith(params, context);
    expect(handler.mock.calls[0][0]).not.toBe(params);
  });

  it('gives the handler the chat the request came from', async () => {
    const { handler, handlers } = setup();
    await executeAction(handlers, request, { ...context, threadId: 'thread-1' });
    expect(handler).toHaveBeenCalledExactlyOnceWith(params, { ...context, threadId: 'thread-1' });
  });

  it('runs the same action for a session account, whose signer is not the owner', async () => {
    const { handler, handlers } = setup();
    const session: WalletIdentity = { ...identity, signer: OTHER };
    await executeAction(handlers, request, { identity: session, now: NOW });
    expect(handler).toHaveBeenCalledOnce();
  });

  it.each([
    ['an unknown action', { ...request, name: 'exportPrivateKey' }, 'unknown_action'],
    ['an inherited property name', { ...request, name: 'constructor' }, 'unknown_action'],
    ['another version', { ...request, version: 2 }, 'unsupported_version'],
  ])('refuses %s', async (_, invalid, reason) => {
    const { handler, handlers } = setup();
    await expect(executeAction(handlers, invalid, context)).rejects.toMatchObject({ reason });
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses an action the wallet does not implement', async () => {
    await expect(executeAction({}, request, context))
      .rejects.toMatchObject({ reason: 'not_supported_by_wallet' });
  });

  it.each([
    ['an unknown field', { ...params, autoApprove: true }, context, 'malformed'],
    ['another network', params, { identity: { ...identity, chainId: 'gnoland-1' }, now: NOW }, 'chain_mismatch'],
    [
      'another account',
      params,
      { identity: { ...identity, owner: OTHER, signer: OWNER }, now: NOW },
      'account_mismatch',
    ],
    ['the moment of expiry', params, { identity, now: params.expiresAt }, 'expired'],
  ])('refuses %s', async (_, invalidParams, invalidContext, reason) => {
    const { handler, handlers } = setup();
    await expect(executeAction(handlers, { ...request, params: invalidParams }, invalidContext))
      .rejects.toMatchObject({ reason });
    expect(handler).not.toHaveBeenCalled();
  });
});
