import { ACCOUNT, CHAIN, FRIEND, RECIPIENT, fakeWallet, type FakeWalletOptions } from '../../testing/fakeWallet';
import type { AgentAction, TransactionAction } from '../../action';
import { transactionOf } from '../../testing/actions';
import { ToolName, TransactionType, WalletErrorCode, WalletStatus } from '../constants';
import { WalletError, type PreparedTransaction, type WalletOperationOptions, type WalletSdk } from '../port';
import { createWalletTools, type ToolResult } from '../tools';
import { Harness, type PolicyEvent, type WalletTool } from '../../../harness/core';

function setup(options: FakeWalletOptions = {}) {
  const wallet = fakeWallet(options);
  const prepared: PreparedTransaction[] = [];
  const tools = createWalletTools({
    chainId: CHAIN,
    sdk: wallet,
    account: ACCOUNT,
    contacts: [FRIEND],
    userText: `${RECIPIENT} ${FRIEND.alias} bob`,
    onAction: (transaction) => {
      prepared.push(transactionOf(transaction));
    },
  });
  return { tools: tools as Required<Omit<typeof tools, 'get_approvals'>>, all: tools, prepared, wallet };
}

// Exercises the validated wallet adapter without the model.
const run = async (tool: WalletTool, input: unknown): Promise<ToolResult> => {
  const decision = await tool.execute(input, new AbortController().signal);
  if (decision.kind !== 'result') throw new Error(`Unexpected wallet decision: ${decision.kind}`);
  return decision.value as ToolResult;
};

const input = { to: RECIPIENT, amount: '0.5', token: 'gnot' };
const refusals = [
  WalletErrorCode.InvalidAddress,
  WalletErrorCode.InvalidAmount,
  WalletErrorCode.InsufficientBalance,
  WalletErrorCode.UnknownToken,
  WalletErrorCode.AmbiguousToken,
  WalletErrorCode.UnsupportedToken,
  WalletErrorCode.WalletFailed,
];

