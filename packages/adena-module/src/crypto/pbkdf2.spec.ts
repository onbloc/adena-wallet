import sodium from 'libsodium-wrappers-sumo';

import { toHex, toUtf8 } from '../encoding';
import { pbkdf2Sha512 } from './pbkdf2';

describe('pbkdf2Sha512', () => {
  // libsodium seeds itself from crypto.getRandomValues while loading; let it finish before crypto is stubbed.
  beforeAll(async () => {
    await sodium.ready;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('gives the same key with and without Web Crypto', async () => {
    const secret = toUtf8('abandon abandon abandon');
    const salt = toUtf8('mnemonic');
    const subtle = await pbkdf2Sha512(secret, salt, 2048, 64);

    vi.stubGlobal('crypto', undefined);
    const noble = await pbkdf2Sha512(secret, salt, 2048, 64);

    expect(toHex(noble)).toBe(toHex(subtle));
  });
});
