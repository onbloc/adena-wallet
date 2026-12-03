import { simulateStreamingMiddleware, wrapLanguageModel } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { AIAgent, type PreparedTransaction } from '../../../../agent';
import { ACCOUNT, FRIEND } from '../../../../agent/testing/fakeWallet';
import { intentReplyText } from '../../../../agent/testing/intentReply';
import { transactionOf } from '../../../../agent/testing/actions';
import { Harness } from '../../../../harness/core';
import { LLMFromModel } from '../../../../llm/core';
import { MockWalletSdk } from '../../../wallet/mockWalletSdk';
import { GNO_MAINNET_CHAIN } from '../../../../harness/mcp';
import { boundedNumber, parseArgs, parseChatArgs, resolveOnblocEnv } from '../cli';

const spec = { values: ['runs', 'out'], flags: ['verbose'] };

describe('Onbloc environment', () => {
  it('retains mainnet behavior when no overrides are supplied', () => {
    expect(resolveOnblocEnv({}).chainId).toBe(GNO_MAINNET_CHAIN);
  });

  it('accepts an explicit endpoint-chain pair', () => {
    expect(resolveOnblocEnv({
      ONBLOC_MCP_URL: 'https://test.example/mcp',
      ONBLOC_CHAIN_ID: 'onyx-1',
    })).toMatchObject({ endpoint: 'https://test.example/mcp', chainId: 'onyx-1' });
  });

  it.each([undefined, '', ' '])('requires an endpoint for a custom chain (%p)', (endpoint) => {
    expect(() => resolveOnblocEnv({
      ONBLOC_MCP_URL: endpoint, ONBLOC_CHAIN_ID: 'onyx-1',
    })).toThrow('requires ONBLOC_MCP_URL');
  });

  it.each(['', ' onyx-1', 'onyx 1', 'onyx-1\n', 'a'.repeat(129)])(
    'rejects explicitly malformed chain %p', (chainId) => {
      expect(() => resolveOnblocEnv({
        ONBLOC_MCP_URL: 'https://test.example/mcp', ONBLOC_CHAIN_ID: chainId,
      })).toThrow('Invalid Onbloc configuration');
    }
  );
});

describe('parseArgs', () => {
  it('reads options with values and bare flags in any order', () => {
    const { values, flags } = parseArgs(['--verbose', '--runs', '5', '--out', 'r.json'], spec);

    expect([...values]).toEqual([
      ['runs', '5'],
      ['out', 'r.json'],
    ]);
    expect([...flags]).toEqual(['verbose']);
  });

  it.each([
    ['an unknown option', ['--nope', '1'], 'Unknown option: --nope'],
    ['an option without a value', ['--runs'], '--runs needs a value'],
    ['a stray positional argument', ['hello'], 'Unexpected argument: hello'],
  ])('rejects %s', (_label, argv, message) => {
    expect(() => parseArgs(argv, spec)).toThrow(message);
  });
});

describe('chat transaction preparation', () => {
  it('is disabled by default, including when the prompt asks to send', () => {
    expect(parseChatArgs(['--onbloc', '--prompt', 'Send 1 GNOT']).allowTransactionPreparation).toBe(false);
  });

  it('requires an explicit flag and an Onbloc session', () => {
    expect(parseChatArgs(['--onbloc', '--allow-transaction-preparation']).allowTransactionPreparation).toBe(true);
    expect(() => parseChatArgs(['--allow-transaction-preparation'])).toThrow(
      '--allow-transaction-preparation requires --onbloc.'
    );
  });
});

describe('chat realm calls', () => {
  it('are disabled by default, even with transaction preparation', () => {
    expect(parseChatArgs(['--onbloc', '--allow-transaction-preparation']).allowRealmCalls).toBe(false);
  });

  it('need an explicit flag on top of transaction preparation', () => {
    const parsed = parseChatArgs(['--onbloc', '--allow-transaction-preparation', '--allow-realm-calls']);
    expect(parsed.allowTransactionPreparation).toBe(true);
    expect(parsed.allowRealmCalls).toBe(true);
    expect(() => parseChatArgs(['--onbloc', '--allow-realm-calls'])).toThrow(
      '--allow-realm-calls requires --allow-transaction-preparation.'
    );
    expect(() => parseChatArgs(['--allow-realm-calls'])).toThrow(
      '--allow-realm-calls requires --allow-transaction-preparation.'
    );
  });
});

