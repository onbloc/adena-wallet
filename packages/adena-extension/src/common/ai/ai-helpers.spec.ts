import { AiServiceError, LOGIN_PURPOSE } from '@adena-wallet/ai-sdk';
import { TransactionInfo } from '@types';
import { Account } from 'adena-module';

import { parseAiServiceUrl } from './ai-config';
import { aiErrorText } from './ai-error-text';
import { assertLoginContent, findSigningAccount } from './ai-login';
import { toChatTurns } from './chat-turns';
import { groupThreadsByDay } from './group-threads';
import { checkRecipients } from './recipient-check';
import { makeSuggestions, SuggestionInput } from './suggestions';
import { repeatRequestText } from './transaction-text';

const owner = 'g1owner';
const friend = `g1${'f'.repeat(38)}`;

const send = (patch: Partial<TransactionInfo> = {}): TransactionInfo => ({
  hash: 'h',
  logo: '',
  type: 'TRANSFER',
  typeName: 'Send',
  status: 'SUCCESS',
  title: 'Send',
  amount: { value: '1', denom: 'ugnot' },
  valueType: 'DEFAULT',
  date: '',
  originFrom: owner,
  originTo: friend,
  ...patch,
});

const suggest = (patch: Partial<SuggestionInput>): ReturnType<typeof makeSuggestions> =>
  makeSuggestions({
    owner,
    transactions: [],
    hasMore: false,
    gnotBalance: '412.5',
    gnotChange24h: null,
    emptyTokens: [],
    now: Date.parse('2026-12-23T00:00:00Z'),
    ...patch,
  });

describe('parseAiServiceUrl', () => {
  it.each([
    ['https://aiagent.dev.onbloc.xyz/', 'https://aiagent.dev.onbloc.xyz'],
    ['http://localhost:8000', 'http://localhost:8000'],
    ['http://aiagent.dev.onbloc.xyz', ''],
    ['', ''],
    [undefined, ''],
  ])('%s → %s', (value, expected) => expect(parseAiServiceUrl(value)).toBe(expected));
});

describe('makeSuggestions', () => {
  it('suggests the address the account sent GNOT to most, in full', () => {
    const [suggestion] = suggest({ transactions: [send(), send(), send({ originTo: 'g1once' })] });
    expect(suggestion).toMatchObject({
      kind: 'send',
      description: 'You have 412.5 GNOT · sent 2 times',
      message: `Send GNOT to ${friend}`,
    });
  });

  it.each([
    ['incoming', { originFrom: friend, originTo: owner, typeName: 'Receive' }],
    ['someone else’s', { originFrom: 'g1other' }],
    ['failed', { status: 'FAIL' as const }],
    // Any realm can emit a transfer event naming this account as the sender.
    ['token', { amount: { value: '0', denom: 'gno.land/r/fake/token' } }],
    ['token without a denom', { isTokenTransfer: true }],
    ['contract', { typeName: 'Contract Interaction' }],
  ])('never suggests the address of %s transfers', (_name, patch) => {
    expect(suggest({ transactions: [send(patch), send(patch)] })).toEqual([]);
  });

  it('says recently while more history exists', () => {
    expect(suggest({ transactions: [send(), send()], hasMore: true })).toMatchObject([
      { kind: 'send', description: 'You have 412.5 GNOT · sent 2 times recently' },
    ]);
  });

  it('suggests GnoSwap after three uses within 30 days', () => {
    const swap = send({ type: 'CONTRACT_CALL', typeName: 'Contract Interaction', packagePath: 'gno.land/r/gnoswap/v1/router', date: '2026-12-20 10:00:00' });
    const old = { ...swap, date: '2026-10-01 10:00:00' };
    const fake = { ...swap, packagePath: 'gno.land/r/gnoswapfake/x' };
    expect(suggest({ transactions: [swap, swap, swap] })).toMatchObject([{ kind: 'swap', message: 'Swap GNOT on GnoSwap' }]);
    expect(suggest({ transactions: [swap, swap, old] })).toEqual([]);
    expect(suggest({ transactions: [fake, fake, fake] })).toEqual([]);
    expect(suggest({ transactions: [swap, swap, { ...swap, status: 'FAIL' }, { ...swap, date: '' }] })).toEqual([]);
  });

  it('describes the price move and empty tokens', () => {
    expect(suggest({ gnotChange24h: 0.72, emptyTokens: [{ symbol: 'ATONE', chain: 'atomone' }, { symbol: 'PHOTON', chain: 'atomone' }] })).toMatchObject([
      { kind: 'price', title: 'GNOT is up 0.72% today', message: 'GNOT is up 0.72% today. Check the price?' },
      { kind: 'deposit', title: 'ATONE and PHOTON are empty', chain: 'atomone', symbols: ['ATONE', 'PHOTON'] },
    ]);
    expect(suggest({ gnotChange24h: -0.004 })).toMatchObject([{ title: 'GNOT is flat today' }]);
    expect(suggest({ gnotChange24h: -3 })).toMatchObject([{ title: 'GNOT is down 3.00% today' }]);
  });
});

