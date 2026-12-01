import { TransactionType } from '../../../../agent';
import { TokenSymbol } from '../../../wallet/tokens';
import { describeTransaction, REALM_CALL_WARNING } from '../describeTransaction';

describe('describeTransaction', () => {
  it('shows every field of a prepared transfer', () => {
    const description = describeTransaction({
      type: TransactionType.Transfer,
      chainId: 'gnoland-1',
      from: 'g1from',
      to: 'g1to',
      amount: '0.5',
      token: TokenSymbol.Gnot,
    });

    expect(description.title).toBe('Transfer prepared');
    expect(Object.fromEntries(description.rows)).toEqual({
      From: 'g1from',
      To: 'g1to',
      Amount: '0.5 GNOT',
      Chain: 'gnoland-1',
    });
  });

  it('shows every field of a prepared token approval', () => {
    const description = describeTransaction({
      type: TransactionType.Allowance,
      chainId: 'gnoland-1',
      from: 'g1owner',
      spender: 'g1spender',
      amount: '10',
      token: TokenSymbol.Gns,
      packagePath: 'gno.land/r/alternate/gns',
    });

    expect(description.title).toBe('Approval prepared');
    expect(Object.fromEntries(description.rows)).toEqual({
      Owner: 'g1owner',
      Spender: 'g1spender',
      Amount: '10 GNS',
      'Token realm': 'gno.land/r/alternate/gns',
      Chain: 'gnoland-1',
    });
  });

  it('shows the realm, function and each argument of a prepared realm call, with a warning', () => {
    const description = describeTransaction({
      type: TransactionType.RealmCall,
      chainId: 'gnoland-1',
      from: 'g1caller',
      pkgPath: 'gno.land/r/demo/counter',
      func: 'Increment',
      args: [
        { name: 'n', type: 'int', value: '3' },
        { name: 'to', type: 'address', value: 'g1to' },
      ],
    });

    expect(description.title).toBe('Realm call prepared');
    expect(description.rows).toEqual([
      ['Caller', 'g1caller'],
      ['Realm', 'gno.land/r/demo/counter'],
      ['Function', 'Increment'],
      ['n (int)', '3'],
      ['to (address)', 'g1to'],
      ['Chain', 'gnoland-1'],
    ]);
    expect(description.warning).toBe(REALM_CALL_WARNING);
  });

  it('shows no warning for transfers', () => {
    const description = describeTransaction({
      type: TransactionType.Transfer,
      chainId: 'gnoland-1',
      from: 'g1from',
      to: 'g1to',
      amount: '1',
      token: TokenSymbol.Gnot,
    });

    expect(description.warning).toBeUndefined();
  });
});
