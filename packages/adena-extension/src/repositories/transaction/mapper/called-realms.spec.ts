import { countRealmCalls } from '@common/ai/realm-usage';
import { TransactionInfo } from '@types';

import { TransactionHistoryItem } from '../response/transaction-history-response';
import { TransactionHistoryMapper } from './transaction-history-mapper';
import { mapTransactionEdgeByAddress } from './transaction-history-query.mapper';

const OWNER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const OTHER = 'g1kcdd3n0d472g2p5l8svyg9t0wq6h5857nq992f';
const STAKER = 'gno.land/r/gnoswap/staker';
const ROUTER = 'gno.land/r/gnoswap/router';
const call = (pkgPath: string) => ({ funcType: 'Do', messageType: '/vm.m_call', pkgPath });

const item = (overrides: Partial<TransactionHistoryItem>): TransactionHistoryItem => ({
  amountIn: { denom: 'ugnot', value: '0' },
  amountOut: { denom: 'ugnot', value: '0' },
  blockHeight: 100,
  fee: { denom: 'ugnot', value: '1' },
  func: [call(STAKER)],
  isGRC20Transfer: false,
  isGRC721Transfer: false,
  messageCount: 1,
  successYn: true,
  timestamp: '2026-07-09T00:00:00Z',
  fromAddress: OWNER,
  toAddress: '',
  txHash: 'HASH',
  ...overrides,
});

const map = (overrides: Partial<TransactionHistoryItem>): TransactionInfo =>
  TransactionHistoryMapper.fromResponse(
    { page: { cursor: '', hasNext: false }, items: [item(overrides)] },
    OWNER,
  ).transactions[0];

const indexed = (messages: { caller: string; pkg_path: string }[]): TransactionInfo =>
  mapTransactionEdgeByAddress({
    hash: 'aGFzaA==',
    success: true,
    block_height: 1,
    index: 0,
    gas_used: 1,
    gas_wanted: 1,
    gas_fee: { amount: 1, denom: 'ugnot' },
    messages: messages.map(value => ({ typeUrl: 'exec', value: { ...value, func: 'Do', args: [] } })),
    response: { events: [] },
  } as never, OWNER);

describe('the realms an account called', () => {
  it('are those of the calls it signed', () => {
    expect(map({}).calledRealms).toEqual([STAKER]);
    expect(map({ messageCount: 2, func: [call(STAKER), call(ROUTER)] }).calledRealms).toEqual([STAKER, ROUTER]);
    // A session signs for the account that owns it.
    expect(map({ callerAddress: OWNER, fromAddress: OTHER }).calledRealms).toEqual([STAKER]);
    expect(indexed([{ caller: OWNER, pkg_path: STAKER }]).calledRealms).toEqual([STAKER]);
  });

  it('are none of a transaction somebody else signed', () => {
    // A token received from another account names the token's realm too.
    expect(map({ fromAddress: OTHER, toAddress: OWNER, isGRC20Transfer: true })).not.toHaveProperty('calledRealms');
    expect(indexed([{ caller: OTHER, pkg_path: STAKER }])).not.toHaveProperty('calledRealms');
  });

  it('are counted once a successful transaction', () => {
    const transactions = [
      map({ messageCount: 2, func: [call(STAKER), call(STAKER)] }),
      map({}),
      map({ successYn: false }),
      map({ func: [call(ROUTER)] }),
      map({ fromAddress: OTHER }),
    ];
    expect(countRealmCalls(transactions, path => path === STAKER)).toBe(2);
    expect(countRealmCalls(transactions, path => path.startsWith('gno.land/r/gnoswap/'))).toBe(3);
  });
});
