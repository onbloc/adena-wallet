import { TransactionBuilder } from '../../utils/transaction.utils';

describe('TransactionBuilder.fee', () => {
  it.each([0, -1, 0.5, 1e-7, 1e21, NaN, Infinity, -Infinity])('rejects %s', (amount) => {
    expect(() => TransactionBuilder.create().fee(amount, 'ugnot')).toThrow();
  });

  it.each(['0ugnot', ' ugnot'])('rejects denomination "%s"', (denom) => {
    expect(() => TransactionBuilder.create().fee(1, denom)).toThrow();
  });

  it('accepts a fee of 1000 ugnot', () => {
    expect(() => TransactionBuilder.create().fee(1000, 'ugnot')).not.toThrow();
  });
});
