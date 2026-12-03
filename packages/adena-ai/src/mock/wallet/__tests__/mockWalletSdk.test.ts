import { TransactionType, WalletErrorCode, type RealmCallParams } from '../../../agent';
import { INVALID_ADDRESS_LENGTH_MESSAGE, isValidAddress } from '../address';
import { FIXTURE } from '../fixture';
import { MockWalletSdk } from '../mockWalletSdk';
import { TOKEN_SYMBOLS, TokenSymbol } from '../tokens';

const [acc1] = FIXTURE.accounts;
const other = FIXTURE.contacts[0].address;
const to = FIXTURE.recipient;
const gnot = TokenSymbol.Gnot;
const gns = TokenSymbol.Gns;
const invalidChecksum = to.slice(0, -1) + (to.endsWith('q') ? 'p' : 'q');

const makeSdk = () => new MockWalletSdk();

const send = (amount: string, token: string = gnot) => ({
  from: acc1.address,
  to,
  amount,
  token,
});

const give = (amount: string, token: string = gns, spender = other) => ({
  from: acc1.address,
  spender,
  amount,
  token,
});

describe('configured wallet chain', () => {
  it('binds fixture transfer and approval drafts to the selected chain', async () => {
    const sdk = new MockWalletSdk({ chainId: 'onyx-1' });
    const before = sdk.inspect();
    for (const draft of [await sdk.transfer(send('0.000001')), await sdk.approve(give('0.000001'))]) {
      expect(draft.summary).toMatchObject({ chainId: 'onyx-1', amount: '0.000001' });
      expect(draft.tx).toMatchObject({ chainId: 'onyx-1', signatures: [] });
    }
    expect(sdk.inspect()).toEqual(before);
  });

  it.each(['', ' onyx-1', 'onyx 1', 'a'.repeat(129)])('rejects malformed chain %p', chainId => {
    expect(() => new MockWalletSdk({ chainId })).toThrow();
  });
});

describe('fixtures and address check', () => {
  it('uses addresses that pass the wallet address check', () => {
    const all = [
      ...FIXTURE.accounts.map((a) => a.address),
      ...FIXTURE.contacts.map((c) => c.address),
      FIXTURE.recipient,
    ];
    expect(all.filter((address) => !isValidAddress(address))).toEqual([]);
  });

  it.each([
    '',
    'g1',
    acc1.address.slice(1), // wrong prefix
    acc1.address + 'q', // too long
    acc1.address.slice(0, -1), // too short
    'x1' + acc1.address.slice(2), // right length, wrong prefix
    acc1.address.slice(0, -1) + (acc1.address.endsWith('q') ? 'p' : 'q'),
  ])('rejects %p', (address) => {
    expect(isValidAddress(address)).toBe(false);
  });

  it.each([
    'g1' + 'b'.repeat(38),
    'g1' + '1'.repeat(38),
    'g1' + 'A'.repeat(38),
  ])('rejects %p despite a matching prefix and length', async (address) => {
    expect(isValidAddress(address)).toBe(false);
    await expect(makeSdk().getBalance(address)).rejects.toMatchObject({ code: WalletErrorCode.InvalidAddress });
  });
});

describe('getBalance', () => {
  it('returns every token as a canonical decimal', async () => {
    const sdk = makeSdk();

    expect(await sdk.getBalance(acc1.address)).toEqual({ GNOT: '10', GNS: '250' });
  });

  it('returns zeros for a valid address the wallet has never seen', async () => {
    expect(await makeSdk().getBalance(to)).toEqual({ GNOT: '0', GNS: '0' });
  });

  it('rejects a malformed address', async () => {
    await expect(makeSdk().getBalance('alice')).rejects.toMatchObject({
      code: WalletErrorCode.InvalidAddress,
    });
  });

  it.each([
    ['empty', ''],
    ['too short', acc1.address.slice(0, -1)],
    ['too long', acc1.address + 'q'],
  ])('tells the user the address length is invalid when it is %s', async (_label, address) => {
    await expect(makeSdk().getBalance(address)).rejects.toMatchObject({
      code: WalletErrorCode.InvalidAddress,
      message: INVALID_ADDRESS_LENGTH_MESSAGE,
    });
  });

  it('keeps the generic message for a right-length address in the wrong format', async () => {
    await expect(makeSdk().getBalance('x1' + acc1.address.slice(2))).rejects.toMatchObject({
      code: WalletErrorCode.InvalidAddress,
      message: 'Not a valid g1... address',
    });
  });
});

