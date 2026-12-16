import { DappMethod, DappRequest } from '../domain/dapp';
import { isRelayCallbackUrl } from '../relay/relay-protocol';

// Android package names. InjectSheetActivity.PACKAGE_NAME keeps the same pattern (a test checks), so the launcher
// a connection is scoped to is the one native sends answers to.
export const PACKAGE_NAME_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i;

export type AnswerTarget = Pick<DappRequest, 'callbackUrl' | 'callerPackage'>;

// Answers holding a signature another app could use: a broadcastable tx, or a signature bound to the dApp's origin.
export const carriesSignature = (method: DappMethod): boolean =>
  method === DappMethod.SIGN_TRANSACTION || method === DappMethod.SIGN_ARBITRARY;

// Delivery limited to one target (the launcher for an Android app scheme, the resolved browser for Android https) with
// no fallback: a signed answer reviewed without a warning, and any signed https answer, warned or not.
export const deliversPinnedOnly = ({ method, callbackUrl }: Pick<DappRequest, 'method' | 'callbackUrl'>, unprotectedCallback?: string): boolean =>
  carriesSignature(method) && (!unprotectedCallback || /^https:/i.test(callbackUrl ?? ''));

// Without a platform check only the relay and https are taken as reaching the requester alone.
export const isPinnedByTransport = ({ callbackUrl }: AnswerTarget): boolean =>
  Boolean(callbackUrl && (isRelayCallbackUrl(callbackUrl) || /^https:/i.test(callbackUrl)));
