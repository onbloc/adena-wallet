import { encodeSecp256k1Pubkey, pubkeyToAddress, serializeSignDoc, StdSignDoc } from '@cosmjs/amino';
import { fromBase64, fromUtf8, toBase64 } from '@cosmjs/encoding';
import { Secp256k1PubKeyType, TxSignPayload, Wallet } from '@gnolang/tm2-js-client';
import { secp256k1 } from '@noble/curves/secp256k1.js';

import { ARBITRARY_MSG_TYPE, SignedArbitraryData } from '../../types';
import {
  ArbitrarySignDocContent,
  checkArbitrarySignature,
  getArbitraryOriginError,
  getArbitrarySignBytes,
  isValidArbitraryChainId,
  isValidArbitraryData,
  isValidArbitraryOrigin,
  isValidArbitraryPurpose,
  makeArbitrarySignDoc,
  parseArbitrarySignDoc,
  readArbitrarySignDoc,
  verifyArbitrarySignature,
} from '../../utils';

// Same fixture adena-module uses for its SignArbitrary spec, so both sides of
// the wire are pinned to one known key.
const MNEMONIC
  = 'source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast';
const SIGNER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const OTHER_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const CHAIN_ID = 'gnoland-1';
const ORIGIN = 'https://gno.land';
const PURPOSE = 'auth/SignIn';

