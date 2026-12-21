import { serializeSignDoc, StdSignDoc } from '@cosmjs/amino';

import { Secp256k1, sha256 } from '../../crypto';
import { toBase64 } from '../../encoding/base64';
import { fromUtf8 } from '../../encoding/utf8';
import { compressPubkeyIfNeeded } from '../../utils/pubkey';
import { HDWalletKeyring } from './hd-wallet-keyring';
import {
  ARBITRARY_MSG_TYPE,
  ArbitraryMessageContent,
  getArbitraryMessageSignBytes,
  makeArbitraryMessageDoc,
  signArbitraryMessage,
  validateArbitraryChainId,
  validateArbitraryData,
  validateArbitraryOrigin,
  validateArbitraryPurpose,
  validateLedgerArbitraryMessage,
} from './sign-arbitrary';

const MNEMONIC
  = 'source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast';

// Address derived from MNEMONIC at index 0 (gnoland's test1 key).
const SIGNER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const CHAIN_ID = 'gnoland-1';
const ORIGIN = 'https://gno.land';
const PURPOSE = 'auth/SignIn';

const content = (data: string): ArbitraryMessageContent => ({
  chainId: CHAIN_ID,
  signer: SIGNER,
  data,
  origin: ORIGIN,
  purpose: PURPOSE,
});

// Vectors pinned by tm2 `std` (gnolang/gno#6322), signed by @cosmjs/amino.
const VECTORS = [
  {
    data: 'hello',
    payload:
      '{"account_number":"0","chain_id":"gnoland-1","fee":{"amount":[],"gas":"0"},"memo":"",'
      + '"msgs":[{"type":"sign/MsgSignData","value":{"data":"hello","origin":"https://gno.land",'
      + '"purpose":"auth/SignIn","signer":"g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"}}],"sequence":"0"}',
    signature: '/MurcSWJpSzxdBDx+lwL4Ldo/n2J7NQ7vywYD1/qj7MSZ0Ms5QJ1E/xami0mU/EETYdC5BQDGJCUf/EhHJSAdw==',
  },
  {
    data: 'Sign in to Gnoland · 서명 · 🔑',
    payload:
      '{"account_number":"0","chain_id":"gnoland-1","fee":{"amount":[],"gas":"0"},"memo":"",'
      + '"msgs":[{"type":"sign/MsgSignData","value":{"data":"Sign in to Gnoland · 서명 · 🔑",'
      + '"origin":"https://gno.land","purpose":"auth/SignIn","signer":"g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"}}],"sequence":"0"}',
    signature: 'qU9OIY0id/n22g621wUo3iyrrBtrgk28AGFii7jQrUU+/YwPWcajzX12ZuyL2CUmY62606/1cT7Gs4K+tnx/Ug==',
  },
  {
    data: 'Sign in to <gno.land> & "Gnoland"\npath: C:\\gno\nnonce: 9UQVko4o',
    payload:
      '{"account_number":"0","chain_id":"gnoland-1","fee":{"amount":[],"gas":"0"},"memo":"",'
      + '"msgs":[{"type":"sign/MsgSignData","value":{"data":"Sign in to \\u003cgno.land\\u003e \\u0026 \\"Gnoland\\"\\npath: C:\\\\gno\\nnonce: 9UQVko4o",'
      + '"origin":"https://gno.land","purpose":"auth/SignIn","signer":"g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"}}],"sequence":"0"}',
    signature: 'hcquZkFbTSN9W0whGiNUA5ZRBVbpkYa+BmEUN08dpvdo7atfbCagVaNCZvZ9595xmtuM3fCntIwg+aAGBvTXFw==',
  },
];

describe('makeArbitraryMessageDoc', () => {
  it('zeroes account number, sequence and gas, and leaves the fee without coins', () => {
    const doc = makeArbitraryMessageDoc(content('hello'));
    expect(doc.chain_id).toBe(CHAIN_ID);
    expect(doc.account_number).toBe('0');
    expect(doc.sequence).toBe('0');
    expect(doc.fee).toEqual({ amount: [], gas: '0' });
    expect(doc.memo).toBe('');
  });

  it('carries one sign/MsgSignData message with the text, origin and purpose', () => {
    const doc = makeArbitraryMessageDoc(content('hello'));
    expect(doc.msgs).toEqual([
      {
        type: ARBITRARY_MSG_TYPE,
        value: { signer: SIGNER, data: 'hello', origin: ORIGIN, purpose: PURPOSE },
      },
    ]);
  });
});

