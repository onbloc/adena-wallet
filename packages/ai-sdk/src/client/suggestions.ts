import { WalletAuth } from '../auth/wallet-auth';
import { asRecord } from '../guards';
import { WalletIdentity } from '../identity';
import { AiServiceError } from '../transport/errors';
import { HttpTransport } from '../transport/http';

/** Plain text for one card. The service can add values of `kind` and `icon` at any time. */
export interface PromptSuggestion {
  kind: string;
  icon: string;
  title: string;
  reason: string;
  /** Sent as the user's message, unchanged. */
  prompt: string;
}

const MAX_SUGGESTIONS = 5;

/** Null for a card that cannot be shown or sent, so one bad card does not hide the rest. */
export const toSuggestion = (input: unknown): PromptSuggestion | null => {
  const { kind, icon, title, reason, prompt } = asRecord(input) ?? {};
  return typeof kind === 'string' && typeof icon === 'string' && typeof reason === 'string'
    && typeof title === 'string' && title.trim() !== '' && typeof prompt === 'string' && prompt.trim() !== ''
    ? { kind, icon, title, reason, prompt }
    : null;
};

export const getPromptSuggestions = async (
  http: HttpTransport,
  auth: WalletAuth,
  identity: WalletIdentity,
  locale: string,
  signal?: AbortSignal,
): Promise<PromptSuggestion[]> => {
  const response = asRecord(await auth.withToken(
    identity,
    token => http.json(`/me/prompt-suggestions?locale=${encodeURIComponent(locale)}`, { token, signal }),
    signal,
  ));
  if (!Array.isArray(response?.items)) {
    throw new AiServiceError('invalid_response', 'The AI service sent invalid suggestions');
  }
  return response.items
    .map(toSuggestion)
    .filter((item): item is PromptSuggestion => item !== null)
    .slice(0, MAX_SUGGESTIONS);
};
