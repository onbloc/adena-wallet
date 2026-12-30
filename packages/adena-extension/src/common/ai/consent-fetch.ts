import { AiServiceError, FetchLike } from '@adena-wallet/ai-sdk';

import { isAiAllowed } from './ai-settings';
import { isWalletUnlocked } from './ai-token-store';
import { hasDataConsent } from './firefox-data-consent';

const CHALLENGE_PATH = '/auth/challenge';

const abortError = (): Error => new DOMException('The operation was aborted', 'AbortError');

/** Rejects when `signal` aborts, as the read of a permission cannot be cancelled. */
export const unlessAborted = <T>(task: Promise<T>, signal?: AbortSignal | null): Promise<T> =>
  new Promise((resolve, reject) => {
    const onAbort = (): void => reject(abortError());
    if (signal?.aborted) onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    task.then(resolve, reject).finally(() => signal?.removeEventListener('abort', onAbort));
  });

/** Reads the consent for each request: a permission just removed may not have turned the AI off yet. */
export const withDataConsent = (send: FetchLike): FetchLike => async (input, init) => {
  if ((await unlessAborted(hasDataConsent(), init.signal)) === false) {
    throw new AiServiceError('signed_out', 'The AI is not allowed to send data');
  }
  if (init.signal?.aborted) throw abortError();
  return send(input, init);
};

export interface RequestChecks {
  ownerOfToken: (token: string) => string | undefined;
  /** The check of a login proof the wallet signed, by its signature. Each proof is sent once. */
  takeProofCheck: (signature: string) => (() => Promise<void>) | undefined;
  /** Before the refusal is thrown, so that the page can catch up with what it has not heard of. */
  onRefused: () => Promise<void>;
}

interface LoginBody {
  signer?: unknown;
  proof?: { signature?: { signature?: unknown } };
}

const bearerToken = ({ headers }: RequestInit): string | null =>
  /^Bearer (.+)$/.exec(new Headers(headers).get('Authorization') ?? '')?.[1] ?? null;

const readLoginBody = ({ body }: RequestInit): LoginBody | null => {
  if (typeof body !== 'string') return null;
  try {
    return JSON.parse(body) as LoginBody | null;
  }
  catch {
    return null;
  }
};

const isChallenge = (input: string, { method }: RequestInit): boolean =>
  method === 'POST' && new URL(input).pathname.endsWith(CHALLENGE_PATH);

/** AI settings first, the wallet last. */
const mayLeave = async (owner: unknown): Promise<boolean> =>
  typeof owner === 'string' && await isAiAllowed(owner) && isWalletUnlocked();

/**
 * Asks before each request whether its account may still use the AI: another window can have turned it
 * off, removed the account or locked the wallet without this page knowing yet.
 */
export const withOwnerConsent = (
  send: FetchLike,
  { ownerOfToken, takeProofCheck, onRefused }: RequestChecks,
): FetchLike => async (input, init) => {
  const { signal } = init;
  const token = bearerToken(init);
  const login = token === null ? readLoginBody(init) : null;
  const signature = login?.proof?.signature?.signature;
  const checkProof = typeof signature === 'string' ? takeProofCheck(signature) : undefined;
  if (checkProof) {
    await unlessAborted(checkProof(), signal);
  }
  else {
    const owner = token !== null
      ? ownerOfToken(token)
      : isChallenge(input, init) ? login?.signer : undefined;
    if (!(await unlessAborted(mayLeave(owner), signal))) {
      await unlessAborted(onRefused(), signal);
      throw new AiServiceError('signed_out', 'The AI may not be used with this account now');
    }
  }
  // Nothing is awaited between this and the send.
  if (signal?.aborted) throw abortError();
  return send(input, init);
};