describe('transfer', () => {
  it("asks the wallet for the user's account as sender, whatever the model says", async () => {
    const { tools, wallet } = setup();

    await run(tools[ToolName.Transfer], { ...input, from: 'g1someoneelse' });

    expect(wallet.calls).toEqual([{ method: 'transfer', params: { from: ACCOUNT, ...input } }]);
  });

  it('hands the transaction to the app and tells the model only what the wallet resolved', async () => {
    const { tools, prepared } = setup();

    const result = await run(tools[ToolName.Transfer], { ...input, to: RECIPIENT.toUpperCase() });

    expect(result).toEqual({
      status: WalletStatus.Prepared,
      from: ACCOUNT,
      to: RECIPIENT,
      amount: '0.5',
      token: 'GNOT',
      message: expect.stringContaining('nothing was sent'),
    });
    expect(prepared).toEqual([
      {
        kind: 'transaction',
        summary: expect.objectContaining({ type: TransactionType.Transfer, from: ACCOUNT, to: RECIPIENT }),
        tx: { fake: 'transfer' },
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('"tx"');
  });

  it.each(refusals)('turns a wallet refusal (%s) into an error result and prepares nothing', async (code) => {
    const { tools, prepared } = setup({ failWith: new WalletError(code, 'because') });

    expect(await run(tools[ToolName.Transfer], input)).toEqual({
      status: WalletStatus.Error,
      code,
      message: 'because',
    });
    expect(prepared).toEqual([]);
  });

  it('transports only bounded, valid ambiguity candidates', async () => {
    const ids = ['gno.land/r/a/token', 'gno.land/r/b/token'];
    const { tools } = setup({ failWith: new WalletError(WalletErrorCode.AmbiguousToken, 'choose', ids) });
    expect(await run(tools[ToolName.Transfer], input)).toMatchObject({ candidateIds: ids });
    for (const invalid of [[ids[0], ids[0]], [ids[0], 'bad id'], Array(21).fill(ids[0])]) {
      const invalidTools = setup({ failWith: new WalletError(WalletErrorCode.AmbiguousToken, 'choose', invalid) }).tools;
      expect(await run(invalidTools[ToolName.Transfer], input)).not.toHaveProperty('candidateIds');
    }
  });

  it('lets a failure that is not a wallet refusal fail the call', async () => {
    const { tools } = setup({ failWith: new Error('wallet crashed') });

    await expect(run(tools[ToolName.Transfer], input)).rejects.toThrow('wallet crashed');
  });

  it('does not let the model choose the sending account', () => {
    const { tools } = setup();
    const definition = tools[ToolName.Transfer].definition;
    if (!('inputSchema' in definition)) throw new Error('Expected a wallet schema');
    const schema = definition.inputSchema as unknown as { shape: Record<string, unknown> };

    expect(Object.keys(schema.shape).sort()).toEqual(['amount', 'to', 'token']);
  });

  it('fails the call when the app cannot take the transaction', async () => {
    const tools = createWalletTools({
      chainId: CHAIN,
      sdk: fakeWallet(),
      account: ACCOUNT,
      contacts: [],
      userText: RECIPIENT,
      onAction: () => {
        throw new Error('app is gone');
      },
    });

    await expect(run(tools[ToolName.Transfer], input)).rejects.toThrow('app is gone');
  });
});

describe('approve', () => {
  const approval = { spender: RECIPIENT, amount: '10', token: 'gns' };

  it('asks the wallet for an allowance from the user and tells the model only the summary', async () => {
    const { tools, prepared, wallet } = setup();

    const result = await run(tools[ToolName.Approve], approval);

    expect(wallet.calls).toEqual([{ method: 'approve', params: { from: ACCOUNT, ...approval } }]);
    expect(result).toEqual({
      status: WalletStatus.Prepared,
      from: ACCOUNT,
      spender: RECIPIENT,
      amount: '10',
      token: 'GNS',
      message: expect.stringContaining('nothing was sent'),
    });
    expect(prepared).toEqual([
      { kind: 'transaction', summary: expect.objectContaining({ type: TransactionType.Allowance, spender: RECIPIENT }), tx: { fake: 'approve' } },
    ]);
  });

  it.each(refusals)('turns a wallet refusal (%s) into an error result and prepares nothing', async (code) => {
    const { tools, prepared } = setup({ failWith: new WalletError(code, 'because') });

    expect(await run(tools[ToolName.Approve], approval)).toEqual({
      status: WalletStatus.Error,
      code,
      message: 'because',
    });
    expect(prepared).toEqual([]);
  });
});

describe('get_approvals', () => {
  const allowances = [{ spender: RECIPIENT, token: 'GNS', amount: '5' }];

  it('is not offered when the wallet cannot list allowances', () => {
    expect(Object.keys(setup().all)).not.toContain(ToolName.GetApprovals);
  });

  it("lists the user's allowances", async () => {
    const { all } = setup({ allowances });

    expect(await run((all as Required<typeof all>)[ToolName.GetApprovals], {})).toEqual({
      status: WalletStatus.Ok,
      address: ACCOUNT,
      approvals: allowances,
    });
  });
});

describe('contact names', () => {
  it('turns a name, in any case, into its address for a transfer and an approval', async () => {
    const { tools, wallet } = setup();

    await run(tools[ToolName.Transfer], { ...input, to: ' Carol ' });
    await run(tools[ToolName.Approve], { spender: 'CAROL', amount: '1', token: 'gns' });

    expect(wallet.calls.map(({ params }) => params.to ?? params.spender)).toEqual([FRIEND.address, FRIEND.address]);
  });

  it.each([
    [ToolName.Transfer, { ...input, to: 'bob' }],
    [ToolName.Approve, { spender: 'bob', amount: '1', token: 'gns' }],
  ])('asks for a known contact or address without calling the wallet for %s', async (name, params) => {
    const { tools, wallet, prepared } = setup();
    expect(await run(tools[name], params)).toMatchObject({
      status: WalletStatus.Error,
      code: WalletErrorCode.InvalidAddress,
      message: expect.stringContaining('No contact matches'),
    });
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
  });
});

describe('createWalletTools', () => {
  it('offers approve only if the wallet implements it', () => {
    expect(Object.keys(setup({ approve: false }).all)).toEqual([ToolName.Transfer]);
    expect(Object.keys(setup().all).sort()).toEqual([ToolName.Approve, ToolName.Transfer]);
  });
});

it.each([ToolName.Transfer, ToolName.Approve])('converts whole ugnot base units for %s without changing other tokens', async name => {
  const { tools, wallet } = setup();
  const target = name === ToolName.Transfer ? { to: RECIPIENT } : { spender: RECIPIENT };
  await run(tools[name], { ...target, amount: '1000000', token: 'ugnot' });
  expect(wallet.calls[0].params).toEqual(expect.objectContaining({ amount: '1', token: 'GNOT' }));
  await run(tools[name], { ...target, amount: '1', token: 'other-token' });
  expect(wallet.calls[1].params).toEqual(expect.objectContaining({ amount: '1', token: 'other-token' }));
  const invalid = await run(tools[name], { ...target, amount: '1.5', token: 'ugnot' });
  expect(invalid).toEqual(expect.objectContaining({ status: WalletStatus.Error, code: WalletErrorCode.InvalidAmount }));
  expect(wallet.calls).toHaveLength(2);
});

describe('trusted recipient authorization', () => {
  it.each([
    ['Send 1 GNOT', ToolName.Transfer, { ...input, to: FRIEND.alias }],
    ['Send 1 GNOT', ToolName.Transfer, input],
    ['Approve 1 GNOT', ToolName.Approve, { spender: FRIEND.alias, amount: '1', token: 'gns' }],
    ['Approve 1 GNOT', ToolName.Approve, { spender: RECIPIENT, amount: '1', token: 'gns' }],
    ['Send 1 GNOT to Caroline', ToolName.Transfer, { ...input, to: FRIEND.alias }],
    [`Send 1 GNOT to ${RECIPIENT}xyz`, ToolName.Transfer, input],
    ['Send to xcarol에게', ToolName.Transfer, { ...input, to: FRIEND.alias }],
    ['Send to carol2에게', ToolName.Transfer, { ...input, to: FRIEND.alias }],
    [`${RECIPIENT}에게다른사람`, ToolName.Transfer, input],
    ['carol에게다른사람', ToolName.Transfer, { ...input, to: FRIEND.alias }],
  ])('rejects an unmentioned target in %p', async (userText, name, params) => {
    const wallet = fakeWallet();
    const onAction = jest.fn();
    const walletTools = createWalletTools({ chainId: CHAIN, sdk: wallet, account: ACCOUNT, contacts: [FRIEND], userText, onAction });
    const started = await new Harness().startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'target-guard', scope: 'prepare-wallet', walletTools,
    });
    expect(await started.dispatch({ name, input: params })).toEqual({ kind: 'denied', code: 'TARGET_CHANGED' });
    expect(wallet.calls).toEqual([]);
    expect(onAction).not.toHaveBeenCalled();
    started.close();
  });

  it.each([
    [`Send to ${RECIPIENT}`, ToolName.Transfer, { ...input, to: RECIPIENT }, RECIPIENT],
    ['Send to CAROL', ToolName.Transfer, { ...input, to: FRIEND.alias }, FRIEND.address],
    ['Send to Carol', ToolName.Transfer, { ...input, to: FRIEND.address }, FRIEND.address],
    [`Send to ${FRIEND.address}`, ToolName.Transfer, { ...input, to: FRIEND.alias }, FRIEND.address],
    ['Approve Carol', ToolName.Approve, { spender: FRIEND.address, amount: '1', token: 'gns' }, FRIEND.address],
    ['carol에게 보내줘', ToolName.Transfer, { ...input, to: FRIEND.alias }, FRIEND.address],
    ['carol이 사용할 수 있게 승인해', ToolName.Approve, { spender: FRIEND.alias, amount: '1', token: 'gns' }, FRIEND.address],
    [`${RECIPIENT}에게 보내줘`, ToolName.Transfer, input, RECIPIENT],
  ])('allows a target explicitly named in %p', async (userText, name, params, expectedAddress) => {
    const wallet = fakeWallet();
    const onAction = jest.fn();
    const walletTools = createWalletTools({ chainId: CHAIN, sdk: wallet, account: ACCOUNT, contacts: [FRIEND], userText, onAction });
    const started = await new Harness().startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'explicit-target', scope: 'prepare-wallet', walletTools,
    });
    expect(await started.dispatch({ name, input: params }))
      .toEqual({ kind: 'result', value: expect.objectContaining({ status: WalletStatus.Prepared }) });
    expect(wallet.calls).toHaveLength(1);
    expect(wallet.calls[0].params.to ?? wallet.calls[0].params.spender).toBe(expectedAddress);
    expect(onAction).toHaveBeenCalledTimes(1);
    started.close();
  });

  it('does not infer an address from an ambiguous contact name', async () => {
    const wallet = fakeWallet();
    const onAction = jest.fn();
    const walletTools = createWalletTools({
      chainId: CHAIN,
      sdk: wallet, account: ACCOUNT, userText: `Send to ${FRIEND.alias}`, onAction,
      contacts: [FRIEND, { alias: FRIEND.alias.toUpperCase(), address: RECIPIENT }],
    });
    const started = await new Harness().startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'ambiguous-contact', scope: 'prepare-wallet', walletTools,
    });
    expect(await started.dispatch({ name: ToolName.Transfer, input: { ...input, to: FRIEND.alias } }))
      .toEqual({ kind: 'denied', code: 'TARGET_CHANGED' });
    expect(await started.dispatch({ name: ToolName.Transfer, input: { ...input, to: FRIEND.address } }))
      .toEqual({ kind: 'denied', code: 'TARGET_CHANGED' });
    expect(wallet.calls).toEqual([]);
    expect(onAction).not.toHaveBeenCalled();
    started.close();
  });
});

