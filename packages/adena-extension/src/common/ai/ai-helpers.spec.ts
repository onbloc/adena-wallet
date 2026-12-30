import { AiServiceError, LOGIN_PURPOSE, PromptSuggestion } from '@adena-wallet/ai-sdk';
import { TransactionInfo } from '@types';
import { Account } from 'adena-module';

import type { AiActivity } from './ai-activity';
import { parseAiServiceUrl } from './ai-config';
import { aiErrorText } from './ai-error-text';
import { assertLoginContent, findSigningAccount } from './ai-login';
import { toChatTurns } from './chat-turns';
import { groupThreadsByDay } from './group-threads';
import { checkRecipients } from './recipient-check';
import { makeSuggestions, SuggestionInput } from './suggestions';
import { repeatRequestText } from './transaction-text';

const owner = 'g1owner';

const card = (kind: string): PromptSuggestion =>
  ({ kind, icon: 'dice', title: `${kind} title`, reason: 'why', prompt: `${kind} prompt` });

const suggest = (patch: Partial<SuggestionInput>): ReturnType<typeof makeSuggestions> =>
  makeSuggestions({ items: undefined, needsGnot: false, emptyTokens: [], canChat: true, max: 5, ...patch });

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
  const emptyTokens = [
    { symbol: 'GNS', chain: 'gno' as const },
    { symbol: 'ATONE', chain: 'atomone' as const },
    { symbol: 'PHOTON', chain: 'atomone' as const },
  ];
  const titles = (patch: Partial<SuggestionInput>): string[] => suggest(patch).map(({ title }) => title);

  it('sends the prompt of a card as it is, also for an unknown kind', () => {
    expect(suggest({ items: [card('lottery'), card('gnot_price')] })).toEqual([
      { kind: 'prompt', icon: 'dice', title: 'lottery title', description: 'why', prompt: 'lottery prompt', showPrice: false },
      { kind: 'prompt', icon: 'dice', title: 'gnot_price title', description: 'why', prompt: 'gnot_price prompt', showPrice: true },
    ]);
  });

  it.each(['deposit', 'deposit_fees'])('answers a %s card in the wallet', (kind) => {
    const [suggestion] = suggest({ items: [card(kind)], canChat: false });
    expect(suggestion).toMatchObject({ kind: 'deposit', chain: 'gno', symbols: ['GNOT'] });
    expect(suggestion).not.toHaveProperty('prompt');
  });

  it('keeps a place for the AtomOne card and adds no GNOT card of its own', () => {
    const items = ['deposit', 'send', 'buy_gnot', 'portfolio', 'capabilities'].map(card);
    const expected = ['deposit title', 'send title', 'buy_gnot title', 'portfolio title', 'ATONE and PHOTON are empty'];
    expect(titles({ items, needsGnot: true, emptyTokens })).toEqual(expected);
    expect(titles({ items, needsGnot: true, emptyTokens, max: 3 })).toEqual([expected[0], expected[1], expected[4]]);
  });

  it('offers only deposits while no request can be sent', () => {
    expect(titles({ items: [card('send'), card('deposit')], emptyTokens, canChat: false }))
      .toEqual(['deposit title', 'ATONE and PHOTON are empty']);
  });

  it.each([undefined, []])('offers the deposit cards of the wallet without cards of the service', (items) => {
    expect(titles({ items, needsGnot: true, emptyTokens }))
      .toEqual(['Deposit GNOT to get started', 'ATONE and PHOTON are empty', 'GNS is empty']);
    expect(titles({ items })).toEqual([]);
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

  describe('with a long wait', () => {
    const HOUR = 3600;
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 11, 30, 1, 0));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      [24 * HOUR, 'in 24 hours'],
      [24 * HOUR + 60, 'in a day'],
      [25 * HOUR, 'in a day'],
      // Jan 4, 11:00: the card says 5 days too.
      [5 * 24 * HOUR + 10 * HOUR, 'in 5 days'],
    ])('tells %i seconds as %s', (retryAfterSeconds, text) => {
      expect(aiErrorText(new AiServiceError('rate_limited', '', { retryAfterSeconds }))).toContain(`Try again ${text}.`);
    });

    it('counts down when it is shown again on a later day', () => {
      const error = new AiServiceError('rate_limited', '', { retryAfterSeconds: 5 * 24 * HOUR + 10 * HOUR });
      vi.setSystemTime(new Date(2026, 11, 31, 1, 0));
      expect(aiErrorText(error)).toContain('in 4 days');
    });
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
    const count = (patch: Partial<TransactionInfo> = {}): number =>
      checkRecipients(request, { transactions: [{ ...transfer, ...patch }], complete: true })[0].sentCount;
    expect(count()).toBe(1);
    expect(count({ isTokenTransfer: true })).toBe(0);
    expect(count({ amount: { value: '0', denom: 'gno.land/r/fake/token' } })).toBe(0);
    expect(count({ originFrom: 'g1other' })).toBe(0);
    expect(count({ status: 'FAIL' })).toBe(0);
  });

  it('counts the device record of a transaction whose history row names no recipient', () => {
    const request = {
      owner: 'g1a',
      messages: [{ type: '/bank.MsgSend' as const, value: { from_address: 'g1a', to_address: 'g1b', amount: '1ugnot' } }],
    };
    const activity = {
      state: 'confirmed', hash: 'ab'.repeat(32), items: [{ kind: 'send', to: 'g1b', amount: '1ugnot' }],
    } as AiActivity;
    const row = { hash: activity.hash, type: 'MULTI_CONTRACT_CALL', status: 'SUCCESS' } as TransactionInfo;
    expect(checkRecipients(request, { transactions: [row], complete: true }, [activity])[0].sentCount).toBe(1);

    // A send to the account itself makes no earlier recipient, even one that looks alike.
    const own = 'g1axxxxb';
    const toSelf = { ...activity, items: [{ kind: 'send', to: own, amount: '1ugnot' }] } as AiActivity;
    const [message] = request.messages;
    const lookAlike = { owner: own, messages: [{ ...message, value: { ...message.value, to_address: 'g1axyyxxxb' } }] };
    expect(checkRecipients(lookAlike, { transactions: [], complete: true }, [toSelf])[0].lookAlike).toBeNull();
  });
});
