import { Secp256k1, Secp256k1Signature, sha256 } from '@cosmjs/crypto';
import { fromBase64, toUtf8 } from '@cosmjs/encoding';

import { requireKeyAccount } from '../../../src/domain/account';
import { HttpRequest } from '../../../src/infrastructure/http/http-client';
import { AiWalletAuth } from '../../../src/services/ai-wallet-auth';
import { setupWallet } from '../../helpers/render-screen';
import { createTestContainer } from '../../helpers/test-container';

const ORIGIN = 'https://ai.test';
const DATA = `Sign in to Onbloc AI Service at ${ORIGIN}. Nonce: challenge-nonce`;
const CHALLENGE = `${ORIGIN}/auth/challenge`;
const VERIFY = `${ORIGIN}/auth/verify`;

const setup = async () => {
  const { env, account, address, network } = await setupWallet(createTestContainer());
  const owner = requireKeyAccount(account);
  const { http, container: { keyringSession } } = env;
  const clock = { now: 1_000 };
  const auth = new AiWalletAuth(ORIGIN, http, keyringSession, () => clock.now);
  const approve = jest.fn(async () => true);
  const controller = new AbortController();
  const authorize = auth.authorization(owner, address, network.chainId, approve, controller.signal);
  let issuance = 0;
  const verify = jest.fn((_init?: HttpRequest) => ({ access_token: `jwt.wallet.token${++issuance}`, token_type: 'Bearer', expires_in: 60 }));
  const challenge = { signer: address, chain_id: network.chainId, challenge_id: 'challenge', data: DATA, origin: ORIGIN, purpose: 'auth/SignIn' };

  http.on(CHALLENGE, (init?: HttpRequest) => ({ ...challenge, ...(init?.body as Pick<typeof challenge, 'signer' | 'chain_id'>) })).on(VERIFY, verify);

  return { account: owner, address, approve, auth, authorize, challenge, clock, controller, http, keyringSession, network, verify };
};

describe('AI wallet authentication', () => {
  it('signs the server canonical login document, not a transaction', async () => {
    const { address, authorize, controller, network, verify } = await setup();

    await expect(authorize()).resolves.toBe('Bearer jwt.wallet.token1');
    const signed = {
      account_number: '0',
      chain_id: network.chainId,
      fee: { amount: [], gas: '0' },
      memo: '',
      msgs: [{ type: 'sign/MsgSignData', value: { data: DATA, origin: ORIGIN, purpose: 'auth/SignIn', signer: address } }],
      sequence: '0',
    };

    // The sign-in requests stop with the chat.
    expect(verify).toHaveBeenCalledWith({
      method: 'POST',
      body: { challenge_id: 'challenge', proof: { signed, signature: { pubKey: { typeUrl: '/tm.PubKeySecp256k1', value: expect.any(String) }, signature: expect.any(String) } } },
      signal: controller.signal,
    });
    const body = verify.mock.calls[0][0]?.body as { proof: { signature: { pubKey: { value: string }; signature: string } } };
    const { pubKey, signature } = body.proof.signature;
    const publicKey = fromBase64(pubKey.value);
    const sig = Secp256k1Signature.fromFixedLength(fromBase64(signature));

    expect(publicKey).toHaveLength(33);
    expect(Secp256k1.verifySignature(sig, sha256(toUtf8(JSON.stringify(signed))), publicKey)).toBe(true);
  });

  it('reuses only an unexpired, accepted token for the same chain and account', async () => {
    const { account, address, approve, auth, authorize, clock, controller, network } = await setup();

    await expect(authorize()).resolves.toBe('Bearer jwt.wallet.token1');
    await expect(authorize()).resolves.toBe('Bearer jwt.wallet.token1');
    expect(approve).toHaveBeenCalledTimes(1);
    await expect(auth.authorization(account, address, 'onyx-1', approve, controller.signal)()).resolves.toBe('Bearer jwt.wallet.token2');
    await expect(auth.authorization({ ...account, id: 'another-account' }, address, network.chainId, approve, controller.signal)()).resolves.toBe('Bearer jwt.wallet.token3');
    await expect(authorize()).resolves.toBe('Bearer jwt.wallet.token4');
    await expect(authorize('Bearer jwt.wallet.token4')).resolves.toBe('Bearer jwt.wallet.token5');
    clock.now += 60_000;
    await expect(authorize()).resolves.toBe('Bearer jwt.wallet.token6');
    auth.removeAccount(account.id);
    await expect(authorize()).resolves.toBe('Bearer jwt.wallet.token7');
  });

  it('does not sign for a mismatched origin or after the chat is stopped', async () => {
    const { authorize, challenge, controller, http, verify } = await setup();

    http.on(CHALLENGE, { ...challenge, origin: 'https://other.test' });
    await expect(authorize()).rejects.toThrow('Could not sign in');
    http.on(CHALLENGE, () => {
      controller.abort();
      return challenge;
    });
    await expect(authorize()).rejects.toMatchObject({ name: 'AbortError' });
    expect(verify).not.toHaveBeenCalled();
  });

  it('does not return a passive response from an earlier wallet epoch', async () => {
    const { account, address, auth, authorize, controller, keyringSession, network, verify } = await setup();

    await authorize();

    const pending = auth.withAuthorizationIfAvailable(account, address, network.chainId, controller.signal, undefined, async (cached) => {
      const header = await cached();

      keyringSession.close();

      return header;
    });

    await expect(pending).rejects.toMatchObject({ code: 'WALLET_LOCKED' });
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it('does not use a cached token after the wallet locks', async () => {
    const { authorize, keyringSession, verify } = await setup();

    await authorize();
    keyringSession.close();
    await expect(authorize()).rejects.toMatchObject({ code: 'WALLET_LOCKED' });
    expect(verify).toHaveBeenCalledTimes(1);
  });
});