describe('wallet dispatch policy', () => {
  it('offers allowance reads in read-only scope and blocks preparation before calling the wallet', async () => {
    const { all, wallet, prepared } = setup({ allowances: [{ spender: RECIPIENT, token: 'GNS', amount: '5' }] });
    const events: PolicyEvent[] = [];
    const harness = new Harness({ audit: event => { events.push(event); } });
    const started = await harness.startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'read', scope: 'read-only',
      purpose: 'mainnet-read', walletTools: all,
    });

    expect(started.tools.map(tool => tool.name)).toEqual([ToolName.GetApprovals]);
    expect(await started.dispatch({ name: ToolName.Transfer, input })).toEqual({ kind: 'denied', code: 'OUT_OF_SCOPE' });
    expect(await started.dispatch({ name: ToolName.Approve, input: { spender: RECIPIENT, amount: '1', token: 'gns' } }))
      .toEqual({ kind: 'denied', code: 'OUT_OF_SCOPE' });
    expect(await started.dispatch({ name: ToolName.GetApprovals, input: {} })).toEqual({
      kind: 'result', value: { status: WalletStatus.Ok, address: ACCOUNT, approvals: [{ spender: RECIPIENT, token: 'GNS', amount: '5' }] },
    });
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(events.map(event => [event.tool, event.decision, event.denial])).toEqual([
      [ToolName.Transfer, 'denied', 'OUT_OF_SCOPE'],
      [ToolName.Approve, 'denied', 'OUT_OF_SCOPE'],
      [ToolName.GetApprovals, 'result', undefined],
    ]);
    started.close();
  });

  it('blocks a concurrent preparation in read-only scope without touching the wallet', async () => {
    const wallet = fakeWallet();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    wallet.getAllowances = async () => {
      entered.resolve();
      await release.promise;
      return [];
    };
    const onAction = jest.fn();
    const walletTools = createWalletTools({ chainId: CHAIN, sdk: wallet, account: ACCOUNT, contacts: [], userText: RECIPIENT, onAction });
    const started = await new Harness().startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'read-concurrent', scope: 'read-only', walletTools,
    });
    const read = started.dispatch({ name: ToolName.GetApprovals, input: {} });
    await entered.promise;
    const preparation = started.dispatch({ name: ToolName.Transfer, input });
    release.resolve();
    expect((await read).kind).toBe('result');
    expect(await preparation).toEqual({ kind: 'denied', code: 'OUT_OF_SCOPE' });
    expect(wallet.calls).toEqual([]);
    expect(onAction).not.toHaveBeenCalled();
    started.close();
  });

  it('shares the call budget between allowance reads and preparation', async () => {
    const { all, wallet, prepared } = setup({ allowances: [] });
    const started = await new Harness().startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'budget', scope: 'prepare-wallet',
      purpose: 'mainnet-read', walletTools: all, budget: { maxToolCalls: 1 },
    });

    expect((await started.dispatch({ name: ToolName.GetApprovals, input: {} })).kind).toBe('result');
    expect(await started.dispatch({ name: ToolName.Transfer, input })).toEqual({ kind: 'denied', code: 'BUDGET_EXHAUSTED' });
    expect(await started.dispatch({ name: ToolName.Approve, input: { spender: RECIPIENT, amount: '1', token: 'gns' } }))
      .toEqual({ kind: 'denied', code: 'BUDGET_EXHAUSTED' });
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
    started.close();
  });

  it('denies invalid inputs and cancellation without starting preparation', async () => {
    const { all, wallet, prepared } = setup({ allowances: [] });
    const controller = new AbortController();
    const started = await new Harness().startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'cancel', scope: 'prepare-wallet',
      purpose: 'mainnet-read', walletTools: all, signal: controller.signal,
    });

    expect(await started.dispatch({ name: ToolName.Transfer, input: { ...input, amount: 5 } }))
      .toEqual({ kind: 'denied', code: 'INVALID_INPUT' });
    controller.abort();
    expect(await started.dispatch({ name: ToolName.Transfer, input })).toEqual({ kind: 'denied', code: 'CANCELLED' });
    expect(await started.dispatch({ name: ToolName.GetApprovals, input: {} })).toEqual({ kind: 'denied', code: 'CANCELLED' });
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
  });

  it.each([
    [ToolName.Transfer, input],
    [ToolName.Approve, { spender: RECIPIENT, amount: '10', token: 'gns' }],
  ])('drops %s before handoff when cancellation occurs during preparation', async (name, params) => {
    const wallet = fakeWallet();
    const prepared: PreparedTransaction[] = [];
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    if (name === ToolName.Transfer) {
      const transfer = wallet.transfer.bind(wallet);
      wallet.transfer = async args => {
        const transaction = await transfer(args);
        entered.resolve();
        await release.promise;
        return transaction;
      };
    } else {
      const approve = wallet.approve!.bind(wallet);
      wallet.approve = async args => {
        const transaction = await approve(args);
        entered.resolve();
        await release.promise;
        return transaction;
      };
    }
    const all = createWalletTools({
      chainId: CHAIN,
      sdk: wallet, account: ACCOUNT, contacts: [FRIEND], userText: RECIPIENT,
      onAction: transaction => { prepared.push(transactionOf(transaction)); },
    });
    const events: PolicyEvent[] = [];
    const controller = new AbortController();
    const started = await new Harness({ audit: event => { events.push(event); } }).startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'before-handoff', scope: 'prepare-wallet',
      purpose: 'mainnet-read', walletTools: all, signal: controller.signal,
    });

    const pending = started.dispatch({ name, input: params });
    await entered.promise;
    controller.abort();
    expect(await pending).toEqual({ kind: 'denied', code: 'CANCELLED' });
    release.resolve();
    expect(prepared).toHaveLength(0);
    expect(wallet.calls).toHaveLength(1);
    expect(events.map(event => [event.tool, event.decision, event.denial]))
      .toEqual([[name, 'denied', 'CANCELLED']]);
  });

  it('preserves and audits a result when cancellation occurs after handoff begins', async () => {
    const wallet = fakeWallet();
    const prepared: PreparedTransaction[] = [];
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const walletTools = createWalletTools({
      chainId: CHAIN,
      sdk: wallet, account: ACCOUNT, contacts: [], userText: RECIPIENT,
      onAction: async transaction => {
        prepared.push(transactionOf(transaction));
        entered.resolve();
        await release.promise;
      },
    });
    const events: PolicyEvent[] = [];
    const controller = new AbortController();
    const started = await new Harness({ audit: event => { events.push(event); } }).startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'after-handoff', scope: 'prepare-wallet',
      purpose: 'mainnet-read', walletTools, signal: controller.signal,
    });

    const pending = started.dispatch({ name: ToolName.Transfer, input });
    await entered.promise;
    controller.abort();
    release.resolve();
    expect(await pending).toEqual({
      kind: 'result', value: expect.objectContaining({ status: WalletStatus.Prepared, to: RECIPIENT }),
    });
    expect(prepared).toHaveLength(1);
    expect(wallet.calls).toHaveLength(1);
    expect(events.map(event => [event.tool, event.decision, event.denial]))
      .toEqual([[ToolName.Transfer, 'result', undefined]]);
    expect(await started.dispatch({ name: ToolName.Transfer, input })).toEqual({ kind: 'denied', code: 'CANCELLED' });
    expect(wallet.calls).toHaveLength(1);
  });
});

