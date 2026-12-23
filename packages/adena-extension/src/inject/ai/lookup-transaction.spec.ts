import { lookupTransaction } from './lookup-transaction';

const HASH = 'ab'.repeat(32);

describe('lookupTransaction', () => {
  const reply = (body: unknown): void => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body))));
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['confirmed', { result: { height: '5', tx_result: { ResponseBase: { Error: null } } } }],
    ['failed', { result: { height: '5', tx_result: { ResponseBase: { Error: { '@type': '/std.OutOfGas' } } } } }],
    ['not_found', { error: { message: 'Internal error', data: `Could not find tx result for hash #${HASH}` } }],
  ])('reads %s', async (expected, body) => {
    reply(body);
    expect(await lookupTransaction('https://rpc:443/', HASH)).toBe(expected);
    expect(fetch).toHaveBeenCalledWith(`https://rpc:443/tx?hash=0x${HASH}`, expect.anything());
  });

  it.each([
    { message: 'Internal error', data: 'indexing is disabled' },
    { message: 'Method not found' },
  ])('does not take another error for a missing transaction: $message', async (error) => {
    reply({ error });
    await expect(lookupTransaction('https://rpc', HASH)).rejects.toThrow();
  });
});
