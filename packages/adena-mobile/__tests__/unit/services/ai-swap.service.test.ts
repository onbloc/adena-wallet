import { AiSwapProposal } from '../../../src/domain/ai';
import { DexSwapConfig } from '../../../src/resources';
import { parseAiSwapProposal } from '../../../src/services/ai-proposal';
import { setupWallet } from '../../helpers/render-screen';
import { createTestContainer } from '../../helpers/test-container';

const NOW = 1_800_000_000_000;
const WGNOT = 'gno.land/r/gnoland/wugnot.wugnot';
const GNS = 'gno.land/r/gnoswap/gns.GNS';
const HASH = 'a'.repeat(64);
const UNWRAP_HASH = 'b'.repeat(64);
const proposal: AiSwapProposal = {
  id: 'c'.repeat(32),
  expiresAt: NOW + 300_000,
  canUnwrap: true,
  input: { key: GNS, symbol: 'GNS', decimals: 6 },
  output: { key: WGNOT, symbol: 'WGNOT', decimals: 6 },
  amountIn: '1000000',
  estimatedOut: '2000000',
  minimumOut: '1990000',
};

const setup = async () => {
  const env = createTestContainer({ now: () => NOW });
  const { account, network } = await setupWallet(env);
  const { activityService, aiSwapService: service, swapService, transactionService } = env.container;
  const config = swapService.getSwapConfig(network) as DexSwapConfig;

  jest.spyOn(swapService, 'getTokens').mockResolvedValue([proposal.input, proposal.output].map(token => ({
    ...token,
    id: token.key,
    type: 'grc20',
    isNative: false,
    networkId: network.id,
    family: network.family,
    name: token.symbol,
    verified: true,
    swapPath: token.key,
    pkgPath: token.key.slice(0, token.key.lastIndexOf('.')),
  })));
  expect(config.wrappedNative.tokenPath).toBe(WGNOT);
  const status = jest.spyOn(transactionService, 'getTransactionStatus').mockResolvedValue('pending');
  const receipt = jest.spyOn(activityService, 'getSwap').mockResolvedValue(null);

  return { env, account, network, service, status, receipt };
};

describe('assistant swap progress', () => {
  it('unlocks unwrap only from the exact receipt after confirmation and persists both stages', async () => {
    const { service, account, network, env, status, receipt } = await setup();
    const swap = await service.openSwap(proposal, account, network, true);

    expect(swap).toMatchObject({ stage: 'swap', inputTokenId: GNS, outputTokenId: WGNOT, amount: '1', amountInRaw: '1000000', minimumAmountOut: '1990000' });
    expect(service.canSubmit(swap.id, 'swap', 'other-wallet', network.id)).toBe(false);
    expect(() => service.openUnwrap(swap.id, account, network)).toThrow();
    service.recordBroadcast(swap.id, 'swap', HASH);
    await service.refresh(swap.id, account.id, network);
    expect(receipt).not.toHaveBeenCalled();
    expect(() => service.recordBroadcast(swap.id, 'swap', HASH)).toThrow();

    status.mockResolvedValue('committed');
    await service.refresh(swap.id, account.id, network);
    expect(() => service.openUnwrap(swap.id, account, network)).toThrow();
    const sent = { value: '1000000', denom: GNS };

    receipt.mockResolvedValue({ sent, received: { value: '2112345', denom: 'ugnot' } });
    await service.refresh(swap.id, account.id, network);
    expect(() => service.openUnwrap(swap.id, account, network)).toThrow();

    receipt.mockResolvedValue({ sent, received: { value: '2112345', denom: WGNOT } });
    await service.refresh(swap.id, account.id, network);
    const reopened = createTestContainer({ relaunch: env, now: () => NOW }).container.aiSwapService;
    const handoff = reopened.openUnwrap(swap.id, account, network);

    expect(handoff).toMatchObject({ stage: 'unwrap', inputTokenId: WGNOT, outputTokenId: 'ugnot', amount: '2.112345', amountInRaw: '2112345' });
    reopened.recordBroadcast(handoff.id, 'unwrap', UNWRAP_HASH);
    await service.refresh(swap.id, account.id, network);
    expect(reopened.getProgress(swap.id, account.id, network)).toMatchObject({ withdrawal: { hash: UNWRAP_HASH, status: 'committed' } });
    expect(() => reopened.openUnwrap(swap.id, account, network)).toThrow();
  });

  it('uses the receive target for review and unwraps the confirmed amount after a variable spend', async () => {
    const { service, account, network, status, receipt } = await setup();
    const swap = await service.openSwap({ ...proposal, minimumOut: '1999997', exactOut: { maximumIn: '1005000' } }, account, network, true);

    expect(swap).toMatchObject({ amount: '2', minimumAmountOut: '1999997', exactOut: { targetAmountOut: '2000000', maximumAmountIn: '1005000' } });
    service.recordBroadcast(swap.id, 'swap', HASH);
    status.mockResolvedValue('committed');
    const received = { value: '1999999', denom: WGNOT };

    receipt.mockResolvedValue({ sent: { value: '1005001', denom: GNS }, received });
    await service.refresh(swap.id, account.id, network);
    expect(() => service.openUnwrap(swap.id, account, network)).toThrow();

    receipt.mockResolvedValue({ sent: { value: '1002000', denom: GNS }, received });
    await service.refresh(swap.id, account.id, network);
    expect(service.openUnwrap(swap.id, account, network)).toMatchObject({ amountInRaw: '1999999', amount: '1.999999' });
  });

  it('stops on a failed swap and never unwraps when WGNOT was selected', async () => {
    const { service, account, network, status, receipt } = await setup();
    const swap = await service.openSwap(proposal, account, network, true);

    service.recordBroadcast(swap.id, 'swap', HASH);
    status.mockResolvedValue('failed');
    await service.refresh(swap.id, account.id, network);
    expect(() => service.openUnwrap(swap.id, account, network)).toThrow();
    expect(receipt).not.toHaveBeenCalled();

    const keep = await service.openSwap({ ...proposal, id: 'd'.repeat(32) }, account, network, false);

    service.recordBroadcast(keep.id, 'swap', UNWRAP_HASH);
    status.mockResolvedValue('committed');
    await service.refresh(keep.id, account.id, network);
    expect(() => service.openUnwrap(keep.id, account, network)).toThrow();
    expect(receipt).not.toHaveBeenCalled();
  });
});