it('preserves a handoff already in progress when the run times out', async () => {
  jest.useFakeTimers();
  try {
    const wallet = fakeWallet();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const onAction = jest.fn(async () => {
      entered.resolve();
      await release.promise;
    });
    const walletTools = createWalletTools({ chainId: CHAIN, sdk: wallet, account: ACCOUNT, contacts: [], userText: RECIPIENT, onAction });
    const events: PolicyEvent[] = [];
    const started = await new Harness({ audit: event => { events.push(event); } }).startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'timeout-handoff', scope: 'prepare-wallet',
      walletTools, budget: { timeoutMs: 10 },
    });
    const pending = started.dispatch({ name: ToolName.Transfer, input });
    await entered.promise;
    jest.advanceTimersByTime(10);
    release.resolve();
    expect(await pending).toEqual({
      kind: 'result', value: expect.objectContaining({ status: WalletStatus.Prepared }),
    });
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(events.map(event => [event.tool, event.decision, event.denial]))
      .toEqual([[ToolName.Transfer, 'result', undefined]]);
  } finally {
    jest.useRealTimers();
  }
});

it('does not start preparation after the run deadline', async () => {
  jest.useFakeTimers();
  try {
    const { all, wallet, prepared } = setup();
    const started = await new Harness().startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'timeout', scope: 'prepare-wallet',
      purpose: 'mainnet-read', walletTools: all, budget: { timeoutMs: 10 },
    });
    jest.advanceTimersByTime(10);

    expect(await started.dispatch({ name: ToolName.Transfer, input })).toEqual({ kind: 'denied', code: 'CANCELLED' });
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
  } finally {
    jest.useRealTimers();
  }
});

