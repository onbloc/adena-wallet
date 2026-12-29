import { identityKey } from '../identity';
import { challengeFor, identity, MemoryTokenStore, NOW, ORIGIN, OTHER, OWNER } from '../testing/fixtures';
import { abortError } from '../transport/abort';
import { AiServiceError } from '../transport/errors';
import { HttpTransport } from '../transport/http';
import { createWalletAuth, LoginProof, WalletAuth } from './wallet-auth';

const proof: LoginProof = { signed: {}, signature: { pubKey: {}, signature: 'sig' } };

const setup = (challenge: Record<string, unknown> = challengeFor(OWNER)): {
  auth: WalletAuth;
  json: ReturnType<typeof vi.fn>;
  signLogin: ReturnType<typeof vi.fn>;
  store: MemoryTokenStore;
  clock: { now: number };
} => {
  let issued = 0;
  const json = vi.fn(async (path: string) => path === '/auth/challenge'
    ? challenge
    : { access_token: `token-${++issued}`, token_type: 'Bearer', expires_in: 3600 });
  const signLogin = vi.fn().mockResolvedValue(proof);
  const store = new MemoryTokenStore();
  const clock = { now: NOW };
  const auth = createWalletAuth({
    http: { json } as unknown as HttpTransport,
    origin: ORIGIN,
    tokenStore: store,
    signLogin,
    now: () => clock.now,
  });
  return { auth, json, signLogin, store, clock };
};

const unauthorized = new AiServiceError('unauthorized', 'expired', { status: 401 });
// Long enough for another client to store, unless it has to wait.
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 5));

