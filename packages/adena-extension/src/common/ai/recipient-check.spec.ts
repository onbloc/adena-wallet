import type { TransactionMessage } from '@adena-wallet/ai-sdk';
import { TransactionInfo } from '@types';

import { AiActivity, AiActivityState, toActivityItems } from './ai-activity';
import { checkRecipients, RecipientCheck } from './recipient-check';

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
/** Shortens to the same text as TO. */
const ALIKE = `g1pp${'z'.repeat(32)}pppp`;
const OTHER = `g1${'r'.repeat(38)}`;
const TOKEN = 'gno.land/r/demo/foo20';
const HASH = 'ab'.repeat(32);

const send = (to: string): TransactionMessage =>
  ({ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: to, amount: '1ugnot' } });
const call = (func: string, args: string[], coins = ''): TransactionMessage => ({
  type: '/vm.m_call',
  value: { caller: OWNER, pkg_path: TOKEN, func, args, send: coins, max_deposit: '' },
});
const transfer = (to: string, amount = '5'): TransactionMessage => call('Transfer', [to, amount]);

const row = (originTo: string, patch: Partial<TransactionInfo> = {}): TransactionInfo => ({
  hash: HASH,
  logo: '',
  type: 'TRANSFER',
  typeName: 'Send',
  title: 'Send',
  status: 'SUCCESS',
  amount: { value: '1', denom: 'ugnot' },
  valueType: 'DEFAULT',
  date: '',
  originFrom: OWNER,
  originTo,
  ...patch,
});

const record = (
  messages: TransactionMessage[],
  state: AiActivityState = 'confirmed',
  hash = HASH,
): AiActivity => ({
  id: hash,
  proposalId: 'p',
  chainId: 'onyx-1',
  owner: OWNER,
  state,
  items: toActivityItems(messages),
  hash,
  expiresAt: 0,
  createdAt: 0,
  updatedAt: 0,
});

const check = (
  messages: TransactionMessage[],
  transactions: TransactionInfo[] = [],
  activities: AiActivity[] = [],
  complete = true,
): RecipientCheck[] => checkRecipients({ owner: OWNER, messages }, { transactions, complete }, activities);

describe('checkRecipients of a token transfer', () => {
  it('checks the recipient, whatever the call sends along', () => {
    const expected = [{ address: TO, sentCount: 0, complete: true, lookAlike: null, token: true }];
    expect(check([transfer(TO)])).toEqual(expected);
    expect(check([call('Transfer', [TO, '5'], '1ugnot')])).toEqual(expected);
  });

  it('checks every recipient of several messages once, without the own address', () => {
    const found = check([send(OTHER), transfer(TO), transfer(TO, '7'), transfer(OWNER), send(OWNER)]);
    expect(found.map(({ address }) => address)).toEqual([OTHER, TO]);
  });

  it('takes no other call for a transfer', () => {
    expect(check([
      call('Approve', [TO, '5']),
      call('Transfer', ['gno.land/r/demo/foo20.FOO', TO, '5']),
      call('Transfer', ['5', TO]),
    ])).toEqual([]);
  });

  it('knows an address GNOT was sent to', () => {
    expect(check([transfer(TO)], [row(TO)])).toMatchObject([{ sentCount: 1, lookAlike: null }]);
  });

  it('knows an address a token was sent to from this device', () => {
    const found = check([transfer(TO)], [], [record([transfer(TO)])]);
    expect(found).toMatchObject([{ sentCount: 1, token: true }]);
    expect(check([transfer(TO)], [], [record([transfer(OTHER), transfer(TO)])])).toMatchObject([{ sentCount: 1 }]);
  });

  it.each<AiActivityState>(['reviewing', 'rejected', 'submitted', 'failed', 'unknown'])(
    'does not count a %s record',
    (state) => {
      expect(check([transfer(TO)], [], [record([transfer(TO)], state)])).toMatchObject([{ sentCount: 0 }]);
    },
  );

  it('does not count a transfer of nothing', () => {
    expect(check([transfer(TO)], [], [record([transfer(TO, '0')])])).toMatchObject([{ sentCount: 0 }]);
  });

  it.each([
    ['API', row(TO, { isTokenTransfer: true })],
    ['indexer', row(TO, { amount: { value: '1', denom: `${TOKEN}.FOO` } })],
  ])('takes no token transfer from the %s history, which any realm can write to', (_, planted) => {
    expect(check([transfer(TO)], [planted])).toMatchObject([{ sentCount: 0, lookAlike: null }]);
    expect(check([transfer(ALIKE)], [planted])).toMatchObject([{ sentCount: 0, lookAlike: null }]);
  });

  it('warns of an address that looks like one GNOT or a token was sent to', () => {
    expect(check([transfer(ALIKE)], [row(TO)])).toMatchObject([{ sentCount: 0, lookAlike: TO }]);
    expect(check([transfer(ALIKE)], [], [record([transfer(TO)])])).toMatchObject([{ lookAlike: TO }]);
    expect(check([send(ALIKE)], [], [record([transfer(TO)])])).toMatchObject([{ lookAlike: TO }]);
  });

  it('keeps the warning for GNOT to an address that only got a token', () => {
    const activities = [record([transfer(ALIKE)], 'confirmed', 'cd'.repeat(32))];
    expect(check([send(ALIKE)], [row(TO)], activities)).toEqual([
      { address: ALIKE, sentCount: 0, complete: true, lookAlike: TO },
    ]);
  });

  it('keeps the warning when a token transfer comes with GNOT to the same address', () => {
    const activities = [record([transfer(TO)])];
    expect(check([send(TO), transfer(TO, '1')], [], activities)).toMatchObject([{ sentCount: 0, token: true }]);
    expect(check([transfer(TO, '1'), send(TO)], [], activities)).toMatchObject([{ sentCount: 0, token: true }]);
  });

  it('says when a known address shares its edges with another', () => {
    const activities = [record([transfer(ALIKE)], 'confirmed', 'cd'.repeat(32))];
    expect(check([transfer(TO)], [row(TO)], activities)).toMatchObject([{ sentCount: 1, sharesEdges: true }]);
  });
});