describe('makeSuggestions for an empty wallet', () => {
  it('starts with a GNOT deposit and offers nothing that spends', () => {
    const emptyTokens = [
      { symbol: 'GNOT', chain: 'gno' as const },
      { symbol: 'ATONE', chain: 'atomone' as const },
      { symbol: 'GNS', chain: 'gno' as const },
    ];
    expect(suggest({ gnotBalance: '0', transactions: [send(), send()], emptyTokens })).toMatchObject([
      { kind: 'deposit', title: 'Deposit GNOT to get started', chain: 'gno', symbols: ['GNOT'] },
      { kind: 'deposit', title: 'ATONE is empty', chain: 'atomone', symbols: ['ATONE'] },
    ]);
  });
});

describe('toChatTurns', () => {
  it('starts a part at every question', () => {
    const user = (id: string) => ({ kind: 'user' as const, id, text: id });
    const answer = (id: string) => ({ kind: 'assistant' as const, id, text: id });
    expect(toChatTurns([answer('0'), user('1'), answer('2'), answer('3'), user('4')]).map(turn => turn.map(({ id }) => id)))
      .toEqual([['0'], ['1', '2', '3'], ['4']]);
  });
});

describe('sign-in checks', () => {
  const identity = { chainId: 'onyx-1', owner, signer: owner };
  const content = {
    chainId: 'onyx-1',
    signer: owner,
    data: 'nonce',
    origin: 'chrome-extension://adena',
    purpose: LOGIN_PURPOSE,
  } as const;

  it('accepts only a login for this extension, network and account', () => {
    const check = (patch: object): void =>
      assertLoginContent({ ...content, ...patch }, identity, 'chrome-extension://adena');
    expect(() => check({})).not.toThrow();
    [{ origin: 'https://evil.example' }, { chainId: 'gnoland-1' }, { signer: 'g1x' }, { purpose: 'tx' }, { data: '' }]
      .forEach(patch => expect(() => check(patch)).toThrow());
  });

  it('signs with the account that has the address, preferring the selected one', async () => {
    const account = (id: string, address: string): Account =>
      ({ id, getAddress: async () => address }) as unknown as Account;
    const [a, b, c] = [account('a', 'g1a'), account('b', owner), account('c', owner)];
    expect((await findSigningAccount([a, b, c], c, owner)).id).toBe('c');
    expect((await findSigningAccount([a, b, c], a, owner)).id).toBe('b');
    await expect(findSigningAccount([a], a, owner)).rejects.toThrow();
  });
});

describe('aiErrorText', () => {
  it('names the wait only when the service told it', () => {
    expect(aiErrorText(new AiServiceError('rate_limited', '', { retryAfterSeconds: 5400 }))).toContain('in 2 hours');
    expect(aiErrorText(new AiServiceError('rate_limited', ''))).toContain('try again later');
  });

  it('never shows a raw error', () => {
    expect(aiErrorText(new Error('secret detail'))).not.toContain('secret');
  });
});

describe('groupThreadsByDay', () => {
  it('splits by local day', () => {
    const at = (day: number, hour: number): number => new Date(2026, 11, day, hour).getTime();
    const thread = (id: string, updatedAt: number) => ({ id, title: id, createdAt: updatedAt, updatedAt, isRunning: false });
    const groups = groupThreadsByDay(
      [thread('a', at(23, 1)), thread('b', at(22, 23)), thread('c', at(22, 1)), thread('d', at(1, 1))],
      at(23, 12),
    );
    expect(groups.map(({ title, threads }) => [title, threads.length])).toEqual([
      ['Today', 1], ['Yesterday', 2], ['Dec 1, 2026', 1],
    ]);
  });
});

describe('repeatRequestText', () => {
  it('names the realm, function, arguments and coins of a call', () => {
    const text = repeatRequestText({
      messages: [{
        type: '/vm.m_call',
        value: { caller: 'g1a', pkg_path: 'gno.land/r/a/b', func: 'Do', args: ['x', '1'], send: '1000000ugnot', max_deposit: '' },
      }],
    });
    expect(text).toBe('Call Do("x", "1") of gno.land/r/a/b, send 1 GNOT with it');
  });
});

describe('checkRecipients', () => {
  it('does not count a token transfer as a GNOT send', () => {
    const request = {
      owner: 'g1a',
      messages: [{ type: '/bank.MsgSend' as const, value: { from_address: 'g1a', to_address: 'g1b', amount: '1ugnot' } }],
    };
    const transfer = {
      hash: 'x',
      type: 'TRANSFER',
      typeName: 'Send',
      status: 'SUCCESS',
      amount: { value: '5', denom: 'ugnot' },
      originFrom: 'g1a',
      originTo: 'g1b',
    } as TransactionInfo;
    const count = (isTokenTransfer?: boolean): number =>
      checkRecipients(request, { transactions: [{ ...transfer, isTokenTransfer }], complete: true })[0].sentCount;
    expect(count(true)).toBe(0);
    expect(count()).toBe(1);
  });
});
