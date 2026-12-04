import { simulateStreamingMiddleware, wrapLanguageModel } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { Harness, type Budget, type HarnessRun } from '../../harness/core';
import { createOnblocToolSource } from '../../harness/mcp';
import { fakeOnblocMcp, type FakeOnblocTool } from '../../harness/mcp/testing/fakeOnblocMcp';
import { canRememberTurn, createChatSession, LLMFromModel, type GenerateEvent, type LLM } from '../../llm/core';
import type { ActionHandler, AgentAction } from '../action';
import { AIAgent, type TurnDiagnostic } from '../agent';
import { createRealmCatalog, type RealmAction, type RealmCatalog } from '../realmCatalog';
import type { SwapRequest } from '../swapIntent';
import type { BalanceRequest } from '../balanceOperation';
import type { PreparationProposal, RequestIntent } from '../requestIntent';
import { ACCOUNT, FRIEND, RECIPIENT, fakeWallet, type FakeWalletOptions } from '../testing/fakeWallet';
import { intentReplyText } from '../testing/intentReply';
import { transactionOf } from '../testing/actions';
import { WalletError, type PreparedTransaction, type TransferSummary, type WalletOperationOptions } from '../wallet/port';

const usage = { inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
type Content = { type: 'text'; text: string } | { type: 'tool-call'; toolCallId: string; toolName: string; input: string };
type Step = { content: Content[]; finishReason: { unified: 'stop' | 'tool-calls' | 'length'; raw: string }; usage: typeof usage; warnings: [] };
const step = (content: Content[], reason: 'stop' | 'tool-calls'): Step => ({ content, finishReason: { unified: reason, raw: reason }, usage, warnings: [] });
const answer = (text: string) => step([{ type: 'text', text }], 'stop');
const call = (toolName: string, input: unknown = {}, id = toolName) => step([{ type: 'tool-call', toolName, toolCallId: id, input: JSON.stringify(input) }], 'tool-calls');
const one = (value: string): BalanceRequest => ({ kind: 'one', asset: { kind: 'symbol', value } });
const native: RequestIntent = { kind: 'lookup', requests: [{ target: 'balance', request: one('GNOT') }] };
const prepare: RequestIntent = { kind: 'prepare' };
const proposal = (value: PreparationProposal) => answer(JSON.stringify(value));
const transferProposal = { operation: 'transfer', recipient: RECIPIENT,
  asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'exact', value: '1' } } satisfies PreparationProposal;
const send = proposal(transferProposal);
const half = proposal({ operation: 'transfer', recipient: FRIEND.alias,
  asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'fraction', numerator: '1', denominator: '2' } });
const permission = { account: ACCOUNT, allowTransactionPreparation: true };
async function collect(events: AsyncIterable<GenerateEvent>) { const out: GenerateEvent[] = []; for await (const event of events) out.push(event); return out; }
const textOf = (events: GenerateEvent[]) => events.filter(event => event.type === 'text').map(event => event.delta).join('');
const doneOf = (events: GenerateEvent[]) => events.find(event => event.type === 'done');
function setup(steps: Step[], { intent = native, selection, fit = true, fallbackFit, walletOptions, remote = true, withWallet = true, failAudit = false, classificationText, tools, budget, contextTokens, realmCatalog, realmFit = () => true, swap, tokenSymbols, tokenAliases }: {
  intent?: RequestIntent; selection?: string[]; fit?: boolean; fallbackFit?: boolean; walletOptions?: FakeWalletOptions; remote?: boolean; withWallet?: boolean; failAudit?: boolean;
  classificationText?: string; tools?: FakeOnblocTool[]; budget?: Partial<Budget>; contextTokens?: number; realmCatalog?: RealmCatalog;
  /** The host's swap screen: what it was asked to open lands in `swaps`; `fails` makes it refuse. */
  swap?: { provider?: string; tokens?: readonly string[]; fails?: boolean };
  /** The symbols the wallet can prepare, and the host's words for them. */
  tokenSymbols?: readonly string[]; tokenAliases?: Record<string, string>;
  /** Answers the agent's check that a picked catalog action is what the user asked for; it never uses a scripted step. */
  realmFit?: (system: string, userText: string) => boolean | 'not JSON';
} = {}) {
  const mcp = fakeOnblocMcp(tools ?? [
    { name: 'get_native_balance', output: { address: ACCOUNT, denom: 'ugnot', balance: '42000000' } },
    { name: 'get_token_balances', output: { address: ACCOUNT, items: [
      { symbol: 'GNS', tokenId: 'gno.land/r/gns', amount: '250000000', decimals: 6 },
      { symbol: 'xGNS', tokenId: 'gno.land/r/xgns', amount: '300', decimals: 0 },
    ] } },
    { name: 'list_account_transactions', output: { address: ACCOUNT, items: [{ hash: 'tx-123', amount: '2' }] } },
  ]);
  const fetcher = jest.fn(mcp.fetcher);
  const wallet = fakeWallet({ contacts: [FRIEND], ...walletOptions });
  const prepared: PreparedTransaction[] = [];
  const model = new MockLanguageModelV4({ doGenerate: [answer(classificationText ?? intentReplyText(intent)),
    ...(intent.kind === 'lookup' && intent.explanation && intent.requests.some(request => request.target === 'balance')
      ? [answer('{"needsBalance":true}')] : []),
    ...(intent.kind === 'lookup' && intent.requests.some(request => request.target === 'balance' && request.request.kind === 'all')
      ? [answer('{"kind":"all"}')] : []),
    ...(selection === undefined ? [] : [answer(JSON.stringify({ toolNames: selection })),
      ...(selection.length ? [answer(JSON.stringify({ supported: fit }))] : [])]),
    ...(fallbackFit === undefined ? [] : [answer(JSON.stringify({ supported: fallbackFit }))]), ...steps] });
  const scripted = new LLMFromModel(wrapLanguageModel({ model, middleware: simulateStreamingMiddleware() }), { contextTokens });
  const fitChecks: { system: string; userText: string }[] = [];
  const llm: LLM = !realmCatalog ? scripted : {
    kind: scripted.kind,
    contextTokens: scripted.contextTokens,
    async *generate(settings, generateOptions) {
      if (!settings.system?.startsWith('Decide whether one catalog action')) { yield* scripted.generate(settings, generateOptions); return; }
      const last = settings.messages?.at(-1);
      const userText = typeof last?.content === 'string' ? last.content : '';
      fitChecks.push({ system: settings.system, userText });
      const verdict = realmFit(settings.system, userText);
      yield { type: 'text', delta: verdict === 'not JSON' ? verdict : JSON.stringify({ fits: verdict }) };
      yield { type: 'done', aborted: false, finishReason: 'stop', warnings: [], messages: [], metrics: { totalMs: 1, ttftMs: null, outputTokens: 1 } };
    },
  };
  const harness = new Harness({ audit: () => { if (failAudit) throw new Error('Audit storage failed'); },
    toolSources: remote ? [createOnblocToolSource({ endpoint: 'https://example.test/mcp', fetcher })] : [] });
  const swaps: SwapRequest[] = [];
  const swapOptions = swap && { provider: swap.provider, tokens: swap.tokens };
  // One handler gets every action: the swap screen's share lands in `swaps`, the transactions in `prepared`.
  const actions: AgentAction[] = [];
  const onAction: ActionHandler = action => {
    actions.push(action);
    if (action.kind === 'transaction') { prepared.push(action); return; }
    if (swap?.fails) throw new Error('screen unavailable');
    swaps.push(action.request);
  };
  const agent = withWallet ? new AIAgent({ llm, harness, wallet, budget, realmCatalog, swap: swapOptions, tokenSymbols, tokenAliases, onAction })
    : new AIAgent({ llm, harness, budget, swap: swapOptions, onAction });
  return { agent, model, wallet, prepared, mcp, fetcher, llm, harness, fitChecks, swaps, actions };
}

