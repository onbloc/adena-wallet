import { fromHex, toHex } from '../encoding';
import { Slip10, Slip10RawIndex } from './slip10';

const H = Slip10RawIndex.hardened;
const N = Slip10RawIndex.normal;

// BIP-32 / SLIP-0010 secp256k1 test vector 1.
const SEED = fromHex('000102030405060708090a0b0c0d0e0f');
const VECTORS: [Slip10RawIndex[], string, string][] = [
  [[], 'e8f32e723decf4051aefac8e2c93c9c5b214313817cdb01a1494b917c8436b35', '873dff81c02f525623fd1fe5167eac3a55a049de3d314bb42ee227ffed37d508'],
  [[H(0)], 'edb2e14f9ee77d26dd93b4ecede8d16ed408ce149b6cd80b0715a2d911a0afea', '47fdacbd0f1097043b78c63c20c34ef4ed9a111d980047ad16282c7ae6236141'],
  [[H(0), N(1)], '3c6cb8d0f6a264c91ea8b5030fadaa8e538b020f0a387421a12de9319dc93368', '2a7857631386ba23dacac34180dd1983734e444fdbf774041578e9b6adb37c19'],
  [[H(0), N(1), H(2)], 'cbce0d719ecf7431d88e6a89fa1483e02e35092af60c042b1df2ff59fa424dca', '04466b9cc8e161e966409ca52986c584f07e9dc81f735db683c3ff6ec7b1503f'],
  [[H(0), N(1), H(2), N(2)], '0f479245fb19a38a1954c5c7c0ebab2f9bdfd96a17563ef28a6a4b1a2a764ef4', 'cfb71883f01676f587d023cc53a35bc7f88f724b1f8c2892ac1275ac822a3edd'],
  [[H(0), N(1), H(2), N(2), N(1000000000)], '471b76e389e528d6de6d816857e012c5455051cad6660850e58372a6c3e6e7c8', 'c783e67b921d2beb8f6b389cc646d7263b4145701dadd2161548a8b078e65e9e'],
];

describe('Slip10.derivePath', () => {
  it.each(VECTORS)('matches test vector 1 at %#', (path, privkey, chainCode) => {
    const result = Slip10.derivePath(SEED, path);
    expect(toHex(result.privkey)).toBe(privkey);
    expect(toHex(result.chainCode)).toBe(chainCode);
  });
});

describe('Slip10RawIndex', () => {
  it('encodes hardened and normal indices', () => {
    expect(H(1).toNumber()).toBe(2 ** 31 + 1);
    expect(H(1).isHardened()).toBe(true);
    expect(N(1).isHardened()).toBe(false);
    expect(toHex(H(1).toBytesBigEndian())).toBe('80000001');
  });

  it('rejects values outside uint32', () => {
    expect(() => new Slip10RawIndex(-1)).toThrow();
    expect(() => new Slip10RawIndex(2 ** 32)).toThrow();
    expect(() => new Slip10RawIndex(1.5)).toThrow();
  });
});
