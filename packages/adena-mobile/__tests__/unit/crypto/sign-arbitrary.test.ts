import { Secp256k1, Secp256k1Signature, sha256 } from '@cosmjs/crypto';
import { fromBase64 } from '@cosmjs/encoding';
import {
  getArbitraryMessageSignBytes as moduleSignBytes,
  HDWalletKeyring,
  makeArbitraryMessageDoc as moduleDoc,
  signArbitraryMessage,
  validateArbitraryChainId as moduleValidateChainId,
  validateArbitraryData as moduleValidateData,
  validateArbitraryMessageContent as moduleValidateContent,
  validateArbitraryOrigin as moduleValidateOrigin,
  validateArbitraryPurpose as moduleValidatePurpose,
  validateLedgerArbitraryMessage as moduleValidateLedger,
} from 'adena-module';

import { AppErrorCode, isAppError } from '../../../src/core/errors';
import {
  getArbitraryMessageSignBytes,
  getSignArbitraryParamsError,
  makeArbitraryMessageDoc,
  MAX_ARBITRARY_MESSAGE_BYTES,
  SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR,
  validateArbitraryChainId,
  validateArbitraryData,
  validateArbitraryMessageContent,
  validateArbitraryOrigin,
  validateArbitraryPurpose,
  validateLedgerArbitraryMessage,
} from '../../../src/crypto/sign-arbitrary';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const content = {
  chainId: 'gnoland1',
  signer: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5',
  data: 'Sign in to Example\nNonce: 42 — ✓',
  origin: 'https://app.example.com',
  purpose: 'auth/SignIn',
};

describe('sign-arbitrary document', () => {
  it('builds the same document and sign bytes as adena-module', () => {
    const doc = makeArbitraryMessageDoc(content);

    expect(doc).toEqual(moduleDoc(content));
    expect(getArbitraryMessageSignBytes(doc)).toEqual(moduleSignBytes(moduleDoc(content)));
  });

  it('validates data, purpose, chain id and origin like adena-module', () => {
    const data = ['', 'ok', 'line\nfeed', 'tab\there', 'nul\u0000', 'del\u007F', 'sep\u2028', 'lone\uD800', 'pair\uD83D\uDE00', 'bad\uFFFDbyte'];
    const chainIds = ['', 'gnoland1', 'test-13', 'dev.gno/1_a', 'x'.repeat(50), 'x'.repeat(51), 'a b', 'chain:1', 'ünicode'];
    const purposes = ['', 'auth/SignIn', 'a b', 'x'.repeat(64), 'x'.repeat(65), 'ünicode'];
    const origins = [
      '', 'https://app.example.com', 'https://app.example.com:8443', 'https://app.example.com:443', 'http://localhost:80',
      'https://APP.example.com', 'https://a..b', 'https://-a.com', 'https://1.2.3.4', 'https://1.2.3', 'exampleapp:', 'https://a.com/path',
      'https://a.com:0', 'https://a.com:65536', 'https://a.com:080', 'ftp://files.example.com:21', 'ftp://files.example.com:2121',
    ];

    data.forEach(value => expect(validateArbitraryData(value)).toBe(moduleValidateData(value)));
    purposes.forEach(value => expect(validateArbitraryPurpose(value)).toBe(moduleValidatePurpose(value)));
    chainIds.forEach(value => expect(validateArbitraryChainId(value)).toBe(moduleValidateChainId(value)));
    origins.forEach(value => expect(validateArbitraryOrigin(value)).toBe(moduleValidateOrigin(value)));
  });

  it('checks whole documents like adena-module, content errors first for Ledger', () => {
    const documents = [
      content,
      { ...content, chainId: '' },
      { ...content, chainId: 'chain id' },
      { ...content, chainId: 'x'.repeat(51), data: 'bad\uFFFD' },
      { ...content, data: 'bad\uFFFD' },
      { ...content, origin: 'ftp://files.example.com:21' },
      { ...content, chainId: 'chain id', data: 'line\nfeed' },
      { ...content, data: 'x'.repeat(16384) },
    ];

    documents.forEach((doc) => {
      expect(validateArbitraryMessageContent(doc)).toBe(moduleValidateContent(doc));
      expect(validateLedgerArbitraryMessage(doc)).toBe(moduleValidateLedger(doc));
    });
    expect(validateLedgerArbitraryMessage({ ...content, chainId: 'chain id', data: 'line\nfeed' })).toMatch(/chain id/);
  });

  it('caps the message in UTF-8 bytes', () => {
    expect(getSignArbitraryParamsError({ data: 'a'.repeat(MAX_ARBITRARY_MESSAGE_BYTES), purpose: 'p' })).toBeNull();
    expect(getSignArbitraryParamsError({ data: '✓'.repeat(MAX_ARBITRARY_MESSAGE_BYTES / 2), purpose: 'p' })).toBe(`data is over ${MAX_ARBITRARY_MESSAGE_BYTES} UTF-8 bytes`);
    expect(getSignArbitraryParamsError({ data: 'x', purpose: '' })).toMatch(/requires a purpose/);
  });
});

describe('TransactionService.signArbitrary', () => {
  const setup = async () => {
    const env = createTestContainer();
    const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
    const network = env.container.networkService.getCurrentNetwork();

    return { service: env.container.transactionService, account, network, address: env.container.accountService.getAddress(account, network) };
  };

  it('signs exactly what adena-module signs, verifiably by the returned key', async () => {
    const { service, account, network, address } = await setup();
    const request = { signer: address, data: content.data, origin: content.origin, purpose: content.purpose };

    const result = await service.signArbitrary(account, network, request);
    const keyring = await HDWalletKeyring.fromMnemonic(TEST_MNEMONIC);
    const publicKey = fromBase64(result.signature.pubKey.value);
    const expected = await signArbitraryMessage({ ...request, chainId: network.chainId, keyring, publicKey });

    expect(result.signed).toEqual(expected.doc);
    expect(result.signature.signature).toBe(Buffer.from(expected.signature).toString('base64'));
    expect(result.signature.pubKey.typeUrl).toBe('/tm.PubKeySecp256k1');
    expect(await Secp256k1.verifySignature(
      Secp256k1Signature.fromFixedLength(fromBase64(result.signature.signature)),
      sha256(getArbitraryMessageSignBytes(result.signed)),
      publicKey,
    )).toBe(true);
  });

  it('refuses a signer the key does not derive and malformed content', async () => {
    const { service, account, network } = await setup();
    const mismatch = await catchError(() => service.signArbitrary(account, network, { ...content, signer: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5' }));

    expect(isAppError(mismatch, AppErrorCode.ACCOUNT_MISMATCH)).toBe(true);
    expect((mismatch as Error).message).toBe(SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR);
    expect(isAppError(await catchError(() => service.signArbitrary(account, network, { ...content, origin: 'exampleapp:' })), AppErrorCode.INVALID_REQUEST)).toBe(true);
    expect(isAppError(await catchError(() => service.signArbitrary(account, network, { ...content, data: 'bad\uFFFD' })), AppErrorCode.INVALID_REQUEST)).toBe(true);
  });

  it('refuses to sign for a chain id verifiers reject', async () => {
    const { service, account, network, address } = await setup();
    const error = await catchError(() => service.signArbitrary(account, { ...network, chainId: 'chain id' }, { ...content, signer: address }));

    expect(isAppError(error, AppErrorCode.INVALID_REQUEST)).toBe(true);
    expect((error as Error).message).toMatch(/chain id "chain id" must be 1-50/);
  });
});
