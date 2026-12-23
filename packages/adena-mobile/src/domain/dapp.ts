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
  // Signs a text message (gno sign-data) as proof of control; nothing broadcastable is produced.
  SIGN_ARBITRARY: 'sign-arbitrary',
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
  // The verified deep link session's or relay session's origin; else self-declared by the callback.
  callbackOrigin: string;
  // Android launching package reported by the system (not by the payload); absent on iOS.
  callerPackage?: string;
  // Set by relay and verified deep link sessions: only the account that approved the session may answer.
  accountId?: string;
  // Set only after the request's MAC was verified against this session.
  deepLinkSessionId?: string;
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

export interface DappSignArbitraryRequest extends DappRequestBase {
  method: typeof DappMethod.SIGN_ARBITRARY;
  // Address the dApp expects to sign with; must be the selected account.
  signer: string;
  data: string;
  // The use as the service names it, e.g. "auth/SignIn".
  purpose: string;
}

export type DappRequest = DappConnectRequest | DappTransactionRequest | DappSignArbitraryRequest;

export const isDappTransactionRequest = (request: DappRequest): request is DappTransactionRequest =>
  request.method === DappMethod.SIGN_TRANSACTION || request.method === DappMethod.SIGN_AND_BROADCAST;

// What queueing a request did; 'conflict' is an id already waiting with other content.
export type EnqueueResult = 'queued' | 'full' | 'conflict';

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

const TOKEN_FUNCTIONS: readonly string[] = ['Transfer', 'TransferFrom', 'Approve', 'SetApprovalForAll', 'SafeTransferFrom'];

// Moves tokens or lets someone else move them.
export const isTokenFunction = (name: string | undefined): boolean => name !== undefined && TOKEN_FUNCTIONS.includes(name);

// Any blocked package -> malicious; anything but calls into verified realms on a trusted network -> unverified.
// Plain sends are unverified too: only the self-declared origin vouches for them.
export const classifyTransaction = (
  messages: Pick<MessageSummary, 'kind' | 'packagePath' | 'references' | 'functionName'>[],
  policy: RealmPolicy,
  network: Pick<Network, 'id' | 'isCustom'>,
): DappRisk => {
  const touched = messages.flatMap(message => [...(message.packagePath ? [message.packagePath] : []), ...(message.references ?? [])]);

  if (touched.some(path => listed(path, policy.blocked))) {
    return DappRisk.MALICIOUS;
  }

  const trustedNetwork = !network.isCustom && policy.networkIds.includes(network.id);
  const trusted = (message: (typeof messages)[number]): boolean =>
    message.kind === MessageKind.CALL && message.packagePath !== undefined && listed(message.packagePath, policy.verified)
    // Token moves and allowances are reviewed whoever owns the realm.
    && !isTokenFunction(message.functionName);

  return trustedNetwork && messages.length > 0 && messages.every(trusted) ? DappRisk.VERIFIED : DappRisk.UNVERIFIED;
};

// Registrable domains, matched with their subdomains, e.g. "gnoswap.io" covers "app.gnoswap.io".
export interface OriginPolicy {
  verified: readonly string[];
  blocked: readonly string[];
}

const HTTPS_HOST = /^https:\/\/([^/:?#]+)(?::\d+)?$/i;

const matchesDomain = (host: string, domains: readonly string[]): boolean =>
  domains.some((domain) => {
    const normalized = domain.trim().toLowerCase();

    return normalized.length > 0 && (host === normalized || host.endsWith(`.${normalized}`));
  });

// True when the answer only reaches the declared origin: an https callback on that same origin.
// Relay sessions answer over the relay and sign-and-broadcast may skip the callback, so nothing binds their answer.
export const isOriginBound = (request: Pick<DappRequest, 'callbackOrigin' | 'callbackUrl'>): boolean => {
  const callbackHost = request.callbackUrl ? /^https:\/\/([^/?#]+)/i.exec(request.callbackUrl)?.[1] : undefined;

  return callbackHost !== undefined && `https://${callbackHost.toLowerCase()}` === request.callbackOrigin.toLowerCase();
};

// Methods whose only output is the answer itself, so a callback bound to the site can vouch for it.
// A transaction signature takes effect (or can be broadcast) wherever the answer goes, so it never verifies the site.
const ANSWER_ONLY: Record<DappMethod, boolean> = {
  [DappMethod.CONNECT]: true,
  [DappMethod.SIGN_ARBITRARY]: true,
  [DappMethod.SIGN_TRANSACTION]: false,
  [DappMethod.SIGN_AND_BROADCAST]: false,
};

// Blocked sites are malicious even when only claimed; verified needs an answer-only method and an https origin the transport binds to the answer.
export const classifyOrigin = (request: Pick<DappRequest, 'method' | 'callbackOrigin' | 'callbackUrl'>, policy: OriginPolicy): DappRisk => {
  const host = HTTPS_HOST.exec(request.callbackOrigin)?.[1]?.toLowerCase();

  if (host && matchesDomain(host, policy.blocked)) {
    return DappRisk.MALICIOUS;
  }

  const vouchable = ANSWER_ONLY[request.method] === true && isOriginBound(request);

  return host && vouchable && matchesDomain(host, policy.verified) ? DappRisk.VERIFIED : DappRisk.UNVERIFIED;
};