describe('chat remote model', () => {
  it('is opt-in and keeps the wallet flags', () => {
    expect(parseChatArgs([]).remote).toBe(false);
    expect(parseChatArgs(['--remote', '--onbloc', '--allow-transaction-preparation'])).toMatchObject({ remote: true, allowTransactionPreparation: true });
  });

  it('rejects --url, a local-server option, but takes --model as the OpenAI model', () => {
    expect(() => parseChatArgs(['--remote', '--url', 'http://127.0.0.1:1/v1'])).toThrow('--url applies to the local server, not --remote.');
    expect(parseChatArgs(['--remote', '--model', 'gpt-5.6']).values.get('model')).toBe('gpt-5.6');
  });
});

describe('boundedNumber', () => {
  const values = (text?: string) => new Map(text === undefined ? [] : [['n', text]]);

  it('returns the fallback when the option is absent', () => {
    expect(boundedNumber(values(), 'n', 7, 1, 10)).toBe(7);
  });

  it('accepts values at both bounds', () => {
    expect(boundedNumber(values('1'), 'n', 7, 1, 10)).toBe(1);
    expect(boundedNumber(values('10'), 'n', 7, 1, 10)).toBe(10);
  });

  it.each(['0', '11', '', ' ', 'abc', 'NaN', 'Infinity', '2.5'])('rejects %p as an integer in [1, 10]', (text) => {
    expect(() => boundedNumber(values(text), 'n', 7, 1, 10)).toThrow('--n must be an integer in [1, 10]');
  });

  it('allows fractions when integers are not required', () => {
    expect(boundedNumber(values('0.2'), 'n', 1, 0, 2, false)).toBe(0.2);
  });
});

describe('chat snapshot token preparation', () => {
  const coinPath = 'gno.land/r/demo/coin';
  const lookalikePath = 'gno.land/r/demo/gnot';
  const usage = { inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
  const answer = (text: string) => ({ content: [{ type: 'text' as const, text }], finishReason: { unified: 'stop' as const, raw: 'stop' }, usage, warnings: [] });

  it.each([
    { token: 'COIN', amount: '1.25', path: coinPath, units: '125000000' },
    { token: 'GNOT', amount: '1', path: undefined, units: '1000000' },
    { token: 'ugnot', amount: '1000000', path: undefined, units: '1000000' },
    { token: lookalikePath, amount: '1.25', path: lookalikePath, units: '1250' },
  ])('prepares $token with its own identity and precision', async ({ token, amount, path, units }) => {
    const wallet = new MockWalletSdk({
      accounts: [{
        name: 'Snapshot', address: ACCOUNT, balances: { GNOT: '10', GNS: '0' },
        holdings: [
          { symbol: 'COIN', packagePath: coinPath, amount: '2', decimals: 8 },
          { symbol: 'GNOT', packagePath: lookalikePath, amount: '2', decimals: 3 },
        ],
      }],
      contacts: [FRIEND],
    });
    const request = {
      operation: 'transfer', recipient: FRIEND.alias,
      asset: { kind: token === lookalikePath ? 'id' : 'symbol', value: token },
      amount: { kind: 'exact', value: amount },
    };
    const model = new MockLanguageModelV4({
      doGenerate: [answer(intentReplyText({ kind: 'prepare' })), answer(JSON.stringify(request))],
    });
    const llm = new LLMFromModel(wrapLanguageModel({ model, middleware: simulateStreamingMiddleware() }));
    const prepared: PreparedTransaction[] = [];
    const agent = new AIAgent({
      llm, harness: new Harness(), wallet, tokenSymbols: wallet.getTokenSymbols(ACCOUNT),
      onAction: transaction => { prepared.push(transactionOf(transaction)); },
    });

    for await (const _event of agent.run({ prompt: `Send ${amount} ${token} to carol` }, {
      account: ACCOUNT, allowTransactionPreparation: true,
    })) { /* Drain the turn. */ }

    expect(prepared).toHaveLength(1);
    expect(prepared[0].summary).toMatchObject({
      from: ACCOUNT, to: FRIEND.address, amount: token === 'ugnot' ? '1' : amount,
      token: path === coinPath ? 'COIN' : 'GNOT',
    });
    expect(prepared[0].tx).toEqual({
      chainId: 'gnoland-1',
      messages: path
        ? [{ type: '/vm.m_call', value: { caller: ACCOUNT, pkg_path: path, func: 'Transfer', args: [FRIEND.address, units], send: '' } }]
        : [{ type: '/bank.MsgSend', value: { from_address: ACCOUNT, to_address: FRIEND.address, amount: `${units}ugnot` } }],
      signatures: [],
    });
  });
});