describe('getArbitraryMessageSignBytes', () => {
  it.each(VECTORS)('matches the tm2 payload for $data', ({ data, payload }) => {
    expect(fromUtf8(getArbitraryMessageSignBytes(makeArbitraryMessageDoc(content(data))))).toBe(
      payload,
    );
  });

  it('agrees byte for byte with the Cosmos amino serializer', () => {
    for (const { data } of VECTORS) {
      const doc = makeArbitraryMessageDoc(content(data));
      expect(getArbitraryMessageSignBytes(doc)).toEqual(
        serializeSignDoc(doc as unknown as StdSignDoc),
      );
    }
  });
});

describe('validateArbitraryData', () => {
  it.each(['hello', 'line one\nline two', 'Sign in · 서명 · 🔑'])('accepts %j', (data) => {
    expect(validateArbitraryData(data)).toBeNull();
  });

  it.each([
    ['empty text', ''],
    ['a tab', 'a\tb'],
    ['a carriage return', 'a\r\nb'],
    ['a NUL', 'a\u0000b'],
    ['DEL', 'a\u007fb'],
    ['a C1 control', 'a\u0085b'],
    ['U+2028', 'a\u2028b'],
    ['U+2029', 'a\u2029b'],
    ['a lone high surrogate', 'a\ud83db'],
    ['a lone low surrogate', 'a\udd11b'],
    ['U+FFFD', 'a\ufffdb'],
    ['U+FFFD alone', '\ufffd'],
  ])('rejects %s', (_label, data) => {
    expect(validateArbitraryData(data)).not.toBeNull();
  });

  it('accepts the characters next to U+FFFD', () => {
    expect(validateArbitraryData('a\ufffcb\ufffeb')).toBeNull();
  });
});

describe('validateArbitraryChainId', () => {
  it.each(['gnoland-1', 'test13', 'dev', 'a.b_c/d-e', 'x'.repeat(50)])('accepts %s', (chainId) => {
    expect(validateArbitraryChainId(chainId)).toBeNull();
  });

  it.each([
    '',
    'x'.repeat(51),
    'gno land',
    'gnoland\n1',
    'gnoland:1',
    'gnoland-\ufffd',
    'ｇnoland',
    'gnoland-1🔑',
  ])('rejects %j', (chainId) => {
    expect(validateArbitraryChainId(chainId)).not.toBeNull();
  });
});

describe('validation messages', () => {
  it('names the offending character and its index', () => {
    expect(validateArbitraryData('ok\u2028')).toContain('U+2028 at index 2');
    expect(validateArbitraryData('ok\ufffd')).toContain('U+FFFD at index 2');
  });

  it('names the rejected chain id', () => {
    expect(validateArbitraryChainId('gno land')).toContain('chain id "gno land"');
  });

  it('names the rejected origin and why', () => {
    expect(validateArbitraryOrigin('https://gno.land:443')).toBe(
      'Arbitrary message origin "https://gno.land:443" is not scheme://host[:port]: the scheme\'s default port is left out',
    );
    expect(validateArbitraryOrigin('https://gno.land/')).toContain('no path, query or fragment');
  });

  it('names the rejected purpose', () => {
    expect(validateArbitraryPurpose('sign in')).toContain('purpose "sign in"');
  });
});

describe('validateArbitraryOrigin', () => {
  it.each([
    'https://gno.land',
    'http://localhost:8888',
    'http://[::1]:26657',
    'http://127.0.0.1',
    'https://xn--bcher-kva.example',
    'chrome-extension://abcdefghijklmnop',
    'https://127.0.0.1:8443',
    'https://[2001:db8::1]',
    'com.example.game://callback',
    'wss://gno.land',
    'ws://localhost:8080',
    'https://a.0xg',
    'ftp://ftp.example:2121',
    'ftp://ftp.example',
  ])('accepts %s', (origin) => {
    expect(validateArbitraryOrigin(origin)).toBeNull();
  });

  it.each([
    '',
    'null',
    'https://gno.land/',
    'https://Gno.land',
    'HTTPS://gno.land',
    'https://gno.land:443',
    'http://gno.land:80',
    'https://gno.land:0443',
    'https://gno.land:65536',
    'https://gno.land?x=1',
    'https://user@gno.land',
    'https://bücher.example',
    'http://[0:0:0:0:0:0:0:1]',
    'http://1.2.3',
    'http://-gno.land',
    `https://${'a'.repeat(250)}.land`,
    // tm2 signdata_test.go rejection vectors
    'wss://gno.land:443',
    'ws://gno.land:80',
    'ftp://ftp.example:21',
    'https://127.1',
    'https://0x7f000001',
    'https://a.0x10',
    'https://a.0x',
    'https://[::ffff:127.0.0.1]',
    'https://[::ffff:7f00:1]',
    'https://[::ffff:0:0]',
    'https://[2001:DB8::1]',
    'https://[2001:db8:0:0:0:0:0:1]',
    'https://[fe80::1%25en0]',
  ])('rejects %j', (origin) => {
    expect(validateArbitraryOrigin(origin)).not.toBeNull();
  });
});