describe('transfer', () => {
  it('builds a token transfer from its validated package identity and base units', async () => {
    const { summary, tx } = await makeSdk().transfer(send('0.063607', 'gno.land/r/gnoswap/gns'));
    expect(summary).toMatchObject({ token: 'GNS', amount: '0.063607' });
    expect(tx).toEqual({
      chainId: 'gnoland-1',
      messages: [{ type: '/vm.m_call', value: { caller: acc1.address, pkg_path: 'gno.land/r/gnoswap/gns', func: 'Transfer', args: [to, '63607'], send: '' } }],
      signatures: [],
    });
  });

  it('prepares a transfer with a normalized amount and moves no funds', async () => {
    const sdk = makeSdk();

    const { summary, tx } = await sdk.transfer(send('0.50'));

    expect(summary).toEqual({
      type: TransactionType.Transfer,
      chainId: 'gnoland-1',
      from: acc1.address,
      to,
      amount: '0.5',
      token: gnot,
    });
    expect(tx).toEqual({
      chainId: 'gnoland-1',
      messages: [{ type: '/bank.MsgSend', value: { from_address: acc1.address, to_address: to, amount: '500000ugnot' } }],
      signatures: [],
    });
    expect(await sdk.getBalance(acc1.address)).toEqual({ GNOT: '10', GNS: '250' });
    expect(await sdk.getBalance(to)).toEqual({ GNOT: '0', GNS: '0' });
  });

  it.each([
    ['sender is malformed', { ...send('1'), from: 'alice' }, WalletErrorCode.InvalidAddress],
    ['sender holds nothing', { ...send('1'), from: to }, WalletErrorCode.InsufficientBalance],
    ['recipient is malformed', { ...send('1'), to: 'alice' }, WalletErrorCode.InvalidAddress],
    ['recipient checksum is invalid', { ...send('1'), to: invalidChecksum }, WalletErrorCode.InvalidAddress],
    ['amount is zero', send('0'), WalletErrorCode.InvalidAmount],
    ['amount is negative', send('-1'), WalletErrorCode.InvalidAmount],
    ['amount is not a number', send('half'), WalletErrorCode.InvalidAmount],
    ['amount is finer than 6 decimals', send('0.0000001'), WalletErrorCode.InvalidAmount],
    ['balance is too low', send('10.000001'), WalletErrorCode.InsufficientBalance],
    ['the token is unknown', send('1', 'DOGE'), WalletErrorCode.UnknownToken],
  ])('refuses when %s', async (_label, params, code) => {
    await expect(makeSdk().transfer(params)).rejects.toMatchObject({ code });
  });

  it('allows spending exactly the whole balance', async () => {
    const { summary } = await makeSdk().transfer(send('10'));

    expect(summary.amount).toBe('10');
  });

  it('finds a token by its symbol in any case and answers with the canonical symbol', async () => {
    const { summary } = await makeSdk().transfer(send('1', ' gnot '));

    expect(summary.token).toBe(gnot);
  });

  it('tells the user the recipient address length is invalid', async () => {
    await expect(makeSdk().transfer({ ...send('1'), to: to.slice(0, -1) })).rejects.toMatchObject({
      code: WalletErrorCode.InvalidAddress,
      message: INVALID_ADDRESS_LENGTH_MESSAGE,
    });
  });

  it('lowercases both addresses', async () => {
    const { summary } = await makeSdk().transfer({
      ...send('0.5'),
      from: acc1.address.toUpperCase(),
      to: to.toUpperCase(),
    });

    expect([summary.from, summary.to]).toEqual([acc1.address, to]);
  });

  it('leaves balances unchanged however often it is called', async () => {
    const sdk = makeSdk();

    await sdk.transfer(send('6'));
    await sdk.transfer(send('6'));

    expect(await sdk.getBalance(acc1.address)).toEqual({ GNOT: '10', GNS: '250' });
  });
});

