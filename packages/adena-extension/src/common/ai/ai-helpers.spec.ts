import { AiServiceError, LOGIN_PURPOSE } from '@adena-wallet/ai-sdk';
import { TransactionInfo } from '@types';
import { Account } from 'adena-module';

import { parseAiServiceUrl } from './ai-config';
import { aiErrorText } from './ai-error-text';
import { assertLoginContent, findSigningAccount } from './ai-login';
import { groupThreadsByDay } from './group-threads';
import { makeSuggestions, SuggestionInput } from './suggestions';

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
    emptySymbols: [],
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
      prompt: `Send GNOT to ${friend}: `,
    });
  });

  it.each([
    ['incoming', { originFrom: friend, originTo: owner, typeName: 'Receive' }],
    ['someone else’s', { originFrom: 'g1other' }],
    ['failed', { status: 'FAIL' as const }],
    // Any realm can emit a transfer event naming this account as the sender.
    ['token', { amount: { value: '0', denom: 'gno.land/r/fake/token' } }],
    ['contract', { typeName: 'Contract Interaction' }],
  ])('never suggests the address of %s transfers', (_name, patch) => {
    expect(suggest({ transactions: [send(patch), send(patch)] })).toEqual([]);
  });

  it('says recently while more history exists, and only knows GnoSwap realms', () => {
    const swap = send({ type: 'CONTRACT_CALL', typeName: 'Contract Interaction', packagePath: 'gno.land/r/gnoswap/v1/router' });
    expect(suggest({ transactions: [send(), send(), swap], hasMore: true })).toMatchObject([
      { kind: 'send', description: 'You have 412.5 GNOT · sent 2 times recently' },
      { kind: 'swap', description: 'You used GnoSwap recently' },
    ]);
    expect(suggest({ transactions: [{ ...swap, packagePath: 'gno.land/r/gnoswapfake/x' }] })).toEqual([]);
  });

  it('describes the price move and empty tokens', () => {
    expect(suggest({ gnotChange24h: 0.72, emptySymbols: ['ATONE', 'PHOTON'] })).toMatchObject([
      { kind: 'price', title: 'GNOT is up 0.72% today', message: 'GNOT is up 0.72% today. Check the price?' },
      { kind: 'deposit', title: 'ATONE and PHOTON are empty' },
    ]);
    expect(suggest({ gnotChange24h: -0.004 })).toMatchObject([{ title: 'GNOT is flat today' }]);
    expect(suggest({ gnotChange24h: -3 })).toMatchObject([{ title: 'GNOT is down 3.00% today' }]);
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