it('does not hand a transaction to the app after the deadline, even before the timer callback runs', async () => {
  jest.useFakeTimers();
  try {
    const { all, wallet, prepared } = setup();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const transfer = wallet.transfer.bind(wallet);
    wallet.transfer = async params => {
      const transaction = await transfer(params);
      entered.resolve();
      await release.promise;
      return transaction;
    };
    const started = await new Harness().startRun({
      account: ACCOUNT, chainId: 'test-chain', operationId: 'deadline', scope: 'prepare-wallet',
      walletTools: all, budget: { timeoutMs: 10 },
    });
    const pending = started.dispatch({ name: ToolName.Transfer, input });
    await entered.promise;
    jest.setSystemTime(Date.now() + 10);
    release.resolve();
    expect(await pending).toEqual({ kind: 'denied', code: 'CANCELLED' });
    expect(prepared).toEqual([]);
    started.close();
  } finally {
    jest.useRealTimers();
  }
});

it('reports cancellation if wallet preparation fails after cancellation and before handoff', async () => {
  const { all, wallet, prepared } = setup();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  wallet.transfer = async () => {
    entered.resolve();
    await release.promise;
    throw new WalletError(WalletErrorCode.WalletFailed, 'cancelled by wallet');
  };
  const controller = new AbortController();
  const started = await new Harness().startRun({
    account: ACCOUNT, chainId: 'test-chain', operationId: 'failed-before-handoff', scope: 'prepare-wallet',
    walletTools: all, signal: controller.signal,
  });
  const pending = started.dispatch({ name: ToolName.Transfer, input });
  await entered.promise;
  controller.abort();
  release.resolve();
  expect(await pending).toEqual({ kind: 'denied', code: 'CANCELLED' });
  expect(prepared).toEqual([]);
});

it('retains an already handed-off transaction if auditing fails, and blocks queued preparations', async () => {
  const { all, wallet, prepared } = setup();
  const auditEntered = Promise.withResolvers<void>();
  const releaseAudit = Promise.withResolvers<void>();
  let auditCalls = 0;
  const audit = jest.fn(async () => {
    if (++auditCalls === 1) {
      auditEntered.resolve();
      await releaseAudit.promise;
      throw new Error('audit unavailable');
    }
  });
  const started = await new Harness({ audit }).startRun({
    account: ACCOUNT, chainId: 'test-chain', operationId: 'audit-failure', scope: 'prepare-wallet',
    walletTools: all,
  });
  const first = started.dispatch({ name: ToolName.Transfer, input });
  await auditEntered.promise;
  const second = started.dispatch({ name: ToolName.Transfer, input });
  await Promise.resolve();
  expect(wallet.calls).toHaveLength(1);
  releaseAudit.resolve();
  expect(await first).toEqual({
    kind: 'result', value: expect.objectContaining({ status: WalletStatus.Prepared }), auditFailed: true,
  });
  expect(await second).toEqual({ kind: 'denied', code: 'RUN_PAUSED' });
  expect(prepared).toHaveLength(1);
  expect(wallet.calls).toHaveLength(1);
  started.close();
});

it('does not call a failed app handoff a cancellation merely because it failed late', async () => {
  const wallet = fakeWallet();
  const received: PreparedTransaction[] = [];
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const walletTools = createWalletTools({
    chainId: CHAIN,
    sdk: wallet, account: ACCOUNT, contacts: [], userText: RECIPIENT,
    onAction: async transaction => {
      received.push(transactionOf(transaction));
      entered.resolve();
      await release.promise;
      throw new Error('app handoff failed');
    },
  });
  const controller = new AbortController();
  const events: PolicyEvent[] = [];
  const started = await new Harness({ audit: event => { events.push(event); } }).startRun({
    account: ACCOUNT, chainId: 'test-chain', operationId: 'handoff', scope: 'prepare-wallet',
    purpose: 'mainnet-read', walletTools, signal: controller.signal,
  });

  const pending = started.dispatch({ name: ToolName.Transfer, input });
  await entered.promise;
  controller.abort();
  release.resolve();
  expect(await pending).toEqual({ kind: 'denied', code: 'WALLET_UNAVAILABLE' });
  expect(received).toHaveLength(1);
  expect(wallet.calls).toHaveLength(1);
  expect(events.map(event => [event.tool, event.decision, event.denial]))
    .toEqual([[ToolName.Transfer, 'denied', 'WALLET_UNAVAILABLE']]);
});