describe('approve', () => {
  it('prepares an allowance and moves no funds', async () => {
    const sdk = makeSdk();

    const { summary, tx } = await sdk.approve(give('5.0', ' gns '));

    expect(summary).toEqual({
      type: TransactionType.Allowance,
      chainId: 'gnoland-1',
      from: acc1.address,
      spender: other,
      amount: '5',
      token: gns,
      packagePath: 'gno.land/r/gnoswap/gns',
    });
    expect(tx).toEqual({
      chainId: 'gnoland-1',
      messages: [{ type: '/vm.m_call', value: { caller: acc1.address, pkg_path: 'gno.land/r/gnoswap/gns', func: 'Approve', args: [other, '5000000'], send: '' } }],
      signatures: [],
    });
    expect(await sdk.getBalance(acc1.address)).toEqual({ GNOT: '10', GNS: '250' });
  });

  it('allows an amount above the balance, like ERC-20', async () => {
    const { summary } = await makeSdk().approve(give('1000'));

    expect(summary.amount).toBe('1000');
  });

  it('lowercases the spender', async () => {
    const { summary } = await makeSdk().approve(give('5', gns, other.toUpperCase()));

    expect(summary.spender).toBe(other);
  });

  it.each([
    ['owner is malformed', { ...give('5'), from: 'alice' }, WalletErrorCode.InvalidAddress],
    ['spender is malformed', give('5', gns, 'x1' + to.slice(2)), WalletErrorCode.InvalidAddress],
    ['spender has the wrong length', give('5', gns, to.slice(0, -1)), WalletErrorCode.InvalidAddress],
    ['spender checksum is invalid', give('5', gns, invalidChecksum), WalletErrorCode.InvalidAddress],
    ['amount is zero', give('0'), WalletErrorCode.InvalidAmount],
    ['amount is negative', give('-1'), WalletErrorCode.InvalidAmount],
    ['amount is not a number', give('lots'), WalletErrorCode.InvalidAmount],
    ['the token is unknown', give('5', 'DOGE'), WalletErrorCode.UnknownToken],
    ['native tokens have no allowances', give('5', gnot), WalletErrorCode.UnsupportedToken],
  ])('refuses when %s', async (_label, params, code) => {
    await expect(makeSdk().approve(params)).rejects.toMatchObject({ code });
  });

  it('tells the user the spender address length is invalid', async () => {
    await expect(makeSdk().approve(give('5', gns, to.slice(0, -1)))).rejects.toMatchObject({
      message: INVALID_ADDRESS_LENGTH_MESSAGE,
    });
  });
});

