import { getGrc20RegConfig } from '@common/utils/grc20reg-config';
import { Tx } from '@gnolang/tm2-js-client';
import { toBase64 } from 'adena-module';

import { fetchTransactionResult, readTransactionResult, RpcTransaction } from './transaction-result';

const OWNER = `g1${'q'.repeat(38)}`;
const POOL = `g1${'p'.repeat(38)}`;
const HASH = 'ab'.repeat(32);
const { tokenPackages } = getGrc20RegConfig('onyx-1');
const options = { hash: HASH, owner: OWNER, tokenPackages };
const GRC20 = 'gno.land/p/nt/grc20/v0';

const transfer = (token: string, from: string, to: string, value: string, pkg_path = GRC20): object => ({
  '@type': '/tm.Event',
  type: 'Transfer',
  pkg_path,
  attrs: [{ key: 'token', value: token }, { key: 'from', value: from }, { key: 'to', value: to }, { key: 'value', value }],
});
const coins = (from: string, to: string, value: string): object => ({ '@type': '/bank.TransferEvent', from, to, coins: value });
const tx = toBase64(Tx.encode(Tx.fromJSON({ messages: [], fee: { gas_wanted: '153223785', gas_fee: '153224ugnot' }, signatures: [], memo: '' })).finish());
const answer = (base: object = {}, extra: object = {}): RpcTransaction => ({
  hash: toBase64(new Uint8Array(32).fill(0xab)),
  height: '2083041',
  tx,
  tx_result: { ResponseBase: { Error: null, Log: 'msg:0,success:true', Events: null, ...base }, GasWanted: '153223785', GasUsed: '139294573' },
  ...extra,
}) as RpcTransaction;

const WUGNOT = 'gno.land/r/gnoland/wugnot.wugnot.0000000';
const GNS = 'gno.land/r/gnoswap/gns.GNS.0000000';
const swap = [
  coins(OWNER, POOL, '5000000ugnot'),
  transfer(WUGNOT, '', OWNER, '5000000'),
  { '@type': '/tm.StorageDepositEvent', bytes_delta: '2158', fee_delta: '215800ugnot' },
  transfer(WUGNOT, OWNER, POOL, '5000000'),
  transfer(GNS, POOL, `g1${'z'.repeat(38)}`, '28825'),
  transfer(GNS, POOL, OWNER, '19216838'),
  { '@type': '/tm.StorageUnlockEvent', bytes_delta: '-2158', fee_refund: '215800ugnot', refund_withheld: false },
  { '@type': '/tm.StorageDepositEvent', bytes_delta: '7', fee_delta: '700ugnot' },
];