describe('createWalletAuth', () => {
  it('signs the checked challenge and sends the proof', async () => {
    const { auth, json, signLogin } = setup();
    await expect(auth.withToken(identity, async token => token)).resolves.toBe('token-1');
    expect(signLogin).toHaveBeenCalledExactlyOnceWith(
      {
        chainId: 'onyx-1',
        signer: OWNER,
        data: `Sign in to Onbloc AI Service at ${ORIGIN}. Nonce: 00`,
        origin: ORIGIN,
        purpose: 'auth/SignIn',
      },
      identity,
      expect.any(AbortSignal),
    );
    expect(json).toHaveBeenLastCalledWith('/auth/verify', {
      method: 'POST',
      body: { challenge_id: 'challenge', proof },
      signal: expect.any(AbortSignal),
    });
  });

  it.each([
    ['signer', OTHER],
    ['chain_id', 'gnoland-1'],
    ['origin', 'https://evil.example'],
    ['purpose', 'tx/Approve'],
    ['data', ''],
    ['data', 'x'.repeat(1025)],
    ['challenge_id', null],
  ])('does not sign a challenge with a wrong %s', async (field, value) => {
    const { auth, signLogin } = setup({ ...challengeFor(OWNER), [field]: value });
    await expect(auth.signIn(identity)).rejects.toMatchObject({ kind: 'invalid_response' });
    expect(signLogin).not.toHaveBeenCalled();
  });

  it('refuses a session account before any request', async () => {
    const { auth, json } = setup();
    await expect(auth.signIn({ ...identity, signer: OTHER }))
      .rejects.toMatchObject({ kind: 'unsupported_account' });
    expect(json).not.toHaveBeenCalled();
  });

  it('shares one login between callers and reuses the token until it nearly expires', async () => {
    const { auth, signLogin, clock } = setup();
    await Promise.all([auth.signIn(identity), auth.signIn(identity)]);
    await auth.signIn(identity);
    expect(signLogin).toHaveBeenCalledTimes(1);
    clock.now += 3600_000 - 30_000;
    await auth.signIn(identity);
    expect(signLogin).toHaveBeenCalledTimes(2);
  });

  it('keeps a shared login alive when one caller aborts', async () => {
    const { auth, signLogin } = setup();
    const controller = new AbortController();
    const aborted = auth.signIn(identity, controller.signal);
    const kept = auth.signIn(identity);
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
    await expect(kept).resolves.toBeUndefined();
    expect(signLogin).toHaveBeenCalledTimes(1);
  });

  /** A login that waits for its signature. */
  const signing = (): ReturnType<typeof setup> & { finish: () => void } => {
    const context = setup();
    let finish: () => void = () => undefined;
    context.signLogin.mockReturnValueOnce(new Promise<LoginProof>((resolve) => {
      finish = () => resolve(proof);
    }));
    return { ...context, finish: (): void => finish() };
  };

  /** Leaves the request of `path` open until its signal aborts it, as the transport does. */
  const hang = (json: ReturnType<typeof vi.fn>, path: string): (() => AbortSignal | undefined) => {
    const respond = json.getMockImplementation() as (path: string) => Promise<unknown>;
    let signal: AbortSignal | undefined;
    json.mockImplementation((requested: string, request: { signal?: AbortSignal }) => {
      if (requested !== path || signal) return respond(requested);
      signal = request.signal;
      return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(abortError())));
    });
    return () => signal;
  };

  it('sends no proof once its only caller aborted', async () => {
    const { auth, json, signLogin, store, finish } = signing();
    const controller = new AbortController();
    const login = auth.signIn(identity, controller.signal);
    await vi.waitFor(() => expect(signLogin).toHaveBeenCalled());
    controller.abort();
    await expect(login).rejects.toMatchObject({ name: 'AbortError' });
    finish();
    await settle();
    expect(json).toHaveBeenCalledTimes(1);
    expect(store.tokens.size).toBe(0);
  });

  it.each(['its only caller aborted', 'signed out'])('tells the signing host once %s', async (stop) => {
    const { auth, signLogin } = signing();
    const controller = new AbortController();
    const login = auth.signIn(identity, controller.signal);
    await vi.waitFor(() => expect(signLogin).toHaveBeenCalled());
    const signal = signLogin.mock.calls[0]?.[2] as AbortSignal;
    expect(signal.aborted).toBe(false);
    login.catch(() => undefined);
    if (stop === 'signed out') await auth.signOut(identity);
    else controller.abort();
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
  });

  it('cancels the request of a login only once every caller left', async () => {
    const { auth, json } = setup();
    const request = hang(json, '/auth/verify');
    const [first, second] = [new AbortController(), new AbortController()];
    const logins = [first, second].map(({ signal }) => auth.signIn(identity, signal));
    await vi.waitFor(() => expect(request()).toBeDefined());
    first.abort();
    await expect(logins[0]).rejects.toMatchObject({ name: 'AbortError' });
    expect(request()?.aborted).toBe(false);
    second.abort();
    await expect(logins[1]).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(request()?.aborted).toBe(true));
  });

  it('keeps no token of a login that its last caller left while it was stored', async () => {
    const { auth, signLogin, store } = setup();
    const set = store.set.bind(store);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let writing = false;
    store.set = async (key, token): Promise<void> => {
      await set(key, token);
      if (token.accessToken === 'token-1') {
        writing = true;
        await held;
      }
    };
    const controller = new AbortController();
    const login = auth.signIn(identity, controller.signal);
    await vi.waitFor(() => expect(writing).toBe(true));
    controller.abort();
    await expect(login).rejects.toMatchObject({ name: 'AbortError' });
    release();
    await auth.signIn(identity);
    expect(signLogin).toHaveBeenCalledTimes(2);
    expect(store.tokens.get(identityKey(identity))?.accessToken).toBe('token-2');
  });

  it('starts a new login for a caller that comes after every other one left', async () => {
    const { auth, signLogin, store } = signing();
    const controller = new AbortController();
    const login = auth.signIn(identity, controller.signal);
    await vi.waitFor(() => expect(signLogin).toHaveBeenCalled());
    controller.abort();
    await expect(login).rejects.toMatchObject({ name: 'AbortError' });
    await auth.signIn(identity);
    expect(signLogin).toHaveBeenCalledTimes(2);
    expect(store.tokens.size).toBe(1);
  });

  it('does not start a login for a caller that aborted while the token was read', async () => {
    const { auth, json } = setup();
    const controller = new AbortController();
    const login = auth.signIn(identity, controller.signal);
    controller.abort();
    await expect(login).rejects.toMatchObject({ name: 'AbortError' });
    await settle();
    expect(json).not.toHaveBeenCalled();
  });

  it.each([
    ['/auth/challenge', 'the account', identity],
    ['/auth/verify', 'the account', identity],
    ['/auth/verify', 'every account', undefined],
  ])('aborts %s when signing out %s', async (path, _, target) => {
    const { auth, json, store } = setup();
    const request = hang(json, path);
    const logins = [auth.signIn(identity), auth.signIn(identity, new AbortController().signal)];
    const results = logins.map(login => expect(login).rejects.toMatchObject({ kind: 'signed_out' }));
    await vi.waitFor(() => expect(request()).toBeDefined());
    await auth.signOut(target);
    expect(request()?.aborted).toBe(true);
    await Promise.all(results);
    expect(store.tokens.size).toBe(0);
  });

  it('signs in again once after a 401', async () => {
    const { auth, signLogin } = setup();
    const call = vi.fn().mockRejectedValueOnce(unauthorized).mockResolvedValue('ok');
    await expect(auth.withToken(identity, call)).resolves.toBe('ok');
    expect(call.mock.calls).toEqual([['token-1'], ['token-2']]);
    expect(signLogin).toHaveBeenCalledTimes(2);
  });

  it('gives up after a second 401', async () => {
    const { auth } = setup();
    const call = vi.fn().mockRejectedValue(unauthorized);
    await expect(auth.withToken(identity, call)).rejects.toBe(unauthorized);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('does not sign in again when a request gets a 401 after signing out', async () => {
    const { auth, signLogin, store } = setup();
    const call = vi.fn(async () => {
      await auth.signOut(identity);
      throw unauthorized;
    });
    await expect(auth.withToken(identity, call)).rejects.toMatchObject({ kind: 'signed_out' });
    expect(signLogin).toHaveBeenCalledTimes(1);
    expect(store.tokens.size).toBe(0);
  });

  it('does not sign in when signed out while the token was read', async () => {
    const { auth, signLogin } = setup();
    const login = auth.signIn(identity);
    await auth.signOut(identity);
    await expect(login).rejects.toMatchObject({ kind: 'signed_out' });
    expect(signLogin).not.toHaveBeenCalled();
  });

  it.each(['/auth/verify', 'set'])('leaves no token when signed out during %s', async (step) => {
    const { auth, json, store } = setup();
    if (step === 'set') {
      const set = store.set.bind(store);
      store.set = async (key, token): Promise<void> => {
        await auth.signOut(identity);
        await set(key, token);
      };
    }
    else {
      const respond = json.getMockImplementation() as (path: string) => Promise<unknown>;
      json.mockImplementation(async (path: string) => {
        if (path === step) await auth.signOut(identity);
        return respond(path);
      });
    }
    await expect(auth.signIn(identity)).rejects.toMatchObject({ kind: 'signed_out' });
    expect(store.tokens.size).toBe(0);
  });

  it.each(['the same client', 'another client of the store'])(
    'keeps the new token of %s while a cancelled login is still being stored',
    async (by) => {
      const { auth, json, signLogin, store } = setup();
      const set = store.set.bind(store);
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      store.set = async (key, token): Promise<void> => {
        await set(key, token);
        if (token.accessToken === 'token-1') await held;
      };
      const first = auth.signIn(identity);
      await vi.waitFor(() => expect(store.tokens.size).toBe(1));
      await auth.signOut(identity);
      const other = createWalletAuth({
        http: { json } as unknown as HttpTransport,
        origin: ORIGIN,
        tokenStore: store,
        signLogin: signLogin as never,
        now: () => NOW,
      });
      const second = (by === 'the same client' ? auth : other).signIn(identity);
      // Long enough for the new login to store, unless it waits for the old write.
      await new Promise(resolve => setTimeout(resolve));
      release();
      await expect(first).rejects.toMatchObject({ kind: 'signed_out' });
      await second;
      expect(store.tokens.get(identityKey(identity))?.accessToken).toBe('token-2');
    },
  );

  // Two extension pages: separate clients of one store, both logging in at once.
  const twoClients = () => {
    const first = setup();
    const { json, signLogin, store } = first;
    const other = createWalletAuth({
      http: { json } as unknown as HttpTransport,
      origin: ORIGIN,
      tokenStore: store,
      signLogin: signLogin as never,
      now: () => NOW,
    });
    const signatures: (() => void)[] = [];
    signLogin.mockImplementation(() => new Promise<LoginProof>(resolve => signatures.push(() => resolve(proof))));
    return { ...first, other, signatures };
  };
  it.each(['the token is written', 'the cancelled token is removed'])(
    'keeps the token another client stores while %s',
    async (step) => {
      const { auth, other, signatures, store } = twoClients();
      const first = auth.signIn(identity);
      const second = other.signIn(identity);
      await vi.waitFor(() => expect(signatures).toHaveLength(2));
      const set = store.set.bind(store);
      const remove = store.delete.bind(store);
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let writing = false;
      store.set = async (key, token): Promise<void> => {
        if (token.accessToken === 'token-1') {
          writing = true;
          await held;
        }
        await set(key, token);
      };
      signatures[0]();
      await vi.waitFor(() => expect(writing).toBe(true));
      await auth.signOut(identity);
      if (step === 'the token is written') {
        signatures[1]();
        await settle();
      }
      else {
        store.delete = async (key): Promise<void> => {
          signatures[1]();
          await settle();
          await remove(key);
        };
      }
      release();
      await expect(first).rejects.toMatchObject({ kind: 'signed_out' });
      await second;
      expect(store.tokens.get(identityKey(identity))?.accessToken).toBe('token-2');
    },
  );

  it('drops a refused token even when no new login follows', async () => {
    const { auth, signLogin, store } = setup();
    await auth.signIn(identity);
    signLogin.mockRejectedValue(new Error('sign in on the device'));
    await expect(auth.withToken(identity, async () => {
      throw unauthorized;
    })).rejects.toThrow('sign in on the device');
    expect(store.tokens.size).toBe(0);
  });

  it.each([
    ['the account', identity],
    ['every account', undefined],
  ])('does not store a token after signing out %s mid-login', async (_, target) => {
    const { auth, signLogin, store, json } = setup();
    let finish: (value: LoginProof) => void = () => undefined;
    signLogin.mockReturnValue(new Promise<LoginProof>((resolve) => {
      finish = resolve;
    }));
    const login = auth.signIn(identity);
    await vi.waitFor(() => expect(signLogin).toHaveBeenCalled());
    await auth.signOut(target);
    finish(proof);
    await expect(login).rejects.toMatchObject({ kind: 'signed_out' });
    expect(store.tokens.has(identityKey(identity))).toBe(false);
    expect(json).toHaveBeenCalledTimes(1);
  });
});
