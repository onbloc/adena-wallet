import { asRecord } from '../guards';
import { identityKey, WalletIdentity } from '../identity';
import { raceAbort, throwIfAborted } from '../transport/abort';
import { AiServiceError } from '../transport/errors';
import { HttpTransport } from '../transport/http';

export const LOGIN_PURPOSE = 'auth/SignIn';

/** Content of the `sign/MsgSignData` document the wallet signs to log in. */
export interface LoginContent {
  chainId: string;
  signer: string;
  data: string;
  origin: string;
  purpose: typeof LOGIN_PURPOSE;
}

/** Shape of Adena's sign-data result, passed to the service as is. */
export interface LoginProof {
  signed: unknown;
  signature: {
    pubKey: { typeUrl?: string; value?: string };
    signature: string;
  };
}

/** `signal` aborts when the login is stopped, so that the host can end its own waits. */
export type SignLogin = (
  content: LoginContent,
  identity: WalletIdentity,
  signal: AbortSignal,
) => Promise<LoginProof>;

export interface StoredToken {
  accessToken: string;
  /** Unix time in milliseconds. */
  expiresAt: number;
}

/** Host storage for login tokens. Clear it when the wallet locks. */
export interface TokenStore {
  get(key: string): Promise<StoredToken | null>;
  set(key: string, token: StoredToken): Promise<void>;
  delete(key: string): Promise<void>;
  /**
   * Runs `task` while no other `exclusive` task for `key` runs, in any client of
   * this store. `task` uses the methods above, so those must not take the same lock.
   */
  exclusive<T>(key: string, task: () => Promise<T>): Promise<T>;
}

export interface AuthSession {
  /** Runs `call` with a token. After a 401 it signs in again and repeats `call` once. */
  withToken<T>(call: (token: string) => Promise<T>, signal?: AbortSignal): Promise<T>;
}

