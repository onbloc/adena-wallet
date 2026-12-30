import { AiServiceError } from '@adena-wallet/ai-sdk';

import { DeviceLoginRequiredError } from './ai-login';
import { calendarDaysBetween } from './calendar-days';

const waitText = (until: number): string => {
  const now = Date.now();
  const seconds = Math.ceil((until - now) / 1000);
  if (seconds < 60) return 'in a minute';
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `in ${minutes} minutes`;
  const hours = Math.ceil(minutes / 60);
  if (hours === 1) return 'in an hour';
  if (hours <= 24) return `in ${hours} hours`;
  // The same count as the card that tells when the limit resets.
  const days = calendarDaysBetween(now, until);
  return days <= 1 ? 'in a day' : `in ${days} days`;
};

export const aiErrorText = (error: unknown): string => {
  if (error instanceof DeviceLoginRequiredError) return `${error.message}.`;
  if (!(error instanceof AiServiceError)) return 'Something went wrong. Please try again.';
  switch (error.kind) {
    case 'rate_limited':
      // The header is only readable when the service exposes it.
      return error.retryAfterSeconds && error.retryAt
        ? `You’ve reached the request limit. Try again ${waitText(error.retryAt)}.`
        : 'You’ve reached the request limit. Please try again later.';
    case 'network':
      return 'Can’t reach the AI service. Check your connection and try again.';
    case 'unavailable':
      return 'The AI service is unavailable right now. Please try again later.';
    case 'unauthorized':
    case 'forbidden':
      return 'The AI service didn’t accept the sign-in. Please try again later.';
    case 'not_found':
      return 'This chat no longer exists.';
    case 'unsupported_account':
      return 'This account can’t use AI mode yet.';
    case 'signed_out':
      return 'You were signed out. Please try again.';
    default:
      return 'The AI service couldn’t handle this request. Please try again.';
  }
};