const content = (data: string, chainId = CHAIN_ID, signer = SIGNER): ArbitrarySignDocContent => ({
  chainId,
  signer,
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

const TM2_PUBKEY = 'A+FhNtsXHjLfSJk1lB8FbiL4mGPjc50Kt81J7EKDnJ2y';

const SECP256K1_ORDER = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');

async function sign(mnemonic: string, chainId: string, signer: string, data: string): Promise<SignedArbitraryData> {
  const wallet = await Wallet.fromMnemonic(mnemonic);
  const walletSigner = wallet.getSigner();
  const signed = makeArbitrarySignDoc(content(data, chainId, signer));
  const signature = await walletSigner.signData(getArbitrarySignBytes(signed));

  return {
    signed,
    signature: {
      pubKey: { typeUrl: Secp256k1PubKeyType, value: toBase64(await walletSigner.getPublicKey()) },
      signature: toBase64(signature),
    },
  };
}

function toHighS(signature: string): string {
  const bytes = fromBase64(signature);
  const s = BigInt('0x' + Buffer.from(bytes.slice(32)).toString('hex'));
  const highS = Buffer.from((SECP256K1_ORDER - s).toString(16).padStart(64, '0'), 'hex');
  return toBase64(new Uint8Array([...bytes.slice(0, 32), ...highS]));
}

describe('makeArbitrarySignDoc', () => {
  it('builds a single zero-fee sign/MsgSignData document bound to the chain, origin and purpose', () => {
    expect(makeArbitrarySignDoc(content('hello'))).toEqual({
      chain_id: CHAIN_ID,
      account_number: '0',
      sequence: '0',
      fee: { amount: [], gas: '0' },
      msgs: [{ type: ARBITRARY_MSG_TYPE, value: { signer: SIGNER, data: 'hello', origin: ORIGIN, purpose: PURPOSE } }],
      memo: '',
    });
  });
});

describe('getArbitrarySignBytes', () => {
  it.each(VECTORS)('matches the tm2 payload for $data', ({ data, payload }) => {
    expect(fromUtf8(getArbitrarySignBytes(makeArbitrarySignDoc(content(data))))).toBe(payload);
  });

  it('agrees byte for byte with the Cosmos amino serializer', () => {
    for (const { data } of VECTORS) {
      const doc = makeArbitrarySignDoc(content(data));
      expect(getArbitrarySignBytes(doc)).toEqual(serializeSignDoc(doc as unknown as StdSignDoc));
    }
  });
});

describe('sign-data value rules', () => {
  it.each(['hello', 'line one\nline two', '\uFEFFnonce', 'Sign in · 서명 · 🔑'])('accepts data %j', (data) => {
    expect(isValidArbitraryData(data)).toBe(true);
  });

  it.each(['', 'a\tb', 'a\r\nb', 'a\u0000b', 'a\u007fb', 'a\u0085b', 'a\u2028b', 'a\u2029b', 'a\ud83db', 'a\ufffdb', '\ufffd'])(
    'rejects data %j',
    (data) => {
      expect(isValidArbitraryData(data)).toBe(false);
    },
  );

  it.each([
    'https://gno.land',
    'http://localhost:8888',
    'http://[::1]:26657',
    'http://127.0.0.1',
    'https://xn--bcher-kva.example',
    // tm2 signdata_test.go valid vectors
    'https://127.0.0.1:8443',
    'https://[2001:db8::1]',
    'com.example.game://callback',
    'wss://gno.land',
    'ws://localhost:8080',
    'https://a.0xg',
    'ftp://ftp.example',
    'ftp://ftp.example:2121',
  ])('accepts origin %s', (origin) => {
    expect(isValidArbitraryOrigin(origin)).toBe(true);
  });

  it.each([
    '',
    'null',
    'https://gno.land/',
    'https://Gno.land',
    'https://gno.land:443',
    'http://gno.land:80',
    'https://gno.land:0443',
    'https://gno.land?x=1',
    'https://user@gno.land',
    'https://bücher.example',
    'http://[0:0:0:0:0:0:0:1]',
    'http://1.2.3',
    // tm2 signdata_test.go invalid vectors
    'wss://gno.land:443',
    'ws://gno.land:80',
    'ftp://ftp.example:21',
    'https://gno.land:65536',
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
  ])('rejects origin %j', (origin) => {
    expect(isValidArbitraryOrigin(origin)).toBe(false);
  });

  it.each(['auth/SignIn', 'leaderboard.setHidden', 'a_b-c', 'x'.repeat(64)])('accepts purpose %s', (purpose) => {
    expect(isValidArbitraryPurpose(purpose)).toBe(true);
  });

  it.each(['', 'sign in', 'auth\nSignIn', 'ａuth', 'x'.repeat(65)])('rejects purpose %j', (purpose) => {
    expect(isValidArbitraryPurpose(purpose)).toBe(false);
  });

  it.each(['gnoland-1', 'test13', 'a.b_c/d-e', 'x'.repeat(50)])('accepts chain id %s', (chainId) => {
    expect(isValidArbitraryChainId(chainId)).toBe(true);
  });

  it.each(['', 'x'.repeat(51), 'gno land', 'gnoland\n1', 'gnoland:1', 'gnoland-\ufffd', 'ｇnoland'])(
    'rejects chain id %j',
    (chainId) => {
      expect(isValidArbitraryChainId(chainId)).toBe(false);
    },
  );
});

describe('parseArbitrarySignDoc', () => {
  it('returns the document values', () => {
    expect(parseArbitrarySignDoc(makeArbitrarySignDoc(content('nonce: 1234')))).toEqual(content('nonce: 1234'));
  });

  const doc = makeArbitrarySignDoc(content('a'));
  const withValue = (value: Record<string, unknown>) => ({ ...doc, msgs: [{ type: ARBITRARY_MSG_TYPE, value }] });

  it.each([
    ['null', null],
    ['a non-object', 'doc'],
    ['no messages', { ...doc, msgs: [] }],
    ['two messages', { ...doc, msgs: [...doc.msgs, ...doc.msgs] }],
    ['another message type', { ...doc, msgs: [{ ...doc.msgs[0], type: '/bank.MsgSend' }] }],
    ['the earlier format without origin and purpose', withValue({ signer: SIGNER, data: 'YQ==' })],
    ['an empty chain id', { ...doc, chain_id: '' }],
    ['a chain id over 50 bytes', { ...doc, chain_id: 'x'.repeat(51) }],
    ['a chain id with a space', { ...doc, chain_id: 'gno land' }],
    ['U+FFFD in data', withValue({ ...doc.msgs[0].value, data: 'a\ufffdb' })],
    ['an origin with ftp\'s default port', withValue({ ...doc.msgs[0].value, origin: 'ftp://ftp.example:21' })],
    ['an invalid origin', withValue({ ...doc.msgs[0].value, origin: 'https://gno.land/' })],
    ['an invalid purpose', withValue({ ...doc.msgs[0].value, purpose: 'sign in' })],
    ['a control character in data', withValue({ ...doc.msgs[0].value, data: 'a\tb' })],
  ])('returns null for %s', (_, value) => {
    expect(parseArbitrarySignDoc(value)).toBeNull();
  });
});

describe('verifyArbitrarySignature', () => {
  it('accepts a proof signed by the signer', async () => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');

    await expect(verifyArbitrarySignature(proof)).resolves.toBe(true);
    await expect(
      verifyArbitrarySignature(proof, {
        signer: SIGNER,
        chainId: CHAIN_ID,
        data: 'hello',
        origin: ORIGIN,
        purpose: PURPOSE,
      }),
    ).resolves.toBe(true);
  });

  it.each(VECTORS)('accepts the tm2 vector signed by cosmjs for $data', async ({ data, signature }) => {
    const proof: SignedArbitraryData = {
      signed: makeArbitrarySignDoc(content(data)),
      signature: { pubKey: { typeUrl: Secp256k1PubKeyType, value: TM2_PUBKEY }, signature },
    };

    await expect(verifyArbitrarySignature(proof, content(data))).resolves.toBe(true);
    await expect(sign(MNEMONIC, CHAIN_ID, SIGNER, data)).resolves.toMatchObject({ signature: { signature } });
  });

  it('rejects a proof without a chain id', async () => {
    const proof = await sign(MNEMONIC, '', SIGNER, 'hello');

    await expect(verifyArbitrarySignature(proof, { chainId: '' })).resolves.toBe(false);
  });

  it.each([
    ['U+FFFD in data', CHAIN_ID, 'a\ufffdb'],
    ['a chain id with a space', 'gno land', 'hello'],
    ['a chain id over 50 bytes', 'x'.repeat(51), 'hello'],
  ])('rejects a validly signed proof with %s', async (_, chainId, data) => {
    const proof = await sign(MNEMONIC, chainId, SIGNER, data);

    await expect(checkArbitrarySignature(proof)).resolves.toMatchObject({ valid: false });
  });

  it('rejects a proof in the earlier {signer, data} format', async () => {
    const wallet = await Wallet.fromMnemonic(MNEMONIC);
    const signed = {
      ...makeArbitrarySignDoc(content('hello')),
      msgs: [{ type: ARBITRARY_MSG_TYPE, value: { signer: SIGNER, data: 'aGVsbG8=' } }],
    } as unknown as TxSignPayload;
    const signature = await wallet.getSigner().signData(getArbitrarySignBytes(signed));
    const proof: SignedArbitraryData = {
      signed,
      signature: {
        pubKey: { typeUrl: Secp256k1PubKeyType, value: toBase64(await wallet.getSigner().getPublicKey()) },
        signature: toBase64(signature),
      },
    };

    await expect(verifyArbitrarySignature(proof)).resolves.toBe(false);
  });

  it('accepts a message that starts with a byte order mark', async () => {
    const data = '\uFEFFLogin nonce 123';
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, data);

    await expect(verifyArbitrarySignature(proof)).resolves.toBe(true);
    await expect(verifyArbitrarySignature(proof, content(data))).resolves.toBe(true);
  });

  it.each([
    ['signer', { signer: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf6' }],
    ['chain id', { chainId: 'test13' }],
    ['message', { data: 'hello!' }],
    ['origin', { origin: 'https://evil.example' }],
    ['purpose', { purpose: 'auth/Other' }],
  ])('rejects a proof whose %s does not match the expectation', async (_, expected) => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');

    await expect(verifyArbitrarySignature(proof, expected)).resolves.toBe(false);
  });

  it('takes a list of accepted origins', async () => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');

    await expect(verifyArbitrarySignature(proof, { origin: ['https://other.example', ORIGIN] })).resolves.toBe(true);
    await expect(verifyArbitrarySignature(proof, { origin: ['https://other.example', `${ORIGIN}.evil.example`] })).resolves.toBe(false);
    await expect(verifyArbitrarySignature(proof, { origin: [] })).resolves.toBe(false);
  });

  it('rejects a document altered after signing', async () => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');
    const tampered = makeArbitrarySignDoc(content('hellp'));

    await expect(verifyArbitrarySignature({ ...proof, signed: tampered })).resolves.toBe(false);
  });

  // Keeps the original signature, so only the canonical-form check can catch it
  it.each([
    ['a non-zero sequence', (doc: TxSignPayload) => ({ ...doc, sequence: '7' })],
    [
      'a non-zero fee',
      (doc: TxSignPayload) => ({ ...doc, fee: { amount: [{ denom: 'ugnot', amount: '1' }], gas: '100' } }),
    ],
    ['a memo', (doc: TxSignPayload) => ({ ...doc, memo: 'memo' })],
    [
      'an extra message field',
      (doc: TxSignPayload) => ({ ...doc, msgs: [{ ...doc.msgs[0], value: { ...doc.msgs[0].value, extra: '1' } }] }),
    ],
    [
      'a missing account number',
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      ({ account_number, ...doc }: TxSignPayload) => doc as TxSignPayload,
    ],
  ])('rejects a valid proof whose document was altered: %s', async (_, tamper) => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');

    await expect(verifyArbitrarySignature({ ...proof, signed: tamper(proof.signed) }, content('hello'))).resolves.toBe(
      false,
    );
  });

  it('rejects a signature over a non-canonical document', async () => {
    const wallet = await Wallet.fromMnemonic(MNEMONIC);
    const signed = { ...makeArbitrarySignDoc(content('hello')), sequence: '7' };
    const signature = await wallet.getSigner().signData(getArbitrarySignBytes(signed));
    const proof: SignedArbitraryData = {
      signed,
      signature: {
        pubKey: { typeUrl: Secp256k1PubKeyType, value: toBase64(await wallet.getSigner().getPublicKey()) },
        signature: toBase64(signature),
      },
    };

    await expect(verifyArbitrarySignature(proof)).resolves.toBe(false);
  });

  it.each(['cosmos', 'atone'])('rejects a signer with the %s prefix, as tm2 takes only g', async (prefix) => {
    const publicKey = await (await Wallet.fromMnemonic(MNEMONIC)).getSigner().getPublicKey();
    const signer = pubkeyToAddress(encodeSecp256k1Pubkey(publicKey), prefix);
    const proof = await sign(MNEMONIC, CHAIN_ID, signer, 'hello');

    await expect(checkArbitrarySignature(proof)).resolves.toEqual({
      valid: false,
      error: `the signer ${signer} is not a gno address (prefix "g")`,
    });
  });

  it('rejects a key that does not derive the signer address', async () => {
    const proof = await sign(OTHER_MNEMONIC, CHAIN_ID, SIGNER, 'hello');

    await expect(verifyArbitrarySignature(proof)).resolves.toBe(false);
  });

  it('rejects the malleated high-S form of a valid signature', async () => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');
    const malleated = { ...proof, signature: { ...proof.signature, signature: toHighS(proof.signature.signature) } };

    await expect(verifyArbitrarySignature(malleated)).resolves.toBe(false);
  });

  it('rejects a public key of another type', async () => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');
    const ed25519 = {
      ...proof,
      signature: { ...proof.signature, pubKey: { ...proof.signature.pubKey, typeUrl: '/tm.PubKeyEd25519' } },
    };

    await expect(verifyArbitrarySignature(ed25519)).resolves.toBe(false);
  });

  it('resolves false instead of throwing on malformed input', async () => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');

    await expect(verifyArbitrarySignature({} as SignedArbitraryData)).resolves.toBe(false);
    await expect(
      verifyArbitrarySignature({ ...proof, signature: { ...proof.signature, signature: 'not base64!' } }),
    ).resolves.toBe(false);
    await expect(
      verifyArbitrarySignature({
        ...proof,
        signature: { ...proof.signature, pubKey: { ...proof.signature.pubKey, value: toBase64(new Uint8Array(3)) } },
      }),
    ).resolves.toBe(false);
  });
});

