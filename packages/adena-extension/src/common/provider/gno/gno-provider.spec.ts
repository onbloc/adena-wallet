import { Any, ResponseDeliverTx, stringToBase64, TM2Error, Tx, uint8ArrayToBase64 } from '@gnolang/tm2-js-client';
import { HttpClient } from '@gnolang/tm2-rpc';
import axios from 'axios';
import type { Mock } from 'vitest';

import { GnoProvider, SimulationRefusedError } from './gno-provider';
import { postABCIResponse } from './utils';

vi.mock('./utils', async () => ({
  ...(await vi.importActual<typeof import('./utils')>('./utils')),
  postABCIResponse: vi.fn(),
}));

vi.mock('axios');

describe('GnoProvider', () => {
  const postABCIResponseMock = postABCIResponse as Mock;
  const axiosPostMock = axios.post as Mock;

  beforeEach(() => {
    postABCIResponseMock.mockReset();
    axiosPostMock.mockReset();
  });

  describe('sendTransactionSync', () => {
    it('returns the broadcast tx hash as lowercase hex', async () => {
      // The node answers with a base64 hash; the wallet uses hex.
      const base64Hash = '2dD/aBpjSdCTwYdaF64b+bekuBdenwWbYezWfn3JHWE=';
      const hexHash = 'd9d0ff681a6349d093c1875a17ae1bf9b7a4b8175e9f059b61ecd67e7dc91d61';
      axiosPostMock.mockResolvedValue({
        data: { result: { error: null, data: null, log: '', hash: base64Hash } },
      });

      const provider = new GnoProvider('https://rpc.example', 'test-13');
      const result = await provider.sendTransactionSync('encoded-tx');

      expect(result.hash).toBe(hexHash);
    });
  });

  describe('sendTransactionCommit', () => {
    const execute = (): Mock => vi.spyOn(HttpClient.prototype, 'execute')
      .mockRejectedValue(new TypeError('Failed to fetch')) as unknown as Mock;
    const provider = (): GnoProvider => new GnoProvider('https://rpc.example', 'test-13', 'https://fallback.example');

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('asks before every request, so also before the one to the fallback', async () => {
      const requests = execute();
      const maySend = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);

      await expect(provider().sendTransactionCommit('dHg=', maySend)).rejects.toThrow('may not be sent');

      expect(maySend).toHaveBeenCalledTimes(2);
      expect(requests).toHaveBeenCalledOnce();
    });

    it('tells a verdict on the transaction from another error of the node', async () => {
      const send = (): Promise<unknown> => provider().sendTransactionCommit('dHg=', async () => true).catch(error => error);
      const response = (check: object): object => ({
        jsonrpc: '2.0',
        id: 1,
        result: {
          check_tx: { ResponseBase: check, GasWanted: '1', GasUsed: '1' },
          deliver_tx: { ResponseBase: { Error: null, Data: null, Events: null, Log: '', Info: '' }, GasWanted: '0', GasUsed: '0' },
          hash: 'dHg=',
          height: '1',
        },
      });
      const requests = vi.spyOn(HttpClient.prototype, 'execute') as unknown as Mock;

      requests.mockResolvedValueOnce(response({
        Error: { '@type': '/std.InvalidSequenceError' }, Data: null, Events: null, Log: 'sequence', Info: '',
      }));
      expect(await send()).toBeInstanceOf(TM2Error);

      requests.mockRejectedValueOnce(new Error(JSON.stringify({ code: -32603, message: 'Internal error', data: 'Tx already exists in cache' })));
      const other = await send();
      expect(other).toBeInstanceOf(Error);
      expect(other).not.toBeInstanceOf(TM2Error);
    });

    it('goes on to the fallback while it may', async () => {
      const requests = execute();

      await expect(provider().sendTransactionCommit('dHg=', async () => true)).rejects.toThrow('Failed to fetch');

      expect(requests).toHaveBeenCalledTimes(2);
    });
  });

  describe('simulateTx', () => {
    it('tells a refusal of the chain from an error of the connection', async () => {
      const provider = new GnoProvider('https://rpc.example', 'test-13');
      // A panic of a contract arrives as a bare text, not as an error type of the chain.
      const panic = Any.encode({ type_url: 'halted', value: new Uint8Array() }).finish();
      const refused = ResponseDeliverTx.encode(ResponseDeliverTx.fromPartial({
        response_base: { error: { type_url: '/abci.StringError', value: panic }, log: 'msg:0,success:false' },
      })).finish();
      axiosPostMock.mockResolvedValue({ data: { result: { response: { Value: uint8ArrayToBase64(refused) } } } });
      const error = await provider.simulateTx(Tx.fromPartial({})).catch(e => e);
      expect(error).toBeInstanceOf(SimulationRefusedError);
      expect(error.message).toBe('halted');

      axiosPostMock.mockRejectedValue(new Error('timeout'));
      const lost = await provider.simulateTx(Tx.fromPartial({})).catch(e => e);
      expect(lost).toBeInstanceOf(Error);
      expect(lost).not.toBeInstanceOf(SimulationRefusedError);
    });
  });

  describe('getSessions', () => {
    it('returns an empty list when chain returns JSON null data', async () => {
      postABCIResponseMock.mockResolvedValue(makeABCIResponse(stringToBase64('null')));

      const provider = new GnoProvider('https://rpc.example', 'test-13');
      const sessions = await provider.getSessions('g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5');

      expect(sessions).toEqual([]);
    });

    it('returns an empty list when chain returns an empty JSON array', async () => {
      postABCIResponseMock.mockResolvedValue(makeABCIResponse(stringToBase64('[]')));

      const provider = new GnoProvider('https://rpc.example', 'test-13');
      const sessions = await provider.getSessions('g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5');

      expect(sessions).toEqual([]);
    });

    it('retries on the fallback endpoint when the primary one is unreachable', async () => {
      postABCIResponseMock.mockImplementation(async (url: string) => {
        if (url === 'https://rpc.example') {
          throw new TypeError('Failed to fetch');
        }
        return makeABCIResponse(stringToBase64('[]'));
      });

      const provider = new GnoProvider('https://rpc.example', 'test-13', 'https://rpc.fallback');
      const sessions = await provider.getSessions('g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5');

      expect(sessions).toEqual([]);
      expect(postABCIResponseMock.mock.calls.map(([url]) => url)).toEqual([
        'https://rpc.example',
        'https://rpc.fallback',
      ]);
    });
  });

  describe('getSessionAddresses', () => {
    const read = (): Promise<string[]> => new GnoProvider('https://rpc.example', 'test-13').getSessionAddresses('g1owner');
    const reply = (ResponseBase?: object): object => ({ jsonrpc: '2.0', id: 1, result: { response: { ResponseBase } } });
    const session = (address?: string): object => ({ BaseSessionAccount: { BaseAccount: { address }, master_address: 'g1owner' } });
    const listed = (value: unknown): object => reply({ Error: null, Data: stringToBase64(JSON.stringify(value)) });

    it.each<[string, unknown, string[]]>([
      ['no session', null, []],
      ['an empty list', [], []],
      ['sessions', [session('g1one'), session('g1two')], ['g1one', 'g1two']],
    ])('reads %s', async (_, value, addresses) => {
      postABCIResponseMock.mockResolvedValue(listed(value));
      await expect(read()).resolves.toEqual(addresses);
      expect(postABCIResponseMock.mock.calls[0][1].params[0]).toBe('auth/accounts/g1owner/sessions');
    });

    it.each<[string, object]>([
      ['an error of the RPC', { jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'Internal error' } }],
      ['an error next to a result', { ...listed(null), error: { code: -32603, message: 'Internal error' } }],
      ['no response', reply()],
      ['an error of the chain', reply({ Error: { '@type': '/std.InvalidAddressError' }, Data: null })],
      ['an error of the chain next to data', reply({ Error: { '@type': '/std.InternalError' }, Data: stringToBase64('null') })],
      ['no data', reply({ Error: null, Data: null })],
      ['empty data', reply({ Error: null, Data: '' })],
      ['something else than a list', listed({})],
      ['a session without an address', listed([session('g1one'), session()])],
      ['another shape of a session', listed([{ address: 'g1one' }])],
    ])('takes %s for no answer', async (_, response) => {
      postABCIResponseMock.mockResolvedValue(response);
      await expect(read()).rejects.toThrow();
    });
  });

  // The replies below are verbatim `vm/qeval` output from gno.land mainnet for
  // `gno.land/r/gnoswap/gnft`.
  describe('evaluateFunction', () => {
    const makeProvider = (response: string): GnoProvider => {
      const provider = new GnoProvider('https://rpc.example', 'test-13');
      vi.spyOn(provider, 'evaluateExpression').mockResolvedValue(response);
      return provider;
    };

    it('reads a lone string result', async () => {
      const provider = makeProvider('("GNOSWAP NFT" string)');

      await expect(provider.evaluateFunction('gno.land/r/gnoswap/gnft', 'Name')).resolves.toEqual({
        value: 'GNOSWAP NFT',
        rest: '',
      });
    });

    it('reads a (string, error) result and keeps the nil error tuple', async () => {
      const provider = makeProvider('("ipfs://cid/1.png" string)\n(undefined)');

      await expect(
        provider.evaluateFunction('gno.land/r/gnoswap/gnft', 'TokenURI', ['1']),
      ).resolves.toEqual({ value: 'ipfs://cid/1.png', rest: '(undefined)' });
    });

    it('reads a (string, error) result whose error is a struct literal', async () => {
      const provider = makeProvider(
        '("" string)\n(&(struct{("token has no uri" string)} errors.errorString) *errors.errorString)',
      );

      await expect(
        provider.evaluateFunction('gno.land/r/gnoswap/gnft', 'TokenURI', ['999999']),
      ).resolves.toEqual({
        value: '',
        rest: '(&(struct{("token has no uri" string)} errors.errorString) *errors.errorString)',
      });
    });

    // `.uverse.address` is not a bare word; the previous regex-based decoder
    // skipped the tuple entirely and reported no value.
    it('reads a value whose type token carries dots', async () => {
      const provider = makeProvider(
        '("g1q6d4ns7zkr492rgl0pcgf5ajaf2dlz0nnptky3" .uverse.address)\n(undefined)',
      );

      await expect(
        provider.getValueByEvaluateExpression('gno.land/r/gnoswap/gnft', 'OwnerOf', ['1']),
      ).resolves.toBe('g1q6d4ns7zkr492rgl0pcgf5ajaf2dlz0nnptky3');
    });

    it('escapes string arguments instead of splicing them in raw', async () => {
      const provider = makeProvider('("" string)');
      const evaluateExpression = vi.spyOn(provider, 'evaluateExpression');

      await provider.evaluateFunction('gno.land/r/gnoswap/gnft', 'TokenURI', ['a"b']);

      expect(evaluateExpression).toHaveBeenCalledWith(
        'gno.land/r/gnoswap/gnft',
        'TokenURI("a\\"b")',
      );
    });

    it('reads a nil result as null rather than the string "undefined"', async () => {
      const provider = makeProvider('(undefined)');

      await expect(
        provider.getValueByEvaluateExpression('gno.land/r/gnoswap/gnft', 'OwnerOf', ['1']),
      ).resolves.toBeNull();
    });

    it('returns null when the node call fails', async () => {
      const provider = new GnoProvider('https://rpc.example', 'test-13');
      vi.spyOn(provider, 'evaluateExpression').mockRejectedValue(new Error('boom'));

      await expect(
        provider.evaluateFunction('gno.land/r/gnoswap/gnft', 'Name'),
      ).resolves.toBeNull();
    });
  });
});

function makeABCIResponse(data: string): object {
  return {
    result: {
      response: {
        ResponseBase: {
          Data: data,
        },
      },
    },
  };
}
