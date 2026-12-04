import { APICallError } from 'ai';

/** What a failed run reports on one line: the message and, for a rejected provider call, the status, the host and the body. */
export function failureText(error: unknown): string {
  const message = (error instanceof Error ? error.message : String(error)).split('\n')[0];
  if (!APICallError.isInstance(error)) return message;
  const body = (error.responseBody ?? '').replace(/sk-[\w-]{8,}/g, 'sk-…').replace(/\s+/g, ' ').trim().slice(0, 300);
  const host = error.url ? new URL(error.url).host : undefined;
  return `${message} (HTTP ${error.statusCode ?? '?'}${host ? ` from ${host}` : ''}${body ? `: ${body}` : ', no body'})`;
}
