export type AiServiceErrorKind
  = | 'network'
    | 'unauthorized'
    | 'forbidden'
    | 'not_found'
    | 'rate_limited'
    | 'rejected'
    | 'unavailable'
    | 'invalid_response'
    | 'unsupported_account'
    | 'signed_out';

export interface AiServiceErrorDetails {
  status?: number;
  retryAfterSeconds?: number;
  /** The server may have accepted the run: reload the chat before sending again. */
  runMayExist?: boolean;
  cause?: unknown;
}

export class AiServiceError extends Error {
  public readonly kind: AiServiceErrorKind;
  public readonly status?: number;
  public readonly retryAfterSeconds?: number;
  /** The end of that wait, for a text that is shown later. */
  public readonly retryAt?: number;
  public readonly runMayExist: boolean;
  public readonly cause?: unknown;

  constructor(kind: AiServiceErrorKind, message: string, details: AiServiceErrorDetails = {}) {
    super(message);
    this.name = 'AiServiceError';
    this.kind = kind;
    this.status = details.status;
    this.retryAfterSeconds = details.retryAfterSeconds;
    if (details.retryAfterSeconds !== undefined) this.retryAt = Date.now() + details.retryAfterSeconds * 1000;
    this.runMayExist = details.runMayExist ?? false;
    this.cause = details.cause;
  }
}

const kindOfStatus = (status: number): AiServiceErrorKind => {
  switch (status) {
    case 401: return 'unauthorized';
    case 403: return 'forbidden';
    case 404: return 'not_found';
    case 429: return 'rate_limited';
    default: return status >= 500 ? 'unavailable' : 'rejected';
  }
};

const retryAfterSeconds = (value: string | null, now: number): number | undefined => {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - now) / 1000));
};

export const errorFromResponse = (response: Response, now: number): AiServiceError =>
  new AiServiceError(kindOfStatus(response.status), `AI service responded with ${response.status}`, {
    status: response.status,
    retryAfterSeconds: retryAfterSeconds(response.headers.get('Retry-After'), now),
  });
