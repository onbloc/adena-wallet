import { serializeSignDoc } from '@cosmjs/amino';
import { Secp256k1, sha256 } from '@cosmjs/crypto';
import { toBase64 } from '@cosmjs/encoding';

import { AppError, AppErrorCode } from '../core/errors';
import { KeyAccount } from '../domain/account';
import { AgentAuthorization } from '../infrastructure/ai/agent-server.client';
import { HttpClient } from '../infrastructure/http/http-client';
import { KeyringSession } from './keyring-session';

export type ApproveAiSignIn = () => Promise<boolean>;

interface Session {
  accountId: string;
  header: string;
  expiresAt: number;
}

interface SignInScope {
  assertCurrent: () => void;
  cached: (rejected?: string) => string | undefined;
  authorize: (approve: ApproveAiSignIn) => AgentAuthorization;
}

const unavailable = (): AppError => new AppError(AppErrorCode.NETWORK_ERROR, 'Could not sign in to the assistant. Try again in a moment.');

export class AiWalletAuth {
  private readonly sessions = new Map<string, Session>();
  private epoch: number;

  constructor(
    private readonly origin: string,
    private readonly http: HttpClient,
    private readonly keyring: KeyringSession,
    private readonly now = Date.now,
  ) {
    this.epoch = keyring.epoch;
  }

  authorization(account: KeyAccount, signer: string, chainId: string, approve: ApproveAiSignIn, signal: AbortSignal): AgentAuthorization {
    const authorize = this.signInScope(account, signer, chainId, signal).authorize(approve);
    let pending: Promise<string> | undefined;

    // Concurrent history reads share one token refresh.
    return rejected => pending ??= authorize(rejected).finally(() => {
      pending = undefined;
    });
  }

  async withAuthorizationIfAvailable<T>(
    account: KeyAccount,
    signer: string,
    chainId: string,
    signal: AbortSignal,
    approve: ApproveAiSignIn | undefined,
    request: (authorize: (rejected?: string) => Promise<string | undefined>) => Promise<T>,
  ): Promise<T> {
    const scope = this.signInScope(account, signer, chainId, signal);

    const cachedOnly = async (rejected?: string): Promise<string | undefined> => {
      const header = scope.cached(rejected);

      // Do not retry a passive read, even if another request has already renewed the token.
      return rejected === undefined ? header : undefined;
    };

    try {
      return await request(approve ? scope.authorize(approve) : cachedOnly);
    }
    finally {
      scope.assertCurrent();
    }
  }

  private signInScope(account: KeyAccount, signer: string, chainId: string, signal: AbortSignal): SignInScope {
    const epoch = this.keyring.epoch;
    const key = `${chainId}:${signer}`;
    const assertCurrent = (): void => {
      if (signal.aborted) {
        throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
      }

      if (!this.keyring.isUnlocked() || this.keyring.epoch !== epoch) {
        throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet is locked');
      }
    };

    if (this.epoch !== epoch) {
      this.sessions.clear();
      this.epoch = epoch;
    }

    const cached = (rejected?: string): string | undefined => {
      assertCurrent();
      const session = this.sessions.get(key);

      if (session?.accountId !== account.id) {
        return undefined;
      }

      if (session.header === rejected || this.now() >= session.expiresAt) {
        this.sessions.delete(key);
        return undefined;
      }

      return session.header;
    };

    const authorize = (approve: ApproveAiSignIn): AgentAuthorization => async (rejected) => {
      const header = cached(rejected);

      if (header) {
        return header;
      }

      if (!await approve()) {
        throw new AppError(AppErrorCode.USER_REJECTED, 'Assistant sign-in was canceled.');
      }

      assertCurrent();
      const wallet = { signer, chain_id: chainId };
      const challenge = await this.http.request<Partial<{ signer: string; chain_id: string; purpose: string; origin: string; challenge_id: string; data: string }>>(`${this.origin}/auth/challenge`, { method: 'POST', body: wallet, signal });

      assertCurrent();
      const { challenge_id, data } = challenge;

      if (challenge.signer !== signer || challenge.chain_id !== chainId || challenge.origin !== this.origin || challenge.purpose !== 'auth/SignIn'
        || typeof challenge_id !== 'string' || !challenge_id || challenge_id.length > 2048
        || typeof data !== 'string' || !data.startsWith(`Sign in to Onbloc AI Service at ${this.origin}. Nonce: `) || data.length > 512) {
        throw unavailable();
      }

      const signed = {
        chain_id: chainId,
        account_number: '0',
        sequence: '0',
        fee: { amount: [], gas: '0' },
        memo: '',
        msgs: [{ type: 'sign/MsgSignData', value: { signer, data, origin: this.origin, purpose: 'auth/SignIn' } }],
      };
      const signature = await this.keyring.withKeyPair(account.keyringId, account.hdIndex, async ({ privateKey, publicKey }) => {
        assertCurrent();
        const proof = await Secp256k1.createSignature(sha256(serializeSignDoc(signed)), privateKey);

        return {
          pubKey: { typeUrl: '/tm.PubKeySecp256k1', value: toBase64(publicKey) },
          signature: toBase64(new Uint8Array([...proof.r(32), ...proof.s(32)])),
        };
      });

      assertCurrent();
      const issuedAt = this.now();
      const result = await this.http.request<Partial<{ access_token: string; token_type: string; expires_in: number }>>(`${this.origin}/auth/verify`, {
        method: 'POST', body: { challenge_id, proof: { signed, signature } }, signal,
      });

      assertCurrent();
      const { access_token, expires_in, token_type } = result;

      if (token_type !== 'Bearer' || typeof access_token !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(access_token) || access_token.length > 4096
        || typeof expires_in !== 'number' || !Number.isInteger(expires_in) || expires_in < 1 || expires_in > 3600) {
        throw unavailable();
      }

      const issuedHeader = `Bearer ${access_token}`;

      this.sessions.set(key, { accountId: account.id, header: issuedHeader, expiresAt: issuedAt + expires_in * 1000 });
      return issuedHeader;
    };

    return { assertCurrent, authorize, cached };
  }

  removeAccount(accountId: string): void {
    for (const [key, session] of this.sessions) {
      if (session.accountId === accountId) {
        this.sessions.delete(key);
      }
    }
  }
}