it('accepts the deployed exact-input proposal format but rejects cross-wallet, stale and changed terms', () => {
  const address = 'g1wallet';
  const summary = JSON.stringify({ status: 'prepared', kind: 'swap', proposal_id: proposal.id });
  const artifact = {
    id: proposal.id,
    kind: 'swap',
    chain_id: 'onyx-1',
    from_address: address,
    expires_at: new Date(proposal.expiresAt).toISOString(),
    deadline: proposal.expiresAt / 1000,
    input_token: { ...proposal.input, kind: 'grc20' },
    output_token: { ...proposal.output, kind: 'grc20' },
    amount_in: proposal.amountIn,
    estimated_amount_out: proposal.estimatedOut,
    minimum_amount_out: proposal.minimumOut,
    slippage_bps: 50,
  };

  expect(parseAiSwapProposal(summary, artifact, 'onyx-1', address, NOW)).toEqual(proposal);
  expect(parseAiSwapProposal(summary, artifact, 'onyx-1', 'wrong', NOW)).toBeUndefined();
  expect(parseAiSwapProposal(summary, artifact, 'onyx-1', address, proposal.expiresAt)).toBeUndefined();
  expect(parseAiSwapProposal(summary, { ...artifact, minimum_amount_out: '1' }, 'onyx-1', address, NOW)).toBeUndefined();
});

it('enforces the server exact-output target, rounding bound and maximum spend', () => {
  const address = 'g1wallet';
  const summary = JSON.stringify({ status: 'prepared', kind: 'swap', proposal_id: proposal.id });
  const artifact = {
    id: proposal.id,
    kind: 'swap',
    side: 'exact_out',
    chain_id: 'onyx-1',
    from_address: address,
    expires_at: new Date(proposal.expiresAt).toISOString(),
    deadline: proposal.expiresAt / 1000,
    input_token: { ...proposal.input, kind: 'grc20' },
    output_token: { ...proposal.output, kind: 'grc20' },
    amount_in: '1000000',
    estimated_amount_in: '1000000',
    estimated_amount_out: '2000000',
    amount_out_target: '2000000',
    maximum_amount_in: '1005000',
    minimum_amount_out: null,
    output_rounding_tolerance: 3,
    slippage_bps: 50,
  };
  const parse = (overrides = {}): AiSwapProposal | undefined => parseAiSwapProposal(summary, { ...artifact, ...overrides }, 'onyx-1', address, NOW);

  expect(parse()).toMatchObject({ estimatedOut: '2000000', minimumOut: '1999997', exactOut: { maximumIn: '1005000' } });

  for (const changed of [{ maximum_amount_in: '1005001' }, { amount_out_target: '1999999' }, { output_rounding_tolerance: 22 }, { output_rounding_tolerance: 1.5 }, { side: 'unknown' }]) {
    expect(parse(changed)).toBeUndefined();
  }
});
