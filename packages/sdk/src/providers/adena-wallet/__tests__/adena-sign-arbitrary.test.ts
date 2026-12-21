import {
  makeArbitrarySignDoc,
  makeResponseMessage,
  WalletResponseFailureType,
  WalletResponseStatus,
  WalletResponseSuccessType,
} from '../../../core';
import { AdenaWalletProvider } from '../adena-wallet';
import { AdenaWallet, SignArbitraryResponse } from '../types';

const SIGNER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

function installAdena(adena: Partial<AdenaWallet>): void {
  Object.defineProperty(global, 'window', { value: { adena }, configurable: true, writable: true });
}

describe('AdenaWalletProvider.signArbitrary', () => {
  afterEach(() => {
    delete (global as { window?: unknown }).window;
  });

  it('forwards signer, data and purpose and maps the extension response', async () => {
    // Shape the extension answers with on approval
    const extensionResponse = {
      code: 0,
      status: 'success',
      type: 'SIGN_ARBITRARY',
      message: '',
      data: {
        signed: makeArbitrarySignDoc({
          chainId: 'gnoland-1',
          signer: SIGNER,
          data: 'hello',
          origin: 'https://gnoswap.io',
          purpose: 'auth/SignIn',
        }),
        signature: { pubKey: { typeUrl: '/tm.PubKeySecp256k1', value: 'AQ==' }, signature: 'AQ==' },
      },
    } as unknown as SignArbitraryResponse;
    const SignArbitrary = vi.fn().mockResolvedValue(extensionResponse);
    installAdena({ SignArbitrary });

    const response = await new AdenaWalletProvider().signArbitrary({
      signer: SIGNER,
      data: 'hello',
      purpose: 'auth/SignIn',
    });

    expect(SignArbitrary).toHaveBeenCalledWith({ signer: SIGNER, data: 'hello', purpose: 'auth/SignIn' });
    expect(response).toEqual({
      code: 0,
      status: WalletResponseStatus.SUCCESS,
      type: WalletResponseSuccessType.SIGN_ARBITRARY_SUCCESS,
      message: '',
      data: extensionResponse.data,
    });
  });

  it('passes a failure from the extension through', async () => {
    const failure = makeResponseMessage(WalletResponseFailureType.ACCOUNT_MISMATCH, {});
    installAdena({ SignArbitrary: vi.fn().mockResolvedValue(failure) });

    const response = await new AdenaWalletProvider().signArbitrary({
      signer: SIGNER,
      data: 'hello',
      purpose: 'auth/SignIn',
    });

    expect(response.type).toBe(WalletResponseFailureType.ACCOUNT_MISMATCH);
    expect(response.status).toBe(WalletResponseStatus.FAILURE);
  });

  it('surfaces the reason the extension gives in data.error as the message', async () => {
    const failure = makeResponseMessage(WalletResponseFailureType.INVALID_FORMAT, {
      error: 'purpose is required (e.g. "auth/SignIn")',
    });
    installAdena({ SignArbitrary: vi.fn().mockResolvedValue(failure) });

    const response = await new AdenaWalletProvider().signArbitrary({
      signer: SIGNER,
      data: 'hello',
      purpose: 'auth/SignIn',
    });

    expect(response.type).toBe(WalletResponseFailureType.INVALID_FORMAT);
    expect(response.message).toBe('purpose is required (e.g. "auth/SignIn")');
  });

  it('answers UNSUPPORTED_TYPE when the extension predates SignArbitrary', async () => {
    installAdena({});

    const response = await new AdenaWalletProvider().signArbitrary({
      signer: SIGNER,
      data: 'hello',
      purpose: 'auth/SignIn',
    });

    expect(response.type).toBe(WalletResponseFailureType.UNSUPPORTED_TYPE);
    expect(response.message).toBe('This Adena version does not support SignArbitrary. Please update Adena.');
  });

  it.each([
    [
      'a legacy {signer, data} document',
      'does not sign the gno sign-data format. Please update Adena. (the proof is in the earlier SignArbitrary format',
      {
        chain_id: 'gnoland-1',
        account_number: '0',
        sequence: '0',
        fee: { amount: [], gas: '0' },
        msgs: [{ type: 'sign/MsgSignData', value: { signer: SIGNER, data: 'aGVsbG8=' } }],
        memo: '',
      },
    ],
    ...[null, 'aGVsbG8=', [SIGNER, 'aGVsbG8='], { signer: SIGNER }].map((value): [string, string, unknown] => [
      `a document whose msg value is ${JSON.stringify(value)}`,
      'Adena returned a proof that verifiers refuse:',
      {
        chain_id: 'gnoland-1',
        account_number: '0',
        sequence: '0',
        fee: { amount: [], gas: '0' },
        msgs: [{ type: 'sign/MsgSignData', value }],
        memo: '',
      },
    ]),
    [
      'a document for a chain id verifiers refuse',
      'Adena returned a proof that verifiers refuse: chain id "my chain" must be 1-50 ASCII letters, digits or . _ / -. Please update Adena.',
      {
        ...makeArbitrarySignDoc({
          chainId: 'gnoland-1',
          signer: SIGNER,
          data: 'hello',
          origin: 'https://gnoswap.io',
          purpose: 'auth/SignIn',
        }),
        chain_id: 'my chain',
      },
    ],
    [
      'a document for another purpose',
      'Adena returned a proof whose purpose differs from the request.',
      makeArbitrarySignDoc({
        chainId: 'gnoland-1',
        signer: SIGNER,
        data: 'hello',
        origin: 'https://gnoswap.io',
        purpose: 'auth/Other',
      }),
    ],
  ])('answers UNSUPPORTED_TYPE when the extension returns %s', async (_, reason, signed) => {
    installAdena({
      SignArbitrary: vi.fn().mockResolvedValue({
        code: 0,
        status: 'success',
        type: 'SIGN_ARBITRARY',
        message: '',
        data: { signed, signature: { pubKey: { typeUrl: '/tm.PubKeySecp256k1', value: 'AQ==' }, signature: 'AQ==' } },
      }),
    });

    const response = await new AdenaWalletProvider().signArbitrary({
      signer: SIGNER,
      data: 'hello',
      purpose: 'auth/SignIn',
    });

    expect(response.type).toBe(WalletResponseFailureType.UNSUPPORTED_TYPE);
    expect(response.status).toBe(WalletResponseStatus.FAILURE);
    expect(response.message).toContain(reason);
  });
});