describe('wallet operation cancellation', () => {
  it('never starts an operation after its run is cancelled', async () => {
    const controller = new AbortController();
    const reason = new Error('run closed');
    const sdk = { transfer: jest.fn(), approve: jest.fn(), getAllowances: jest.fn() } satisfies WalletSdk;
    const onAction = jest.fn();
    const tools = createWalletTools({
      chainId: CHAIN,
      sdk, account: ACCOUNT, contacts: [], userText: RECIPIENT, onAction,
    });
    controller.abort(reason);

    for (const [name, args] of [
      [ToolName.Transfer, input],
      [ToolName.Approve, { spender: RECIPIENT, amount: '1', token: 'GNS' }],
      [ToolName.GetApprovals, {}],
    ] as const) {
      await expect(tools[name]!.execute(args, controller.signal)).resolves.toEqual({ kind: 'denied', code: 'CANCELLED' });
    }

    expect(sdk.transfer).not.toHaveBeenCalled();
    expect(sdk.approve).not.toHaveBeenCalled();
    expect(sdk.getAllowances).not.toHaveBeenCalled();
    expect(onAction).not.toHaveBeenCalled();
  });

  it('discards an approval prepared after cancellation, even when the abort reason is a wallet refusal', async () => {
    const controller = new AbortController();
    const reason = new WalletError(WalletErrorCode.WalletFailed, 'wallet closed');
    const wallet = fakeWallet();
    const approve = wallet.approve!.bind(wallet);
    const onAction = jest.fn();
    wallet.approve = async (params, options) => {
      expect(options?.signal).toBe(controller.signal);
      const prepared = await approve(params, options);
      controller.abort(reason);
      return prepared;
    };
    const tools = createWalletTools({
      chainId: CHAIN,
      sdk: wallet, account: ACCOUNT, contacts: [], userText: RECIPIENT, onAction,
    });

    await expect(tools[ToolName.Approve]!.execute({ spender: RECIPIENT, amount: '1', token: 'GNS' }, controller.signal))
      .resolves.toEqual({ kind: 'denied', code: 'CANCELLED' });

    expect(onAction).not.toHaveBeenCalled();
  });

  it('does not return allowances that complete after cancellation', async () => {
    const controller = new AbortController();
    const reason = new Error('read cancelled');
    const wallet: WalletSdk = {
      ...fakeWallet(),
      getAllowances: async (_owner, options) => {
        expect(options?.signal).toBe(controller.signal);
        controller.abort(reason);
        return [{ spender: RECIPIENT, token: 'GNS', amount: '1' }];
      },
    };
    const tools = createWalletTools({
      chainId: CHAIN,
      sdk: wallet, account: ACCOUNT, contacts: [], userText: RECIPIENT, onAction: () => {},
    });

    await expect(tools[ToolName.GetApprovals]!.execute({}, controller.signal))
      .resolves.toEqual({ kind: 'denied', code: 'CANCELLED' });
  });

  it('lets an invoked host callback observe cancellation while preserving the accepted handoff', async () => {
    const controller = new AbortController();
    const reason = new Error('host stopped');
    const onAction = jest.fn(async (_action: AgentAction, { signal }: WalletOperationOptions) => {
      expect(signal).toBe(controller.signal);
      expect(signal.aborted).toBe(false);
      controller.abort(reason);
      await Promise.resolve();
      expect(signal.aborted).toBe(true);
    });
    const tools = createWalletTools({
      chainId: CHAIN,
      sdk: fakeWallet(), account: ACCOUNT, contacts: [], userText: RECIPIENT, onAction,
    });

    await expect(tools[ToolName.Transfer].execute(input, controller.signal))
      .resolves.toEqual({ kind: 'result', value: expect.objectContaining({ status: WalletStatus.Prepared, to: RECIPIENT }) });

    expect(onAction).toHaveBeenCalledTimes(1);
  });
});