describe('readTransactionResult', () => {
  it('reads what a swap really moved', () => {
    expect(readTransactionResult(answer({ Events: swap }), options)).toEqual({
      success: true,
      height: 2083041,
      time: null,
      gasUsed: '139294573',
      gasWanted: '153223785',
      fee: '153224ugnot',
      storageUgnot: '700',
      failure: null,
      changes: [{ asset: 'ugnot', amount: '-5000000' }, { asset: 'gno.land/r/gnoswap/gns.GNS', amount: '19216838' }],
    });
  });

  it('reads a send, and nothing for a send to itself', () => {
    expect(readTransactionResult(answer({ Events: [coins(OWNER, POOL, '61214ugnot,3gno.land/r/demo/foo:bar')] }), options).changes)
      .toEqual([{ asset: 'ugnot', amount: '-61214' }, { asset: 'gno.land/r/demo/foo:bar', amount: '-3' }]);
    expect(readTransactionResult(answer({ Events: [coins(OWNER, OWNER, '5ugnot')] }), options).changes).toEqual([]);
  });

  it('believes no Transfer event of another package', () => {
    const events = [transfer(GNS, POOL, OWNER, '999', 'gno.land/r/evil/token'), transfer(GNS, POOL, OWNER, 'many')];
    expect(readTransactionResult(answer({ Events: events }), options).changes).toEqual([]);
  });

  it('keeps tokens of one symbol apart', () => {
    const events = [transfer(GNS, POOL, OWNER, '5'), transfer(GNS.replace(/0$/, '1'), OWNER, POOL, '3')];
    expect(readTransactionResult(answer({ Events: events }), options).changes.map(({ amount }) => amount)).toEqual(['-3', '5']);
  });

  it('counts no refund that was withheld', () => {
    const events = [{ '@type': '/tm.StorageUnlockEvent', fee_refund: '100ugnot', refund_withheld: true }];
    expect(readTransactionResult(answer({ Events: events }), options).storageUgnot).toBe('0');
  });

  it.each([
    ['a known error', { '@type': '/std.OutOfGasError' }, 'gas used (60013700) exceeds', 'It ran out of gas.'],
    ['an error with a text', { '@type': '/abci.StringError', value: 'storage deposit failed:\n\u202e insufficient coins' }, '', 'storage deposit failed: insufficient coins'],
    [
      'a trace', { '@type': '/vm.VMPanicError' },
      '--= Error =--\nData: vm.VMPanicError{}\nMsg Traces:\n    0  github.com/gnolang/gno/errors.go:178 - slippage too high\nStack Trace:\n    0  github.com/gnolang/gno/errors.go:93',
      'slippage too high',
    ],
    ['a stack', { '@type': '/std.InternalError' }, 'recovered: unexpected node\nstack:\ngoroutine 362', 'recovered: unexpected node'],
    ['no text', { '@type': '/std.InternalError' }, '', 'The network gave no reason.'],
  ])('says why it failed from %s', (_, Error, Log, reason) => {
    const result = readTransactionResult(answer({ Error, Log, Events: swap }), options);
    expect(result).toMatchObject({ success: false, failure: reason, changes: [], fee: '153224ugnot' });
  });

  it('cuts a long reason', () => {
    const Error = { '@type': '/abci.StringError', value: 'x'.repeat(5000) };
    expect(readTransactionResult(answer({ Error }), options).failure).toHaveLength(300);
  });

  it('leaves out a fee it cannot read', () => {
    expect(readTransactionResult(answer({}, { tx: '%%%' }), options).fee).toBeNull();
  });

  it.each([
    ['another transaction', { hash: toBase64(new Uint8Array(32)) }],
    ['one without a block', { height: '0' }],
    ['one without a result', { tx_result: undefined }],
  ])('refuses %s', (_, extra) => {
    expect(() => readTransactionResult(answer({}, extra), options)).toThrow();
  });
});

describe('fetchTransactionResult', () => {
  afterEach(() => vi.unstubAllGlobals());
  const json = (body: object): Response => new Response(JSON.stringify(body));

  it('adds the time of the block', async () => {
    const time = '2026-12-24T06:12:10.481896153Z';
    const fetch = vi.fn(async (url: string) => json({ result: url.includes('/tx?') ? answer() : { block_metas: [{ header: { time } }] } }));
    vi.stubGlobal('fetch', fetch);
    expect(await fetchTransactionResult(['https://rpc/'], options)).toMatchObject({ height: 2083041, time });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `https://rpc/tx?hash=0x${HASH}`, 'https://rpc/blockchain?minHeight=2083041&maxHeight=2083041',
    ]);
  });

  it('keeps the result when the block cannot be read', async () => {
    vi.stubGlobal('fetch', async (url: string) => json(url.includes('/tx?') ? { result: answer() } : { error: {} }));
    expect(await fetchTransactionResult(['https://rpc'], options)).toMatchObject({ height: 2083041, time: null });
  });

  it('reads from the next node when one fails', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.startsWith('https://down')) throw new TypeError('Failed to fetch');
      return json(url.includes('/tx?') ? { result: answer() } : { result: { block_metas: [{ header: { time: '2026-12-24T06:12:10Z' } }] } });
    });
    expect(await fetchTransactionResult(['https://down', 'https://rpc'], options))
      .toMatchObject({ height: 2083041, time: '2026-12-24T06:12:10Z' });
  });

  it('throws while the node does not know the transaction', async () => {
    vi.stubGlobal('fetch', async () => json({ error: { data: 'could not find tx result' } }));
    await expect(fetchTransactionResult(['https://rpc'], options)).rejects.toThrow();
  });
});
