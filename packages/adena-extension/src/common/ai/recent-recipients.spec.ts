import { TransactionInfo } from '@types';

import type { AiActivity } from './ai-activity';
import { recentRecipients } from './recent-recipients';

const OWNER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const FIRST = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';
const SECOND = 'g17290cwvmrapvp869xfnhhawa8sm9edpufzat7d';

const send = (originTo: string, height: number): TransactionInfo => ({
  hash: `${height}`.padStart(64, '0'),
  height,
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
});
const record = (to: string, hash: string): AiActivity => ({
  id: hash,
  proposalId: 'p',
  chainId: 'onyx-1',
  owner: OWNER,
  state: 'confirmed',
  items: [{ kind: 'send', to, amount: '1ugnot' }],
  hash,
  expiresAt: 0,
  createdAt: Date.now(),
  updatedAt: Date.now(),
});
const read = (transactions: TransactionInfo[], records: AiActivity[] = []) =>
  recentRecipients(OWNER, { transactions, complete: true }, records);

describe('recentRecipients', () => {
  it('orders by how often, then by the latest block', () => {
    expect(read([send(FIRST, 1), send(SECOND, 2)]).map(({ address }) => address)).toEqual([SECOND, FIRST]);
    expect(read([send(FIRST, 1), send(SECOND, 2), send(FIRST, 3)])).toMatchObject([
      { address: FIRST, count: 2, height: 3, lastAt: null },
      { address: SECOND, count: 1, height: 2, lastAt: null },
    ]);
  });

  it('counts a send the history does not hold yet as the latest', () => {
    expect(read([send(FIRST, 9)], [record(SECOND, 'ab'.repeat(32))])).toMatchObject([
      { address: SECOND, count: 1, height: null, lastAt: expect.any(Number) },
      { address: FIRST, count: 1, height: 9 },
    ]);
  });

  it('counts a send that both hold once', () => {
    const listed = send(FIRST, 1);
    expect(read([listed], [record(FIRST, listed.hash)])).toMatchObject([{ count: 1, height: 1, lastAt: null }]);
  });

  it('lists no address for a token it was sent', () => {
    const token: AiActivity = {
      ...record(SECOND, 'cd'.repeat(32)),
      items: [
        { kind: 'call', realm: 'gno.land/r/demo/foo20', func: 'Transfer', amount: '', to: FIRST },
        { kind: 'call', realm: 'gno.land/r/demo/foo20', func: 'Transfer', amount: '', to: SECOND },
      ],
    };
    expect(read([send(FIRST, 1)], [token])).toEqual(read([send(FIRST, 1)]));
  });
});