describe('call_realm', () => {
  const PATH = 'gno.land/r/demo/poll';
  const call = { path: PATH, func: 'Vote', args: [{ name: 'id', type: 'uint64', value: '3' }] };
  function callTool(userText: string) {
    const wallet = fakeWallet({ callRealm: true });
    const prepared: PreparedTransaction[] = [];
    const tools = createWalletTools({ chainId: CHAIN, sdk: wallet, account: ACCOUNT, contacts: [], userText, onAction: transaction => { prepared.push(transactionOf(transaction)); } });
    return { wallet, prepared, tool: tools[ToolName.CallRealm] };
  }

  it("builds the call from the user's account", async () => {
    const { tool, wallet, prepared } = callTool(`Call Vote on ${PATH} with id 3`);
    expect(await run(tool, call)).toMatchObject({ status: WalletStatus.Prepared, from: ACCOUNT, pkgPath: PATH, func: 'Vote', args: call.args });
    expect(wallet.realmCalls).toEqual([{ from: ACCOUNT, ...{ pkgPath: PATH, func: 'Vote', args: call.args } }]);
    expect(prepared).toHaveLength(1);
  });

  it.each([
    'Call Vote on gno.land/r/demo/other with id 3',
    `Call Vote on ${PATH} with id 4`,
    `Call Ping on ${PATH} with id 3`,
  ])('denies a call the user did not write: %s', async userText => {
    const { tool, wallet } = callTool(userText);
    expect(await tool.execute(call, new AbortController().signal)).toEqual({ kind: 'denied', code: 'TARGET_CHANGED' });
    expect(wallet.realmCalls).toEqual([]);
  });

  describe('on a function the user confirmed', () => {
    const confirmed = (userText: string, target = { path: PATH, func: 'Vote' }) => {
      const wallet = fakeWallet({ callRealm: true });
      const tools = createWalletTools({ chainId: CHAIN, sdk: wallet, account: ACCOUNT, contacts: [], userText, confirmedRealm: target, onAction: () => {} });
      return { wallet, tool: tools[ToolName.CallRealm] };
    };

    it('needs no realm or function in the words, only the values', async () => {
      const { tool, wallet } = confirmed('vote on proposal 3');
      expect(await run(tool, call)).toMatchObject({ status: WalletStatus.Prepared, pkgPath: PATH, func: 'Vote' });
      expect(wallet.realmCalls).toHaveLength(1);
    });

    it.each([
      ['another realm', { ...call, path: 'gno.land/r/demo/other' }],
      ['another function', { ...call, func: 'Ping' }],
      ['a value the user did not write', { ...call, args: [{ name: 'id', type: 'uint64', value: '4' }] }],
    ])('still denies %s', async (_case, other) => {
      const { tool, wallet } = confirmed('vote on proposal 3');
      expect(await tool.execute(other, new AbortController().signal)).toEqual({ kind: 'denied', code: 'TARGET_CHANGED' });
      expect(wallet.realmCalls).toEqual([]);
    });

    describe('with a closed set of values', () => {
      const choices = { id: [{ value: '3', aliases: ['three'] }, { value: '4', aliases: ['four'] }] };
      const withChoices = (userText: string) => {
        const wallet = fakeWallet({ callRealm: true });
        const tools = createWalletTools({ chainId: CHAIN, sdk: wallet, account: ACCOUNT, contacts: [], userText, confirmedRealm: { path: PATH, func: 'Vote', choices }, onAction: () => {} });
        return { wallet, tool: tools[ToolName.CallRealm] };
      };

      it('accepts a value the user wrote in other words', async () => {
        const { tool, wallet } = withChoices('vote for option three');
        expect(await run(tool, call)).toMatchObject({ status: WalletStatus.Prepared });
        expect(wallet.realmCalls).toHaveLength(1);
      });

      it.each([
        ['another of the choices', 'vote for option four'],
        ['two of the choices', 'vote for three or four'],
        ['none of them', 'vote for option five'],
      ])('denies %s', async (_case, userText) => {
        const { tool, wallet } = withChoices(userText);
        expect(await tool.execute(call, new AbortController().signal)).toEqual({ kind: 'denied', code: 'TARGET_CHANGED' });
        expect(wallet.realmCalls).toEqual([]);
      });

      it('denies a value outside the set even when the user wrote it', async () => {
        const { tool, wallet } = withChoices('vote for option 9, three');
        expect(await tool.execute({ ...call, args: [{ name: 'id', type: 'uint64', value: '9' }] }, new AbortController().signal)).toEqual({ kind: 'denied', code: 'TARGET_CHANGED' });
        expect(wallet.realmCalls).toEqual([]);
      });
    });

    describe('with a value the catalog set', () => {
      const presets = { spender: RECIPIENT };
      const approveCall = { path: PATH, func: 'Vote', args: [{ name: 'spender', type: 'address', value: RECIPIENT }, { name: 'id', type: 'uint64', value: '3' }] };
      const withPreset = (userText: string) => {
        const wallet = fakeWallet({ callRealm: true });
        const tools = createWalletTools({ chainId: CHAIN, sdk: wallet, account: ACCOUNT, contacts: [], userText, confirmedRealm: { path: PATH, func: 'Vote', presets }, onAction: () => {} });
        return { wallet, tool: tools[ToolName.CallRealm] };
      };

      it('accepts exactly the preset without the user writing it', async () => {
        const { tool, wallet } = withPreset('vote 3');
        expect(await run(tool, approveCall)).toMatchObject({ status: WalletStatus.Prepared });
        expect(wallet.realmCalls).toHaveLength(1);
      });

      it('denies another value for it, even one the user wrote', async () => {
        const { tool, wallet } = withPreset(`vote 3 for ${FRIEND.address}`);
        const other = { ...approveCall, args: [{ name: 'spender', type: 'address', value: FRIEND.address }, approveCall.args[1]] };
        expect(await tool.execute(other, new AbortController().signal)).toEqual({ kind: 'denied', code: 'TARGET_CHANGED' });
        expect(wallet.realmCalls).toEqual([]);
      });
    });

    it('does not let words naming another function stand in for the confirmed one', async () => {
      const { tool, wallet } = confirmed(`Call Ping on gno.land/r/demo/other with id 3`);
      expect(await tool.execute({ ...call, path: 'gno.land/r/demo/other', func: 'Ping' }, new AbortController().signal))
        .toEqual({ kind: 'denied', code: 'TARGET_CHANGED' });
      expect(wallet.realmCalls).toEqual([]);
    });
  });

  it('refuses an argument that is not in canonical form for its type', async () => {
    const { tool, wallet } = callTool(`Call Vote on ${PATH} with id 03`);
    expect(await run(tool, { ...call, args: [{ name: 'id', type: 'uint64', value: '03' }] }))
      .toMatchObject({ status: WalletStatus.Error, code: WalletErrorCode.InvalidArgument });
    expect(wallet.realmCalls).toEqual([]);
  });
});