describe('callRealm', () => {
  // Overrides may break the type on purpose; the wallet must still guard the shape.
  const call = (overrides: object = {}): RealmCallParams => ({
    from: acc1.address,
    pkgPath: 'gno.land/r/demo/counter',
    func: 'Increment',
    args: [
      { name: 'n', type: 'int', value: '-3' },
      { name: 'to', type: 'address', value: to },
    ],
    ...overrides,
  });

  it('prepares an m_call with no coins and moves no funds', async () => {
    const sdk = makeSdk();

    const { summary, tx } = await sdk.callRealm({ ...call(), from: acc1.address.toUpperCase() });

    expect(summary).toEqual({
      type: TransactionType.RealmCall,
      chainId: 'gnoland-1',
      from: acc1.address,
      pkgPath: 'gno.land/r/demo/counter',
      func: 'Increment',
      args: [
        { name: 'n', type: 'int', value: '-3' },
        { name: 'to', type: 'address', value: to },
      ],
    });
    expect(tx).toEqual({
      chainId: 'gnoland-1',
      messages: [{ type: '/vm.m_call', value: { caller: acc1.address, pkg_path: 'gno.land/r/demo/counter', func: 'Increment', args: ['-3', to], send: '' } }],
      signatures: [],
    });
    expect(await sdk.getBalance(acc1.address)).toEqual({ GNOT: '10', GNS: '250' });
  });

  it('accepts a call without arguments', async () => {
    const { tx } = await makeSdk().callRealm(call({ args: [] }));

    expect(tx).toMatchObject({ messages: [{ value: { args: [], send: '' } }] });
  });

  it.each([
    ['the caller is malformed', call({ from: 'alice' }), WalletErrorCode.InvalidAddress],
    ['the path is a package, not a realm', call({ pkgPath: 'gno.land/p/demo/avl' }), WalletErrorCode.InvalidArgument],
    ['the path is on another domain', call({ pkgPath: 'example.com/r/demo/counter' }), WalletErrorCode.InvalidArgument],
    ['the path has a trailing slash', call({ pkgPath: 'gno.land/r/demo/' }), WalletErrorCode.InvalidArgument],
    ['the path has uppercase letters', call({ pkgPath: 'gno.land/r/Demo/counter' }), WalletErrorCode.InvalidArgument],
    ['the function is not exported', call({ func: 'increment' }), WalletErrorCode.InvalidArgument],
    ['the function is a selector', call({ func: 'Counter.Inc' }), WalletErrorCode.InvalidArgument],
    ['an argument value is not a string', call({ args: [{ name: 'n', type: 'int', value: 3 }] }), WalletErrorCode.InvalidArgument],
    ['there are too many arguments', call({ args: Array.from({ length: 9 }, (_, i) => ({ name: `a${i}`, type: 'int', value: '1' })) }), WalletErrorCode.InvalidArgument],
  ])('refuses when %s', async (_label, params, code) => {
    await expect(makeSdk().callRealm(params)).rejects.toMatchObject({ code });
  });
});

describe('read-only wallet', () => {
  it('offers no signing and no allowance listing', () => {
    const sdk = makeSdk() as unknown as Record<string, unknown>;

    expect(sdk.sign).toBeUndefined();
    expect(sdk.getAllowances).toBeUndefined();
    expect(sdk.approvals).toBeUndefined();
  });

  it('reads balances in any address case', async () => {
    expect(await makeSdk().getBalance(acc1.address.toUpperCase())).toEqual({ GNOT: '10', GNS: '250' });
  });
});

describe('inspect', () => {
  it('shows only the funded accounts, before and after preparing', async () => {
    const sdk = makeSdk();
    const expected = { balances: { [acc1.address]: { GNOT: '10', GNS: '250' } } };

    expect(sdk.inspect()).toEqual(expected);
    await sdk.transfer(send('0.5'));
    await sdk.approve(give('5'));
    expect(sdk.inspect()).toEqual(expected);
  });
});

