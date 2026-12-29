import { AiServiceError, FetchLike } from '@adena-wallet/ai-sdk';

import { hasDataConsent } from './firefox-data-consent';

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