export interface WalletAuth {
  /** Work started here fails with `signed_out` after a sign-out instead of signing in again. */
  startSession(identity: WalletIdentity): AuthSession;
  /** `signal` stops the wait, and the login too once no other caller waits for it. */
  signIn(identity: WalletIdentity, signal?: AbortSignal): Promise<void>;
  /**
   * Drops the account's token and aborts any login in flight. Without an identity it
   * aborts every login in flight, and the host clears its token store itself.
   */
  signOut(identity?: WalletIdentity): Promise<void>;
  /** `startSession(identity).withToken(...)` for a single request. */
  withToken<T>(
    identity: WalletIdentity,
    call: (token: string) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
}

export interface WalletAuthOptions {
  http: HttpTransport;
  /** Origin the browser sends with requests; the signed document is bound to it. */
  origin: string;
  tokenStore: TokenStore;
  signLogin: SignLogin;
  now: () => number;
}

const EXPIRY_MARGIN_MS = 60_000;
const MAX_LOGIN_DATA_LENGTH = 1024;

const invalid = (message: string): AiServiceError => new AiServiceError('invalid_response', message);

/** A login shared by every caller that waits for the same account. */
interface Login {
  token: Promise<string>;
  /** Stops its requests, so that a proof not yet sent stays here. */
  controller: AbortController;
  callers: number;
}

export const createWalletAuth = (options: WalletAuthOptions): WalletAuth => {
  const { http, origin, tokenStore, signLogin, now } = options;
  const logins = new Map<string, Login>();
  // Bumped by signOut, so a login still in flight cannot bring the token back.
  const generations = new Map<string, number>();
  let globalGeneration = 0;
  const generationOf = (key: string): number => globalGeneration + (generations.get(key) ?? 0);
  const assertGeneration = (key: string, generation: number): void => {
    if (generationOf(key) !== generation) {
      throw new AiServiceError('signed_out', 'Signed out before the request finished');
    }
  };

  const login = async (identity: WalletIdentity, key: string, signal: AbortSignal): Promise<string> => {
    // The service only accepts a key whose own address is the account it logs in to.
    if (identity.signer !== identity.owner) {
      throw new AiServiceError('unsupported_account', 'Session accounts cannot sign in yet');
    }
    const generation = generationOf(key);
    const assertSignedIn = (): void => {
      assertGeneration(key, generation);
      throwIfAborted(signal);
    };
    const { chainId, signer } = identity;

    const challenge = asRecord(await http.json('/auth/challenge', {
      method: 'POST',
      body: { signer, chain_id: chainId },
      signal,
    }));
    if (
      !challenge || challenge.signer !== signer || challenge.chain_id !== chainId
      || challenge.origin !== origin || challenge.purpose !== LOGIN_PURPOSE
    ) {
      throw invalid('The sign-in challenge does not match this wallet');
    }
    const { challenge_id: challengeId, data } = challenge;
    if (
      typeof challengeId !== 'string' || !challengeId
      || typeof data !== 'string' || !data || data.length > MAX_LOGIN_DATA_LENGTH
    ) {
      throw invalid('The sign-in challenge is malformed');
    }
    assertSignedIn();

    const { signed, signature } = await signLogin(
      { chainId, signer, data, origin, purpose: LOGIN_PURPOSE },
      identity,
      signal,
    );
    assertSignedIn();

    const verified = asRecord(await http.json('/auth/verify', {
      method: 'POST',
      body: { challenge_id: challengeId, proof: { signed, signature } },
      signal,
    }));
    const accessToken = verified?.access_token;
    const expiresIn = verified?.expires_in;
    if (
      typeof accessToken !== 'string' || !accessToken || verified?.token_type !== 'Bearer'
      || typeof expiresIn !== 'number' || !(expiresIn > 0)
    ) {
      throw invalid('The sign-in response is malformed');
    }
    // Locked, so a login cancelled meanwhile can only remove its own token.
    await tokenStore.exclusive(key, async () => {
      assertSignedIn();
      await tokenStore.set(key, { accessToken, expiresAt: now() + expiresIn * 1000 });
      if (generationOf(key) !== generation || signal.aborted) await tokenStore.delete(key);
    });
    assertSignedIn();
    return accessToken;
  };

  const startLogin = (identity: WalletIdentity, key: string): Login => {
    const controller = new AbortController();
    const generation = generationOf(key);
    const attempt = login(identity, key, controller.signal)
      .catch((error: unknown) => {
        // A request that a sign-out aborted only says that it was aborted.
        assertGeneration(key, generation);
        throw error;
      })
      .finally(() => {
        if (logins.get(key) === started) logins.delete(key);
      });
    const started: Login = { token: attempt, controller, callers: 0 };
    logins.set(key, started);
    return started;
  };

  /** Waits for a shared login, and stops it when the last caller leaves. */
  const join = async (key: string, shared: Login, signal?: AbortSignal): Promise<string> => {
    shared.callers++;
    try {
      return await raceAbort(shared.token, signal);
    }
    finally {
      if (--shared.callers === 0) {
        if (logins.get(key) === shared) logins.delete(key);
        shared.controller.abort();
      }
    }
  };

  const token = async (
    identity: WalletIdentity,
    generation: number,
    signal?: AbortSignal,
    rejected?: string,
  ): Promise<string> => {
    const key = identityKey(identity);
    assertGeneration(key, generation);
    const pending = logins.get(key);
    if (pending) return join(key, pending, signal);

    const usable = await tokenStore.exclusive(key, async () => {
      const stored = await tokenStore.get(key);
      if (stored && stored.accessToken !== rejected && stored.expiresAt - EXPIRY_MARGIN_MS > now()) {
        return stored.accessToken;
      }
      // Without a refused or expired token the host can tell that a login is due.
      if (stored) await tokenStore.delete(key);
      return null;
    });
    assertGeneration(key, generation);
    if (usable) return usable;
    throwIfAborted(signal);
    // Another caller may have started while the store was read.
    return join(key, logins.get(key) ?? startLogin(identity, key), signal);
  };

  const startSession = (identity: WalletIdentity): AuthSession => {
    const generation = generationOf(identityKey(identity));
    const session: AuthSession = {
      withToken: async (call, signal) => {
        const first = await raceAbort(token(identity, generation, signal), signal);
        try {
          return await call(first);
        }
        catch (error) {
          if (!(error instanceof AiServiceError) || error.kind !== 'unauthorized') throw error;
        }
        return call(await raceAbort(token(identity, generation, signal, first), signal));
      },
    };
    return session;
  };

  const auth: WalletAuth = {
    startSession,

    signIn: async (identity, signal) => {
      await startSession(identity).withToken(async () => undefined, signal);
    },

    signOut: async (identity) => {
      if (!identity) {
        globalGeneration++;
        logins.forEach(({ controller }) => controller.abort());
        logins.clear();
        return;
      }
      const key = identityKey(identity);
      generations.set(key, (generations.get(key) ?? 0) + 1);
      logins.get(key)?.controller.abort();
      logins.delete(key);
      await tokenStore.delete(key);
    },

    withToken: (identity, call, signal) => startSession(identity).withToken(call, signal),
  };
  return auth;
};