describe('owner-scoped holdings snapshots', () => {
  it.each([1, 2])('keeps native transfers and approvals separate from %s GNOT lookalikes', async (count) => {
    const holdings = [
      { symbol: 'GNOT', packagePath: 'gno.land/r/a/gnot', amount: '0.5', decimals: 8 },
      { symbol: 'gNoT', packagePath: 'gno.land/r/b/gnot', amount: '0.5', decimals: 2 },
    ].slice(0, count);
    const sdk = new MockWalletSdk({ accounts: [{ ...acc1, holdings }] });
    for (const token of ['GNOT', ' gNoT ', 'ugnot', ' UGNOT ']) {
      const { summary, tx } = await sdk.transfer(send('1', token));
      expect(summary).toEqual({
        type: TransactionType.Transfer, chainId: 'gnoland-1', from: acc1.address, to, amount: '1', token: 'GNOT',
      });
      expect(tx).toEqual({
        chainId: 'gnoland-1',
        messages: [{ type: '/bank.MsgSend', value: { from_address: acc1.address, to_address: to, amount: '1000000ugnot' } }],
        signatures: [],
      });
      await expect(sdk.approve(give('1', token))).rejects.toMatchObject({ code: WalletErrorCode.UnsupportedToken });
    }
    await expect(sdk.transfer(send('0.00000001', 'GNOT')))
      .rejects.toMatchObject({ code: WalletErrorCode.InvalidAmount });
    for (const holding of holdings) {
      for (const [prepared, func] of [
        [await sdk.transfer(send('0.25', holding.packagePath)), 'Transfer'],
        [await sdk.approve(give('0.25', holding.packagePath, to)), 'Approve'],
      ] as const) {
        expect(prepared.summary).toMatchObject({
          token: holding.symbol, packagePath: holding.packagePath, amount: '0.25',
        });
        expect(prepared.tx).toEqual({
          chainId: 'gnoland-1',
          messages: [{
            type: '/vm.m_call',
            value: {
              caller: acc1.address, pkg_path: holding.packagePath, func,
              args: [to, holding.decimals === 8 ? '25000000' : '25'], send: '',
            },
          }],
          signatures: [],
        });
      }
    }
  });

  it.each([false, true])('retains duplicate-symbol identity and builds actual eight-decimal drafts (reverse=%s)', async (reverse) => {
    const a = 'gno.land/r/gnoswap/gns';
    const b = 'gno.land/r/other/gns';
    const holdings = [
      { symbol: 'GNS', packagePath: a, amount: '12.5', decimals: 6 },
      { symbol: 'GNS', packagePath: b, amount: '3', decimals: 8 },
    ];
    const sdk = new MockWalletSdk({ accounts: [{ ...acc1, holdings: reverse ? holdings.reverse() : holdings }] });
    for (const prepare of [
      () => sdk.transfer(send('1.25', 'GNS')),
      () => sdk.approve(give('1.25', 'GNS', to)),
    ]) {
      await expect(prepare()).rejects.toMatchObject({ code: WalletErrorCode.AmbiguousToken, candidateIds: expect.arrayContaining([a, b]) });
    }
    for (const [prepared, func] of [
      [await sdk.transfer(send('1.25', b)), 'Transfer'],
      [await sdk.approve(give('1.25', b, to)), 'Approve'],
    ] as const) {
      expect(prepared.summary).toMatchObject({ token: 'GNS', packagePath: b, amount: '1.25' });
      expect(prepared.tx).toEqual({
        chainId: 'gnoland-1',
        messages: [{ type: '/vm.m_call', value: { caller: acc1.address, pkg_path: b, func, args: [to, '125000000'], send: '' } }],
        signatures: [],
      });
    }
    await expect(sdk.transfer(send('4', b))).rejects.toMatchObject({ code: WalletErrorCode.InsufficientBalance });
  });

  it('resolves each owner independently and retains each token precision', async () => {
    const a = 'gno.land/r/a/token';
    const b = 'gno.land/r/b/token';
    const sdk = new MockWalletSdk({
      accounts: [
        { ...acc1, holdings: [{ symbol: 'COIN', packagePath: a, amount: '2', decimals: 0 }] },
        { name: 'second', address: other, balances: { GNOT: '0', GNS: '0' },
          holdings: [{ symbol: 'COIN', packagePath: b, amount: '1.25', decimals: 2 }] },
      ],
    });
    const params = { from: acc1.address, to, token: 'COIN', amount: '2' };
    expect((await sdk.transfer(params)).summary).toMatchObject({ token: 'COIN', packagePath: a, amount: '2' });
    expect((await sdk.transfer({ ...params, from: other, amount: '1.25' })).summary)
      .toMatchObject({ token: 'COIN', packagePath: b, amount: '1.25' });
    await expect(sdk.transfer({ ...params, from: other, token: a }))
      .rejects.toMatchObject({ code: WalletErrorCode.UnknownToken });
    await expect(sdk.transfer({ ...params, amount: '1.1' }))
      .rejects.toMatchObject({ code: WalletErrorCode.InvalidAmount });
    await expect(sdk.transfer({ ...params, from: other, amount: '1.26' }))
      .rejects.toMatchObject({ code: WalletErrorCode.InsufficientBalance });
  });
});

