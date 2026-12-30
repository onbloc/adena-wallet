import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { TransactionInfo } from '@types';

import { countRealmCalls } from './realm-usage';
import { checkRecipients } from './recipient-check';
import { formatTokenAmount } from './transaction-text';

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
const TWIN = `g1pp${'z'.repeat(32)}pppp`;
const ROUTER = 'gno.land/r/gnoswap/router';

describe('countRealmCalls', () => {
  const tx = (status: 'SUCCESS' | 'FAIL', calledRealms?: string[]): TransactionInfo =>
    ({ status, calledRealms }) as TransactionInfo;

  it('counts successful transactions that called a matching realm once each', () => {
    const transactions = [tx('SUCCESS', [ROUTER, ROUTER]), tx('FAIL', [ROUTER]), tx('SUCCESS'), tx('SUCCESS', ['gno.land/r/demo/x'])];
    expect(countRealmCalls(transactions, path => path === ROUTER)).toBe(1);
  });
});

describe('formatTokenAmount', () => {
  const lookup = (): { symbol: string; decimals: number } => ({ symbol: 'GNS', decimals: 6 });
  const token = { path: 'gno.land/r/gnoswap/gns.GNS', decimals: 6 };

  it('scales with the wallet symbol only when the decimals agree', () => {
    expect(formatTokenAmount('1500000', token, lookup)).toEqual({ text: '1.5 GNS', known: true });
    expect(formatTokenAmount('1500000', { ...token, decimals: 2 }, lookup)).toEqual({ text: '1,500,000 base units', known: false });
    expect(formatTokenAmount('1500000', token, () => null).known).toBe(false);
  });
});

describe('checkRecipients', () => {
  const sendTo = (originTo: string): TransactionInfo => ({
    hash: originTo,
    type: 'TRANSFER',
    typeName: 'Send',
    status: 'SUCCESS',
    originFrom: OWNER,
    originTo,
    amount: { value: '1', denom: 'ugnot' },
  }) as unknown as TransactionInfo;
  const request: Pick<TransactionRequest, 'messages' | 'owner'> = {
    owner: OWNER,
    messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: TO, amount: '1ugnot' } }],
  };

  it('marks a known address that another one looks like when shortened', () => {
    const [alone] = checkRecipients(request, { transactions: [sendTo(TO)], complete: true });
    const [twin] = checkRecipients(request, { transactions: [sendTo(TO), sendTo(TWIN)], complete: true });
    expect(alone.sharesEdges).toBeUndefined();
    expect(twin.sharesEdges).toBe(true);
  });
});
