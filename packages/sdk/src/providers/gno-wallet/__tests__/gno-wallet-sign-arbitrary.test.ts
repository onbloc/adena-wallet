import { AccountDecodeError, AccountNotInitializedError, RPCRequestError, Tx, Wallet } from '@gnolang/tm2-js-client';

import {
  MAX_ARBITRARY_MESSAGE_BYTES,
  NetworkInfo,
  WalletResponseFailureType,
  WalletResponseStatus,
  WalletResponseSuccessType,
} from '../../../core';
import { verifyArbitrarySignature } from '../../../core/utils';
import { GnoWalletProvider } from '../gno-wallet';

const MNEMONIC
  = 'source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast';
const SIGNER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const ORIGIN = 'https://gnoswap.io';
const PURPOSE = 'auth/SignIn';

function setOrigin(origin: string | undefined): void {
  Object.defineProperty(globalThis, 'location', {
    value: origin === undefined ? undefined : { origin },
    configurable: true,
    writable: true,
  });
}

const network: NetworkInfo = {
  chainId: 'test-chain',
  networkName: 'Test',
  rpcUrl: 'http://localhost:26657',
  addressPrefix: 'g',
  indexerUrl: null,
};

describe('GnoWalletProvider.signArbitrary', () => {
  let provider: GnoWalletProvider;

  beforeEach(async () => {
    setOrigin(ORIGIN);
    provider = new GnoWalletProvider(await Wallet.fromMnemonic(MNEMONIC), [network]);
  });

  afterEach(() => {
    delete (globalThis as { location?: unknown }).location;
  });

  it('signs a proof bound to the current network and the page origin that verifies', async () => {
    const response = await provider.signArbitrary({ signer: SIGNER, data: 'hello', purpose: PURPOSE });

    expect(response.status).toBe(WalletResponseStatus.SUCCESS);
    expect(response.type).toBe(WalletResponseSuccessType.SIGN_ARBITRARY_SUCCESS);
    expect(response.data?.signed.chain_id).toBe(network.chainId);
    await expect(
      verifyArbitrarySignature(response.data!, {
        signer: SIGNER,
        chainId: network.chainId,
        data: 'hello',
        origin: ORIGIN,
        purpose: PURPOSE,
      }),
    ).resolves.toBe(true);
  });

  it('refuses a signer other than the wallet address', async () => {
    const response = await provider.signArbitrary({
      signer: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf6',
      data: 'a',
      purpose: PURPOSE,
    });

    expect(response.type).toBe(WalletResponseFailureType.ACCOUNT_MISMATCH);
    expect(response.message).toBe(
      `signer g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf6 is not the wallet address ${SIGNER}`,
    );
  });

  it.each([
    ['an empty message', { data: '' }, 'data must not be empty'],
    [
      'a message over the size limit',
      { data: 'x'.repeat(MAX_ARBITRARY_MESSAGE_BYTES + 1) },
      `data is over ${MAX_ARBITRARY_MESSAGE_BYTES} UTF-8 bytes`,
    ],
    ['a message with a carriage return', { data: 'a\r\nb' }, 'data holds U+000D at index 1'],
    ['a message with U+FFFD', { data: 'a\ufffdb' }, 'data holds U+FFFD at index 1'],
    ['a missing purpose', { purpose: undefined }, 'purpose is required'],
    ['a purpose with a space', { purpose: 'sign in' }, 'purpose "sign in"'],
  ])('refuses %s, naming the reason', async (_, override, reason) => {
    const response = await provider.signArbitrary({
      signer: SIGNER,
      data: 'hello',
      purpose: PURPOSE,
      ...override,
    } as never);

    expect(response.type).toBe(WalletResponseFailureType.INVALID_FORMAT);
    expect(response.message).toContain(reason);
  });

  it.each([
    ['outside a browser', undefined, 'only in a browser'],
    ['from an opaque origin', 'null', 'the page has no origin'],
  ])('refuses %s, where no origin can be bound', async (_, origin, reason) => {
    setOrigin(origin);

    const response = await provider.signArbitrary({ signer: SIGNER, data: 'hello', purpose: PURPOSE });

    expect(response.type).toBe(WalletResponseFailureType.INVALID_FORMAT);
    expect(response.message).toContain(reason);
  });

  it.each([
    ['with a space', 'test chain'],
    ['over 50 bytes', 'x'.repeat(51)],
  ])('refuses a network whose chain id is %s, which verifiers refuse', async (_, chainId) => {
    provider = new GnoWalletProvider(await Wallet.fromMnemonic(MNEMONIC), [{ ...network, chainId }]);

    const response = await provider.signArbitrary({ signer: SIGNER, data: 'hello', purpose: PURPOSE });

    expect(response.type).toBe(WalletResponseFailureType.INVALID_FORMAT);
    expect(response.message).toContain('chain id');
  });

  it('refuses when no wallet is connected', async () => {
    const response = await new GnoWalletProvider().signArbitrary({ signer: SIGNER, data: 'hello', purpose: PURPOSE });

    expect(response.type).toBe(WalletResponseFailureType.NOT_CONNECTED);
  });
});

describe('GnoWalletProvider transaction and account failures', () => {
  let wallet: Wallet;
  let provider: GnoWalletProvider;
  const tx = Tx.create();
  const rpcError = new RPCRequestError('request failed', -32603, 'internal error');

  beforeEach(async () => {
    wallet = await Wallet.fromMnemonic(MNEMONIC);
    provider = new GnoWalletProvider(wallet);
  });

  it('returns a signing failure when signing rejects', async () => {
    vi.spyOn(wallet, 'signTransaction').mockRejectedValue(new Error('transaction fee must be a positive amount'));
    await expect(provider.signTransaction({ tx })).resolves.toMatchObject({
      type: WalletResponseFailureType.SIGN_FAILED,
    });
  });

  it.each([
    ['signing', () => vi.spyOn(wallet, 'signTransaction').mockRejectedValue(new Error('invalid fee'))],
    [
      'submission',
      () => {
        vi.spyOn(wallet, 'signTransaction').mockResolvedValue(tx);
        vi.spyOn(wallet, 'sendTransaction').mockRejectedValue(rpcError);
      },
    ],
  ])('returns a transaction failure when broadcast %s rejects', async (_, arrange) => {
    arrange();
    await expect(provider.broadcastTransaction({ tx })).resolves.toMatchObject({
      type: WalletResponseFailureType.TRANSACTION_FAILED,
    });
  });

  it.each([
    [new AccountNotInitializedError(), WalletResponseFailureType.NO_ACCOUNT],
    [new AccountDecodeError(new Error('invalid data')), WalletResponseFailureType.UNEXPECTED_ERROR],
    [rpcError, WalletResponseFailureType.UNEXPECTED_ERROR],
  ])('maps account lookup error %s', async (error, type) => {
    vi.spyOn(wallet, 'getAccountNumber').mockRejectedValue(error);
    await expect(provider.getAccount()).resolves.toMatchObject({ type });
  });
});