describe('validateArbitraryPurpose', () => {
  it.each(['auth/SignIn', 'username/Reserve', 'a.b_c-d', 'x'.repeat(64)])('accepts %s', (p) => {
    expect(validateArbitraryPurpose(p)).toBeNull();
  });

  it.each(['', 'sign in', 'auth\nSignIn', 'ａuth', 'x'.repeat(65)])('rejects %j', (p) => {
    expect(validateArbitraryPurpose(p)).not.toBeNull();
  });
});

describe('signArbitraryMessage', () => {
  it.each(VECTORS)('reproduces the cosmjs signature for $data', async ({ data, signature }) => {
    const keyring = await HDWalletKeyring.fromMnemonic(MNEMONIC);
    const publicKey = await keyring.getPublicKey(0);

    const result = await signArbitraryMessage({ keyring, publicKey, ...content(data) });

    expect(toBase64(result.signature)).toBe(signature);
    expect(
      Secp256k1.verifySignature(
        result.signature,
        sha256(getArbitraryMessageSignBytes(result.doc)),
        compressPubkeyIfNeeded(publicKey),
      ),
    ).toBe(true);
  });

  it('rejects a signer the signing key does not derive', async () => {
    const keyring = await HDWalletKeyring.fromMnemonic(MNEMONIC);
    const publicKey = await keyring.getPublicKey(0);

    await expect(
      signArbitraryMessage({
        keyring,
        publicKey,
        ...content('hello'),
        signer: 'g1vcq3xd966wryuk9pmgfy7r2c8r02sm957zv9en',
      }),
    ).rejects.toThrow('Signer does not match the signing key');
  });

  it.each([
    ['an empty chain id', { chainId: '' }, 'requires a chain id'],
    ['a chain id over 50 bytes', { chainId: 'x'.repeat(51) }, 'chain id'],
    ['a chain id with a space', { chainId: 'gno land' }, 'chain id'],
    ['U+FFFD in the message', { data: 'a\ufffdb' }, 'U+FFFD'],
    ['an origin with ftp\'s default port', { origin: 'ftp://ftp.example:21' }, 'default port'],
    ['an empty message', { data: '' }, 'non-empty message'],
    ['an invalid origin', { origin: 'https://gno.land/' }, 'origin'],
    ['an empty purpose', { purpose: '' }, 'requires a purpose'],
  ])('rejects %s', async (_label, change, error) => {
    const keyring = await HDWalletKeyring.fromMnemonic(MNEMONIC);
    const publicKey = await keyring.getPublicKey(0);

    await expect(
      signArbitraryMessage({ keyring, publicKey, ...content('hello'), ...change }),
    ).rejects.toThrow(error);
  });
});

describe('validateLedgerArbitraryMessage', () => {
  it('accepts a single-line message that fits the device buffer', () => {
    expect(validateLedgerArbitraryMessage(content('hello'))).toBeNull();
  });

  it('refuses a line feed, which the Cosmos app rejects as an escape', () => {
    expect(validateLedgerArbitraryMessage(content('a\nb'))).not.toBeNull();
  });

  it.each([
    ['a chain id with a space', { chainId: 'gno land' }],
    ['a chain id over 50 bytes', { chainId: 'x'.repeat(51) }],
    ['U+FFFD in the message', { data: 'a\ufffdb' }],
    ['an origin with ftp\'s default port', { origin: 'ftp://ftp.example:21' }],
  ])('refuses content signArbitraryMessage would throw on: %s', (_label, change) => {
    expect(validateLedgerArbitraryMessage({ ...content('hello'), ...change })).not.toBeNull();
  });

  it('measures the escaped sign bytes against the 16 KiB buffer', () => {
    // 2,800 `<` escape to 16,800 bytes as \u003c.
    expect(validateLedgerArbitraryMessage(content('<'.repeat(2800)))).not.toBeNull();
    expect(validateLedgerArbitraryMessage(content('a'.repeat(2800)))).toBeNull();
  });
});