describe('simulation before the handoff', () => {
  const userText = `${RECIPIENT} ${FRIEND.alias} bob 3 gno.land/r/demo/poll Vote`;
  const calls = {
    [ToolName.Transfer]: { to: RECIPIENT, amount: '0.5', token: 'gnot' },
    [ToolName.Approve]: { spender: RECIPIENT, amount: '5', token: 'GNS' },
    [ToolName.CallRealm]: { path: 'gno.land/r/demo/poll', func: 'Vote', args: [{ name: 'id', type: 'uint64', value: '3' }] },
  } as const;
  function simulated(options: FakeWalletOptions, wrap?: (wallet: WalletSdk) => WalletSdk) {
    const wallet = fakeWallet({ callRealm: true, ...options });
    const handed: TransactionAction[] = [];
    const tools = createWalletTools({
      chainId: CHAIN,
      sdk: wrap ? wrap(wallet) : wallet, account: ACCOUNT, contacts: [FRIEND], userText,
      onAction: action => { handed.push(transactionOf(action)); },
    });
    return { tools, handed, wallet };
  }
  const ok = { ok: true, gasUsed: '396457', storageDeposit: '174800', totalCost: '178800', note: 'mock' } as const;

  it.each([ToolName.Transfer, ToolName.Approve, ToolName.CallRealm])('hands %s over with what the dry run showed', async name => {
    const { tools, handed, wallet } = simulated({ simulate: ok });
    const result = await run(tools[name]!, calls[name]);
    expect(result).toMatchObject({ status: WalletStatus.Prepared, simulation: ok });
    expect(handed).toHaveLength(1);
    expect(handed[0].simulation).toEqual(ok);
    expect(wallet.simulated.count).toBe(1);
  });

  it.each([ToolName.Transfer, ToolName.Approve, ToolName.CallRealm])('does not hand %s over when the dry run fails', async name => {
    const { tools, handed } = simulated({ simulate: { ok: false, reason: 'out of gas' } });
    expect(await run(tools[name]!, calls[name])).toMatchObject({
      status: WalletStatus.Error, code: WalletErrorCode.SimulationFailed, message: expect.stringContaining('out of gas'),
    });
    expect(handed).toEqual([]);
  });

  it.each([
    ['throws', new Error('rpc down')],
    ['answers a number where digits are due', { ok: true, gasUsed: 396457 } as never],
    ['answers digits that are not digits', { ok: true, gasUsed: '12abc' } as never],
    ['answers nothing it can use', { verdict: 'fine' } as never],
  ])('goes on without a verdict when the wallet %s', async (_case, simulate) => {
    const { tools, handed } = simulated({ simulate });
    expect(await run(tools[ToolName.Transfer]!, calls[ToolName.Transfer])).toMatchObject({ status: WalletStatus.Prepared, simulation: { ok: 'unavailable' } });
    expect(handed[0].simulation).toEqual({ ok: 'unavailable' });
  });

  it('keeps one line, bounded, of what the wallet says', async () => {
    const { tools } = simulated({ simulate: { ok: false, reason: `line one\nline two ${'x'.repeat(400)}` } });
    const result = await run(tools[ToolName.Transfer]!, calls[ToolName.Transfer]);
    expect(String(result.message)).not.toContain('\n');
    expect(String(result.message).length).toBeLessThan(300);
  });

  it('adds nothing when the wallet cannot simulate', async () => {
    const { tools, handed } = simulated({});
    const result = await run(tools[ToolName.Transfer]!, calls[ToolName.Transfer]);
    expect(result).not.toHaveProperty('simulation');
    expect(handed[0]).not.toHaveProperty('simulation');
  });

  it('hands nothing over when the run is cancelled during the dry run', async () => {
    const controller = new AbortController();
    const { tools, handed } = simulated({ simulate: ok }, wallet => ({ ...wallet, transfer: wallet.transfer.bind(wallet), simulate: () => { controller.abort(); return new Promise<never>(() => {}); } }));
    expect(await tools[ToolName.Transfer]!.execute(calls[ToolName.Transfer], controller.signal)).toEqual({ kind: 'denied', code: 'CANCELLED' });
    expect(handed).toEqual([]);
  });
});

describe('draft chain', () => {
  const userText = `${RECIPIENT} bob 3 gno.land/r/demo/poll Vote`;
  const calls = {
    [ToolName.Transfer]: { to: RECIPIENT, amount: '0.5', token: 'gnot' },
    [ToolName.Approve]: { spender: RECIPIENT, amount: '5', token: 'GNS' },
    [ToolName.CallRealm]: { path: 'gno.land/r/demo/poll', func: 'Vote', args: [{ name: 'id', type: 'uint64', value: '3' }] },
  } as const;
  const names = [ToolName.Transfer, ToolName.Approve, ToolName.CallRealm];
  function drafted(chainId: string, agentChain = CHAIN) {
    const wallet = fakeWallet({ callRealm: true, simulate: { ok: true }, chainId });
    const handed: TransactionAction[] = [];
    const tools = createWalletTools({ chainId: agentChain, sdk: wallet, account: ACCOUNT, contacts: [], userText,
      onAction: action => { handed.push(transactionOf(action)); } });
    return { tools, handed, wallet };
  }

  it.each(names)('hands %s over when the wallet built it for the active chain', async name => {
    const { tools, handed } = drafted('onyx-1', 'onyx-1');
    expect(await run(tools[name]!, calls[name])).toMatchObject({ status: WalletStatus.Prepared });
    expect(handed).toHaveLength(1);
  });

  it.each(names)('refuses %s from another chain before any dry run or handoff', async name => {
    const { tools, handed, wallet } = drafted('onyx-1');
    expect(await run(tools[name]!, calls[name])).toMatchObject({
      status: WalletStatus.Error, code: WalletErrorCode.WalletFailed, message: expect.stringContaining('does not match the active chain'),
    });
    expect(handed).toEqual([]);
    expect(wallet.simulated.count).toBe(0);
  });

  it.each(['GNOLAND-1', ' gnoland-1', ''])('compares the chain exactly: %j', async chainId => {
    const { tools, handed } = drafted(chainId);
    expect(await run(tools[ToolName.Transfer]!, calls[ToolName.Transfer])).toMatchObject({ status: WalletStatus.Error });
    expect(handed).toEqual([]);
  });
});