describe('checkArbitrarySignature', () => {
  it('returns the verified content', async () => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');

    await expect(checkArbitrarySignature(proof, content('hello'))).resolves.toEqual({
      valid: true,
      content: content('hello'),
    });
  });

  it.each([
    ['origin', { origin: 'https://evil.example' }, 'origin is "https://gno.land", expected "https://evil.example"'],
    ['purpose', { purpose: 'auth/Other' }, 'purpose is "auth/SignIn", expected "auth/Other"'],
    ['chain id', { chainId: 'test13' }, 'chainId is "gnoland-1", expected "test13"'],
  ])('names a mismatched %s', async (_, expected, error) => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');

    await expect(checkArbitrarySignature(proof, expected)).resolves.toEqual({ valid: false, error });
  });

  it('names the earlier {signer, data} format', async () => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');
    const legacy = {
      ...proof,
      signed: { ...proof.signed, msgs: [{ type: ARBITRARY_MSG_TYPE, value: { signer: SIGNER, data: 'aGVsbG8=' } }] },
    } as SignedArbitraryData;

    const result = await checkArbitrarySignature(legacy);
    expect(result.valid).toBe(false);
    expect(!result.valid && result.error).toContain('earlier SignArbitrary format');
  });

  it.each([
    ['a key of another signer', async () => sign(OTHER_MNEMONIC, CHAIN_ID, SIGNER, 'hello'), 'not to the signer'],
    [
      'a high-S signature',
      async () => {
        const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');
        return { ...proof, signature: { ...proof.signature, signature: toHighS(proof.signature.signature) } };
      },
      'not in low-S form',
    ],
    [
      'a document altered after signing',
      async () => ({
        ...(await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello')),
        signed: makeArbitrarySignDoc(content('hellp')),
      }),
      'does not match the document',
    ],
    [
      'a non-canonical document',
      async () => {
        const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');
        return { ...proof, signed: { ...proof.signed, sequence: '7' } };
      },
      'not the canonical sign-data document',
    ],
  ])('names %s', async (_, makeProof, error) => {
    const result = await checkArbitrarySignature(await makeProof());

    expect(result.valid).toBe(false);
    expect(!result.valid && result.error).toContain(error);
  });

  // tm2 takes only the 33-byte compressed key: a proof it refuses must not pass here.
  it.each([
    ['an uncompressed key', (key: Uint8Array) => secp256k1.Point.fromBytes(key).toBytes(false), 'the public key is 65 bytes'],
    ['a truncated key', (key: Uint8Array) => key.slice(0, 30), 'the public key is 30 bytes'],
  ])('refuses %s', async (_, transform, error) => {
    const proof = await sign(MNEMONIC, CHAIN_ID, SIGNER, 'hello');
    const key = transform(fromBase64(proof.signature.pubKey.value));
    const altered = {
      ...proof,
      signature: { ...proof.signature, pubKey: { ...proof.signature.pubKey, value: toBase64(key) } },
    };

    const result = await checkArbitrarySignature(altered);
    expect(result.valid).toBe(false);
    expect(!result.valid && result.error).toContain(error);
    await expect(verifyArbitrarySignature(altered)).resolves.toBe(false);
  });

  it('resolves to a reason instead of throwing on malformed input', async () => {
    await expect(checkArbitrarySignature({} as SignedArbitraryData)).resolves.toEqual({
      valid: false,
      error: 'signed is not a sign-data document object',
    });
  });
});

describe('validation reasons', () => {
  it('names the rejected origin and the rule', () => {
    expect(getArbitraryOriginError('https://gno.land:443')).toBe(
      'origin "https://gno.land:443" is not scheme://host[:port]: the scheme\'s default port is left out',
    );
  });

  it('names an invalid value in a document', () => {
    expect(readArbitrarySignDoc(makeArbitrarySignDoc({ ...content('a'), data: 'a\tb' })).error).toContain(
      'data holds U+0009 at index 1',
    );
  });
});