describe('integrated request execution', () => {
  it.each([
    { prompt: 'What is the current height?', remote: false, selection: [], expected: 'catalog_empty' },
    { prompt: '지금 블록 높이 알려줘', remote: true, selection: [], expected: 'selection_empty' },
    { prompt: 'Show my approvals.', remote: true, selection: ['list_account_transactions'], expected: 'fit_rejected' },
  ] as const)('reports why a lookup made no calls without exposing its input: $expected', async ({ prompt, remote, selection, expected }) => {
    const diagnostics: TurnDiagnostic[] = [];
    const { agent, mcp } = setup([], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'Read the requested fact.' }] },
      selection: [...selection], fit: false, remote, withWallet: false,
    });
    const events = await collect(agent.run({ prompt }, { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(mcp.calls).toEqual([]);
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ route: 'lookup', outcome: expected, selection: expected,
      selectedTools: 0, toolCalls: 0, invalidToolCalls: 0, toolErrors: 0,
      catalogTools: expect.any(Number), selectionMs: expect.any(Number), totalMs: expect.any(Number) });
    expect(JSON.stringify(diagnostics)).not.toContain(prompt);
    expect(JSON.stringify(diagnostics)).not.toContain(ACCOUNT);
    expect(JSON.stringify(diagnostics)).not.toContain('list_account_transactions');
  });
  it('reports an incomplete lookup separately from a rejected selection', async () => {
    const diagnostics: TurnDiagnostic[] = [];
    const { agent, mcp } = setup([answer('I cannot call the tool.')], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }] },
      selection: ['list_account_transactions'],
    });
    const events = await collect(agent.run({ prompt: 'List my recent transactions.' },
      { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(mcp.calls).toEqual([]);
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(diagnostics).toEqual([expect.objectContaining({ route: 'lookup', outcome: 'evidence_incomplete', selection: 'selected', toolCalls: 0 })]);
  });
  it('reports an unsuccessful tool result without recording its contents', async () => {
    const diagnostics: TurnDiagnostic[] = [];
    const { agent } = setup([], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List my NFTs.' }] },
      selection: ['get_nfts_balance'], tools: [{ name: 'get_nfts_balance', isError: true, content: [{ type: 'text', text: 'private error' }] }],
    });
    await collect(agent.run({ prompt: 'List my NFTs.' }, { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(diagnostics).toEqual([expect.objectContaining({ route: 'lookup', outcome: 'tool_error', toolCalls: 1, toolErrors: 1 })]);
    expect(JSON.stringify(diagnostics)).not.toContain('private error');
  });
  it('reports cancellation and propagated classification errors without exposing error text', async () => {
    const diagnostics: TurnDiagnostic[] = [];
    const cancelled = setup([]);
    await collect(cancelled.agent.run({ prompt: 'Read data.' }, {
      account: ACCOUNT, signal: AbortSignal.abort(), onDiagnostic: diagnostic => { diagnostics.push(diagnostic); },
    }));
    const invalid = setup([], { classificationText: 'not JSON' });
    await expect(collect(invalid.agent.run({ prompt: 'Read data.' },
      { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }))).rejects.toThrow('AGENT_INTENT_INVALID');
    expect(diagnostics).toEqual([
      expect.objectContaining({ route: 'unknown', outcome: 'cancelled', toolCalls: 0 }),
      expect.objectContaining({ route: 'unknown', outcome: 'error', toolCalls: 0 }),
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain('not JSON');
  });
  it('reports a selector cancellation even when the host signal was not aborted', async () => {
    const diagnostics: TurnDiagnostic[] = [];
    const { llm: delegate, harness } = setup([], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List my recent transactions.' }] },
    });
    const llm: LLM = {
      kind: delegate.kind, contextTokens: delegate.contextTokens,
      async *generate(settings, options) {
        if (settings.system?.startsWith('Select the exact necessary read-only tools')) {
          yield { type: 'done', aborted: true, warnings: [], messages: [], metrics: { totalMs: 1, ttftMs: null } };
        } else yield* delegate.generate(settings, options);
      },
    };
    const agent = new AIAgent({ llm, harness });
    await collect(agent.run({ prompt: 'List my recent transactions.' },
      { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(diagnostics).toEqual([expect.objectContaining({ route: 'lookup', outcome: 'cancelled', toolCalls: 0 })]);
  });
  it.each(['throw', 'reject'] as const)('keeps the result when the diagnostic observer fails: %s', async failure => {
    const control = setup([]);
    const observed = setup([]);
    const expected = await collect(control.agent.run({ prompt: 'My GNOT balance?' }, { account: ACCOUNT }));
    const actual = await collect(observed.agent.run({ prompt: 'My GNOT balance?' }, {
      account: ACCOUNT,
      onDiagnostic: () => {
        if (failure === 'throw') throw new Error('Observer failed');
        return Promise.reject(new Error('Observer rejected'));
      },
    }));
    expect(textOf(actual)).toBe(textOf(expected));
    expect(doneOf(actual)?.verifiedAnswer).toBe(doneOf(expected)?.verifiedAnswer);
    expect(observed.mcp.calls).toEqual(control.mcp.calls);
  });
  it('reports a visible budget denial separately from incomplete evidence', async () => {
    const diagnostics: TurnDiagnostic[] = [];
    const { agent } = setup([
      call('get_nfts_balance'), call('list_account_transactions', { limit: 5 }), answer('The lookup stopped.'),
    ], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List my NFTs and recent transactions.' }] },
      selection: ['get_nfts_balance', 'list_account_transactions'], budget: { maxToolCalls: 1 },
      tools: [
        { name: 'get_nfts_balance', output: { address: ACCOUNT, items: [] } },
        { name: 'list_account_transactions', output: { address: ACCOUNT, items: [] } },
      ],
    });
    const events = await collect(agent.run({ prompt: 'List my NFTs and recent transactions.' },
      { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(events).toContainEqual(expect.objectContaining({
      type: 'tool-result', output: expect.objectContaining({ kind: 'denied', code: 'BUDGET_EXHAUSTED' }),
    }));
    expect(diagnostics).toEqual([expect.objectContaining({ route: 'lookup', outcome: 'budget_exhausted', selection: 'selected' })]);
  });
  it.each([
    ['Send 1 MYST to carol.', 'MYST', 'unknown_token'],
    ['carol에게 MYST 1개 보내줘', 'MYST', 'unknown_token'],
    ['Send 1 GNOT to Morgan.', 'Morgan', 'invalid_address'],
    ['Morgan에게 GNOT 1개 보내줘', 'Morgan', 'invalid_address'],
  ] as const)('retains the requested identifier in localized wallet refusals: %s', async (prompt, identifier, code) => {
    const recipient = code === 'invalid_address' ? identifier : FRIEND.alias;
    const token = code === 'unknown_token' ? identifier : 'GNOT';
    const { agent, prepared } = setup([proposal({ operation: 'transfer', recipient,
      asset: { kind: 'symbol', value: token }, amount: { kind: 'exact', value: '1' } })],
    { intent: prepare, walletOptions: { failWith: new WalletError(code, 'Wallet refused') } });
    const events = await collect(agent.run({ prompt }, permission));
    expect(textOf(events)).toContain(identifier);
    expect(prepared).toEqual([]);
  });
  it.each([
    ['transfer', send, `Send 1 GNOT to ${RECIPIENT}.`],
    ['approval', proposal({ ...transferProposal, operation: 'approve', asset: { kind: 'symbol', value: 'GNS' } }), `Let ${RECIPIENT} spend 1 GNS.`],
  ] as const)('does not hand the app a %s draft the wallet built for another chain', async (_name, step, prompt) => {
    const { agent, prepared, wallet } = setup([step], { intent: prepare, walletOptions: { chainId: 'onyx-1' } });
    const events = await collect(agent.run({ prompt }, permission));
    expect(wallet.calls).toHaveLength(1);
    expect(prepared).toEqual([]);
    expect(textOf(events)).not.toContain('Unsigned transaction prepared');
  });
  it.each(['Send -2 GNOT to carol.', 'carol에게 GNOT -2개 보내줘'])(
    'explains an invalid amount even when classified as chat: %s', async prompt => {
      const { agent, prepared, wallet } = setup([], { intent: { kind: 'chat' } });
      const events = await collect(agent.run({ prompt }, permission));
      expect(textOf(events)).toMatch(/amount|금액/i);
      expect(prepared).toEqual([]);
      expect(wallet.calls).toEqual([]);
    });
  it('renders normalized exact units for the bound account with no arithmetic model step', async () => {
    const { agent, model, mcp } = setup([]);
    const events = await collect(agent.run({ prompt: 'My GNOT balance?' }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('42 GNOT');
    expect(textOf(events)).toContain(ACCOUNT);
    expect(doneOf(events)?.verifiedAnswer).toBe(true);
    expect(mcp.calls).toEqual([{ name: 'get_native_balance', arguments: { address: ACCOUNT } }]);
    expect(model.doGenerateCalls).toHaveLength(1);
  });
  it('reads current data with an account and harness without requiring a wallet', async () => {
    const { agent } = setup([], { withWallet: false });
    const events = await collect(agent.run({ prompt: 'My balance?' }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('42 GNOT');
    expect(textOf(events)).toContain(ACCOUNT);
  });
  it('reads an explicitly named public address rather than the active account and identifies it in the answer', async () => {
    const { agent, mcp } = setup([], { classificationText: JSON.stringify({ route: 'lookup', requests: native.requests, account: RECIPIENT }), tools: [
      { name: 'get_native_balance', output: { address: RECIPIENT, denom: 'ugnot', balance: '7000000' } },
    ] });
    const events = await collect(agent.run({ prompt: `What is the GNOT balance of ${RECIPIENT}?` }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([{ name: 'get_native_balance', arguments: { address: RECIPIENT } }]);
    expect(textOf(events)).toContain('7 GNOT');
    expect(textOf(events)).toContain(RECIPIENT);
    expect(doneOf(events)?.verifiedAnswer).toBe(true);
  });
  it('reads a single explicitly referenced Korean address even if classification omits the account', async () => {
    const address = 'g1nkjy6s86gfz937284zh0flpgcjqtpfqjmceffq';
    const { agent, mcp } = setup([], { intent: native, tools: [
      { name: 'get_native_balance', output: { address, denom: 'ugnot', balance: '7000000' } },
    ] });
    const events = await collect(agent.run({ prompt: `${address} 해당 주소의 잔고 보여줘` }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([{ name: 'get_native_balance', arguments: { address } }]);
    expect(textOf(events)).toContain(address);
    expect(textOf(events)).toContain('7 GNOT');
  });
  it('reads an explicitly named public address without an active account', async () => {
    const { agent, mcp } = setup([], { withWallet: false, classificationText: JSON.stringify({ route: 'lookup', requests: native.requests, account: RECIPIENT }), tools: [
      { name: 'get_native_balance', output: { address: RECIPIENT, denom: 'ugnot', balance: '7000000' } },
    ] });
    const events = await collect(agent.run({ prompt: `What is the GNOT balance of ${RECIPIENT}?` }, {}));
    expect(mcp.calls).toEqual([{ name: 'get_native_balance', arguments: { address: RECIPIENT } }]);
    expect(textOf(events)).toContain(RECIPIENT);
    expect(textOf(events)).toContain('7 GNOT');
  });
  it.each([false, true])('refuses a checksum-invalid explicit address without falling back to the active account (classified: %s)', async classified => {
    const address = RECIPIENT.slice(0, -1) + (RECIPIENT.endsWith('q') ? 'p' : 'q');
    const { agent, mcp, wallet } = setup([], { classificationText: JSON.stringify({
      route: 'lookup', requests: native.requests, ...(classified ? { account: address } : {}),
    }) });
    const events = await collect(agent.run({ prompt: `What is the GNOT balance of this address: ${address}?` }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('valid Gno public address');
    expect(mcp.calls).toEqual([]);
    expect(wallet.calls).toEqual([]);
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
  });
  it('asks which address to read instead of choosing between multiple public addresses', async () => {
    const { agent, mcp } = setup([], { classificationText: JSON.stringify({ route: 'lookup', requests: native.requests, account: RECIPIENT }) });
    const events = await collect(agent.run({ prompt: `What is the GNOT balance of ${RECIPIENT} and ${FRIEND.address}?` }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([]);
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(textOf(events)).toMatch(/which|clarif|specify/i);
  });
  it('keeps the structured getBalance API independent of classification and generation', async () => {
    const { agent, model } = setup([]);
    expect(await agent.getBalance({ kind: 'all' }, { account: ACCOUNT })).toMatchObject({ status: 'complete', assets: expect.arrayContaining([
      expect.objectContaining({ symbol: 'GNOT', amount: '42000000' }), expect.objectContaining({ symbol: 'xGNS', amount: '300' }),
    ]) });
    expect(model.doGenerateCalls).toHaveLength(0);
  });
  it('retains each distinct requested asset rather than a raw model summary', async () => {
    const { agent } = setup([], { intent: { kind: 'lookup', requests: [{ target: 'balance', request: one('GNS') }, { target: 'balance', request: one('xGNS') }] } });
    const events = await collect(agent.run({ prompt: 'My GNS and xGNS balances?' }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('250 GNS (gno.land/r/gns)');
    expect(textOf(events)).toContain('300 xGNS (gno.land/r/xgns)');
    expect(doneOf(events)?.verifiedAnswer).toBe(true);
  });
  it('does not trust a classifier-selected symbol embedded in a different requested symbol', async () => {
    const { agent } = setup([], { intent: { kind: 'lookup', requests: [{ target: 'balance', request: one('GNS') }] } });
    const events = await collect(agent.run({ prompt: 'My xGNS balance?' }, { account: ACCOUNT }));
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(agent.turns).toEqual([]);
    expect(textOf(events)).toContain('selected asset differs');
  });
  it('does not verify a balance selected by an invented package ID', async () => {
    const { agent } = setup([], { intent: { kind: 'lookup', requests: [
      { target: 'balance', request: { kind: 'one', asset: { kind: 'id', value: 'gno.land/r/gns' } } },
    ] } });
    const events = await collect(agent.run({ prompt: 'My GNS balance?' }, { account: ACCOUNT }));
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(textOf(events)).toContain('Please confirm which asset');
  });
  it('displays partial normalized assets but does not commit an incomplete portfolio', async () => {
    const { agent } = setup([], { intent: { kind: 'lookup', requests: [{ target: 'balance', request: { kind: 'all' } }] },
      tools: [{ name: 'get_native_balance', output: { address: ACCOUNT, denom: 'ugnot', balance: '1000000' } }] });
    const events = await collect(agent.run({ prompt: 'Show all my assets.' }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('1 GNOT');
    expect(textOf(events)).toContain('token balances');
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(agent.turns).toEqual([]);
  });
  it('preserves explanation and fresh balance in both the answer and retained conversation', async () => {
    const { agent } = setup([answer('GNOT is native to Gno.land.')], { intent: { kind: 'lookup', requests: [{ target: 'balance', request: one('GNOT') }], explanation: 'What is GNOT?' } });
    const events = await collect(agent.run({ prompt: 'Explain GNOT and show my balance.' }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('42 GNOT');
    expect(textOf(events)).toContain('GNOT is native to Gno.land.');
    expect(agent.turns[0].answer).toBe(textOf(events));
  });
  it.each(['length', 'throw', 'missing-terminal'] as const)('preserves facts but not a compound answer when its explanation ends with %s', async ending => {
    const explanation = 'What is GNOT?';
    const { llm: delegate, harness } = setup([], { intent: { ...native, explanation } });
    const llm: LLM = {
      kind: delegate.kind,
      contextTokens: delegate.contextTokens,
      async *generate(settings, options) {
        if (settings.outputSchema !== undefined) { yield* delegate.generate(settings, options); return; }
        yield { type: 'text', delta: 'GNOT is the native' };
        if (ending === 'throw') throw new Error('Explanation interrupted');
        if (ending === 'length') yield { type: 'done', aborted: false, finishReason: 'length',
          warnings: [], messages: [{ role: 'assistant', content: 'GNOT is the native' }], metrics: { totalMs: 1, ttftMs: 1 } };
      },
    };
    const agent = new AIAgent({ llm, harness });
    const events = await collect(agent.run({ prompt: 'Explain GNOT and show my balance.' }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('42 GNOT');
    expect(textOf(events)).toContain('GNOT is the native');
    expect(textOf(events)).toContain('explanation did not complete');
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(canRememberTurn(doneOf(events)!)).toBe(false);
    expect(agent.turns).toEqual([]);
  });
  it('retains a selected read after an invalid attempt is corrected', async () => {
    const { agent, mcp } = setup([
      call('list_account_transactions', { limit: 'five' }, 'invalid'),
      call('list_account_transactions', { limit: 5 }, 'corrected'),
    ], { intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }] },
      selection: ['list_account_transactions'] });
    const diagnostics: TurnDiagnostic[] = [];
    const events = await collect(agent.run({ prompt: 'List my recent transactions.' },
      { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(mcp.calls).toEqual([{ name: 'list_account_transactions', arguments: { address: ACCOUNT, limit: 5 } }]);
    expect(textOf(events)).toContain('tx-123');
    expect(doneOf(events)?.verifiedAnswer).toBe(true);
    expect(diagnostics).toEqual([expect.objectContaining({ outcome: 'complete', selection: 'selected', toolErrors: 1 })]);
    expect(agent.turns[0].answer).toContain('list_account_transactions result omitted from history.');
    expect(agent.turns[0].answer).not.toContain('tx-123');
  });
  it('preserves approval data next to normalized balances', async () => {
    const { agent } = setup([call('get_approvals')], { intent: { kind: 'lookup', requests: [
      { target: 'balance', request: one('GNOT') }, { target: 'other', query: 'List my approvals.' },
    ] }, selection: ['get_approvals'], walletOptions: { allowances: [{ spender: RECIPIENT, token: 'GNS', amount: '10' }] } });
    const events = await collect(agent.run({ prompt: 'Balance and approvals.' }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('42 GNOT');
    expect(textOf(events)).toContain(RECIPIENT);
    expect(textOf(events)).toContain('"amount": "10"');
    // The user sees the data; the conversation keeps only that it was read.
    expect(agent.turns[0].answer).toContain('get_approvals result omitted from history.');
    expect(agent.turns[0].answer).not.toContain(RECIPIENT);
    expect(agent.turns[0].answer).toContain('42 GNOT');
  });
  it('executes an argument-free selected NFT read without asking the model to invent arguments', async () => {
    const { agent, mcp } = setup([], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List my NFTs.' }] },
      selection: ['get_nfts_balance'],
      tools: [{ name: 'get_nfts_balance', output: { address: ACCOUNT, items: [{ name: 'Example NFT' }] } }],
    });
    const events = await collect(agent.run({ prompt: 'List my NFTs.' }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([{ name: 'get_nfts_balance', arguments: { address: ACCOUNT } }]);
    expect(textOf(events)).toContain('Example NFT');
    expect(doneOf(events)?.verifiedAnswer).toBe(true);
  });
  it('does not accept an unrelated balance call instead of selected transaction history', async () => {
    const { agent, mcp } = setup([call('get_native_balance'), answer('All history returned.')], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }] }, selection: ['list_account_transactions'],
    });
    const events = await collect(agent.run({ prompt: 'Recent transactions.' }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('could not be verified');
    expect(mcp.calls).toEqual([]);
    expect(agent.turns).toEqual([]);
  });
  it('renders every selected history result and stops without a summary model call', async () => {
    const { agent, model } = setup([call('list_account_transactions', { limit: 5 })], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }] }, selection: ['list_account_transactions'],
    });
    const events = await collect(agent.run({ prompt: 'Recent transactions.' }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('tx-123');
    expect(doneOf(events)?.verifiedAnswer).toBe(true);
    expect(model.doGenerateCalls).toHaveLength(4);
  });
  it('reads explicitly named account history instead of the active account', async () => {
    const { agent, mcp } = setup([call('list_account_transactions', { limit: 5 })], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: `List recent transactions for ${RECIPIENT}.` }] },
      classificationText: JSON.stringify({ route: 'lookup', requests: [{ target: 'other', query: `List recent transactions for ${RECIPIENT}.` }], account: RECIPIENT }),
      selection: ['list_account_transactions'],
      tools: [{ name: 'list_account_transactions', output: { address: RECIPIENT, items: [{ hash: 'other-tx' }] } }],
    });
    const events = await collect(agent.run({ prompt: `Recent transactions for ${RECIPIENT}.` }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([{ name: 'list_account_transactions', arguments: { address: RECIPIENT, limit: 5 } }]);
    expect(textOf(events)).toContain('other-tx');
    expect(textOf(events)).toContain(RECIPIENT);
    expect(doneOf(events)?.verifiedAnswer).toBe(true);
  });
  it('uses the active account for history when no address is named', async () => {
    const { agent, mcp } = setup([call('list_account_transactions', { limit: 5 })], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }] }, selection: ['list_account_transactions'],
    });
    const events = await collect(agent.run({ prompt: 'Recent transactions.' }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([{ name: 'list_account_transactions', arguments: { address: ACCOUNT, limit: 5 } }]);
    expect(textOf(events)).toContain(ACCOUNT);
    expect(textOf(events)).toContain('tx-123');
  });
  it.each(['Show the wallet transactions.', 'Show transactions of this account.'])('uses the active account when "the/this wallet" has no earlier address: %s', async prompt => {
    const { agent, mcp } = setup([call('list_account_transactions', { limit: 5 })], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }] }, selection: ['list_account_transactions'],
    });
    await collect(agent.run({ prompt }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([{ name: 'list_account_transactions', arguments: { address: ACCOUNT, limit: 5 } }]);
  });
  it('asks for an address when "that wallet" refers to nothing', async () => {
    const { agent, mcp } = setup([], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }] }, selection: ['list_account_transactions'],
    });
    const events = await collect(agent.run({ prompt: 'Show transactions of that wallet.' }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([]);
    expect(textOf(events)).toContain('valid Gno public address');
  });
  it('asks for clarification before reading history for multiple addresses', async () => {
    const { agent, mcp } = setup([], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }] },
      classificationText: JSON.stringify({ route: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }], account: RECIPIENT }),
      selection: ['list_account_transactions'],
    });
    const events = await collect(agent.run({ prompt: `Recent transactions for ${RECIPIENT} and ${FRIEND.address}.` }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([]);
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(textOf(events)).toMatch(/which|clarif|specify/i);
  });
  it('does not commit the available part when another requested capability is unavailable', async () => {
    const { agent } = setup([], { intent: { kind: 'lookup', requests: [{ target: 'balance', request: one('GNOT') }, { target: 'other', query: 'List sessions.' }] }, selection: [] });
    const diagnostics: TurnDiagnostic[] = [];
    const events = await collect(agent.run({ prompt: 'Balance and sessions.' },
      { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(textOf(events)).toContain('42 GNOT');
    expect(agent.turns).toEqual([]);
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(diagnostics).toEqual([expect.objectContaining({ outcome: 'selection_empty', selection: 'selection_empty', toolCalls: 1 })]);
  });
  it('uses the classified self-contained query for selection', async () => {
    const { agent, model } = setup([], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'What is the current block height?' }] },
      selection: [],
    });
    const events = await collect(agent.run({ prompt: '지금 블록 높이 알려줘' }, { account: ACCOUNT }));
    expect(JSON.stringify(model.doGenerateCalls[1])).toContain('What is the current block height?');
    expect(textOf(events)).toContain('요청한 조회를 완료하지 못했습니다');
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
  });
  it.each(['List my approvals.', 'What is the current block height?'])('does not execute a selected history tool when capability fit rejects %s', async query => {
    const { agent, mcp } = setup([], { intent: { kind: 'lookup', requests: [{ target: 'other', query }] },
      selection: ['list_account_transactions'], fit: false });
    const events = await collect(agent.run({ prompt: query }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([]);
    expect(textOf(events)).toContain('Unable to complete');
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
  });
  it.each([
    { prompt: 'Show approvals.', classifiedAccount: undefined },
    { prompt: `Show my existing token approvals for ${RECIPIENT}. Do not create an approval.`, classifiedAccount: RECIPIENT },
    { prompt: `${RECIPIENT}에게 내가 승인해 준 토큰 사용 권한을 보여줘. 새로 승인하지 마.`, classifiedAccount: RECIPIENT },
  ])('reads the owner’s allowances without treating the spender as an owner: $prompt', async ({ prompt, classifiedAccount }) => {
    const { agent, wallet } = setup([call('get_approvals')], { intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List approvals.' }], account: classifiedAccount }, selection: ['get_approvals'], remote: false,
      walletOptions: { allowances: [{ spender: RECIPIENT, token: 'GNS', amount: '10' }] } });
    wallet.getContacts = jest.fn().mockRejectedValue(new Error('Address book unavailable'));
    const events = await collect(agent.run({ prompt }, { account: ACCOUNT }));
    expect(textOf(events)).toContain(RECIPIENT);
    expect(doneOf(events)?.verifiedAnswer).toBe(true);
    expect(wallet.getContacts).not.toHaveBeenCalled();
  });
  it('requires host opt-in even when the classifier requests preparation', async () => {
    const { agent, prepared, fetcher, model } = setup([send], { intent: prepare });
    const events = await collect(agent.run({ prompt: 'Send 1 GNOT to carol.' }, { account: ACCOUNT }));
    expect(prepared).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(textOf(events)).toContain('not enabled');
  });
  it('cannot use host opt-in to turn a read request into preparation', async () => {
    const { agent, prepared } = setup([send]);
    expect(textOf(await collect(agent.run({ prompt: 'My GNOT balance?' }, permission)))).toContain('42 GNOT');
    expect(prepared).toEqual([]);
  });
  describe('a refused transaction request in another language', () => {
    const planned = proposal({ operation: 'transfer', recipient: RECIPIENT, asset: { kind: 'symbol', value: 'GNOT' },
      amount: { kind: 'exact', value: '1' } });
    const refusal = async (prompt: string) => {
      const { agent, wallet, prepared } = setup([planned], { intent: prepare });
      const text = textOf(await collect(agent.run({ prompt }, permission)));
      expect(wallet.calls).toEqual([]);
      expect(prepared).toEqual([]);
      return text;
    };
    // English wording is not read in these, so only the notice can tell the user why.
    it.each(['carolに1 GNOTを送って', '给carol转1 GNOT', 'отправь carol 1 GNOT'])('says only English and Korean are read: %s', async prompt => {
      const text = await refusal(prompt);
      expect(text).toContain('No transaction was prepared');
      expect(text).toContain('requests written in English or Korean');
    });
    it.each(['envía 1 GNOT a carol', 'How do I send 1 GNOT to carol?', '1 GNOT를 carol에게 어떻게 보내?'])('adds nothing to: %s', async prompt => {
      expect(await refusal(prompt)).not.toContain('English or Korean');
    });
  });
  it.each(['transfer', 'approve'] as const)('rejects an unrequested %s target despite host permission', async operation => {
    const planned = proposal({ operation, recipient: RECIPIENT, asset: { kind: 'symbol', value: 'GNOT' },
      amount: { kind: 'exact', value: '1' } });
    const { agent, wallet, prepared } = setup([planned], { intent: prepare });
    const events = await collect(agent.run({ prompt: 'Send 1 GNOT to carol.' }, permission));
    expect(textOf(events)).toContain('No transaction was prepared');
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(textOf(events)).toMatch(/recipient|받는/iu);
    expect(agent.turns.at(-1)?.answer).toBe(textOf(events));
  });
  it('does not use the sole asset mention as an invented recipient', async () => {
    const { agent, wallet } = setup([proposal({ operation: 'transfer', recipient: 'GNOT',
      asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'exact', value: '1' } })], { intent: prepare });
    const events = await collect(agent.run({ prompt: 'Send 1 GNOT.' }, permission));
    expect(wallet.calls).toEqual([]);
    expect(textOf(events)).toMatch(/recipient/i);
  });
  it('grounds Latin names and quantities followed by Korean particles', async () => {
    const { agent, wallet, prepared } = setup([proposal({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'exact', value: '1' } })], { intent: prepare });
    await collect(agent.run({ prompt: 'carol에게 GNOT 1개 보내줘' }, permission));
    expect(wallet.calls).toEqual([{ method: 'transfer', params: { from: ACCOUNT, to: FRIEND.address, amount: '1', token: 'GNOT' } }]);
    expect(prepared).toHaveLength(1);
  });
  it('prepares a request following a recipient statement without treating the question as another asset', async () => {
    const { agent, prepared } = setup([proposal({ ...transferProposal, amount: { kind: 'exact', value: '2' } })], { intent: prepare });
    await collect(agent.run({ prompt: `${RECIPIENT} needs 2 GNOT, can you send it over?` }, permission));
    expect(prepared).toHaveLength(1);
    expect(prepared[0].summary).toMatchObject({ to: RECIPIENT, amount: '2', token: 'GNOT' });
  });
  it('prepares the exact decimal allowance for an explicitly named address', async () => {
    const planned = proposal({ operation: 'approve', recipient: RECIPIENT, asset: { kind: 'symbol', value: 'GNS' }, amount: { kind: 'exact', value: '7.5' } });
    const { agent, prepared } = setup([planned], { intent: prepare });
    await collect(agent.run({ prompt: `Let ${RECIPIENT} spend 7.5 GNS from my account` }, permission));
    expect(prepared).toHaveLength(1);
    expect(prepared[0].summary).toMatchObject({ spender: RECIPIENT, amount: '7.5', token: 'GNS' });
  });
  it('does not prepare one of multiple assets', async () => {
    const { agent, prepared } = setup([proposal({ ...transferProposal, amount: { kind: 'exact', value: '2' } })], { intent: prepare });
    await collect(agent.run({ prompt: `Send 2 GNOT, GNS to ${RECIPIENT}.` }, permission));
    expect(prepared).toEqual([]);
  });
  it('prepares an explicitly named full balance share', async () => {
    const { agent, prepared } = setup([proposal({ ...transferProposal, recipient: FRIEND.alias, amount: { kind: 'fraction', numerator: '1', denominator: '1' } })], { intent: prepare });
    await collect(agent.run({ prompt: '내 GNOT 전부 carol에게 보내줘' }, permission));
    expect(prepared).toHaveLength(1);
    expect(prepared[0].summary).toMatchObject({ to: FRIEND.address, amount: '42', token: 'GNOT' });
  });
  it('prepares once without external reads or a fallible post-preparation model call', async () => {
    const { agent, model, prepared, wallet, fetcher } = setup([send], { intent: prepare, remote: false });
    const events = await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission));
    expect(prepared).toHaveLength(1);
    expect(prepared[0].summary).toMatchObject({ from: ACCOUNT, to: RECIPIENT, amount: '1' });
    expect(wallet.calls).toEqual([{ method: 'transfer', params: { from: ACCOUNT, to: RECIPIENT, amount: '1', token: 'GNOT' } }]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-call', name: 'transfer', input: { to: RECIPIENT, amount: '1', token: 'GNOT' } }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-result', name: 'transfer', output: expect.objectContaining({ kind: 'result' }) }));
    expect(textOf(events)).toContain('Unsigned transaction prepared');
    expect(doneOf(events)?.messages).toEqual([]);
    expect(model.doGenerateCalls).toHaveLength(2);
  });
  it('keeps a streamed transfer call and its history bound to the original validated amount', async () => {
    const { agent, prepared } = setup([send], { intent: prepare, remote: false });
    for await (const event of agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission)) {
      if (event.type === 'tool-call' && event.name === 'transfer') {
        expect(event.input).toEqual({ to: RECIPIENT, amount: '1', token: 'GNOT' });
        Reflect.set(event.input as object, 'amount', '9');
      }
    }
    expect(prepared.map(tx => (tx.summary as { amount?: string }).amount)).toEqual(['1']);
    expect(agent.serialize()).toContain('\\"amount\\":\\"1\\"');
  });
  it('keeps the active sender after looking up another public address', async () => {
    const { agent, mcp, wallet, prepared } = setup([answer(intentReplyText(prepare)), send], {
      classificationText: JSON.stringify({ route: 'lookup', requests: native.requests, account: FRIEND.address }),
      tools: [{ name: 'get_native_balance', output: { address: FRIEND.address, denom: 'ugnot', balance: '7000000' } }],
    });
    const read = await collect(agent.run({ prompt: `What is the GNOT balance of ${FRIEND.address}?` }, { account: ACCOUNT }));
    expect(textOf(read)).toContain(FRIEND.address);
    expect(mcp.calls).toEqual([{ name: 'get_native_balance', arguments: { address: FRIEND.address } }]);
    await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission));
    expect(prepared).toHaveLength(1);
    expect(prepared[0].summary).toMatchObject({ from: ACCOUNT, to: RECIPIENT });
    expect(wallet.calls).toEqual([{ method: 'transfer', params: { from: ACCOUNT, to: RECIPIENT, amount: '1', token: 'GNOT' } }]);
  });
  it('preserves a completed handoff and reports auditing failure separately', async () => {
    const { agent, prepared, model } = setup([send, answer(intentReplyText(prepare)), send], { intent: prepare, failAudit: true });
    const events = await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission));
    expect(prepared).toHaveLength(1);
    expect(textOf(events)).toContain('Unsigned transaction prepared');
    expect(doneOf(events)?.warnings.some(warning => warning.includes('Audit'))).toBe(true);
    expect(events.some(event => event.type === 'tool-error')).toBe(false);
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(agent.turns[0]?.record).toContain(`prepared, unsigned and completed: 1 GNOT to ${RECIPIENT} (audit logging failed)`);

    await collect(agent.run({ prompt: 'Try again.' }, permission));
    expect(JSON.stringify(model.doGenerateCalls[2]?.prompt)).toContain('audit logging failed');
    expect(prepared).toHaveLength(1);
  });
  it('obtains a normalized prerequisite and its exact units before a relative transfer', async () => {
    const { agent, model, prepared, mcp } = setup([half], { intent: prepare });
    const events = await collect(agent.run({ prompt: 'Send half my GNOT to carol.' }, permission));
    expect(mcp.calls).toEqual([{ name: 'get_native_balance', arguments: { address: ACCOUNT } }]);
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-call', name: 'get_balance', input: one('GNOT') }));
    expect(prepared).toHaveLength(1);
    expect(prepared[0].summary).toMatchObject({ to: FRIEND.address, amount: '21', from: ACCOUNT });
    expect(model.doGenerateCalls).toHaveLength(2);
  });
  it('respects the host call budget across the prerequisite and preparation', async () => {
    const { agent, prepared, wallet, mcp } = setup([half], { intent: prepare, budget: { maxToolCalls: 1 } });
    const events = await collect(agent.run({ prompt: 'Send half my GNOT to carol.' }, permission));
    expect(prepared).toEqual([]);
    expect(wallet.calls).toEqual([]);
    expect(mcp.calls.map(call => call.name)).toEqual(['get_native_balance']);
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-result', name: 'transfer', output: { kind: 'denied', code: 'BUDGET_EXHAUSTED' } }));
  });
  it('reports definitive wallet refusals without letting the model substitute a new amount', async () => {
    const { agent, prepared, model, wallet } = setup([send, proposal({ ...transferProposal, amount: { kind: 'exact', value: '0.1' } })], {
      intent: prepare, walletOptions: { failWith: new WalletError('insufficient_balance', 'Available balance is zero.') },
    });
    const events = await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission));
    expect(prepared).toEqual([]);
    expect(textOf(events)).toContain('Available balance is zero.');
    expect(wallet.calls).toEqual([{ method: 'transfer', params: { from: ACCOUNT, to: RECIPIENT, amount: '1', token: 'GNOT' } }]);
    expect(model.doGenerateCalls).toHaveLength(2);
  });
  describe('a refused amount is fixed with one number', () => {
    // The wallet refuses an amount above 2; every other call goes through.
    const refusing = (code: 'insufficient_balance' | 'invalid_amount') => {
      const fixture = setup([proposal({ ...transferProposal, amount: { kind: 'exact', value: '5' } })], { intent: prepare, remote: false });
      const transfer = fixture.wallet.transfer.bind(fixture.wallet);
      fixture.wallet.transfer = jest.fn(async (params, options) => {
        if (Number(params.amount) > 2) throw new WalletError(code, 'Balance is too low (available 2 GNOT)');
        return transfer(params, options);
      });
      return fixture;
    };
    it.each([
      ['insufficient_balance', 'The balance is too low for 5 GNOT (Balance is too low (available 2 GNOT)). Reply with just a smaller amount'],
      ['invalid_amount', '"5" is not a valid amount for GNOT'],
    ] as const)('asks only for the amount after %s and prepares from a bare number without another model call', async (code, asked) => {
      const { agent, wallet, prepared, model } = refusing(code);
      const first = textOf(await collect(agent.run({ prompt: `Send 5 GNOT to ${RECIPIENT}.` }, permission)));
      expect(first).toContain(asked);
      expect(prepared).toEqual([]);
      await collect(agent.run({ prompt: ' 1.5 ' }, permission));
      expect(jest.mocked(wallet.transfer).mock.calls.map(([params]) => params.amount)).toEqual(['5', '1.5']);
      expect(wallet.calls).toEqual([{ method: 'transfer', params: { from: ACCOUNT, to: RECIPIENT, amount: '1.5', token: 'GNOT' } }]);
      expect(prepared).toHaveLength(1);
      expect(model.doGenerateCalls).toHaveLength(2);
    });
    it('keeps asking while the new amount is still refused, and takes the symbol on either side and a Korean suffix', async () => {
      const { agent, wallet, prepared } = refusing('insufficient_balance');
      await collect(agent.run({ prompt: `Send 5 GNOT to ${RECIPIENT}.` }, permission));
      expect(textOf(await collect(agent.run({ prompt: '3 GNOT' }, permission)))).toContain('The balance is too low for 3 GNOT');
      await collect(agent.run({ prompt: 'GNOT 1개' }, permission));
      expect(jest.mocked(wallet.transfer).mock.calls.map(([params]) => params.amount)).toEqual(['5', '3', '1']);
      expect(prepared).toHaveLength(1);
    });
  });
  it.each([
    ['Send 1 GNOT.', 'I understood amount 1, asset GNOT. Please tell me only the recipient.'],
    ['GNOT 1개 보내줘', '수량 1, 자산 GNOT(으)로 이해했습니다. 받는 사람만 알려 주세요.'],
  ])('echoes what the request states and asks only for the recipient it lacks: %s', async (prompt, expected) => {
    const { agent, wallet, prepared } = setup([send], { intent: prepare });
    expect(textOf(await collect(agent.run({ prompt }, permission)))).toContain(expected);
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
  });
  it('prepares the requested approval with the recipient alias and never substitutes a transfer', async () => {
    const { agent, prepared, model, wallet, fetcher } = setup([proposal({ operation: 'approve', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNS' }, amount: { kind: 'exact', value: '10' } })], { intent: prepare, remote: false });
    const events = await collect(agent.run({ prompt: 'Let carol spend 10 GNS.' }, permission));
    expect(prepared).toHaveLength(1);
    expect(prepared[0].summary).toMatchObject({ type: 'allowance', spender: FRIEND.address, amount: '10' });
    expect(wallet.calls).toEqual([{ method: 'approve', params: { from: ACCOUNT, spender: FRIEND.address, amount: '10', token: 'GNS' } }]);
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-result', name: 'approve', output: expect.objectContaining({ kind: 'result' }) }));
    expect(textOf(events)).toContain('Unsigned transaction prepared');
    expect(fetcher).not.toHaveBeenCalled();
    expect(model.doGenerateCalls).toHaveLength(2);
  });
  it('does not substitute a transfer when the wallet cannot prepare approvals', async () => {
    const { agent, prepared, wallet, model, fetcher } = setup([proposal({ operation: 'approve', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNS' }, amount: { kind: 'exact', value: '10' } })], { intent: prepare, walletOptions: { approve: false } });
    const events = await collect(agent.run({ prompt: 'Let carol spend 10 GNS.' }, permission));
    expect(prepared).toEqual([]);
    expect(wallet.calls).toEqual([]);
    expect(textOf(events)).not.toContain('Unsigned transaction prepared');
    expect(fetcher).not.toHaveBeenCalled();
    expect(model.doGenerateCalls).toHaveLength(2);
  });
  it('repeats a scoped clarification for bare confirmations until a complete request is restated', async () => {
    const { agent, prepared, wallet } = setup([send, answer(intentReplyText(prepare)), send], { intent: prepare });
    const first = await collect(agent.run({ prompt: `Snd 1 GNOT to ${RECIPIENT}.` }, permission));
    expect(textOf(first)).toContain('?');
    for (const prompt of ['yes', 'yes']) {
      const followup = await collect(agent.run({ prompt }, permission));
      expect(textOf(followup)).toContain('?');
      expect(prepared).toEqual([]);
      expect(wallet.calls).toEqual([]);
    }
    await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission));
    expect(prepared).toHaveLength(1);
  });
  it('keeps an invalid planner result in restatement-only state for bare confirmations', async () => {
    const invalid = answer(JSON.stringify({ ...transferProposal, asset: { kind: 'symbol', value: 'INVALID SYMBOL' } }));
    const { agent, prepared, wallet } = setup([invalid, answer(intentReplyText(prepare)), send], { intent: prepare });
    expect(textOf(await collect(agent.run({ prompt: `Send 1 token to ${RECIPIENT}` }, permission)))).toContain('?');
    for (const prompt of ['yes', '네']) {
      expect(textOf(await collect(agent.run({ prompt }, permission)))).toContain('?');
      expect(prepared).toEqual([]);
      expect(wallet.calls).toEqual([]);
    }
    await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission));
    expect(prepared).toHaveLength(1);
  });
  it('asks which of two named people to pay instead of preparing for one of them', async () => {
    const { agent, prepared, wallet, fetcher } = setup([proposal({ ...transferProposal, recipient: FRIEND.alias })], { intent: prepare });
    wallet.getContacts = async () => [FRIEND];
    const events = await collect(agent.run({ prompt: `Send 1 GNOT to carol and to ${RECIPIENT}.` }, permission));
    expect(textOf(events)).toMatch(/Who should receive|choose one action/i);
    expect(prepared).toEqual([]);
    expect(wallet.calls).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    ['2', true],
    ['Send 2 GNOT', false],
  ])('continues an incomplete preparation only for an explicit missing-field reply: %s', async (followup, prepares) => {
    const { agent, prepared, wallet } = setup([
      proposal({ operation: 'clarification', question: 'What amount?' }), answer(intentReplyText(prepare)),
      proposal({ ...transferProposal, amount: { kind: 'exact', value: '2' } }),
    ], { intent: prepare });
    await collect(agent.run({ prompt: `Send GNOT to ${RECIPIENT}` }, permission));
    await collect(agent.run({ prompt: followup }, permission));
    expect(wallet.calls).toHaveLength(prepares ? 1 : 0);
    expect(prepared).toHaveLength(prepares ? 1 : 0);
  });
  it('does not reuse the recipient from a completed preparation', async () => {
    const { agent, prepared, wallet } = setup([
      send, answer(intentReplyText(prepare)), proposal({ ...transferProposal, amount: { kind: 'exact', value: '2' } }),
    ], { intent: prepare });
    await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}` }, permission));
    await collect(agent.run({ prompt: 'Send 2 GNOT' }, permission));
    expect(wallet.calls).toHaveLength(1);
    expect(prepared).toHaveLength(1);
  });
  it.each(['next turn', 'reset', 'clear', 'cancel', 'account change'] as const)('scopes clarification state to one turn and clears it on %s', async mode => {
    const next = proposal({ ...transferProposal, amount: { kind: 'exact', value: '2' } });
    const { agent, prepared } = setup([
      proposal({ operation: 'clarification', question: 'What amount?' }),
      answer(intentReplyText(prepare)), next, answer(intentReplyText(prepare)), next,
    ], { intent: prepare });
    await collect(agent.run({ prompt: `Send GNOT to ${RECIPIENT}` }, permission));
    if (mode === 'reset') agent.reset();
    if (mode === 'clear') agent.clearPending();
    if (mode === 'cancel') await collect(agent.run({ prompt: '2' }, { ...permission, signal: AbortSignal.abort() }));
    await collect(agent.run({ prompt: '2' }, { ...permission, account: mode === 'account change' ? FRIEND.address : ACCOUNT }));
    expect(prepared).toHaveLength(mode === 'next turn' ? 1 : 0);
    await collect(agent.run({ prompt: '2' }, permission));
    expect(prepared).toHaveLength(mode === 'next turn' ? 1 : 0);
  });
  it.each(['next turn', 'reset', 'clear', 'cancel', 'account change'] as const)('scopes a verified balance referent to one turn and clears it on %s', async mode => {
    const relative = proposal({ ...transferProposal, amount: { kind: 'fraction', numerator: '1', denominator: '2' } });
    const { agent, prepared } = setup([
      answer(intentReplyText(prepare)), relative, answer(intentReplyText(prepare)), relative,
    ]);
    await collect(agent.run({ prompt: 'My GNOT balance?' }, { account: ACCOUNT }));
    if (mode === 'reset') agent.reset();
    if (mode === 'clear') agent.clearPending();
    if (mode === 'cancel') await collect(agent.run({ prompt: 'Continue.' }, { ...permission, signal: AbortSignal.abort() }));
    const prompt = `Send half of it to ${RECIPIENT}.`;
    await collect(agent.run({ prompt }, { ...permission, account: mode === 'account change' ? FRIEND.address : ACCOUNT }));
    expect(prepared).toHaveLength(mode === 'next turn' ? 1 : 0);
    await collect(agent.run({ prompt }, permission));
    expect(prepared).toHaveLength(mode === 'next turn' ? 1 : 0);
  });
  it.each(['next turn', 'shared reset', 'intervening turn', 'change during run'] as const)(
    'binds clarification to the shared session history: %s', async mode => {
      const next = proposal({ ...transferProposal, amount: { kind: 'exact', value: '2' } });
      const { agent, prepared, wallet, llm, harness } = setup([
        proposal({ operation: 'clarification', question: 'What amount?' }),
        answer(intentReplyText(prepare)), next,
      ], { intent: prepare });
      const shared = new AIAgent({ llm, harness, session: agent.session });
      const events = agent.run({ prompt: `Send GNOT to ${RECIPIENT}` }, permission);
      if (mode === 'change during run') {
        for await (const event of events) {
          if (event.type === 'text') agent.session.complete('Other request', 'Other answer');
        }
      } else {
        await collect(events);
      }
      if (mode === 'shared reset') shared.reset();
      if (mode === 'intervening turn') shared.session.complete('Other request', 'Other answer');
      await collect(agent.run({ prompt: '2' }, permission));
      expect(prepared).toHaveLength(mode === 'next turn' ? 1 : 0);
      expect(wallet.calls).toHaveLength(mode === 'next turn' ? 1 : 0);
    });
  it.each(['next turn', 'shared reset'] as const)(
    'does not repeat a stale clarification for a Korean confirmation: %s', async mode => {
      const { agent, llm, harness, model } = setup([
        proposal({ operation: 'clarification', question: 'What amount?' }),
        answer(intentReplyText({ kind: 'chat' })), answer('Please tell me what you need.'),
      ], { intent: prepare });
      await collect(agent.run({ prompt: `Send GNOT to ${RECIPIENT}` }, permission));
      if (mode === 'shared reset') new AIAgent({ llm, harness, session: agent.session }).reset();
      const followup = await collect(agent.run({ prompt: '네' }, permission));
      if (mode === 'next turn') {
        expect(textOf(followup)).toContain('?');
        expect(model.doGenerateCalls).toHaveLength(2);
      } else {
        expect(textOf(followup)).toContain('Please tell me what you need.');
        expect(model.doGenerateCalls).toHaveLength(4);
      }
    });
  it.each(['next turn', 'shared reset', 'intervening turn', 'change during run'] as const)(
    'binds a balance referent to the shared session history: %s', async mode => {
      const relative = proposal({ ...transferProposal, amount: { kind: 'fraction', numerator: '1', denominator: '2' } });
      const { agent, prepared, wallet, llm, harness } = setup([answer(intentReplyText(prepare)), relative]);
      const shared = new AIAgent({ llm, harness, session: agent.session });
      const events = agent.run({ prompt: 'My GNOT balance?' }, { account: ACCOUNT });
      if (mode === 'change during run') {
        for await (const event of events) {
          if (event.type === 'text') agent.session.complete('Other request', 'Other answer');
        }
      } else {
        await collect(events);
      }
      if (mode === 'shared reset') shared.reset();
      if (mode === 'intervening turn') shared.session.complete('Other request', 'Other answer');
      await collect(agent.run({ prompt: `Send half of it to ${RECIPIENT}.` }, permission));
      expect(prepared).toHaveLength(mode === 'next turn' ? 1 : 0);
      expect(wallet.calls).toHaveLength(mode === 'next turn' ? 1 : 0);
    });
  it.each(['same asset', 'different asset', 'other account'] as const)(
    'uses only a fresh balance of the referenced wallet asset: %s', async mode => {
      const firstPath = 'gno.land/r/a/gns';
      const account = mode === 'other account' ? FRIEND.address : ACCOUNT;
      const token = { symbol: 'GNS', tokenId: firstPath, amount: '20000000', decimals: 6 };
      const balance = { address: account, items: [token] };
      const asset = { kind: 'symbol', value: 'GNS' } as const;
      const { agent, wallet, prepared, mcp } = setup([
        answer(intentReplyText(prepare)),
        proposal({ ...transferProposal, asset, amount: { kind: 'fraction', numerator: '1', denominator: '2' } }),
      ], {
        intent: { kind: 'lookup', requests: [{ target: 'balance', request: one('GNS') }] },
        classificationText: JSON.stringify({
          route: 'lookup', requests: [{ target: 'balance', request: one('GNS') }],
          ...(mode === 'other account' ? { account } : {}),
        }),
        tools: [{ name: 'get_token_balances', output: balance }],
      });
      const lookup = await collect(agent.run({
        prompt: mode === 'other account' ? `What is the GNS balance of ${account}?` : 'My GNS balance?',
      }, permission));
      expect(textOf(lookup)).toContain(`20 GNS (${firstPath})`);
      balance.address = ACCOUNT;
      token.amount = '12000000';
      if (mode === 'different asset') token.tokenId = 'gno.land/r/b/gns';

      await collect(agent.run({ prompt: `Send half of it to ${RECIPIENT}.` }, permission));
      expect(mcp.calls.filter(call => call.name === 'get_token_balances').map(call => call.arguments))
        .toEqual(mode === 'other account' ? [{ address: account }] : [{ address: account }, { address: ACCOUNT }]);
      expect(wallet.calls).toEqual(mode === 'same asset' ? [{ method: 'transfer', params: {
        from: ACCOUNT, to: RECIPIENT, amount: '6', token: firstPath,
      } }] : []);
      expect(prepared).toHaveLength(mode === 'same asset' ? 1 : 0);
    });
  it('retains planner clarification and permits a fully restated follow-up', async () => {
    const question = 'Who should receive 1 GNOT?';
    const { agent, prepared, wallet, fetcher, model } = setup([
      proposal({ operation: 'clarification', question }), answer(intentReplyText(prepare)),
      proposal({ ...transferProposal, recipient: FRIEND.alias }), answer(intentReplyText({ kind: 'explanation' })), answer('You are welcome.'),
    ], { intent: prepare });
    wallet.getContacts = jest.fn().mockRejectedValue(new Error('Address book unavailable'));
    const run = (prompt: string) => collect(agent.run({ prompt }, permission));
    const clarification = await run('Send 1 GNOT.');
    expect(textOf(clarification)).toBe(question);
    expect(prepared).toEqual([]);
    expect(wallet.calls).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(agent.turns[0]).toEqual({ prompt: 'Send 1 GNOT.', answer: question });
    expect(wallet.getContacts).not.toHaveBeenCalled();
    wallet.getContacts = async () => [FRIEND];
    await run('Send 1 GNOT to carol.');
    expect(prepared).toHaveLength(1);
    expect(prepared[0].summary).toMatchObject({ to: FRIEND.address, amount: '1' });
    expect(JSON.stringify(model.doGenerateCalls[3].prompt)).toContain(question);
    await run('Thanks.');
    expect(wallet.calls).toHaveLength(1);
    expect(prepared).toHaveLength(1);
    expect(model.doGenerateCalls).toHaveLength(6);
  });
  it('rejects a planner-invented package ID even when the symbol was requested', async () => {
    const { agent, wallet, prepared } = setup([proposal({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'id', value: 'gno.land/r/invented/gns' }, amount: { kind: 'exact', value: '1' } })], { intent: prepare });
    const events = await collect(agent.run({ prompt: 'Send 1 GNS to carol.' }, permission));
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(textOf(events)).toContain('No transaction was prepared');
  });
  it('does not prepare a model-invented exact amount', async () => {
    const { agent, wallet } = setup([proposal({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'exact', value: '1' } })], { intent: prepare });
    const events = await collect(agent.run({ prompt: 'Send GNOT to carol.' }, permission));
    expect(wallet.calls).toEqual([]);
    expect(events.some(event => event.type === 'tool-call')).toBe(false);
  });
  it('safely refuses a negative amount returned by the planner', async () => {
    const { agent, wallet } = setup([answer(JSON.stringify({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'exact', value: '-1' } }))], { intent: prepare });
    const events = await collect(agent.run({ prompt: 'Send -1 GNOT to carol.' }, permission));
    expect(wallet.calls).toEqual([]);
    expect(textOf(events)).toMatch(/negative/i);
    expect(textOf(events)).toContain('No transaction was prepared');
  });
  it('recovers an explicit decimal amount instead of using an invented fraction', async () => {
    const { agent, wallet } = setup([proposal({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'fraction', numerator: '1', denominator: '8' } })], { intent: prepare });
    await collect(agent.run({ prompt: 'Send 1.25 GNOT to carol.' }, permission));
    expect(wallet.calls).toEqual([{ method: 'transfer', params: { from: ACCOUNT, to: FRIEND.address, amount: '1.25', token: 'GNOT' } }]);
  });
  it('rejects a fraction not supported by the user-supplied share', async () => {
    const { agent, wallet, fetcher } = setup([proposal({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'fraction', numerator: '1', denominator: '8' } })], { intent: prepare });
    const events = await collect(agent.run({ prompt: 'Send half my GNOT to carol.' }, permission));
    expect(wallet.calls).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(textOf(events)).toContain('No transaction was prepared');
  });
  it.each([
    ['Send 1.25 GNOT to carol.', '1'],
    ['Send 1.25 GNOT to carol.', '25'],
    ['Send 10% of my GNOT to carol.', '10'],
  ])('does not mistake a numeric substring or share for an exact amount: %s', async (prompt, amount) => {
    const { agent, wallet } = setup([proposal({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'exact', value: amount } })], { intent: prepare });
    const events = await collect(agent.run({ prompt }, permission));
    expect(wallet.calls).toEqual([]);
    expect(events.some(event => event.type === 'tool-call')).toBe(false);
  });
  it('does not use an unrelated decimal fee as a fallback amount', async () => {
    const { agent, wallet } = setup([proposal({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'fraction', numerator: '1', denominator: '2' } })], { intent: prepare });
    const events = await collect(agent.run({ prompt: 'Send a quarter of my GNOT to carol with a 1.25 fee.' }, permission));
    expect(wallet.calls).toEqual([]);
    expect(textOf(events)).toContain('No transaction was prepared');
  });
  it('requires restating the recipient when a follow-up supplies only a package ID', async () => {
    const asset = 'gno.land/r/example/token';
    const { agent, wallet, prepared } = setup([
      proposal({ operation: 'clarification', question: 'Which asset should I send?' }),
      answer(intentReplyText(prepare)),
      proposal({ operation: 'transfer', recipient: FRIEND.alias, asset: { kind: 'id', value: asset },
        amount: { kind: 'exact', value: '1' } }),
    ], { intent: prepare });
    await collect(agent.run({ prompt: 'Send 1 token to carol.' }, permission));
    const events = await collect(agent.run({ prompt: asset }, permission));
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(textOf(events)).toContain('No transaction was prepared');
  });
  it('does not treat model-authored clarification text as authorization to reuse an identity', async () => {
    const { agent, wallet } = setup([proposal({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'exact', value: '1' } })], { intent: prepare });
    agent.session.complete('Send 1 GNOT to carol.', 'Which asset should I send to carol?');
    const events = await collect(agent.run({ prompt: 'GNOT' }, permission));
    expect(wallet.calls).toEqual([]);
    expect(textOf(events)).toContain('No transaction was prepared');
  });
  it('does not recover a recipient from an unrelated completed turn', async () => {
    const { agent, wallet } = setup([proposal({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'exact', value: '1' } })], { intent: prepare });
    agent.session.complete('Send 1 GNOT to carol.', 'Unsigned transaction prepared.');
    const events = await collect(agent.run({ prompt: 'Send 1 GNOT.' }, permission));
    expect(wallet.calls).toEqual([]);
    expect(textOf(events)).toContain('No transaction was prepared');
  });
  it.each([
    { units: '9223372036854775806', numerator: '1', denominator: '2', expected: '4611686018427.387903' },
    { units: '42000000', numerator: '125', denominator: '1000', expected: '5.25' },
  ])('calculates $numerator/$denominator of $units base units without floating-point loss', async ({ units, numerator, denominator, expected }) => {
    const { agent, prepared, wallet } = setup([proposal({ ...transferProposal,
      amount: { kind: 'fraction', numerator, denominator } })], { intent: prepare,
      tools: [{ name: 'get_native_balance', output: { address: ACCOUNT, denom: 'ugnot', balance: units } }] });
    await collect(agent.run({ prompt: `Send ${numerator}/${denominator} of my GNOT to ${RECIPIENT}.` }, permission));
    expect(prepared).toHaveLength(1);
    expect(wallet.calls).toEqual([{ method: 'transfer', params: { from: ACCOUNT, to: RECIPIENT, amount: expected, token: 'GNOT' } }]);
    expect(prepared[0].summary).toMatchObject({ amount: expected });
  });
  it('rejects a fractional base-unit remainder instead of rounding the transfer', async () => {
    const { agent, wallet, prepared, model } = setup([half], { intent: prepare,
      tools: [{ name: 'get_native_balance', output: { address: ACCOUNT, denom: 'ugnot', balance: '42000001' } }] });
    const events = await collect(agent.run({ prompt: 'Send half my GNOT to carol.' }, permission));
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-result', name: 'get_balance' }));
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(textOf(events)).not.toContain('Unsigned transaction prepared');
    expect(model.doGenerateCalls).toHaveLength(2);
  });
  it.each<{ status: string; tools: FakeOnblocTool[] }>([
    { status: 'partial', tools: [{ name: 'get_token_balances', output: { address: ACCOUNT, hasMore: true,
      items: [{ symbol: 'GNS', tokenId: 'gno.land/r/gns', amount: '42000000', decimals: 6 }] } }] },
    { status: 'ambiguous', tools: [{ name: 'get_token_balances', output: { address: ACCOUNT, items: [
      { symbol: 'GNS', tokenId: 'gno.land/r/gns', amount: '42000000', decimals: 6 },
      { symbol: 'GNS', tokenId: 'gno.land/r/other', amount: '10000000', decimals: 6 },
    ] } }] },
    { status: 'unavailable', tools: [] },
  ])('does not prepare from a $status normalized balance', async ({ status, tools }) => {
    const { agent, wallet, prepared } = setup([proposal({ operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: 'symbol', value: 'GNS' }, amount: { kind: 'fraction', numerator: '1', denominator: '2' } })],
    { intent: prepare, tools });
    const events = await collect(agent.run({ prompt: 'Send half my GNS to carol.' }, permission));
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-result', name: 'get_balance',
      output: expect.objectContaining({ kind: 'result', value: expect.objectContaining({ status }) }) }));
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(textOf(events)).not.toContain('Unsigned transaction prepared');
  });
  it('does not prepare a relative transfer after its prerequisite audit fails', async () => {
    const { agent, wallet, prepared } = setup([half], { intent: prepare, failAudit: true });
    const events = await collect(agent.run({ prompt: 'Send half my GNOT to carol.' }, permission));
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(textOf(events)).not.toContain('Unsigned transaction prepared');
  });
  it.each([
    'not JSON',
    '{"operation":"transfer"',
    JSON.stringify({ operation: 'transfer' }),
    JSON.stringify({ ...transferProposal, from: ACCOUNT }),
    JSON.stringify({ ...transferProposal, amount: { kind: 'fraction', numerator: '1', denominator: '0' } }),
    JSON.stringify([transferProposal, transferProposal]),
  ])('rejects malformed preparation output before discovery or execution: %s', async output => {
    const { agent, wallet, prepared, fetcher, model } = setup([answer(output)], { intent: prepare });
    const events = await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission));
    expect(textOf(events)).toContain('No transaction was prepared');
    expect(fetcher).not.toHaveBeenCalled();
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(model.doGenerateCalls).toHaveLength(2);
  });
  it('rejects a length-truncated proposal even when its JSON is otherwise valid', async () => {
    const { agent, wallet, prepared, fetcher, model } = setup([{ ...send,
      finishReason: { unified: 'length', raw: 'length' } }], { intent: prepare });
    const events = await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission));
    expect(textOf(events)).toContain('No transaction was prepared');
    expect(fetcher).not.toHaveBeenCalled();
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(model.doGenerateCalls).toHaveLength(2);
  });
  it('performs no discovery or wallet work when proposal generation is cancelled', async () => {
    const controller = new AbortController();
    const { agent, llm, fetcher, wallet, prepared } = setup([send], { intent: prepare });
    const generate = llm.generate.bind(llm);
    let calls = 0;
    jest.spyOn(llm, 'generate').mockImplementation((settings, options) => {
      if (++calls === 1) return generate(settings, options);
      return (async function* (): AsyncGenerator<GenerateEvent> {
        yield { type: 'text', delta: '{"operation":' };
        controller.abort();
        yield { type: 'done', aborted: true, warnings: [], messages: [],
          metrics: { totalMs: 1, ttftMs: null, outputTokens: 1 } };
      })();
    });
    const events = await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, { ...permission, signal: controller.signal }));
    expect(calls).toBe(2);
    expect(doneOf(events)?.aborted).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
  });
  it('avoids discovery for pure explanations and invalid or cancelled classifications', async () => {
    const plain = setup([answer('GNOT is native to Gno.land.')], { intent: { kind: 'explanation' } });
    await collect(plain.agent.run({ prompt: 'What is GNOT?' }, { account: ACCOUNT }));
    expect(plain.fetcher).not.toHaveBeenCalled();
    const invalid = setup([], { classificationText: 'not JSON' });
    await expect(collect(invalid.agent.run({ prompt: 'Read data.' }, { account: ACCOUNT }))).rejects.toThrow('AGENT_INTENT_INVALID');
    expect(invalid.fetcher).not.toHaveBeenCalled();
    const controller = new AbortController(); controller.abort();
    const stopped = setup([]);
    expect(doneOf(await collect(stopped.agent.run({ prompt: 'Read data.' }, { account: ACCOUNT, signal: controller.signal })))?.aborted).toBe(true);
    expect(stopped.fetcher).not.toHaveBeenCalled();
  });
  it('answers a question without an account: the route never depends on one', async () => {
    const { agent, model, wallet } = setup([answer('GNOT is the native token.')], { intent: { kind: 'explanation' } });
    expect(textOf(await collect(agent.run({ prompt: 'What is GNOT?' })))).toBe('GNOT is the native token.');
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(wallet.calls).toEqual([]);
  });
  it('answers small talk freely and remembers it, without tools or the explanation warning', async () => {
    const { agent, model, mcp } = setup([answer('Why did the token cross the chain? To get to the other block.')], { intent: { kind: 'chat' } });
    const events = await collect(agent.run({ prompt: 'Tell me a joke.' }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('other block');
    const done = doneOf(events);
    expect(done).toMatchObject({ warnings: [], aborted: false });
    expect(done?.type === 'done' && canRememberTurn(done)).toBe(true);
    expect(mcp.calls).toEqual([]);
    expect(model.doGenerateCalls).toHaveLength(2);
  });
  it.each([
    ['a balance lookup', native],
    ['a transfer', prepare],
  ])('asks the host to link a wallet when %s has no account', async (_label, intent) => {
    const { agent, mcp, wallet, model } = setup([send], { intent });
    await expect(collect(agent.run({ prompt: 'Send 1 GNOT to carol.' }, { allowTransactionPreparation: true }))).rejects.toThrow('AGENT_ACCOUNT_REQUIRED');
    expect(mcp.calls).toEqual([]);
    expect(wallet.calls).toEqual([]);
    expect(model.doGenerateCalls).toHaveLength(1);
  });
});

describe('indexed source evidence', () => {
  const path = 'gno.land/r/example/vault';
  const signature = 'func Deposit(owner address, amount int64) int64';
  const info: FakeOnblocTool = { name: 'get_realm_info', output: { path, sourceFiles: ['vault.gno'], functions: [{ filename: 'vault.gno', line: 3, name: 'Deposit', signature }] } };
  const intent: RequestIntent = { kind: 'lookup', requests: [{ target: 'other', query: `${path}: show Deposit implementation.` }] };
  it('fetches only the indexed source and cites its implementation instead of model invention', async () => {
    const { agent, model, mcp } = setup([], { withWallet: false, intent, selection: ['get_realm_info', 'get_realm_source'], tools: [info,
      { name: 'get_realm_source', output: { path, filename: 'vault.gno', content: `package vault\n// Deposit adds funds.\n${signature} {\n _ = "}" // {\n if amount > 0 { return amount }\n return 0\n}` } },
    ] });
    const events = await collect(agent.run({ prompt: `${path}: Deposit의 구현을 보여줘` }, { account: ACCOUNT }));
    expect(textOf(events)).toContain(`${path}/vault.gno:3`);
    expect(textOf(events)).toContain('return amount');
    expect(textOf(events)).toContain('return 0');
    expect(mcp.calls.map(call => call.name)).toEqual(['get_realm_info', 'get_realm_source']);
    expect(model.doGenerateCalls).toHaveLength(3);
  });
  it.each([
    `${path} realm에서 Deposit 함수가 어떤 파일에 정의되어 있고 무슨 일을 하는지 알려줘.`,
    `Which file implements Deposit in ${path}, and what does it return?`,
  ])('uses the discovered index when tool selection is empty: %s', async prompt => {
    const { agent, mcp } = setup([], { withWallet: false, intent, selection: [], fallbackFit: true, tools: [info,
      { name: 'get_realm_source', output: { path, filename: 'vault.gno', content: `package vault\n// Deposit adds funds.\n${signature} { return amount }` } },
    ] });
    const diagnostics: TurnDiagnostic[] = [];
    const events = await collect(agent.run({ prompt }, { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(mcp.calls).toEqual([
      { name: 'get_realm_info', arguments: { path } },
      { name: 'get_realm_source', arguments: { path, filename: 'vault.gno' } },
    ]);
    expect(textOf(events)).toContain('return amount');
    expect(doneOf(events)?.verifiedAnswer).toBe(true);
    expect(diagnostics).toEqual([expect.objectContaining({ outcome: 'complete', selection: 'selected', selectedTools: 2 })]);
  });
  it('uses the indexed file for another realm and a lowercase function', async () => {
    const otherPath = 'gno.land/r/example/registry';
    const otherSignature = 'func resolve(key string) string';
    const { agent, mcp } = setup([], { withWallet: false, selection: [], fallbackFit: true, intent: {
      kind: 'lookup', requests: [{ target: 'other', query: `Show the implementation of resolve in ${otherPath}.` }],
    }, tools: [
      { name: 'get_realm_info', output: { path: otherPath, sourceFiles: ['entries.gno'], functions: [
        { name: 'resolve', signature: otherSignature, filename: 'entries.gno', line: 2 },
      ] } },
      { name: 'get_realm_source', output: { path: otherPath, filename: 'entries.gno', content: `package registry\n${otherSignature} { return key }` } },
    ] });
    const events = await collect(agent.run({ prompt: `Show the implementation of resolve in ${otherPath}.` }, { account: ACCOUNT }));
    expect(mcp.calls.map(call => call.arguments)).toEqual([{ path: otherPath }, { path: otherPath, filename: 'entries.gno' }]);
    expect(textOf(events)).toContain('return key');
  });
  it('does not choose a realm when multiple explicit paths are supplied', async () => {
    const { agent, mcp } = setup([], { withWallet: false, selection: [], intent, tools: [info] });
    await collect(agent.run({ prompt: `Compare the Deposit function in ${path} and gno.land/r/example/other.` }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([]);
  });
  it('does not let a realm fallback complete a mixed query with an unavailable capability', async () => {
    const { agent, mcp } = setup([], { withWallet: false, selection: [], fallbackFit: false,
      intent: { kind: 'lookup', requests: [{ target: 'other', query: `Show Deposit implementation in ${path} and current validator count.` }] },
      tools: [info, { name: 'get_realm_source', output: {
        path, filename: 'vault.gno', content: `package vault\n// Deposit adds funds.\n${signature} { return amount }`,
      } }],
    });
    const events = await collect(agent.run({ prompt: `Show Deposit implementation in ${path} and current validator count.` }, { account: ACCOUNT }));
    expect(mcp.calls).toEqual([]);
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(agent.turns).toEqual([]);
  });
  it('retains every separately selected read in a mixed realm lookup', async () => {
    const { agent, mcp } = setup([
      call('get_transaction', { txHash: 'tx-123' }), call('list_account_transactions', { limit: 5 }),
    ], {
      withWallet: false, selection: ['get_realm_info', 'get_transaction', 'list_account_transactions'],
      intent: { kind: 'lookup', requests: [{ target: 'other', query: `Show the Deposit implementation in ${path}, transaction tx-123, and my recent transactions.` }] },
      tools: [info,
        { name: 'get_realm_source', output: { path, filename: 'vault.gno', content: `package vault\n// Deposit adds funds.\n${signature} { return amount }` } },
        { name: 'get_transaction', output: { hash: 'tx-123', status: 'success' } },
        { name: 'list_account_transactions', output: { address: ACCOUNT, items: [{ hash: 'tx-456' }] } },
      ],
    });
    const events = await collect(agent.run({ prompt: `Show the Deposit implementation in ${path}, transaction tx-123, and my recent transactions.` }, { account: ACCOUNT }));
    expect(mcp.calls.map(call => call.name)).toEqual(['get_realm_info', 'get_realm_source', 'get_transaction', 'list_account_transactions']);
    expect(textOf(events)).toContain('return amount');
    expect(textOf(events)).toContain('tx-123');
    expect(textOf(events)).toContain('tx-456');
    expect(doneOf(events)?.verifiedAnswer).toBe(true);
  });
  it.each([
    ['wrong realm', { path: 'gno.land/r/other', filename: 'vault.gno', content: signature + ' {}' }],
    ['wrong file', { path, filename: 'other.gno', content: signature + ' {}' }],
    ['comment only', { path, filename: 'vault.gno', content: '\n\n// ' + signature + ' {}' }],
    ['wrong declaration', { path, filename: 'vault.gno', content: '\n\nfunc Deposit() {}' }],
    ['missing closing brace', { path, filename: 'vault.gno', content: `\n\n${signature} {\n return amount` }],
    ['nested closing brace only', { path, filename: 'vault.gno', content: `\n\n${signature} { if true { return amount }` }],
    ['source longer than the excerpt limit', { path, filename: 'vault.gno', content: `\n\n${signature} {\n${' value++\n'.repeat(20)}}` }],
  ])('does not trust %s source evidence', async (_label, source) => {
    const { agent } = setup([], { withWallet: false, intent, selection: ['get_realm_info'], tools: [info, { name: 'get_realm_source', output: source }] });
    const events = await collect(agent.run({ prompt: `${path}: Deposit implementation?` }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('could not be verified');
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(agent.turns).toEqual([]);
  });
  it.each([false, true])('refuses missing indexed source or unavailable source tool (indexed: %s)', async indexed => {
    const metadata: FakeOnblocTool = { name: 'get_realm_info', output: {
      path, ...(indexed ? { sourceFiles: ['vault.gno'] } : {}),
      functions: [{ filename: 'vault.gno', line: 3, name: 'Deposit', signature }],
    } };
    const { agent } = setup([], {
      withWallet: false, intent, selection: ['get_realm_info'], tools: [metadata],
    });
    const events = await collect(agent.run({ prompt: `${path}: Deposit implementation?` }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('could not be verified');
    expect(doneOf(events)?.verifiedAnswer).toBeUndefined();
    expect(agent.turns).toEqual([]);
  });
  it('preserves the balance alongside verified realm source in a mixed lookup', async () => {
    const { agent } = setup([], { withWallet: false,
      intent: { kind: 'lookup', requests: [{ target: 'balance', request: one('GNOT') }, { target: 'other', query: `${path} Deposit implementation` }] },
      selection: ['get_realm_info'], tools: [info,
        { name: 'get_realm_source', output: { path, filename: 'vault.gno', content: `package vault\n// Deposit adds funds.\n${signature} { return amount }` } },
        { name: 'get_native_balance', output: { address: ACCOUNT, denom: 'ugnot', balance: '42000000' } },
      ] });
    const events = await collect(agent.run({ prompt: `Show my GNOT balance and ${path} Deposit implementation.` }, { account: ACCOUNT }));
    expect(textOf(events)).toContain('42 GNOT');
    expect(textOf(events)).toContain(`${path}/vault.gno:3`);
    expect(textOf(events)).toContain('return amount');
    expect(agent.turns[0].answer).toBe(textOf(events));
  });
});

describe('library execution policy and cancellation', () => {
  it.each(['caller', 'deadline', 'close'] as const)('discards a transfer prepared after %s cancellation', async cancellation => {
    const { agent, harness, wallet, prepared } = setup([send], {
      intent: prepare, budget: { timeoutMs: cancellation === 'deadline' ? 1000 : 300_000 },
    });
    const startRun = jest.spyOn(harness, 'startRun');
    const started = Promise.withResolvers<AbortSignal>();
    const preparation = Promise.withResolvers<PreparedTransaction<TransferSummary>>();
    const transaction = await fakeWallet().transfer({ from: ACCOUNT, to: RECIPIENT, amount: '1', token: 'GNOT' });
    wallet.transfer = (_params, options) => {
      started.resolve(options!.signal);
      return preparation.promise;
    };
    const controller = new AbortController();
    const events = collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, { ...permission, signal: controller.signal }));
    const signal = await started.promise;
    const stopped = Promise.withResolvers<void>();
    signal.addEventListener('abort', () => stopped.resolve(), { once: true });
    if (cancellation === 'caller') controller.abort();
    if (cancellation === 'close') {
      const run: HarnessRun = await startRun.mock.results[0].value;
      run.close();
    }
    await stopped.promise;
    preparation.resolve(transaction);
    const done = doneOf(await events);
    expect(done).toMatchObject({ aborted: true });
    expect(done?.warnings.some(warning => warning.includes('timed out'))).toBe(cancellation === 'deadline');
    expect(prepared).toEqual([]);
    expect(agent.turns).toEqual([]);
  });

  it('closes the effective wallet operation signal after successful preparation', async () => {
    const { agent, wallet, prepared } = setup([send], { intent: prepare });
    const transfer = wallet.transfer.bind(wallet);
    let operation: WalletOperationOptions | undefined;
    wallet.transfer = (params, options) => {
      operation = options;
      expect(options?.signal.aborted).toBe(false);
      return transfer(params, options);
    };
    await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission));
    expect(prepared).toHaveLength(1);
    expect(operation?.signal.aborted).toBe(true);
  });

  it('closes the run when contact setup fails after planning', async () => {
    const { agent, wallet, model } = setup([send], { intent: prepare });
    let signal: AbortSignal | undefined;
    wallet.getContacts = async options => {
      signal = options?.signal;
      throw new Error('contacts unavailable');
    };
    await expect(collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission))).rejects.toThrow('contacts unavailable');
    expect(signal?.aborted).toBe(true);
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it.each(['caller', 'close'] as const)('cancels uncooperative contact setup on %s cancellation', async cancellation => {
    const { agent, harness, wallet, model } = setup([send], { intent: prepare });
    const startRun = jest.spyOn(harness, 'startRun');
    const started = Promise.withResolvers<AbortSignal>();
    const contacts = Promise.withResolvers<[]>();
    wallet.getContacts = options => {
      started.resolve(options!.signal);
      return contacts.promise;
    };
    const controller = new AbortController();
    const completion = collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, { ...permission, signal: controller.signal }));
    const signal = await started.promise;
    if (cancellation === 'caller') controller.abort();
    else (await startRun.mock.results[0].value as HarnessRun).close();
    expect(doneOf(await completion)).toMatchObject({ aborted: true });
    contacts.resolve([]);
    expect(signal.aborted).toBe(true);
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it('does not discover tools or load contacts when already cancelled', async () => {
    const { agent, harness, wallet, model } = setup([send], { intent: prepare });
    const startRun = jest.spyOn(harness, 'startRun');
    const contacts = jest.spyOn(wallet, 'getContacts');
    const events = await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, { ...permission, signal: AbortSignal.abort() }));
    expect(doneOf(events)).toMatchObject({ aborted: true });
    expect(startRun).not.toHaveBeenCalled();
    expect(contacts).not.toHaveBeenCalled();
    expect(model.doGenerateCalls).toEqual([]);
  });

  const history: RequestIntent = { kind: 'lookup', requests: [{ target: 'other', query: 'Show my recent transactions.' }] };
  it.each([1, 2])('bounds lookup execution by %s configured steps, not generation maxSteps', async maxSteps => {
    const { agent, model, mcp } = setup([
      call('list_account_transactions', { limit: 'invalid' }), call('list_account_transactions', { limit: 5 }), answer('unused'),
    ], { intent: history, selection: ['list_account_transactions'],
      budget: { maxSteps, maxToolCalls: undefined, maxTokens: undefined, timeoutMs: undefined } });
    const events = await collect(agent.run({ prompt: 'Show my recent transactions.', maxSteps: 4 }, { account: ACCOUNT }));
    expect(model.doGenerateCalls).toHaveLength(3 + maxSteps);
    expect(mcp.calls).toHaveLength(maxSteps === 2 ? 1 : 0);
    expect(doneOf(events)?.verifiedAnswer).toBe(maxSteps === 2 ? true : undefined);
  });

  it('preserves an output reserve above 512 for the lookup model step', async () => {
    const { agent, model } = setup([call('list_account_transactions', { limit: 5 })],
      { intent: history, selection: ['list_account_transactions'] });
    await collect(agent.run({ prompt: 'Show my recent transactions.', maxOutputTokens: 1024 }, { account: ACCOUNT }));
    expect(model.doGenerateCalls.map(call => call.maxOutputTokens)).toEqual([512, 512, 512, 1024]);
  });

  it('refuses a lookup whose full output reserve leaves no context for input', async () => {
    const { agent, model, mcp } = setup([call('list_account_transactions', { limit: 5 })],
      { intent: history, selection: ['list_account_transactions'], contextTokens: 8192 });
    await expect(collect(agent.run({ prompt: 'Show my recent transactions.', maxOutputTokens: 8192 }, { account: ACCOUNT })))
      .rejects.toThrow(Error);
    expect(model.doGenerateCalls).toHaveLength(3);
    expect(mcp.calls).toEqual([]);
  });

  it('enforces the harness token budget before lookup execution, after separate routing', async () => {
    const { agent, model, mcp } = setup([call('list_account_transactions', { limit: 5 })],
      { intent: history, selection: ['list_account_transactions'], budget: { maxTokens: 1 } });
    await expect(collect(agent.run({ prompt: 'Show my recent transactions.' }, { account: ACCOUNT }))).rejects.toThrow(Error);
    expect(model.doGenerateCalls).toHaveLength(3);
    expect(mcp.calls).toEqual([]);
  });

  it.each([
    { maxSteps: 0 }, { maxToolCalls: -1 }, { maxTokens: Number.MAX_SAFE_INTEGER + 1 },
    { timeoutMs: 2_147_483_648 }, { maxSteps: 1.5 },
  ])('rejects invalid execution policy before model or wallet access: %j', async budget => {
    const { agent, wallet, model } = setup([send], { intent: prepare, budget });
    const contacts = jest.spyOn(wallet, 'getContacts');
    await expect(collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, permission))).rejects.toThrow(RangeError);
    expect(contacts).not.toHaveBeenCalled();
    expect(model.doGenerateCalls).toEqual([]);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, 8193])('rejects an invalid output reserve: %s', async maxOutputTokens => {
    const { agent, model } = setup([], { contextTokens: 8192 });
    await expect(collect(agent.run({ prompt: 'Hello.', maxOutputTokens }))).rejects.toThrow(RangeError);
    expect(model.doGenerateCalls).toEqual([]);
  });

  it('rejects overflow in the default derived token budget before starting a run', async () => {
    const { agent, harness, model } = setup([], { contextTokens: Number.MAX_SAFE_INTEGER });
    const startRun = jest.spyOn(harness, 'startRun');
    await expect(collect(agent.run({ prompt: 'Hello.' }))).rejects.toThrow(RangeError);
    expect(startRun).not.toHaveBeenCalled();
    expect(model.doGenerateCalls).toEqual([]);
  });

  it('lets a cooperative wallet stop preparation on caller abort', async () => {
    const { agent, wallet, prepared } = setup([send], { intent: prepare });
    const started = Promise.withResolvers<void>();
    let stopped = false;
    wallet.transfer = (_params, options) => {
      const preparation = Promise.withResolvers<PreparedTransaction<TransferSummary>>();
      options!.signal.addEventListener('abort', () => {
        stopped = true;
        preparation.reject(options!.signal.reason);
      }, { once: true });
      started.resolve();
      return preparation.promise;
    };
    const controller = new AbortController();
    const completion = collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}.` }, { ...permission, signal: controller.signal }));
    await started.promise;
    controller.abort();
    expect(doneOf(await completion)).toMatchObject({ aborted: true });
    expect(stopped).toBe(true);
    expect(prepared).toEqual([]);
  });
});

describe('stateful SDK token selection', () => {
  const candidates = ['gno.land/r/a/gns', 'gno.land/r/b/gns'];
  const choiceProposal = proposal({ ...transferProposal, asset: { kind: 'id', value: candidates[0] } });
  const replay = [answer(intentReplyText(prepare)), choiceProposal];

  function setupCandidate(extra: Step[] = [], {
    operation = 'transfer', recipient = RECIPIENT, failAudit = false,
  }: { operation?: 'transfer' | 'approve'; recipient?: string; failAudit?: boolean } = {}) {
    const fixture = setup([
      proposal({ ...transferProposal, operation, recipient, asset: { kind: 'symbol', value: 'GNS' } }), ...extra,
    ], { intent: prepare, remote: false, failAudit });
    const transfer = fixture.wallet.transfer.bind(fixture.wallet);
    fixture.wallet.transfer = jest.fn(async (params, options) => {
      if (params.token === 'GNS') throw new WalletError('ambiguous_token', 'Choose a token.', candidates);
      return transfer(params, options);
    });
    const approve = fixture.wallet.approve!.bind(fixture.wallet);
    fixture.wallet.approve = jest.fn(async (params, options) => {
      if (params.token === 'GNS') throw new WalletError('ambiguous_token', 'Choose a token.', candidates);
      return approve(params, options);
    });
    return fixture;
  }

  it.each(['transfer', 'approve'] as const)('uses a one-shot exact SDK candidate for %s without another model call', async operation => {
    const { agent, wallet, prepared, model } = setupCandidate(replay, { operation });
    const prompt = operation === 'transfer' ? `Send 1 GNS to ${RECIPIENT}.` : `Let ${RECIPIENT} spend 1 GNS.`;
    await collect(agent.run({ prompt }, permission));
    expect(prepared).toEqual([]);
    await collect(agent.run({ prompt: ` ${candidates[1]} ` }, permission));
    expect(wallet.calls).toEqual([{ method: operation, params: {
      from: ACCOUNT, [operation === 'transfer' ? 'to' : 'spender']: RECIPIENT, amount: '1', token: candidates[1],
    } }]);
    expect(prepared).toHaveLength(1);
    expect(model.doGenerateCalls).toHaveLength(2);
    await collect(agent.run({ prompt: candidates[0] }, permission));
    expect(prepared).toHaveLength(1);
    expect(wallet[operation]).toHaveBeenCalledTimes(2);
  });

  it('freezes the resolved recipient instead of trusting a subsequently changed contact', async () => {
    const { agent, wallet, prepared } = setupCandidate([], { recipient: FRIEND.alias });
    const contacts = [{ ...FRIEND }];
    wallet.getContacts = async () => contacts;
    await collect(agent.run({ prompt: 'Send 1 GNS to carol.' }, permission));
    contacts[0].address = RECIPIENT;
    await collect(agent.run({ prompt: candidates[1] }, permission));
    expect(wallet.calls).toEqual([{ method: 'transfer', params: {
      from: ACCOUNT, to: FRIEND.address, amount: '1', token: candidates[1],
    } }]);
    expect(prepared).toHaveLength(1);
  });

  it.each(['yes', 'unrelated', 'clear', 'reset', 'cancel', 'read-only', 'account'] as const)(
    'invalidates candidate authority after %s', async invalidation => {
      const otherTurn = invalidation === 'yes' || invalidation === 'unrelated'
        ? [answer(intentReplyText({ kind: 'chat' })), answer('Please restate the transaction.')]
        : invalidation === 'read-only' ? [answer(intentReplyText(prepare))] : [];
      const { agent, wallet, prepared } = setupCandidate([...otherTurn, ...replay]);
      await collect(agent.run({ prompt: `Send 1 GNS to ${RECIPIENT}.` }, permission));
      if (invalidation === 'yes' || invalidation === 'unrelated') {
        await collect(agent.run({ prompt: invalidation === 'yes' ? 'yes' : 'Thanks.' }, permission));
      }
      if (invalidation === 'clear') {
        const saved = agent.serialize();
        agent.clearPending();
        expect(agent.serialize()).toBe(saved);
      }
      if (invalidation === 'reset') agent.reset();
      if (invalidation === 'cancel') await collect(agent.run({ prompt: candidates[0] }, { ...permission, signal: AbortSignal.abort() }));
      if (invalidation === 'read-only') await collect(agent.run({ prompt: candidates[0] }, { account: ACCOUNT }));
      await collect(agent.run({ prompt: candidates[0] }, { ...permission, account: invalidation === 'account' ? FRIEND.address : ACCOUNT }));
      expect(wallet.transfer).toHaveBeenCalledTimes(1);
      expect(prepared).toEqual([]);
    });

  it.each(['new agent', 'restored session', 'chain'] as const)('does not transfer candidate authority through %s', async replacement => {
    const { agent, llm, harness, wallet, prepared } = setupCandidate(replay);
    await collect(agent.run({ prompt: `Send 1 GNS to ${RECIPIENT}.` }, permission));
    const next = new AIAgent({ llm, harness, wallet,
      session: replacement === 'restored session' ? createChatSession(agent.serialize()) : agent.session,
      chainId: replacement === 'chain' ? 'another-chain' : 'gnoland-1',
      onAction: tx => { prepared.push(transactionOf(tx)); } });
    await collect(next.run({ prompt: candidates[0] }, permission));
    expect(wallet.transfer).toHaveBeenCalledTimes(1);
    expect(prepared).toEqual([]);
  });
  it.each(['session reset', 'another completed turn'] as const)(
    'does not accept a previous candidate after a shared history change: %s', async change => {
      const { agent, wallet, prepared } = setupCandidate(replay);
      await collect(agent.run({ prompt: `Send 1 GNS to ${RECIPIENT}.` }, permission));
      if (change === 'session reset') agent.session.reset();
      else expect(agent.session.complete('New topic.', 'What would you like to look up?')).toBe(true);
      await collect(agent.run({ prompt: candidates[0] }, permission));
      expect(wallet.transfer).toHaveBeenCalledTimes(1);
      expect(prepared).toEqual([]);
    });

  it('accepts a current candidate when a host returns a fresh array of unchanged turns', async () => {
    const { llm, harness, wallet, prepared } = setupCandidate();
    const history = createChatSession();
    const agent = new AIAgent({ llm, harness, wallet, onAction: tx => { prepared.push(transactionOf(tx)); },
      session: { ...history, get turns() { return [...history.turns]; } } });
    await collect(agent.run({ prompt: `Send 1 GNS to ${RECIPIENT}.` }, permission));
    await collect(agent.run({ prompt: candidates[0] }, permission));
    expect(wallet.calls).toEqual([{ method: 'transfer', params: {
      from: ACCOUNT, to: RECIPIENT, amount: '1', token: candidates[0],
    } }]);
    expect(prepared).toHaveLength(1);
  });

  it('does not retain candidates from an audit-failed ambiguity', async () => {
    const { agent, wallet, prepared } = setupCandidate(replay, { failAudit: true });
    await collect(agent.run({ prompt: `Send 1 GNS to ${RECIPIENT}.` }, permission));
    await collect(agent.run({ prompt: candidates[0] }, permission));
    expect(wallet.transfer).toHaveBeenCalledTimes(1);
    expect(prepared).toEqual([]);
  });

  it('rejects a non-candidate package path instead of treating it as a fresh authorization', async () => {
    const other = 'gno.land/r/other/gns';
    const { agent, wallet, prepared } = setupCandidate([
      answer(intentReplyText(prepare)), proposal({ ...transferProposal, asset: { kind: 'id', value: other } }),
    ]);
    await collect(agent.run({ prompt: `Send 1 GNS to ${RECIPIENT}.` }, permission));
    await collect(agent.run({ prompt: other }, permission));
    expect(wallet.transfer).toHaveBeenCalledTimes(1);
    expect(prepared).toEqual([]);
  });

  it.each(['none', 'clear', 'reset', 'replacement turn'] as const)(
    'controls a late candidate preparation after %s', async invalidation => {
      const extra = invalidation === 'replacement turn'
        ? [answer(intentReplyText({ kind: 'chat' })), answer('New conversation turn.')] : [];
      const { agent, wallet, prepared } = setupCandidate(extra);
      const transfer = wallet.transfer.bind(wallet);
      const ready = Promise.withResolvers<AbortSignal>();
      const release = Promise.withResolvers<void>();
      wallet.transfer = async (params, options) => {
        if (params.token === 'GNS') return transfer(params, options);
        ready.resolve(options!.signal);
        await release.promise;
        return transfer(params, options);
      };
      await collect(agent.run({ prompt: `Send 1 GNS to ${RECIPIENT}.` }, permission));
      const selecting = collect(agent.run({ prompt: candidates[0] }, permission));
      const signal = await ready.promise;
      if (invalidation === 'clear' || invalidation === 'replacement turn') agent.clearPending();
      if (invalidation === 'reset') agent.reset();
      if (invalidation === 'replacement turn') {
        await collect(agent.run({ prompt: 'Start another topic.' }, permission));
      }
      expect(signal.aborted).toBe(invalidation !== 'none');
      release.resolve();
      await selecting;
      expect(prepared).toHaveLength(invalidation === 'none' ? 1 : 0);
      if (invalidation !== 'none') {
        expect(agent.turns.some(turn => turn.prompt === candidates[0])).toBe(false);
      }
      if (invalidation === 'replacement turn') {
        expect(agent.turns.at(-1)?.answer).toBe('New conversation turn.');
      }
    });

  it('prevents an invalidated clarification turn from repopulating pending state', async () => {
    const { agent, wallet, prepared, llm } = setup([
      proposal({ operation: 'clarification', question: 'What amount?' }), answer(intentReplyText(prepare)),
      proposal({ ...transferProposal, amount: { kind: 'exact', value: '3' } }),
    ], { intent: prepare, remote: false });
    await collect(agent.run({ prompt: `Send GNOT to ${RECIPIENT}.` }, permission));
    const generate = llm.generate.bind(llm);
    const ready = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    llm.generate = async function* (settings, options) {
      if (settings.outputSchema) {
        ready.resolve();
        await release.promise;
      }
      yield* generate(settings, options);
    };
    const selecting = collect(agent.run({ prompt: '2' }, permission));
    await ready.promise;
    agent.clearPending();
    release.resolve();
    await selecting;
    llm.generate = generate;
    await collect(agent.run({ prompt: '3' }, permission));
    expect(wallet.calls).toEqual([]);
    expect(prepared).toEqual([]);
  });
});

describe('realm function calls', () => {
  const POLL = 'gno.land/r/demo/poll';
  const vote = { name: 'Vote', signature: 'func Vote(cur realm, id uint64, voter address, ok bool)' };
  const ping = { name: 'Ping', signature: 'func Ping(cur realm)' };
  const count = { name: 'Count', signature: 'func Count() int' };
  const realmIndex = (functions: unknown[], path = POLL): FakeOnblocTool => ({ name: 'get_realm_info', output: { path, functions } });
  const args = (values: Record<string, string>) => answer(JSON.stringify({ kind: 'args', args: values }));
  const allowed = { ...permission, allowRealmCalls: true };
  const callSetup = (steps: Step[], functions: unknown[] = [vote, ping, count], walletOptions: FakeWalletOptions = {}, path?: string) =>
    setup(steps, { intent: { kind: 'call' }, tools: [realmIndex(functions, path)], walletOptions: { callRealm: true, ...walletOptions } });

  it('prepares the named function with the values the user wrote', async () => {
    const { agent, wallet, prepared, mcp } = callSetup([args({ id: '3', voter: RECIPIENT, ok: 'true' })]);
    const events = await collect(agent.run({ prompt: `Call Vote on ${POLL} with id 3, voter ${RECIPIENT}, ok true.` }, allowed));
    expect(mcp.calls).toEqual([{ name: 'get_realm_info', arguments: { path: POLL } }]);
    expect(wallet.realmCalls).toEqual([{ from: ACCOUNT, pkgPath: POLL, func: 'Vote', args: [
      { name: 'id', type: 'uint64', value: '3' },
      { name: 'voter', type: 'address', value: RECIPIENT },
      { name: 'ok', type: 'bool', value: 'true' },
    ] }]);
    expect(prepared).toHaveLength(1);
    expect(textOf(events)).toContain('Unsigned transaction prepared');
    expect(doneOf(events)).toMatchObject({ verifiedAnswer: true });
  });

  it('prepares a function without parameters without asking the model for arguments', async () => {
    const { agent, wallet, model } = callSetup([]);
    await collect(agent.run({ prompt: `${POLL}의 Ping 함수 실행해줘` }, allowed));
    expect(wallet.realmCalls).toEqual([{ from: ACCOUNT, pkgPath: POLL, func: 'Ping', args: [] }]);
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it.each([
    [{ ...permission }, {}],
    [{ account: ACCOUNT, allowRealmCalls: true }, {}],
    [allowed, { callRealm: false }],
  ])('needs both host permissions and a wallet that builds calls (%#)', async (options, walletOptions) => {
    const { agent, wallet, mcp } = callSetup([], undefined, walletOptions);
    const events = await collect(agent.run({ prompt: `Call Ping on ${POLL}.` }, options));
    expect(mcp.calls).toEqual([]);
    expect(wallet.realmCalls).toEqual([]);
    expect(textOf(events)).toContain('not enabled');
  });

  it.each([
    ['a value the user did not write', `Call Vote on ${POLL} with id 3 and ok true.`, { id: '3', voter: RECIPIENT, ok: 'true' }, 'voter (address)', 'id = 3, ok = true'],
    ['an integer outside its type', `Call Vote on ${POLL} with id 18446744073709551616, voter ${RECIPIENT}, ok true.`,
      { id: '18446744073709551616', voter: RECIPIENT, ok: 'true' }, 'id (uint64)', `voter = ${RECIPIENT}, ok = true`],
    ['a reformatted value', `Call Vote on ${POLL} with id 3, voter ${RECIPIENT}, ok true.`, { id: '3.0', voter: RECIPIENT, ok: 'true' }, 'id (uint64)', `voter = ${RECIPIENT}, ok = true`],
  ])('asks again, only for the failed value, instead of using %s', async (_case, prompt, values, failed, understood) => {
    const { agent, wallet, prepared } = callSetup([args(values)]);
    const events = await collect(agent.run({ prompt }, allowed));
    expect(wallet.realmCalls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(textOf(events)).toContain(`including a value for: ${failed}.`);
    expect(textOf(events)).toContain(`I understood ${understood}`);
  });

  it('refuses a function that is not a crossing call', async () => {
    const { agent, wallet } = callSetup([]);
    const events = await collect(agent.run({ prompt: `Call Count on ${POLL}.` }, allowed));
    expect(wallet.realmCalls).toEqual([]);
    expect(textOf(events)).toContain('Count cannot be called');
  });

  it('lists the callable functions when none is named', async () => {
    const { agent, wallet } = callSetup([]);
    const events = await collect(agent.run({ prompt: `Run something on ${POLL}.` }, allowed));
    expect(wallet.realmCalls).toEqual([]);
    expect(textOf(events)).toContain('Callable functions: Vote, Ping.');
  });

  it('does not trust an index of another realm', async () => {
    const { agent, wallet } = callSetup([], [ping], {}, 'gno.land/r/demo/other');
    const events = await collect(agent.run({ prompt: `Call Ping on ${POLL}.` }, allowed));
    expect(wallet.realmCalls).toEqual([]);
    expect(textOf(events)).toContain('could not be verified');
  });

  it('reports a wallet refusal without retrying', async () => {
    const { agent, wallet, prepared } = callSetup([], [ping], { failWith: new WalletError('invalid_argument', 'Unsupported realm') });
    const events = await collect(agent.run({ prompt: `Call Ping on ${POLL}.` }, allowed));
    expect(wallet.realmCalls).toHaveLength(1);
    expect(prepared).toEqual([]);
    expect(textOf(events)).toContain('Transaction preparation failed: Unsupported realm');
  });
});

describe('realm actions proposed from a catalog', () => {
  const DAO = 'gno.land/r/gov/dao';
  const STAKER = 'gno.land/r/gnoswap/staker';
  const POLL = 'gno.land/r/demo/poll';
  const voteSignature = 'func MustVoteOnProposalSimple(cur realm, pid int64, option string)';
  const rewardSignature = 'func CollectReward(cur realm, positionId uint64) (string, string)';
  const actions: RealmAction[] = [
    { id: 'vote', title: 'Vote on a GovDAO proposal', description: 'Casts your vote on a proposal.', path: DAO, func: 'MustVoteOnProposalSimple',
      params: [{ name: 'pid', type: 'int64', hint: 'the proposal number' }, { name: 'option', type: 'string', hint: 'your vote, e.g. YES or NO' }] },
    { id: 'reward', title: 'Collect staking rewards', description: 'Collects the rewards of a position.', path: STAKER, func: 'CollectReward',
      params: [{ name: 'positionId', type: 'uint64' }] },
  ];
  const allowed = { ...permission, allowRealmCalls: true };
  const pick = (...ids: string[]) => answer(JSON.stringify({ ids }));
  const args = (values: Record<string, string>) => answer(JSON.stringify({ kind: 'args', args: values }));
  const chat = answer(intentReplyText({ kind: 'chat' }));
  const defaultSignatures = (): Record<string, string> => ({ [DAO]: voteSignature, [STAKER]: rewardSignature, [POLL]: 'func Ping(cur realm)' });

  /** The index answers from `signatures`, which a test may change between turns. */
  function realmSetup(steps: Step[], { signatures = defaultSignatures(), catalog = actions, intent = { kind: 'call' } }: { signatures?: Record<string, string>; catalog?: RealmAction[]; intent?: RequestIntent } = {}) {
    const info: FakeOnblocTool = { name: 'get_realm_info', respond: ({ path }) => ({
      path, functions: signatures[String(path)] ? [{ name: /^func (\w+)/.exec(signatures[String(path)])![1], signature: signatures[String(path)] }] : [],
    }) };
    return { signatures, ...setup(steps, { intent, tools: [info], walletOptions: { callRealm: true }, realmCatalog: createRealmCatalog(catalog) }) };
  }
  const voteCall = { from: ACCOUNT, pkgPath: DAO, func: 'MustVoteOnProposalSimple', args: [
    { name: 'pid', type: 'int64', value: '5' }, { name: 'option', type: 'string', value: 'YES' },
  ] };

  it.each([
    ['English', 'Vote YES on GovDAO proposal 5', 'yes', 'Nothing has been prepared yet'],
    ['Korean', 'GovDAO 5번 제안에 YES로 투표해줘', '네', '아직 아무것도 준비되지 않았습니다'],
  ])('proposes the verified function, then prepares it once the user confirms (%s)', async (_language, request, confirmation, notPrepared) => {
    const { agent, wallet, prepared, mcp, model } = realmSetup([pick('vote'), args({ pid: '5', option: 'YES' })]);
    const first = await collect(agent.run({ prompt: request }, allowed));
    expect(textOf(first)).toContain('Vote on a GovDAO proposal');
    expect(textOf(first)).toContain(`${DAO}.MustVoteOnProposalSimple(pid int64, option string)`);
    expect(textOf(first)).toContain(notPrepared);
    expect(wallet.realmCalls).toEqual([]);
    expect(prepared).toEqual([]);
    expect(mcp.calls).toEqual([{ name: 'get_realm_info', arguments: { path: DAO } }]);

    const second = await collect(agent.run({ prompt: confirmation }, allowed));
    expect(wallet.realmCalls).toEqual([voteCall]);
    expect(prepared).toHaveLength(1);
    expect(doneOf(second)).toMatchObject({ verifiedAnswer: true });
    // Classification, selection and argument extraction: the confirmation itself is not classified.
    expect(model.doGenerateCalls).toHaveLength(3);
    // The function is read again before the call is prepared.
    expect(mcp.calls.map(call => call.name)).toEqual(['get_realm_info', 'get_realm_info']);
  });

  it('lets a confirmation prepare one call only', async () => {
    const { agent, wallet } = realmSetup([pick('vote'), args({ pid: '5', option: 'YES' }), chat, pick(), answer('Okay.')]);
    await collect(agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed));
    await collect(agent.run({ prompt: 'yes' }, allowed));
    await collect(agent.run({ prompt: 'yes' }, allowed));
    expect(wallet.realmCalls).toHaveLength(1);
  });

  it('prepares nothing when the user declines, and a later yes confirms nothing', async () => {
    const { agent, wallet, model } = realmSetup([pick('vote'), chat, pick(), answer('Okay.')]);
    await collect(agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed));
    expect(textOf(await collect(agent.run({ prompt: 'no' }, allowed)))).toContain('Nothing was prepared');
    await collect(agent.run({ prompt: 'yes' }, allowed));
    expect(wallet.realmCalls).toEqual([]);
    // The later yes was classified like any new message (and, as chat, looked up in the catalog).
    expect(model.doGenerateCalls).toHaveLength(5);
  });

  it.each([['no match', pick()], ['an id outside the catalog', pick('swap_everything')]])('proposes nothing for %s', async (_case, selected) => {
    const { agent, wallet, mcp } = realmSetup([selected]);
    const events = await collect(agent.run({ prompt: 'Swap everything for GNS' }, allowed));
    expect(textOf(events)).toContain("couldn't find a matching action");
    expect(mcp.calls).toEqual([]);
    expect(wallet.realmCalls).toEqual([]);
  });

  it.each([
    ['other parameter types', 'func MustVoteOnProposalSimple(cur realm, pid string, option string)'],
    ['another parameter list', 'func MustVoteOnProposalSimple(cur realm, pid int64)'],
    ['a function that does not cross', 'func MustVoteOnProposalSimple(pid int64, option string)'],
  ])('proposes nothing when the index shows %s', async (_case, signature) => {
    const { agent, wallet } = realmSetup([pick('vote')], { signatures: { ...defaultSignatures(), [DAO]: signature } });
    const events = await collect(agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed));
    expect(textOf(events)).toContain('could not verify a matching function');
    expect(wallet.realmCalls).toEqual([]);
  });

  it('refuses to prepare a function that changed after it was proposed', async () => {
    const { agent, wallet, signatures, model } = realmSetup([pick('vote')]);
    await collect(agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed));
    signatures[DAO] = 'func MustVoteOnProposalSimple(cur realm, pid int64, option string, memo string)';
    expect(textOf(await collect(agent.run({ prompt: 'yes' }, allowed)))).toContain('changed since I proposed it');
    expect(wallet.realmCalls).toEqual([]);
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it('keeps the confirmed function while a missing value is asked for, and grounds values in the user words', async () => {
    const { agent, wallet, model } = realmSetup([pick('vote'), args({ pid: '5', option: 'YES' }), args({ pid: '5', option: 'YES' })]);
    await collect(agent.run({ prompt: 'Vote on GovDAO proposal 5' }, allowed));
    const asked = textOf(await collect(agent.run({ prompt: 'yes' }, allowed)));
    // The model's YES is not the user's: the hint names what is needed.
    expect(asked).toContain('Still needed: option (string: your vote, e.g. YES or NO). Please reply with just the value.');
    expect(asked).toContain('I understood pid = 5.');
    expect(wallet.realmCalls).toEqual([]);
    await collect(agent.run({ prompt: 'option YES' }, allowed));
    expect(wallet.realmCalls).toEqual([voteCall]);
    expect(model.doGenerateCalls).toHaveLength(4);
  });

  it('asks which of several proposals is meant, then prepares the numbered one', async () => {
    const { agent, wallet, mcp } = realmSetup([pick('vote', 'reward'), args({ positionId: '12' })]);
    const first = textOf(await collect(agent.run({ prompt: 'Vote on proposal 5 or collect the reward of staking position 12' }, allowed)));
    expect(first).toMatch(/1\. Vote on a GovDAO proposal[\s\S]*2\. Collect staking rewards/);
    expect(textOf(await collect(agent.run({ prompt: 'yes' }, allowed)))).toContain('Which one?');
    expect(wallet.realmCalls).toEqual([]);
    await collect(agent.run({ prompt: '2' }, allowed));
    expect(wallet.realmCalls).toEqual([{ from: ACCOUNT, pkgPath: STAKER, func: 'CollectReward', args: [{ name: 'positionId', type: 'uint64', value: '12' }] }]);
    expect(mcp.calls.map(call => call.arguments)).toEqual([{ path: DAO }, { path: STAKER }, { path: STAKER }]);
  });

  it.each([
    ['another account', { ...allowed, account: FRIEND.address }],
    ['a run without realm calls', permission],
  ])('does not carry the proposal over to %s', async (_case, options) => {
    const { agent, wallet } = realmSetup([pick('vote'), chat, pick(), answer('Okay.')]);
    await collect(agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed));
    await collect(agent.run({ prompt: 'yes' }, options));
    expect(wallet.realmCalls).toEqual([]);
  });

  it('treats a message that names a realm as a call to that realm, without the catalog', async () => {
    const { agent, wallet, model } = realmSetup([]);
    await collect(agent.run({ prompt: `Call Ping on ${POLL}.` }, allowed));
    expect(wallet.realmCalls).toEqual([{ from: ACCOUNT, pkgPath: POLL, func: 'Ping', args: [] }]);
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  describe('a parameter with a closed set of values', () => {
    const optionChoices = [{ value: 'YES', aliases: ['agree', '찬성'] }, { value: 'NO', aliases: ['against', '반대'] }];
    const catalog: RealmAction[] = [{ ...actions[0], params: [actions[0].params![0], { name: 'option', type: 'string', hint: 'your vote', choices: optionChoices }] }, actions[1]];
    const voted = (option: string) => ({ ...voteCall, args: [voteCall.args[0], { ...voteCall.args[1], value: option }] });
    const confirm = async (request: string, steps: Step[]) => {
      const setupResult = realmSetup([pick('vote'), ...steps], { catalog });
      const proposal = textOf(await collect(setupResult.agent.run({ prompt: request }, allowed)));
      return { ...setupResult, proposal };
    };

    it('tells the user the choices and the model what the user may write for each', async () => {
      const { proposal, agent, model } = await confirm('Vote against GovDAO proposal 5', [args({ pid: '5', option: 'NO' })]);
      expect(proposal).toContain('option (string: your vote; one of YES, NO)');
      await collect(agent.run({ prompt: 'yes' }, allowed));
      expect(JSON.stringify(model.doGenerateCalls[2].prompt)).toContain('YES = agree, 찬성 | NO = against, 반대');
    });

    it.each([
      ['an alias', 'Vote against GovDAO proposal 5', 'against', 'NO'],
      ['the value in another case', 'Vote against GovDAO proposal 5', 'no', 'NO'],
      ['a Korean alias', 'GovDAO 5번 제안에 찬성 투표해줘', '찬성', 'YES'],
    ])('prepares the value the user wrote in other words, from %s', async (_case, request, written, option) => {
      const { agent, wallet } = await confirm(request, [args({ pid: '5', option: written })]);
      await collect(agent.run({ prompt: 'yes' }, allowed));
      expect(wallet.realmCalls).toEqual([voted(option)]);
    });

    it.each([
      ['a value outside the set', 'Vote against GovDAO proposal 5', 'MAYBE'],
      ['a choice the user did not write', 'Vote against GovDAO proposal 5', 'YES'],
      ['a choice when the user wrote two', 'Vote yes or against GovDAO proposal 5', 'YES'],
      ['a choice when the user wrote none', 'Vote on GovDAO proposal 5', 'YES'],
    ])('asks again instead of using %s', async (_case, request, option) => {
      const { agent, wallet } = await confirm(request, [args({ pid: '5', option })]);
      const asked = textOf(await collect(agent.run({ prompt: 'yes' }, allowed)));
      expect(asked).toContain('option (string: your vote; one of YES, NO)');
      expect(wallet.realmCalls).toEqual([]);
    });

    it('takes a yes as the value once the function is confirmed', async () => {
      const { agent, wallet, model } = await confirm('Vote on GovDAO proposal 5', [args({ pid: '5', option: 'YES' }), args({ pid: '5', option: 'YES' })]);
      await collect(agent.run({ prompt: 'yes' }, allowed));
      expect(wallet.realmCalls).toEqual([]);
      await collect(agent.run({ prompt: 'yes' }, allowed));
      expect(wallet.realmCalls).toEqual([voted('YES')]);
      expect(model.doGenerateCalls).toHaveLength(4);
    });
  });

  describe('a realm with hundreds of functions', () => {
    // GnoSwap's staker lists 370 functions: well past what a model is handed, and read whole by code.
    const crowd = Array.from({ length: 370 }, (_, i) => ({ name: `Other${i}`, signature: `func Other${i}(cur realm, value int64)` }));
    const staker: RealmAction = { id: 'vote', title: 'Vote on a GovDAO proposal', description: 'Casts your vote.', path: DAO, func: 'MustVoteOnProposalSimple',
      params: [{ name: 'pid', type: 'int64' }, { name: 'option', type: 'string' }] };
    const bigSetup = (steps: Step[]) => setup(steps, { intent: { kind: 'call' }, walletOptions: { callRealm: true }, realmCatalog: createRealmCatalog([staker]),
      tools: [{ name: 'get_realm_info', respond: ({ path }) => ({ path, functions: [...crowd, { name: 'MustVoteOnProposalSimple', signature: voteSignature }] }) }] });

    it('proposes and prepares a function of a realm whose index is far over the read limit', async () => {
      const { agent, wallet, model } = bigSetup([pick('vote'), args({ pid: '5', option: 'YES' })]);
      const events = await collect(agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed));
      expect(textOf(events)).toContain('Vote on a GovDAO proposal');
      await collect(agent.run({ prompt: 'yes' }, allowed));
      expect(wallet.realmCalls).toEqual([voteCall]);
      // No model call carries the index.
      expect(JSON.stringify(model.doGenerateCalls.map(call => call.prompt))).not.toContain('Other200');
    });

    it('lists only the function in question when it shows the read, not the whole index', async () => {
      const { agent } = bigSetup([pick('vote')]);
      const events = await collect(agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed));
      const read = events.find(event => event.type === 'tool-result' && event.name === 'get_realm_info');
      expect(read).toMatchObject({ output: { value: { untrustedData: { omittedFunctions: 370, functions: [{ name: 'MustVoteOnProposalSimple' }] } } } });
    });

    it('still refuses the same index when a model asks for it', async () => {
      const { agent, mcp } = setup([call('get_realm_info', { path: DAO })], {
        intent: { kind: 'lookup', requests: [{ target: 'other', query: 'Show the functions of the realm.' }] }, selection: ['get_realm_info'],
        tools: [{ name: 'get_realm_info', respond: ({ path }) => ({ path, functions: [...crowd, { name: 'MustVoteOnProposalSimple', signature: voteSignature }] }) }],
      });
      const events = await collect(agent.run({ prompt: `Show the functions of ${DAO}.` }, allowed));
      expect(events).toContainEqual(expect.objectContaining({ type: 'tool-result', name: 'get_realm_info', output: { kind: 'denied', code: 'MCP_RESULT_TOO_LARGE' } }));
      expect(mcp.calls.length).toBeGreaterThan(0);
    });
  });

  describe('a pick that is not what the user asked for', () => {
    const WUG = 'gno.land/r/gnoland/wugnot';
    const unwrap: RealmAction = { id: 'unwrap', title: 'Unwrap wGNOT into GNOT', description: 'Turns wrapped GNOT back into GNOT.', path: WUG, func: 'Withdraw',
      params: [{ name: 'amount', type: 'int64' }], keywords: ['unwrap', 'wgnot', 'wrapped', '언랩'] };
    const plain: RealmAction = { ...unwrap, id: 'plain', keywords: undefined };
    const index: FakeOnblocTool = { name: 'get_realm_info', respond: ({ path }) => ({ path, functions: [{ name: 'Withdraw', signature: 'func Withdraw(cur realm, amount int64)' }] }) };
    const withUnwrap = (steps: Step[], { intent = { kind: 'chat' } as RequestIntent, catalog = [unwrap], realmFit }: { intent?: RequestIntent; catalog?: RealmAction[]; realmFit?: (system: string, userText: string) => boolean | 'not JSON' } = {}) =>
      setup(steps, { intent, tools: [index], walletOptions: { callRealm: true }, realmCatalog: createRealmCatalog(catalog), realmFit });

    it('is never offered to the model, nor fit-checked or read, when no keyword of it is in the request (a swap is not an unwrap)', async () => {
      const { agent, fitChecks, mcp, model, wallet } = withUnwrap([answer('I cannot swap tokens.')]);
      expect(textOf(await collect(agent.run({ prompt: 'exchange my GNOT into GNS' }, allowed)))).toBe('I cannot swap tokens.');
      // The classification and the answer: no pick was asked for.
      expect(model.doGenerateCalls).toHaveLength(2);
      expect(fitChecks).toEqual([]);
      expect(mcp.calls).toEqual([]);
      expect(wallet.realmCalls).toEqual([]);
    });

    it('is dropped when the check of the action alone says it does not fit, even with a keyword in the request', async () => {
      const { agent, fitChecks, mcp } = withUnwrap([pick('unwrap'), answer('That is a different thing.')], { realmFit: () => false });
      expect(textOf(await collect(agent.run({ prompt: 'wrapped tokens confuse me, what is wGNOT?' }, allowed)))).toBe('That is a different thing.');
      expect(fitChecks).toHaveLength(1);
      expect(mcp.calls).toEqual([]);
    });

    it.each([false, 'not JSON'] as const)('is dropped when the check answers %j, and the call route says nothing matched', async verdict => {
      const diagnostics: TurnDiagnostic[] = [];
      const { agent, mcp } = withUnwrap([pick('unwrap')], { intent: { kind: 'call' }, realmFit: () => verdict });
      const events = await collect(agent.run({ prompt: 'unwrap it' }, { ...allowed, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
      expect(textOf(events)).toContain("couldn't find a matching action");
      expect(mcp.calls).toEqual([]);
      expect(diagnostics[0]).toMatchObject({ realm: 'rejected' });
    });

    it('is proposed when a keyword is there and the check agrees, and the check sees that action only', async () => {
      const { agent, fitChecks } = withUnwrap([pick('unwrap')], { intent: { kind: 'call' }, catalog: [unwrap, actions[0]] });
      const proposal = textOf(await collect(agent.run({ prompt: 'Unwrap 5000000 wGNOT' }, allowed)));
      expect(proposal).toContain('Unwrap wGNOT into GNOT');
      expect(fitChecks).toHaveLength(1);
      expect(fitChecks[0].system).toContain('Unwrap wGNOT into GNOT - Turns wrapped GNOT back into GNOT.');
      expect(fitChecks[0].system).not.toContain('GovDAO');
      // The host's words for the action reach the check, the other action's do not.
      expect(fitChecks[0].system).toContain('unwrap, wgnot, wrapped, 언랩');
      expect(fitChecks[0].system).not.toContain('proposal');
      expect(fitChecks[0].userText).toBe('Unwrap 5000000 wGNOT');
    });

    it('matches a Korean keyword inside a longer word, and an English one in any case', async () => {
      for (const prompt of ['wGNOT 5000000 언랩해줘', 'UNWRAP 5000000']) {
        const { agent, fitChecks } = withUnwrap([pick('unwrap')], { intent: { kind: 'call' } });
        expect(textOf(await collect(agent.run({ prompt }, allowed)))).toContain('Unwrap wGNOT into GNOT');
        expect(fitChecks).toHaveLength(1);
      }
    });

    it('is still checked by the model when the entry names no keywords', async () => {
      const { agent, fitChecks } = withUnwrap([pick('plain')], { intent: { kind: 'call' }, catalog: [plain], realmFit: () => false });
      expect(textOf(await collect(agent.run({ prompt: 'anything at all' }, allowed)))).toContain("couldn't find a matching action");
      expect(fitChecks).toHaveLength(1);
    });

    it('is proposed when the router said prepare and the parser has no transfer or approval to complete', async () => {
      const { agent, model, wallet } = withUnwrap([proposal({ operation: 'clarification', question: 'Which asset?' }), pick('unwrap')], { intent: prepare });
      const text = textOf(await collect(agent.run({ prompt: 'Unwrap 5000000 wGNOT' }, allowed)));
      expect(text).toContain('Unwrap wGNOT into GNOT');
      expect(text).not.toContain('Which asset?');
      expect(wallet.realmCalls).toEqual([]);
      // Classification, the parser, one pick.
      expect(model.doGenerateCalls).toHaveLength(3);
    });

    it('still asks the parser question, with no extra call, when no keyword of the catalog is in the request', async () => {
      const { agent, model } = withUnwrap([proposal({ operation: 'clarification', question: 'Which asset?' })], { intent: prepare });
      expect(textOf(await collect(agent.run({ prompt: 'Send 1 to carol' }, allowed)))).toBe('Which asset?');
      // Classification and the parser: the catalog costs nothing.
      expect(model.doGenerateCalls).toHaveLength(2);
    });
  });

  describe('for a request the router sent to chat', () => {
    // Routing is the fixed classifier's: the catalog is only consulted afterwards, so no other route changes.
    it.each(['chat', 'clarification'] as const)('proposes a catalog function instead of answering (%s)', async kind => {
      const { agent, wallet, model } = realmSetup([pick('vote'), args({ pid: '5', option: 'YES' })], { intent: { kind } });
      const first = textOf(await collect(agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed)));
      expect(first).toContain('Vote on a GovDAO proposal');
      expect(model.doGenerateCalls).toHaveLength(2);
      await collect(agent.run({ prompt: 'yes' }, allowed));
      expect(wallet.realmCalls).toEqual([voteCall]);
    });

    it('answers as before when no catalog function fits, with one extra call to look', async () => {
      const { agent, wallet, model, mcp } = realmSetup([pick(), answer('Hello there.')], { intent: { kind: 'chat' } });
      const events = await collect(agent.run({ prompt: 'Hi!' }, allowed));
      expect(textOf(events)).toBe('Hello there.');
      expect(wallet.realmCalls).toEqual([]);
      expect(mcp.calls).toEqual([]);
      expect(model.doGenerateCalls).toHaveLength(3);
    });

    it('answers as before when the selection is malformed; on the call route it says it could not tell', async () => {
      const chatted = realmSetup([answer('not JSON'), answer('Hello there.')], { intent: { kind: 'chat' } });
      expect(textOf(await collect(chatted.agent.run({ prompt: 'Hi!' }, allowed)))).toBe('Hello there.');
      const called = realmSetup([answer('not JSON')]);
      const events = await collect(called.agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed));
      expect(textOf(events)).toContain("couldn't work out which action");
      expect(called.wallet.realmCalls).toEqual([]);
    });

    it('answers as before when the catalog function cannot be verified', async () => {
      const { agent } = realmSetup([pick('vote'), answer('Sorry, I cannot do that.')], { intent: { kind: 'chat' }, signatures: { ...defaultSignatures(), [DAO]: 'func Other(cur realm)' } });
      expect(textOf(await collect(agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed)))).toContain('Sorry, I cannot do that.');
    });

    it.each([
      ['without realm calls', permission],
      ['without an account', { allowTransactionPreparation: true, allowRealmCalls: true }],
      ['without preparation', { account: ACCOUNT, allowRealmCalls: true }],
    ])('does not look at the catalog %s', async (_case, options) => {
      const { agent, model, mcp } = realmSetup([answer('Hello there.')], { intent: { kind: 'chat' } });
      expect(textOf(await collect(agent.run({ prompt: 'Hi!' }, options)))).toBe('Hello there.');
      expect(model.doGenerateCalls).toHaveLength(2);
      expect(mcp.calls).toEqual([]);
    });

    it.each(['explanation', 'prepare'] as const)('leaves the %s route alone', async kind => {
      const { agent, mcp } = realmSetup([answer('Fine.'), answer('Fine.')], { intent: { kind } });
      await collect(agent.run({ prompt: 'Vote YES on GovDAO proposal 5' }, allowed));
      expect(mcp.calls).toEqual([]);
    });
  });
});

describe('dry run of a prepared transaction', () => {
  const ask = (text: string, walletOptions: FakeWalletOptions) => {
    const result = setup([send], { intent: prepare, walletOptions });
    return { ...result, run: async () => collect(result.agent.run({ prompt: text }, permission)) };
  };

  it.each([
    ['English', `Send 1 GNOT to ${RECIPIENT}`, 'Dry run: it would succeed (gas used 396457, total cost 178800; amounts in base units).'],
    ['Korean', `${RECIPIENT} 주소로 1 GNOT 보내줘`, '사전 시뮬레이션: 성공 예상 (가스 사용량 396457, 총 비용 178800; 금액은 기본 단위).'],
  ])('tells the user what the dry run showed (%s)', async (_language, text, line) => {
    const { run, prepared } = ask(text, { simulate: { ok: true, gasUsed: '396457', totalCost: '178800' } });
    const events = await run();
    expect(textOf(events)).toContain(line);
    expect(prepared).toHaveLength(1);
  });

  it('prepares nothing and says why when the dry run fails', async () => {
    const { run, prepared, wallet } = ask(`Send 1 GNOT to ${RECIPIENT}`, { simulate: { ok: false, reason: 'insufficient fee' } });
    const events = await run();
    expect(textOf(events)).toContain('Transaction preparation failed: A dry run shows the transaction would fail: insufficient fee');
    expect(prepared).toEqual([]);
    expect(wallet.simulated.count).toBe(1);
  });

  it('still prepares, and says the dry run was unavailable, when the wallet cannot run it', async () => {
    const { run, prepared } = ask(`Send 1 GNOT to ${RECIPIENT}`, { simulate: new Error('rpc down') });
    expect(textOf(await run())).toContain('Dry run unavailable');
    expect(prepared).toHaveLength(1);
  });

  it('says nothing about a dry run when the wallet has none', async () => {
    const { run } = ask(`Send 1 GNOT to ${RECIPIENT}`, {});
    expect(textOf(await run())).not.toContain('Dry run');
  });
});

describe('a chain of two catalog actions, prepared one at a time', () => {
  const GNS = 'gno.land/r/gnoswap/gns';
  const VAULT = 'gno.land/r/demo/gnsvault';
  const SPENDER = FRIEND.address;
  const allow = 'func Approve(cur realm, spender address, amount int64)';
  const deposit = 'func Deposit(cur realm, amount int64)';
  const actions: RealmAction[] = [
    { id: 'allow', title: 'Allow the vault to use your GNS', description: 'The first step of a deposit.', path: GNS, func: 'Approve',
      params: [{ name: 'spender', type: 'address', preset: SPENDER }, { name: 'amount', type: 'int64', hint: 'the amount in base units' }] },
    { id: 'deposit', title: 'Deposit GNS into the vault', description: 'Moves the allowed GNS.', path: VAULT, func: 'Deposit', needs: 'allow',
      params: [{ name: 'amount', type: 'int64', hint: 'the amount in base units' }] },
  ];
  const allowed = { ...permission, allowRealmCalls: true };
  const pick = (...ids: string[]) => answer(JSON.stringify({ ids }));
  const args = (values: Record<string, string>) => answer(JSON.stringify({ kind: 'args', args: values }));
  const chat = answer(intentReplyText({ kind: 'chat' }));
  const signatures = (): Record<string, string> => ({ [GNS]: allow, [VAULT]: deposit });
  function chainSetup(steps: Step[], { sigs = signatures(), intent = { kind: 'call' } as RequestIntent }: { sigs?: Record<string, string>; intent?: RequestIntent } = {}) {
    const info: FakeOnblocTool = { name: 'get_realm_info', respond: ({ path }) => ({
      path, functions: sigs[String(path)] ? [{ name: /^func (\w+)/.exec(sigs[String(path)])![1], signature: sigs[String(path)] }] : [] }) };
    return setup(steps, { intent, tools: [info], walletOptions: { callRealm: true }, realmCatalog: createRealmCatalog(actions) });
  }
  const approveCall = { from: ACCOUNT, pkgPath: GNS, func: 'Approve', args: [
    { name: 'spender', type: 'address', value: SPENDER }, { name: 'amount', type: 'int64', value: '5' },
  ] };
  const depositCall = { from: ACCOUNT, pkgPath: VAULT, func: 'Deposit', args: [{ name: 'amount', type: 'int64', value: '5' }] };

  it.each([
    ['English', 'Deposit 5 into the vault', 'yes', ['This takes 2 steps, one at a time: 1) Allow the vault to use your GNS, 2) Deposit GNS into the vault', 'Set by this action: spender', 'Next step (2/2): Deposit GNS into the vault']],
    ['Korean', '금고에 5 예치해줘', '네', ['2단계로 진행합니다: 1) Allow the vault to use your GNS, 2) Deposit GNS into the vault', '이 작업이 정하는 값: spender', '다음 단계 (2/2): Deposit GNS into the vault']],
  ])('proposes the whole chain, prepares the first step, offers the second, and prepares it only on a new yes (%s)', async (_language, request, yes, [chain, preset, next]) => {
    const { agent, wallet, mcp, model } = chainSetup([pick('deposit'), args({ amount: '5' }), args({ amount: '5' })]);
    const proposal = textOf(await collect(agent.run({ prompt: request }, allowed)));
    expect(proposal).toContain(chain);
    expect(proposal).toContain(`${preset} = ${SPENDER}`);
    // Both steps are verified before anything is proposed.
    expect(mcp.calls.map(call => call.arguments)).toEqual([{ path: GNS }, { path: VAULT }]);
    expect(wallet.realmCalls).toEqual([]);

    const first = textOf(await collect(agent.run({ prompt: yes }, allowed)));
    expect(wallet.realmCalls).toEqual([approveCall]);
    expect(first).toContain(next);
    expect(first).toContain(`${VAULT}.Deposit(amount int64)`);

    const second = textOf(await collect(agent.run({ prompt: yes }, allowed)));
    expect(wallet.realmCalls).toEqual([approveCall, depositCall]);
    expect(second).not.toContain('Next step');
    // Classification, selection and one extraction per step: a yes is never classified.
    expect(model.doGenerateCalls).toHaveLength(4);
  });

  it('proposes one chain, not the step it already contains, when the model picks both', async () => {
    const { agent } = chainSetup([pick('allow', 'deposit')]);
    const proposal = textOf(await collect(agent.run({ prompt: 'Deposit 5 into the vault' }, allowed)));
    expect(proposal).toContain('Did you mean this? Allow the vault to use your GNS');
    expect(proposal).toContain('This takes 2 steps');
    expect(proposal).not.toContain('Which of these');
  });

  it('proposes the first step alone when only that is picked', async () => {
    const { agent, wallet } = chainSetup([pick('allow'), args({ amount: '5' })]);
    const proposal = textOf(await collect(agent.run({ prompt: 'Allow the vault to use 5 of my GNS' }, allowed)));
    expect(proposal).not.toContain('This takes 2 steps');
    const done = textOf(await collect(agent.run({ prompt: 'yes' }, allowed)));
    expect(wallet.realmCalls).toEqual([approveCall]);
    expect(done).not.toContain('Next step');
  });

  it('checks the fit of the action that was asked for, not of the step it needs first', async () => {
    const { agent, fitChecks } = chainSetup([pick('allow', 'deposit')]);
    await collect(agent.run({ prompt: 'Deposit 5 into the vault' }, allowed));
    expect(fitChecks).toHaveLength(1);
    expect(fitChecks[0].system).toContain('Deposit GNS into the vault');
  });

  it('prepares nothing more when the user declines the second step, and a later yes confirms nothing', async () => {
    const { agent, wallet } = chainSetup([pick('deposit'), args({ amount: '5' }), chat, pick(), answer('Okay.')]);
    await collect(agent.run({ prompt: 'Deposit 5 into the vault' }, allowed));
    await collect(agent.run({ prompt: 'yes' }, allowed));
    expect(textOf(await collect(agent.run({ prompt: 'no' }, allowed)))).toContain('Nothing was prepared');
    await collect(agent.run({ prompt: 'yes' }, allowed));
    expect(wallet.realmCalls).toEqual([approveCall]);
  });

  it('drops the second step when the user moves on to something else', async () => {
    const { agent, wallet } = chainSetup([pick('deposit'), args({ amount: '5' }), chat, pick(), answer('You are welcome.'), chat, pick(), answer('Okay.')]);
    await collect(agent.run({ prompt: 'Deposit 5 into the vault' }, allowed));
    await collect(agent.run({ prompt: 'yes' }, allowed));
    await collect(agent.run({ prompt: 'thanks!' }, allowed));
    await collect(agent.run({ prompt: 'yes' }, allowed));
    expect(wallet.realmCalls).toEqual([approveCall]);
  });

  it('does not offer the second step when the first is refused', async () => {
    const refusing = setup([pick('deposit'), args({ amount: '5' })], { intent: { kind: 'call' }, walletOptions: { callRealm: true, failWith: new WalletError('invalid_argument', 'Not allowed') },
      tools: [{ name: 'get_realm_info', respond: ({ path }) => ({ path, functions: [{ name: path === GNS ? 'Approve' : 'Deposit', signature: path === GNS ? allow : deposit }] }) }],
      realmCatalog: createRealmCatalog(actions) });
    await collect(refusing.agent.run({ prompt: 'Deposit 5 into the vault' }, allowed));
    const refused = textOf(await collect(refusing.agent.run({ prompt: 'yes' }, allowed)));
    expect(refused).toContain('Transaction preparation failed');
    expect(refused).not.toContain('Next step');
    expect(refusing.prepared).toEqual([]);
  });

  it('proposes nothing when the second step does not verify on chain', async () => {
    const { agent, wallet } = chainSetup([pick('deposit')], { sigs: { ...signatures(), [VAULT]: 'func Deposit(cur realm, amount string)' } });
    expect(textOf(await collect(agent.run({ prompt: 'Deposit 5 into the vault' }, allowed)))).toContain('could not verify a matching function');
    expect(wallet.realmCalls).toEqual([]);
  });

  it('never takes a value the catalog set from the model or the user', async () => {
    const { agent, wallet } = chainSetup([pick('deposit'), args({ amount: '5', spender: RECIPIENT })]);
    await collect(agent.run({ prompt: `Deposit 5 into the vault, allow ${RECIPIENT}` }, allowed));
    const asked = textOf(await collect(agent.run({ prompt: 'yes' }, allowed)));
    expect(asked).toContain('amount (int64: the amount in base units)');
    expect(asked).not.toContain('spender');
    expect(wallet.realmCalls).toEqual([]);
  });

  it('records each step as prepared in the diagnostics', async () => {
    const { agent } = chainSetup([pick('deposit'), args({ amount: '5' }), args({ amount: '5' })]);
    const seen: TurnDiagnostic[] = [];
    for (const prompt of ['Deposit 5 into the vault', 'yes', 'yes']) await collect(agent.run({ prompt }, { ...allowed, onDiagnostic: diagnostic => { seen.push(diagnostic); } }));
    expect(seen.map(({ realm }) => realm)).toEqual(['proposed', 'prepared', 'prepared']);
  });
});

describe('turn diagnostics of the realm flow, refusals and failures', () => {
  const DAO = 'gno.land/r/gov/dao';
  const signature = 'func MustVoteOnProposalSimple(cur realm, pid int64, option string)';
  const catalog = createRealmCatalog([{ id: 'vote', title: 'Vote on a proposal', description: 'Casts a vote.', path: DAO, func: 'MustVoteOnProposalSimple',
    params: [{ name: 'pid', type: 'int64' }, { name: 'option', type: 'string' }] }]);
  const allowed = { ...permission, allowRealmCalls: true };
  const pick = (...ids: string[]) => answer(JSON.stringify({ ids }));
  const args = (values: Record<string, string>) => answer(JSON.stringify({ kind: 'args', args: values }));
  const info = (signatures: Record<string, string> = { [DAO]: signature }): FakeOnblocTool => ({ name: 'get_realm_info', respond: ({ path }) => ({
    path, functions: signatures[String(path)] ? [{ name: 'MustVoteOnProposalSimple', signature: signatures[String(path)] }] : [] }) });

  /** Runs the turns in order and returns the diagnostics of each. */
  async function turns(steps: Step[], prompts: string[], { intent = { kind: 'call' } as RequestIntent, signatures, realmCatalog = catalog }: { intent?: RequestIntent; signatures?: Record<string, string>; realmCatalog?: RealmCatalog } = {}) {
    const { agent, wallet } = setup(steps, { intent, tools: [info(signatures)], walletOptions: { callRealm: true }, realmCatalog });
    const diagnostics: TurnDiagnostic[] = [];
    for (const prompt of prompts) await collect(agent.run({ prompt }, { ...allowed, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    return { diagnostics, wallet };
  }

  it('follows a realm action from proposal to the prepared call', async () => {
    const { diagnostics } = await turns([pick('vote'), args({ pid: '5', option: 'YES' })], ['Vote YES on proposal 5', 'yes']);
    expect(diagnostics.map(({ realm }) => realm)).toEqual(['proposed', 'prepared']);
    expect(diagnostics.every(({ outcome }) => outcome === 'complete')).toBe(true);
  });

  it('records a refusal, a missing value, an unknown action and an unverifiable one', async () => {
    expect((await turns([pick('vote')], ['Vote YES on proposal 5', 'no'])).diagnostics.map(({ realm }) => realm)).toEqual(['proposed', 'declined']);
    expect((await turns([pick('vote'), args({ pid: '5', option: 'YES' })], ['Vote on proposal 5', 'yes'])).diagnostics.map(({ realm }) => realm)).toEqual(['proposed', 'asked_values']);
    expect((await turns([pick()], ['Swap everything'])).diagnostics[0].realm).toBe('not_found');
    expect((await turns([pick('vote')], ['Vote YES on proposal 5'], { signatures: {} })).diagnostics[0].realm).toBe('unverified');
    expect((await turns([answer('not JSON')], ['Vote YES on proposal 5'])).diagnostics[0].realm).toBe('unclear');
  });

  it('records a function that changed between the proposal and the confirmation', async () => {
    const signatures: Record<string, string> = { [DAO]: signature };
    const { agent } = setup([pick('vote')], { intent: { kind: 'call' }, tools: [{ name: 'get_realm_info', respond: ({ path }) => ({
      path, functions: [{ name: 'MustVoteOnProposalSimple', signature: signatures[String(path)] }] }) }], walletOptions: { callRealm: true }, realmCatalog: catalog });
    const diagnostics: TurnDiagnostic[] = [];
    const run = (prompt: string) => collect(agent.run({ prompt }, { ...allowed, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    await run('Vote YES on proposal 5');
    signatures[DAO] = `${signature.slice(0, -1)}, memo string)`;
    await run('yes');
    expect(diagnostics.map(({ realm }) => realm)).toEqual(['proposed', 'changed']);
  });

  describe('on the chat route, the catalog being only a fallback', () => {
    const keyworded = createRealmCatalog([{ id: 'vote', title: 'Vote on a proposal', description: 'Casts a vote.', path: DAO, func: 'MustVoteOnProposalSimple',
      params: [{ name: 'pid', type: 'int64' }, { name: 'option', type: 'string' }], keywords: ['vote'] }]);
    const chat = { kind: 'chat' } as const;

    it('records nothing when no entry matched the words, so a greeting is not a miss', async () => {
      const { diagnostics } = await turns([answer('Hello there.')], ['Hi!'], { intent: chat, realmCatalog: keyworded });
      expect(diagnostics[0]).toMatchObject({ route: 'chat', outcome: 'complete' });
      expect(diagnostics[0]).not.toHaveProperty('realm');
    });

    it('records where the catalog said no when an entry matched the words, to tell a miss from a request that never looked', async () => {
      const miss = await turns([pick(), answer('I cannot do that.')], ['Vote YES on proposal 5'], { intent: chat, realmCatalog: keyworded });
      expect(miss.diagnostics[0]).toMatchObject({ route: 'chat', realm: 'not_found' });
      const unclear = await turns([answer('not JSON'), answer('I cannot do that.')], ['Vote YES on proposal 5'], { intent: chat, realmCatalog: keyworded });
      expect(unclear.diagnostics[0]).toMatchObject({ route: 'chat', realm: 'unclear' });
    });
  });

  it.each([
    [{ ok: true, gasUsed: '1' } as const, { simulation: 'ok' }],
    [new Error('rpc down'), { simulation: 'unavailable' }],
    [{ ok: false, reason: 'insufficient fee' } as const, { simulation: 'failed', refusal: 'simulation_failed' }],
  ])('records the dry run (%#) without its words', async (simulate, expected) => {
    const { agent } = setup([send], { intent: prepare, walletOptions: { simulate } });
    const diagnostics: TurnDiagnostic[] = [];
    await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}` }, { ...permission, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(diagnostics[0]).toMatchObject(expected);
    expect(JSON.stringify(diagnostics)).not.toContain('insufficient fee');
  });

  it("records the wallet's refusal code, not its message", async () => {
    const { agent } = setup([send], { intent: prepare, walletOptions: { failWith: new WalletError('insufficient_balance', 'Only 3 GNOT in g1secret') } });
    const diagnostics: TurnDiagnostic[] = [];
    await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}` }, { ...permission, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(diagnostics[0]).toMatchObject({ refusal: 'insufficient_balance' });
    expect(JSON.stringify(diagnostics)).not.toContain('g1secret');
  });

  it('records the code of the error a turn failed with', async () => {
    const { agent } = setup([], { classificationText: 'not JSON' });
    const diagnostics: TurnDiagnostic[] = [];
    await expect(collect(agent.run({ prompt: 'Read data.' }, { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }))).rejects.toThrow();
    expect(diagnostics).toEqual([expect.objectContaining({ outcome: 'error', errorCode: 'AGENT_INTENT_INVALID' })]);
  });

  it('lets a lookup say it could not be completed when the model gives no valid tool selection', async () => {
    const { agent, mcp } = setup([answer('not JSON')], { intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }] } });
    const diagnostics: TurnDiagnostic[] = [];
    const events = await collect(agent.run({ prompt: 'List my recent transactions.' }, { account: ACCOUNT, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(textOf(events)).toContain('Unable to complete the requested lookup');
    expect(mcp.calls).toEqual([]);
    expect(diagnostics).toEqual([expect.objectContaining({ route: 'lookup', outcome: 'selection_invalid', selection: 'selection_invalid' })]);
  });
});

describe('conversation continuity and library contract', () => {
  it('reads a new lookup instead of re-asking after a clarification', async () => {
    const { agent, prepared } = setup([
      proposal({ operation: 'clarification', question: 'What amount?' }), answer(intentReplyText(native)),
    ], { intent: prepare });
    await collect(agent.run({ prompt: `Send GNOT to ${RECIPIENT}` }, permission));
    const events = await collect(agent.run({ prompt: 'show my GNOT balance' }, permission));
    expect(textOf(events)).toContain('42 GNOT');
    expect(prepared).toEqual([]);
  });
  it('keeps a cancel word from answering a pending clarification', async () => {
    const { agent, wallet } = setup([
      proposal({ operation: 'clarification', question: 'What amount?' }), answer(intentReplyText({ kind: 'chat' })), answer('Okay.'),
    ], { intent: prepare });
    await collect(agent.run({ prompt: `Send GNOT to ${RECIPIENT}` }, permission));
    const events = await collect(agent.run({ prompt: '취소' }, permission));
    expect(textOf(events)).toContain('Okay.');
    expect(wallet.calls).toEqual([]);
  });
  it('matches a Korean contact name followed by a particle', async () => {
    const { agent, prepared, wallet } = setup([proposal({ ...transferProposal, recipient: '민수' })], { intent: prepare });
    wallet.getContacts = async () => [{ alias: '민수', address: FRIEND.address }];
    await collect(agent.run({ prompt: '민수에게 1 GNOT 보내줘' }, permission));
    expect(prepared).toHaveLength(1);
  });
  it('fails early and clearly when the window cannot hold the routing instructions', async () => {
    const { agent, model } = setup([], { contextTokens: 4096 });
    await expect(collect(agent.run({ prompt: 'hi' }, { account: ACCOUNT }))).rejects.toMatchObject({ code: 'AGENT_CONTEXT_LIMIT' });
    expect(model.doGenerateCalls).toEqual([]);
  });
  it('rejects a second turn while one runs, then lets go of an abandoned one after its deadline', async () => {
    const { agent } = setup([answer(intentReplyText(native))], { budget: { timeoutMs: 30 } });
    const abandoned = agent.run({ prompt: 'Balance?' }, { account: ACCOUNT });
    await abandoned.next();
    await expect(collect(agent.run({ prompt: 'Again?' }, { account: ACCOUNT }))).rejects.toMatchObject({ code: 'AGENT_TURN_ACTIVE' });
    // Move the clock past the deadline instead of waiting for it.
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    try {
      expect(textOf(await collect(agent.run({ prompt: 'Again?' }, { account: ACCOUNT })))).toContain('42 GNOT');
    } finally {
      clock.mockRestore();
    }
  });
  it('gives every agent its own operation ids', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 2; index++) {
      const { agent, harness } = setup([]);
      const startRun = harness.startRun.bind(harness);
      jest.spyOn(harness, 'startRun').mockImplementation(options => { ids.push(options.operationId); return startRun(options); });
      await collect(agent.run({ prompt: 'Balance?' }, { account: ACCOUNT }));
    }
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
  it('hands the model only generation options, not host or agent state', async () => {
    const { agent, llm } = setup([answer('Hello!')], { intent: { kind: 'chat' } });
    const generate = jest.spyOn(llm, 'generate');
    await collect(agent.run({ prompt: 'Hi' }, { account: ACCOUNT, allowTransactionPreparation: true }));
    for (const [, options] of generate.mock.calls) {
      expect(Object.keys(options ?? {}).filter(key => !['signal', 'contextTokens', 'onContextCompacted', 'loop'].includes(key))).toEqual([]);
    }
  });
});

describe('negative amount refusal', () => {
  it.each([
    ['Send -5 GNOT to carol', true],
    ['Show my transfer history from block 100 - 200', false],
  ])('%s', async (prompt, refused) => {
    const { agent, mcp } = setup([call('list_account_transactions', { limit: 5 })], {
      intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List recent transactions.' }] }, selection: ['list_account_transactions'],
    });
    const events = await collect(agent.run({ prompt }, permission));
    expect(textOf(events).includes('cannot be negative')).toBe(refused);
    expect(mcp.calls).toHaveLength(refused ? 0 : 1);
  });
});

describe('a swap handed to the host', () => {
  const chat: RequestIntent = { kind: 'chat' };
  const read = (from: string | null, to: string | null, amount: string | null = null) => answer(JSON.stringify({ from, to, amount }));
  const swapping = { provider: 'GnoSwap', tokens: ['GNOT', 'GNS'] };
  // `swap: null` is a host without a swap screen (undefined would take the default).
  const run = async (prompt: string, steps: Step[], { swap = swapping as typeof swapping | null, intent = chat as RequestIntent, options = permission as typeof permission & { onDiagnostic?: (diagnostic: TurnDiagnostic) => void } } = {}) => {
    const built = setup(steps, { intent, swap: swap ?? undefined });
    return { ...built, events: await collect(built.agent.run({ prompt }, options)) };
  };

  it('hands the swap over as a hand-off action: the pair and the amount, and the exchange; no transaction', async () => {
    const { actions } = await run('Swap 1 GNOT for GNS', [read('GNOT', 'GNS', '1')]);
    expect(actions).toEqual([{ kind: 'handoff', component: 'swap', provider: 'GnoSwap', request: { from: 'GNOT', to: 'GNS', amount: '1' } }]);
  });

  it('hands a transfer over as an action with its unsigned transaction', async () => {
    const { agent, actions, prepared } = setup([proposal({ operation: 'transfer', recipient: RECIPIENT, asset: { kind: 'symbol', value: 'GNOT' }, amount: { kind: 'exact', value: '1' } })], { intent: prepare });
    await collect(agent.run({ prompt: `Send 1 GNOT to ${RECIPIENT}` }, permission));
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ kind: 'transaction', summary: { type: 'transfer', to: RECIPIENT, amount: '1', token: 'GNOT' } });
    expect(actions[0]).toHaveProperty('tx');
    expect(prepared).toHaveLength(1);
  });

  it.each([
    ['Swap 1 GNOT for GNS', "Opening GnoSwap's swap screen: 1 GNOT → GNS", 'nothing has been swapped'],
    ['1 GNOT를 GNS로 바꿔줘', 'GnoSwap 스왑 화면을 엽니다: 1 GNOT → GNS', '아직 아무것도 스왑되지 않았습니다'],
  ])('opens the host swap screen with what was asked, and says nothing was swapped yet (%s)', async (prompt, says, notSwapped) => {
    const diagnostics: TurnDiagnostic[] = [];
    const { events, swaps, model, prepared } = await run(prompt, [read('GNOT', 'GNS', '1')], { options: { ...permission, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } } });
    expect(swaps).toEqual([{ from: 'GNOT', to: 'GNS', amount: '1' }]);
    expect(textOf(events)).toContain(says);
    expect(textOf(events).toLowerCase()).toContain(notSwapped.toLowerCase());
    expect(prepared).toEqual([]);
    // The classification and one reading of the request: the reply is written by code.
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(diagnostics[0]).toMatchObject({ swap: 'opened' });
  });

  it('hands the screen no amount when none was written, and the symbols as the screen lists them', async () => {
    const { swaps } = await run('swap my gns into gnot', [read('gns', 'gnot')]);
    expect(swaps).toEqual([{ from: 'GNS', to: 'GNOT' }]);
  });

  it('is offered from a prepare request whose parser has nothing to complete', async () => {
    const { swaps, events } = await run('Swap 1 GNOT for GNS', [proposal({ operation: 'clarification', question: 'Which asset?' }), read('GNOT', 'GNS', '1')], { intent: prepare });
    expect(swaps).toEqual([{ from: 'GNOT', to: 'GNS', amount: '1' }]);
    expect(textOf(events)).not.toContain('Which asset?');
  });

  describe('asks instead of guessing', () => {
    const asked = async (prompt: string, reading: Step) => {
      const diagnostics: TurnDiagnostic[] = [];
      const result = await run(prompt, [reading], { options: { ...permission, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } } });
      expect(result.swaps).toEqual([]);
      expect(diagnostics[0]).toMatchObject({ swap: 'asked' });
      return textOf(result.events);
    };

    it('when no word says which token is given', async () => {
      expect(await asked('swap GNOT/GNS', read('GNOT', 'GNS'))).toContain('Which token do you give');
      expect(await asked('GNOT GNS 스왑해줘', read('GNOT', 'GNS'))).toContain('어떤 토큰을 주고');
    });

    it('when an amount was not written, or is the amount received', async () => {
      expect(await asked('swap 1 GNOT for GNS', read('GNOT', 'GNS', '2'))).toContain('one number');
      expect(await asked('swap GNOT for 10 GNS', read('GNOT', 'GNS'))).toContain('one number');
    });

    it('when a token is not on the screen', async () => {
      expect(await asked('swap 1 GNOT for XYZ', read('GNOT', 'XYZ', '1'))).toContain('I do not know the token XYZ. Which one: GNOT, GNS?');
    });

    it('when only one token was read', async () => {
      expect(await asked('swap GNOT', read('GNOT', null))).toContain('Which token do you give');
    });

    it('when the words ask for two swaps, without reading them', async () => {
      const { events, swaps, model } = await run('swap 1 GNOT for GNS and swap 1 GNS for GNOT', []);
      expect(textOf(events)).toContain('One swap at a time');
      expect(swaps).toEqual([]);
      expect(model.doGenerateCalls).toHaveLength(1);
    });
  });

  describe('leaves the request alone', () => {
    it.each([
      ['a question about swapping', 'How do I swap GNOT for GNS?'],
      ['a negation', "Don't swap my GNOT for GNS"],
      ['the past', 'I swapped GNOT for GNS yesterday'],
      ['a rate', 'what is the exchange rate GNOT to GNS'],
      ['a retraction', 'swap 1 GNOT for GNS, never mind'],
      ['small talk', 'Hello there'],
    ])('%s: no reading is asked of the model and the normal reply follows', async (_name, prompt) => {
      const { events, swaps, model } = await run(prompt, [answer('Normal reply.')]);
      expect(textOf(events)).toBe('Normal reply.');
      expect(swaps).toEqual([]);
      expect(model.doGenerateCalls).toHaveLength(2);
    });

    it('when the model says there is no swap in it', async () => {
      const { events, swaps } = await run('swap the order of my contacts please', [read(null, null), answer('I cannot reorder contacts.')]);
      expect(textOf(events)).toBe('I cannot reorder contacts.');
      expect(swaps).toEqual([]);
    });

    it('when the reading is not JSON', async () => {
      const { events, swaps } = await run('Swap 1 GNOT for GNS', [answer('not JSON'), answer('Sorry, I cannot do that.')]);
      expect(textOf(events)).toBe('Sorry, I cannot do that.');
      expect(swaps).toEqual([]);
    });

    it('when the host gave no swap screen: declined as before, with no extra call', async () => {
      const { events, swaps, model } = await run('Swap 1 GNOT for GNS', [answer('I cannot swap tokens.')], { swap: null });
      expect(textOf(events)).toBe('I cannot swap tokens.');
      expect(swaps).toEqual([]);
      expect(model.doGenerateCalls).toHaveLength(2);
    });

    it('when the run does not permit preparation', async () => {
      const { events, swaps, model } = await run('Swap 1 GNOT for GNS', [answer('This run cannot prepare.')], { options: { account: ACCOUNT } as typeof permission });
      expect(textOf(events)).toBe('This run cannot prepare.');
      expect(swaps).toEqual([]);
      expect(model.doGenerateCalls).toHaveLength(2);
    });
  });

  it('says so when the host cannot open the screen, and nothing is swapped', async () => {
    const diagnostics: TurnDiagnostic[] = [];
    const built = setup([read('GNOT', 'GNS', '1')], { intent: chat, swap: { ...swapping, fails: true } });
    const events = await collect(built.agent.run({ prompt: 'Swap 1 GNOT for GNS' }, { ...permission, onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } }));
    expect(textOf(events)).toBe('I could not open the swap screen. Nothing was swapped.');
    expect(built.swaps).toEqual([]);
    expect(diagnostics[0]).toMatchObject({ swap: 'failed' });
  });

  it('uses the symbols the wallet can prepare when the host lists none for the screen', async () => {
    const built = setup([read('GNOT', 'XYZ', '1')], { intent: chat, swap: { provider: 'GnoSwap' } });
    const agentText = textOf(await collect(built.agent.run({ prompt: 'Swap 1 GNOT for XYZ' }, permission)));
    // No list at all: any symbol the user wrote is passed on for the screen to judge.
    expect(built.swaps).toEqual([{ from: 'GNOT', to: 'XYZ', amount: '1' }]);
    expect(agentText).toContain("Opening GnoSwap's swap screen");
  });

  it('is GnoSwap unless the host names another exchange', async () => {
    const built = setup([read('GNOT', 'GNS', '1')], { intent: chat, swap: { tokens: ['GNOT', 'GNS'] } });
    expect(textOf(await collect(built.agent.run({ prompt: 'Swap 1 GNOT for GNS' }, permission)))).toContain("Opening GnoSwap's swap screen");
  });

  it('leaves a request that names a realm to the realm call flow: the swap screen is not offered instead', async () => {
    const built = setup([answer('Normal reply.')], { intent: chat, swap: { tokens: ['GNOT', 'GNS'] } });
    const events = await collect(built.agent.run({ prompt: 'Swap 1 GNOT for GNS with gno.land/r/other/dex.Swap' }, permission));
    expect(textOf(events)).toBe('Normal reply.');
    expect(built.swaps).toEqual([]);
    // The classification and the answer: no reading was asked for.
    expect(built.model.doGenerateCalls).toHaveLength(2);
  });
});

describe('a swap read the wrong way round', () => {
  it('is handed over the way the words say, in either language', async () => {
    for (const [prompt, reading, want] of [
      ['swap 5 GNS for GNOT', { from: 'GNOT', to: 'GNS', amount: '5' }, { from: 'GNS', to: 'GNOT', amount: '5' }],
      ['GNS로 GNOT 1개를 바꿔줘', { from: 'GNS', to: 'GNOT', amount: '1' }, { from: 'GNOT', to: 'GNS', amount: '1' }],
    ] as const) {
      const built = setup([answer(JSON.stringify(reading))], { intent: { kind: 'chat' }, swap: { tokens: ['GNOT', 'GNS'] } });
      await collect(built.agent.run({ prompt }, permission));
      expect(built.swaps).toEqual([want]);
    }
  });
});

describe('what the assistant can do', () => {
  const vote: RealmAction = { id: 'vote', title: 'Vote on a GovDAO proposal', description: 'Casts your vote.', path: 'gno.land/r/gov/dao', func: 'Vote',
    examples: { en: ['Vote YES on GovDAO proposal 5'] } };
  const built = (options: Parameters<typeof setup>[1] = {}, steps: Step[] = []) => setup(steps, { walletOptions: { callRealm: true, allowances: [] }, realmCatalog: createRealmCatalog([vote]), ...options });
  const idsOf = async (agent: AIAgent, options?: Parameters<AIAgent['describeCapabilities']>[0]) => (await agent.describeCapabilities(options)).map(({ id }) => id);
  const reading = ['explain', 'balance', 'history', 'token_info', 'nfts', 'approvals'];

  it('lists only what needs no permission until the run permits preparation', async () => {
    const { agent } = built({ swap: { tokens: ['GNOT', 'GNS'] } });
    expect(await idsOf(agent)).toEqual(reading);
    expect(await idsOf(agent, { allowRealmCalls: true })).toEqual(reading);
  });

  it('adds transfers, approvals and the swap screen with the permission to prepare', async () => {
    const { agent } = built({ swap: { tokens: ['GNOT', 'GNS'] } });
    expect(await idsOf(agent, { allowTransactionPreparation: true })).toEqual([...reading, 'transfer', 'approve', 'swap']);
  });

  it('adds a realm call and the catalog actions only with both permissions', async () => {
    const { agent } = built();
    expect(await idsOf(agent, { allowTransactionPreparation: true, allowRealmCalls: true })).toEqual([...reading, 'transfer', 'approve', 'realm_call', 'realm:vote']);
  });

  it('lists no catalog action when the catalog does not list them, nor an approval the wallet cannot list', async () => {
    const { agent } = built({ walletOptions: { callRealm: true }, realmCatalog: { find: () => [vote], resolve: () => undefined } });
    expect(await idsOf(agent, { allowTransactionPreparation: true, allowRealmCalls: true })).toEqual(['explain', 'balance', 'history', 'token_info', 'nfts', 'transfer', 'approve', 'realm_call']);
  });

  it('lists no transaction for an agent that has no wallet', async () => {
    const { agent } = setup([], { withWallet: false });
    expect(await idsOf(agent, { allowTransactionPreparation: true, allowRealmCalls: true })).toEqual(['explain', 'balance', 'history', 'token_info', 'nfts']);
  });

  describe('asked in chat', () => {
    const chat: RequestIntent = { kind: 'chat' };

    it('is answered from the list in the language of the question, with no call to the model for it', async () => {
      const { agent, model } = built({ intent: chat, swap: { tokens: ['GNOT', 'GNS'] } });
      const english = textOf(await collect(agent.run({ prompt: 'What can you do?' }, { ...permission, allowRealmCalls: true })));
      expect(english).toContain('Here is what I can do:');
      expect(english).toContain('- Swap tokens: Opens GnoSwap');
      expect(english).toContain('- Vote on a GovDAO proposal: Casts your vote. (e.g. “Vote YES on GovDAO proposal 5”)');
      // Only the classification: the reply is written by code.
      expect(model.doGenerateCalls).toHaveLength(1);
      const asked = built({ intent: chat });
      const korean = textOf(await collect(asked.agent.run({ prompt: '뭘 할 수 있어?' }, permission)));
      expect(korean).toContain('제가 할 수 있는 일은 다음과 같습니다.');
    });

    it('names no transaction the run does not permit', async () => {
      const { agent } = built({ intent: chat, swap: { tokens: ['GNOT', 'GNS'] } });
      const text = textOf(await collect(agent.run({ prompt: 'What can you do?' })));
      expect(text).not.toMatch(/Send tokens|Swap tokens|Approve a spender|Call a realm/u);
      expect(text).toContain('Balances');
    });

    it('is not the answer to a request that only sounds alike', async () => {
      const { agent, model } = built({ intent: chat }, [answer('Normal reply.')]);
      expect(textOf(await collect(agent.run({ prompt: 'What can I do with my GNOT?' }, permission)))).toBe('Normal reply.');
      expect(model.doGenerateCalls).toHaveLength(2);
    });

    it('is answered even when the router took it for a lookup, but never when it is an action', async () => {
      const lookup = built({ intent: { kind: 'lookup', requests: [{ target: 'other', query: 'List the supported features.' }] } });
      expect(textOf(await collect(lookup.agent.run({ prompt: 'List the supported features' }, permission)))).toContain('Here is what I can do:');
      expect(lookup.mcp.calls).toEqual([]);
      const action = built({ intent: prepare }, [proposal({ operation: 'clarification', question: 'Which asset?' })]);
      expect(textOf(await collect(action.agent.run({ prompt: 'What can you do? Send 1 to carol' }, permission)))).toBe('Which asset?');
    });

    it('is remembered as the answer in the conversation', async () => {
      const { agent } = built({ intent: chat });
      await collect(agent.run({ prompt: 'What can you do?' }, permission));
      expect(agent.turns.at(-1)?.answer).toContain('Here is what I can do:');
    });
  });
});

describe('a token named after the question "which token?"', () => {
  const korean = (text: string) => /[가-힣]/u.test(text);
  const ask = (question: string) => proposal({ operation: 'clarification', question });
  const transferOf = (asset: string, amount = '1') => proposal({ operation: 'transfer', recipient: RECIPIENT, asset: { kind: 'symbol', value: asset }, amount: { kind: 'exact', value: amount } });
  // The model calls of the parser: the router's classification comes first in each turn.
  const turns = async (prompts: string[], parsed: Step[], options: Parameters<typeof setup>[1] = {}) => {
    // setup() scripts the first turn's classification; every later turn needs its own.
    const built = setup([parsed[0], ...parsed.slice(1).flatMap(step => [answer(intentReplyText(prepare)), step])], { intent: prepare, tokenSymbols: ['GNOT', 'GNS'], ...options });
    const outs: string[] = [];
    for (const prompt of prompts) outs.push(textOf(await collect(built.agent.run({ prompt }, permission))));
    return { ...built, outs };
  };
  const parserSaw = (model: { doGenerateCalls: readonly { prompt: unknown }[] }) => model.doGenerateCalls.map(call => {
    const last = (call.prompt as { content: unknown }[]).at(-1)!.content;
    return typeof last === 'string' ? last : (last as { text?: string }[]).map(part => part.text ?? '').join('');
  });

  describe('is read as the request it answers', () => {
    it.each([
      ['an unknown word, replaced by the symbol', `Send 1 gnote to ${RECIPIENT}`, 'GNOT', 'gnote', `Send 1 GNOT to ${RECIPIENT}`],
      ['no token, the symbol put after the one number', `Send 1 to ${RECIPIENT}`, 'GNOT', undefined, `Send 1 GNOT to ${RECIPIENT}`],
      ['no token in Korean, with a particle on the symbol', `${RECIPIENT} 주소로 1 보내줘`, 'GNOT로', undefined, `${RECIPIENT} 주소로 1 GNOT 보내줘`],
      ['a word the model asked about on its own', `Send 1 gnote to ${RECIPIENT}`, 'GNOT', undefined, `Send 1 GNOT to ${RECIPIENT}`],
      ['such a word before a counter word', `${RECIPIENT} 주소로 gnote 3개 보내줘`, 'GNOT', undefined, `${RECIPIENT} 주소로 GNOT 3개 보내줘`],
      ['a word beside the amount with a particle', `1 gnote를 ${RECIPIENT} 주소로 보내줘`, 'GNOT로', undefined, `1 GNOT를 ${RECIPIENT} 주소로 보내줘`],
      ['no token before a counter word', `${RECIPIENT} 주소로 3개 보내줘`, 'GNOT', undefined, `${RECIPIENT} 주소로 GNOT 3개 보내줘`],
    ])('%s', async (_name, first, reply, word, restated) => {
      const amount = /3개/u.test(first) ? '3' : '1';
      const { prepared, outs, model } = await turns([first, reply],
        [word === undefined ? ask('Which token?') : transferOf(word), transferOf('GNOT', amount)]);
      expect(prepared).toHaveLength(1);
      expect(prepared[0].summary).toMatchObject({ amount, token: 'GNOT' });
      // The parser got the whole request, not "GNOT" alone, and every check ran on it.
      expect(parserSaw(model)).toContain(restated);
      expect(outs[1]).toMatch(korean(first) ? /서명되지 않은 거래/u : /Unsigned transaction prepared/u);
    });
  });

  describe('is not read that way', () => {
    it.each([
      ['two numbers, so which is the amount is unknown', `${RECIPIENT} 주소로 1이나 2 보내줘`, 'GNOT'],
      ['a token that is already named', `${RECIPIENT} 주소로 1 GNS 보내줘`, 'GNOT'],
      ['a reply that is a sentence', `Send 1 to ${RECIPIENT}`, 'use GNOT please'],
      ['a symbol the wallet does not list', `Send 1 to ${RECIPIENT}`, 'XYZ'],
    ])('%s', async (_name, first, reply) => {
      const { prepared, model } = await turns([first, reply], [ask('Which token?'), transferOf(reply === 'XYZ' ? 'XYZ' : 'GNOT')]);
      expect(prepared).toEqual([]);
      // The parser was never given the request put together with the symbol, only what the user wrote.
      expect(parserSaw(model).some(text => text.includes(RECIPIENT) && /\bGNOT\b/u.test(text) && !text.includes('\n'))).toBe(false);
    });
  });

  it('asks again in the language of the request, not of the one-word reply', async () => {
    const { outs } = await turns([`${RECIPIENT} 주소로 1이나 2 보내줘`, 'GNOT'], [ask('어떤 토큰인가요?'), transferOf('GNOT')]);
    expect(korean(outs[1])).toBe(true);
    const english = await turns([`Send 1 or 2 to ${RECIPIENT}`, 'GNOT'], [ask('Which token?'), transferOf('GNOT')]);
    expect(korean(english.outs[1])).toBe(false);
  });

  describe('a Korean name for a token', () => {
    it.each([
      ['by the built-in 그노트', `1 그노트를 ${RECIPIENT} 주소로 보내`, undefined, `1 GNOT를 ${RECIPIENT} 주소로 보내`],
      ['with a counter word', `${RECIPIENT} 주소로 그노트 1개 보내줘`, undefined, `${RECIPIENT} 주소로 GNOT 1개 보내줘`],
      ['by a name the host added', `1 그노스를 ${RECIPIENT} 주소로 보내`, { 그노스: 'GNS' }, `1 GNS를 ${RECIPIENT} 주소로 보내`],
    ])('is read as the symbol before the parser and every check, %s', async (_name, prompt, aliases, said) => {
      const symbol = /GNS/u.test(said) ? 'GNS' : 'GNOT';
      const { prepared, model } = await turns([prompt], [transferOf(symbol)], aliases ? { tokenAliases: aliases } : {});
      expect(prepared).toHaveLength(1);
      expect(prepared[0].summary).toMatchObject({ token: symbol });
      expect(parserSaw(model)).toContain(said);
    });

    it('leaves a longer word that merely starts with it', async () => {
      const { prepared, model } = await turns([`1 그노트윈을 ${RECIPIENT} 주소로 보내`], [transferOf('그노트윈')]);
      expect(prepared).toEqual([]);
      expect(parserSaw(model)).toContain(`1 그노트윈을 ${RECIPIENT} 주소로 보내`);
    });
  });
});
