import { Network } from './network';
import { MessageKind, MessageSummary } from './transaction';

export interface DappMetadata {
  name: string;
  url?: string;
  icon?: string;
}

export interface ConnectedApp {
  // Normalized callback origin, e.g. "https://app.example.com" or "exampleapp:".
  origin: string;
  // Android package that launched the connect, as reported by the system; absent on iOS.
  callerPackage?: string;
  name: string;
  icon?: string;
  networkId: string;
  accountId: string;
  connectedAt: number;
  lastUsedAt: number;
}

export const DappMethod = {
  CONNECT: 'connect',
  SIGN_TRANSACTION: 'sign-transaction',
  SIGN_AND_BROADCAST: 'sign-and-broadcast',
} as const;

export type DappMethod = (typeof DappMethod)[keyof typeof DappMethod];

export const DappResponseStatus = {
  SUCCESS: 'success',
  FAILURE: 'failure',
} as const;

export type DappResponseStatus = (typeof DappResponseStatus)[keyof typeof DappResponseStatus];

interface DappRequestBase {
  requestId: string;
  method: DappMethod;
  // Absent only for sign-and-broadcast; the result is then shown in the app instead of returned.
  callbackUrl?: string;
  // Self-declared by the requester (the callback's origin, else dapp.url's); only the user's review vouches for it.
  callbackOrigin: string;
  // Android launching package reported by the system (not by the payload); absent on iOS.
  callerPackage?: string;
  // Set by relay sessions: only the account that approved the session may answer.
  accountId?: string;
  dapp: DappMetadata;
  chainId?: string;
  expiresAt?: number;
  receivedAt: number;
}

export interface DappConnectRequest extends DappRequestBase {
  method: typeof DappMethod.CONNECT;
}

export interface DappTransactionRequest extends DappRequestBase {
  method: typeof DappMethod.SIGN_TRANSACTION | typeof DappMethod.SIGN_AND_BROADCAST;
  chainId: string;
  // Raw chain messages; validated by the chain adapter before review.
  messages: unknown[];
  memo: string;
  gasWanted?: string;
  gasFee?: string;
}

export type DappRequest = DappConnectRequest | DappTransactionRequest;

export interface DappResponse {
  requestId: string;
  status: DappResponseStatus;
  data?: Record<string, unknown>;
  error?: { code: string; message: string };
}

export const DappRisk = {
  VERIFIED: 'verified',
  UNVERIFIED: 'unverified',
  MALICIOUS: 'malicious',
} as const;

export type DappRisk = (typeof DappRisk)[keyof typeof DappRisk];

// Namespaces are the segment after /r/ or /p/ (any domain); paths are exact package paths.
export interface RealmList {
  namespaces: readonly string[];
  paths: readonly string[];
}

export interface RealmPolicy {
  verified: RealmList;
  blocked: RealmList;
  // Networks where the verified names are owned; elsewhere anyone can deploy under them.
  networkIds: readonly string[];
}

// "gno.land/r/gnoswap/v1/router" -> "gnoswap"; undefined for anything that is not a realm or package path.
export const realmNamespace = (path: string): string | undefined => {
  const segments = path.trim().split('/');
  const index = segments.findIndex((segment, position) => position > 0 && (segment === 'r' || segment === 'p'));

  return index > 0 && segments[index + 1] ? segments[index + 1].toLowerCase() : undefined;
};

const listed = (path: string, list: RealmList): boolean => {
  const namespace = realmNamespace(path);

  return list.paths.includes(path.trim()) || (namespace !== undefined && list.namespaces.some(item => item.toLowerCase() === namespace));
};

// Any blocked package -> malicious; anything but calls into verified realms on a trusted network -> unverified.
// Plain sends are unverified too: only the self-declared origin vouches for them.
export const classifyTransaction = (
  messages: Pick<MessageSummary, 'kind' | 'packagePath' | 'references'>[],
  policy: RealmPolicy,
  network: Pick<Network, 'id' | 'isCustom'>,
): DappRisk => {
  const touched = messages.flatMap(message => [...(message.packagePath ? [message.packagePath] : []), ...(message.references ?? [])]);

  if (touched.some(path => listed(path, policy.blocked))) {
    return DappRisk.MALICIOUS;
  }

  const trustedNetwork = !network.isCustom && policy.networkIds.includes(network.id);
  const trusted = (message: (typeof messages)[number]): boolean =>
    message.kind === MessageKind.CALL && message.packagePath !== undefined && listed(message.packagePath, policy.verified);

  return trustedNetwork && messages.length > 0 && messages.every(trusted) ? DappRisk.VERIFIED : DappRisk.UNVERIFIED;
};