describe('getTokenSymbols', () => {
  it('retains fixture symbols and exposes only native GNOT for an unknown owner', () => {
    const sdk = makeSdk();
    expect(sdk.getTokenSymbols(acc1.address.toUpperCase())).toEqual(TOKEN_SYMBOLS);
    expect(sdk.getTokenSymbols(to)).toEqual(['GNOT']);
  });

  it('lists owner symbols in snapshot order and uses them for exact-precision transfers', async () => {
    const path = 'gno.land/r/a/orbit';
    const otherPath = 'gno.land/r/b/else';
    const sdk = new MockWalletSdk({
      accounts: [
        {
          ...acc1,
          holdings: [
            { symbol: 'ORBit', packagePath: path, amount: '0.12345678', decimals: 8 },
            { symbol: 'beta', packagePath: 'gno.land/r/a/beta', amount: '1', decimals: 2 },
            { symbol: 'BETA', packagePath: 'gno.land/r/b/beta', amount: '1', decimals: 0 },
            { symbol: 'gnot', packagePath: 'gno.land/r/a/gnot', amount: '1', decimals: 8 },
          ],
        },
        {
          name: 'second', address: other, balances: { GNOT: '0', GNS: '0' },
          holdings: [{ symbol: 'Else', packagePath: otherPath, amount: '0.125', decimals: 3 }],
        },
      ],
    });
    const symbols = sdk.getTokenSymbols(acc1.address.toUpperCase());
    expect(symbols).toEqual(['GNOT', 'ORBit', 'beta']);
    expect(sdk.getTokenSymbols(other)).toEqual(['GNOT', 'Else']);
    expect(sdk.getTokenSymbols(to)).toEqual(['GNOT']);
    for (const [from, token, amount, pkgPath, units] of [
      [acc1.address, symbols[1], '0.12345678', path, '12345678'],
      [other, sdk.getTokenSymbols(other)[1], '0.125', otherPath, '125'],
    ]) {
      const prepared = await sdk.transfer({ from, to, token, amount });
      expect(prepared.summary).toMatchObject({ from, token, packagePath: pkgPath, amount });
      expect(prepared.tx).toEqual({
        chainId: 'gnoland-1',
        messages: [{ type: '/vm.m_call', value: { caller: from, pkg_path: pkgPath, func: 'Transfer', args: [to, units], send: '' } }],
        signatures: [],
      });
    }
    for (const token of ['ORBit', path]) {
      for (const from of [other, to]) {
        await expect(sdk.transfer({ from, to, token, amount: '0.1' }))
          .rejects.toMatchObject({ code: WalletErrorCode.UnknownToken });
      }
    }
    await expect(sdk.transfer(send('0.1', symbols[2])))
      .rejects.toMatchObject({
        code: WalletErrorCode.AmbiguousToken,
        candidateIds: ['gno.land/r/a/beta', 'gno.land/r/b/beta'],
      });
  });

  it('validates addresses with the same messages as balance lookup', () => {
    const sdk = makeSdk();
    expect(() => sdk.getTokenSymbols('alice')).toThrow(INVALID_ADDRESS_LENGTH_MESSAGE);
    expect(() => sdk.getTokenSymbols(invalidChecksum)).toThrow('Not a valid g1... address');
  });
});
