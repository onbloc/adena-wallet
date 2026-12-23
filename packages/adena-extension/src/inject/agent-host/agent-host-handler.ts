import { WalletResponseRejectType, WalletResponseType } from '@adena-wallet/sdk';
import { GnoProvider } from '@common/provider/gno/gno-provider';
import { MemoryProvider } from '@common/provider/memory/memory-provider';
import { isSessionMasterAccount, isSessionSupportedNetwork } from '@common/utils/account-session';
import {
  resolveSessionAdminGasFee,
  SESSION_ADMIN_GAS_WANTED_FALLBACK,
} from '@common/utils/session-admin-gas';
import { takeApprovalSlot } from '@inject/message/approval-slot';
import { InjectionMessage, InjectionMessageInstance } from '@inject/message/message';
import { createPopup } from '@inject/message/methods/common';
import { InjectCore } from '@inject/message/methods/core';
import {
  createMessageOfCreateSession,
  createMessageOfRevokeSession,
} from '@services/transaction/message/auth/auth';
import { NetworkMetainfo, RoutePath } from '@types';
import { Account } from 'adena-module';

import { SidePanelApproval } from '../side-panel/side-panel-host';
import {
  AGENT_CANCELLED,
  AgentApprovalQueue,
  AgentConnectThrottle,
  AgentRequestRegistry,
  PopupAbandonedError,
  throwIfCancelled,
} from './agent-approval-queue';
import {
  AGENT_REQUEST_PROTOCOL,
  AGENT_SESSION_SPEND_DENOM,
  AgentExpectedContext,
  AgentHostRequest,
  AgentHostRequestError,
  AgentHostResponse,
  AgentPeer,
  agentSiteName,
  AgentTransactionParams,
  normalizeAgentName,
  parseAgentHostRequest,
  parseCancelParams,
  parseCreateSessionParams,
  parseRevokeSessionParams,
  parseTransactionParams,
  toErrorResponse,
} from './agent-host-protocol';
import {
  addConnectionToken,
  AgentPolicy,
  AgentPolicyKey,
  AgentProcess,
  createConnectionToken,
  hasConnectionToken,
  hasUnverifiedConnectionToken,
  readAgentPolicy,
} from './agent-host-settings';
import { requirePopupFits } from './agent-popup';

interface WalletContext {
  account: Account;
  address: string;
  network: NetworkMetainfo;
}

interface PopupRequest {
  route: RoutePath;
  type: string;
  rejectType: WalletResponseType;
  data: Record<string, unknown>;
}

// A backstop for approvals the agent never cancels, e.g. when the host died.
const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_QUEUED_APPROVALS = 8;

const approvalQueue = new AgentApprovalQueue(MAX_QUEUED_APPROVALS);
const requests = new AgentRequestRegistry();

const cancelledError = (): AgentHostRequestError =>
  new AgentHostRequestError('cancelled', 'the agent cancelled the request');

const createRequestKey = (): string =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

const agentNameOf = (request: AgentHostRequest): string =>
  normalizeAgentName(request.params?.agent_name);

const requireWallet = async (core: InjectCore): Promise<string> => {
  const accountId = await core.getCurrentAccountId();
  if (!accountId) {
    throw new AgentHostRequestError('no_wallet', 'no Adena wallet is set up');
  }
  return accountId;
};

// A connection counts only for a process holding a token Adena issued when
// the user approved that process. The agent name alone is not enough, and a
// new process (even the same program) has to be approved again.
const agentProcessOf = (peer: AgentPeer | undefined): AgentProcess | undefined =>
  peer?.pid && peer.start ? { pid: peer.pid, start: peer.start } : undefined;

// connected: the encrypted grant matches (unlocked wallet). locked: only the
// unencrypted index matches, which cannot be verified until the user unlocks.
type ConnectionState = 'connected' | 'locked' | 'not_connected';

const connectionStateOf = async (
  core: InjectCore,
  accountId: string,
  agentName: string,
  request: AgentHostRequest,
): Promise<ConnectionState> => {
  const siteName = agentSiteName(agentName);
  if (!(await core.establishService.isEstablishedBy(accountId, siteName))) {
    return 'not_connected';
  }
  const agentProcess = agentProcessOf(request.peer);
  const key = await core.getAgentPolicyKey();
  if (key) {
    return (await hasConnectionToken(accountId, siteName, request.token, agentProcess, key))
      ? 'connected'
      : 'not_connected';
  }
  return (await hasUnverifiedConnectionToken(accountId, siteName, request.token, agentProcess))
    ? 'locked'
    : 'not_connected';
};

const walletLockedError = (): AgentHostRequestError =>
  new AgentHostRequestError('wallet_locked', 'unlock Adena and retry');

// Returns the account the connection was checked for.
const requireConnected = async (
  core: InjectCore,
  agentName: string,
  request: AgentHostRequest,
): Promise<string> => {
  const accountId = await requireWallet(core);
  const state = await connectionStateOf(core, accountId, agentName, request);
  if (state === 'locked') {
    throw walletLockedError();
  }
  if (state !== 'connected') {
    throw new AgentHostRequestError(
      'not_connected',
      'this agent process is not connected to Adena; call connect_wallet first',
    );
  }
  return accountId;
};

// The policy needs the password, so it is read after the wallet context
// resolved, i.e. while the wallet is unlocked.
const requirePolicyKey = async (core: InjectCore): Promise<AgentPolicyKey> => {
  const key = await core.getAgentPolicyKey();
  if (!key) {
    throw walletLockedError();
  }
  return key;
};

const readPolicy = async (core: InjectCore): Promise<AgentPolicy> =>
  readAgentPolicy(await requirePolicyKey(core));

// Refuses before any popup opens, so a disabled setting never prompts the user.
const requireMasterRequestsAllowed = async (core: InjectCore): Promise<void> => {
  if (!(await readPolicy(core)).masterRequestsAllowed) {
    throw new AgentHostRequestError(
      'master_requests_disabled',
      'direct master account requests are turned off in Adena '
      + '(Settings > AI Agent Connection)',
    );
  }
};

// expectedAccountId, when set, is the account the connection check authorized;
// a different account selected meanwhile is refused rather than acted for.
const resolveWalletContext = async (
  core: InjectCore,
  expectedAccountId?: string,
): Promise<WalletContext> => {
  await requireWallet(core);

  const inMemoryKey = await core.getInMemoryKey();
  const account = await core.getCurrentAccount(inMemoryKey).catch(() => undefined);
  if (!account) {
    throw walletLockedError();
  }
  if (expectedAccountId !== undefined && account.id !== expectedAccountId) {
    throw new AgentHostRequestError(
      'context_mismatch',
      'the account in Adena changed after this agent was checked; retry on the connected account',
    );
  }

  const network = await core.getCurrentNetwork();
  if (!network) {
    throw new AgentHostRequestError('unsupported_network', 'Adena has no network selected');
  }

  const address = await account.getAddress(network.addressPrefix);
  return { account, address, network };
};

const requireSessionSupport = (context: WalletContext): void => {
  if (!isSessionMasterAccount(context.account)) {
    throw new AgentHostRequestError(
      'unsupported_account',
      'the current account cannot create session accounts',
    );
  }
  if (!isSessionSupportedNetwork(context.network)) {
    throw new AgentHostRequestError(
      'unsupported_network',
      'the current network does not support session accounts',
    );
  }
};

const showPopup = async (
  agentName: string,
  request: PopupRequest,
  signal: AbortSignal,
): Promise<InjectionMessage> => {
  // Never close a popup (or side panel approval) that belongs to another request.
  const release = await takeApprovalSlot();
  if (!release) {
    throw new AgentHostRequestError(
      'approval_pending',
      'another approval is open in Adena; ask the user to finish it, then retry',
    );
  }
  try {
    if (signal.aborted) {
      throw cancelledError();
    }
    return await answerFromPopup(agentName, request, signal);
  }
  finally {
    release();
  }
};

const answerFromPopup = (
  agentName: string,
  request: PopupRequest,
  signal: AbortSignal,
): Promise<InjectionMessage> => {
  const key = createRequestKey();
  const message: InjectionMessage = {
    code: 0,
    key,
    type: request.type as InjectionMessage['type'],
    status: 'request',
    message: '',
    withNotification: false,
    hostname: `${agentName}.agent`,
    protocol: AGENT_REQUEST_PROTOCOL,
    data: request.data,
  };

  requirePopupFits(message);

  return new Promise<InjectionMessage>((resolve, reject) => {
    let settled = false;
    let windowId: number | undefined;
    let panelApproval: SidePanelApproval | undefined;

    const closeWindow = (): void => {
      if (windowId !== undefined) {
        chrome.windows.remove(windowId).catch(() => undefined);
      }
      panelApproval?.close();
    };

    const finish = (complete: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      complete();
    };

    // Only a popup still on screen was ignored by the user; one that something
    // else closed before its listeners were set (a dApp request racing its
    // creation) decides nothing and must not pause the agent.
    const popupStillOpen = async (): Promise<boolean> => {
      if (panelApproval) {
        return panelApproval.isShowing();
      }
      return (
        windowId !== undefined
        && chrome.windows
          .get(windowId)
          .then(() => true)
          .catch(() => false)
      );
    };

    const popupGoneError = (): AgentHostRequestError =>
      new AgentHostRequestError('cancelled', 'the approval window closed before the user answered');

    // The agent gave up while its popup was on screen: the user ignored it.
    // A host disconnect closes popups too, but decides nothing.
    const onAbort = (): void => {
      const agentGaveUp = signal.reason === AGENT_CANCELLED;
      void (agentGaveUp ? popupStillOpen() : Promise.resolve(false)).then(open =>
        finish(() => {
          closeWindow();
          reject(open ? new PopupAbandonedError() : cancelledError());
        }),
      );
    };

    const timer = setTimeout(() => {
      void popupStillOpen().then(open =>
        finish(() => {
          closeWindow();
          reject(
            open
              ? new AgentHostRequestError('approval_timeout', 'the user did not respond in Adena in time')
              : popupGoneError(),
          );
        }),
      );
    }, APPROVAL_TIMEOUT_MS);

    signal.addEventListener('abort', onAbort);

    createPopup(
      request.route,
      message,
      InjectionMessageInstance.failure(request.rejectType, {}, key),
      (response: InjectionMessage) => finish(() => resolve(response)),
      (createdWindowId) => {
        windowId = createdWindowId;
        if (settled) {
          closeWindow();
        }
      },
      (approval) => {
        panelApproval = approval;
        if (settled) {
          closeWindow();
        }
      },
    );
  });
};

// Session admin requests must act on the account and chain the agent recorded,
// e.g. a revoke must not land on another network the user switched to.
const requireExpectedContext = (context: WalletContext, expected: AgentExpectedContext): void => {
  if (expected.masterAddress && expected.masterAddress !== context.address) {
    throw new AgentHostRequestError(
      'context_mismatch',
      `Adena's current account is ${context.address}, not ${expected.masterAddress}; `
      + 'ask the user to switch accounts in Adena, then retry',
    );
  }
  if (expected.chainId && expected.chainId !== context.network.chainId) {
    throw new AgentHostRequestError(
      'context_mismatch',
      `Adena is on chain ${context.network.chainId}, not ${expected.chainId}; `
      + 'ask the user to switch networks in Adena, then retry',
    );
  }
};

const requireSameContext = (expected: WalletContext, actual: WalletContext): void => {
  if (
    expected.account.id !== actual.account.id
    || expected.address !== actual.address
    || expected.network.chainId !== actual.network.chainId
    || expected.network.rpcUrl !== actual.network.rpcUrl
  ) {
    throw new AgentHostRequestError(
      'context_mismatch',
      'the account or network in Adena changed while the request was open; the signature was '
      + 'discarded. Retry on the intended account and network',
    );
  }
};

// Opens an Adena approval popup on behalf of the agent and resolves with the
// popup's answer. The requester is shown as "<agent>.agent". Approvals are
// queued, and signal (the request's cancellation) stops them at any stage.
const openPopup = (
  signal: AbortSignal,
  agentName: string,
  request: PopupRequest,
): Promise<InjectionMessage> =>
  approvalQueue.run(() => showPopup(agentName, request, signal), signal);

// Called when the host channel closes: nobody is left to receive the answers.
export const cancelAllAgentApprovals = (): void => requests.cancelAll();

const failureFrom = (response: InjectionMessage, rejectType: WalletResponseType): never => {
  const detail = response?.data as { error?: unknown; log?: unknown } | undefined;
  const reason = detail?.log ?? detail?.error ?? response?.message ?? 'request failed';
  throw new AgentHostRequestError(
    response?.type === rejectType ? 'rejected' : 'transaction_failed',
    typeof reason === 'string' ? reason : JSON.stringify(reason),
  );
};

// commit makes the popup wait for the block and fail unless the transaction
// executed, not just passed CheckTx.
const transactionPopupData = (
  context: WalletContext,
  tx: AgentTransactionParams,
  commit = false,
): Record<string, unknown> => ({
  messages: tx.messages,
  memo: tx.memo,
  gasWanted: tx.gasWanted,
  gasFee: tx.gasFee,
  networkInfo: { chainId: context.network.chainId, rpcUrl: context.network.rpcUrl },
  signerAccountId: context.account.id,
  ...(commit ? { commit: true } : {}),
});

const broadcastViaPopup = async (
  signal: AbortSignal,
  context: WalletContext,
  tx: AgentTransactionParams,
  agentName: string,
  commit = false,
): Promise<Record<string, unknown>> => {
  const rejectType = WalletResponseRejectType.TRANSACTION_REJECTED;
  const response = await openPopup(signal, agentName, {
    route: RoutePath.ApproveTransaction,
    type: 'DO_CONTRACT',
    rejectType,
    data: transactionPopupData(context, tx, commit),
  });

  if (response?.status !== 'success') {
    failureFrom(response, rejectType);
  }

  const data = (response.data ?? {}) as { hash?: unknown; height?: unknown };
  return {
    tx_hash: data.hash ?? null,
    height: data.height ?? null,
    master_address: context.address,
    chain_id: context.network.chainId,
    rpc_url: context.network.rpcUrl,
  };
};

const sessionAdminTx = async (
  context: WalletContext,
  message: { type: string; value: unknown },
): Promise<AgentTransactionParams> => {
  const { network } = context;
  const gasProvider = new GnoProvider(network.rpcUrl, network.networkId, network.fallbackRPCUrl);
  const gasFee = await resolveSessionAdminGasFee(gasProvider, SESSION_ADMIN_GAS_WANTED_FALLBACK);

  return {
    messages: [message as AgentTransactionParams['messages'][number]],
    memo: '',
    gasWanted: SESSION_ADMIN_GAS_WANTED_FALLBACK,
    gasFee,
  };
};

// Reveals wallet details only to a connected agent.
const handleGetStatus = async (
  core: InjectCore,
  request: AgentHostRequest,
): Promise<Record<string, unknown>> => {
  const version = chrome.runtime.getManifest().version;
  const accountId = await core.getCurrentAccountId();
  if (!accountId) {
    return { version, has_wallet: false, connected: false };
  }

  const state = await connectionStateOf(core, accountId, agentNameOf(request), request);
  if (state === 'not_connected') {
    return { version, has_wallet: true, connected: false };
  }
  // An unverified grant learns only that it has to wait for an unlock.
  if (state === 'locked') {
    return { version, has_wallet: true, connected: true, locked: true };
  }

  const policy = await readPolicy(core);
  const network = await core.getCurrentNetwork();

  return {
    version,
    has_wallet: true,
    locked: false,
    connected: true,
    master_requests_allowed: policy.masterRequestsAllowed,
    max_spend_limit: `${policy.maxSpendLimitUgnot}${AGENT_SESSION_SPEND_DENOM}`,
    vm_run_allowed: policy.vmRunAllowed,
    chain_id: network?.chainId ?? null,
    rpc_url: network?.rpcUrl ?? null,
  };
};

// Shown in the connection popup beside the agent's own name. Both come from
// the host's OS lookup; adena-mcp is the program for every MCP client, so the
// one that started it is what tells clients apart.
const requesterOf = (peer: AgentPeer | undefined): Record<string, string> => ({
  ...(peer?.client ? { client: peer.client } : {}),
  ...(peer?.exe ? { program: peer.exe } : {}),
});

// Connection popups are paused per agent (program and name), so two clients
// in one terminal or editor are paused apart, and per program after repeated
// declines.
const connectProgramOf = (peer: AgentPeer | undefined): string =>
  peer?.client ?? peer?.exe ?? 'unidentified program';

const connectAgentOf = (agentName: string, peer: AgentPeer | undefined): string =>
  `${connectProgramOf(peer)} ${agentName}`;

// Connections are handled one at a time from check to token, so two processes
// connecting under one name cannot ride on each other's approval.
const connectQueue = new AgentApprovalQueue(MAX_QUEUED_APPROVALS);
const CONNECT_COOLDOWN_MS = 60 * 1000;
export const connectThrottle = new AgentConnectThrottle(CONNECT_COOLDOWN_MS);

// Asks the user to connect this agent process, the way a dApp asks to
// connect, and issues it a token. The approval popup also unlocks the wallet
// when needed. Every process needs its own approval, even when the agent
// name is already connected.
const handleConnect = async (
  core: InjectCore,
  request: AgentHostRequest,
  signal: AbortSignal,
): Promise<Record<string, unknown>> => {
  const agentName = agentNameOf(request);
  const siteName = agentSiteName(agentName);

  // The token is bound to the process the host identified; without that
  // identity it could be replayed from another process.
  const agentProcess = agentProcessOf(request.peer);
  if (!agentProcess) {
    throw new AgentHostRequestError(
      'unidentified_agent',
      'the agent host could not identify this process, so it cannot be connected',
    );
  }

  // A paused program does not take a queue slot; a valid token is checked
  // in the queue and never paused.
  const program = connectProgramOf(request.peer);
  const agent = connectAgentOf(agentName, request.peer);
  if (!request.token) {
    connectThrottle.check(agent, program);
  }

  const grant = await connectQueue.run(async () => {
    const accountId = await requireWallet(core);
    if (request.token) {
      const state = await connectionStateOf(core, accountId, agentName, request);
      if (state === 'connected') {
        return { token: request.token, accountId };
      }
      if (state === 'locked') {
        throw walletLockedError();
      }
    }
    throwIfCancelled(signal);

    const establishedBefore = await core.establishService.isEstablishedBy(accountId, siteName);
    const rejectType = WalletResponseRejectType.CONNECTION_REJECTED;
    const response = await connectThrottle.run(agent, program, async () => {
      const answer = await openPopup(signal, agentName, {
        route: RoutePath.ApproveEstablish,
        type: 'ADD_ESTABLISH',
        rejectType,
        // reapprove keeps the popup from answering ALREADY_CONNECTED on its own.
        data: { name: agentName, requester: requesterOf(request.peer), reapprove: true },
      });
      // Only an explicit approval issues a token; ALREADY_CONNECTED is not one.
      if (answer?.status !== 'success') {
        failureFrom(answer, rejectType);
      }
      return answer;
    });

    // The popup reports the account it approved; another window may have
    // switched the selection meanwhile, and the token must not land there.
    const approvedAccountId = (response.data as { accountId?: unknown } | undefined)?.accountId;
    const currentAccountId = await requireWallet(core);
    if (typeof approvedAccountId !== 'string' || approvedAccountId !== currentAccountId) {
      throw new AgentHostRequestError(
        'context_mismatch',
        'the account in Adena changed while the connection was being approved; connect again',
      );
    }

    const issued = createConnectionToken();
    await addConnectionToken(
      approvedAccountId,
      siteName,
      issued,
      agentProcess,
      !establishedBefore || approvedAccountId !== accountId,
      await requirePolicyKey(core),
    );
    return { token: issued, accountId: approvedAccountId };
  }, signal);

  // The result describes the account the token was granted for. If another
  // window selected a different one meanwhile, report that instead of
  // returning the other account's address with this token.
  const context = await resolveWalletContext(core);
  if (context.account.id !== grant.accountId) {
    throw new AgentHostRequestError(
      'context_mismatch',
      'the account in Adena changed while the connection was being approved; switch back to '
      + 'the approved account, or connect again',
    );
  }

  return {
    address: context.address,
    chain_id: context.network.chainId,
    rpc_url: context.network.rpcUrl,
    connection_token: grant.token,
  };
};

const handleGetAccount = async (
  core: InjectCore,
  request: AgentHostRequest,
): Promise<Record<string, unknown>> => {
  const { address, network } = await resolveWalletContext(core, request.authorizedAccountId);
  return { address, chain_id: network.chainId, rpc_url: network.rpcUrl };
};

const handleCreateSession = async (
  core: InjectCore,
  request: AgentHostRequest,
  signal: AbortSignal,
): Promise<Record<string, unknown>> => {
  const context = await resolveWalletContext(core, request.authorizedAccountId);
  const policy = await readPolicy(core);
  const params = parseCreateSessionParams(request.params, Math.floor(Date.now() / 1000), {
    maxSpendUgnot: BigInt(policy.maxSpendLimitUgnot),
    vmRunAllowed: policy.vmRunAllowed,
  });
  requireSessionSupport(context);
  requireExpectedContext(context, params);

  let message: { type: string; value: unknown };
  try {
    message = createMessageOfCreateSession({
      creator: context.address,
      sessionPublicKey: params.sessionPublicKey,
      allowPaths: params.allowPaths,
      spendLimit: params.spendLimit,
      spendPeriod: params.spendPeriod,
      expiresAt: params.expiresAt,
    });
  }
  catch (error) {
    throw new AgentHostRequestError(
      'invalid_params',
      error instanceof Error ? error.message : 'invalid session parameters',
    );
  }

  const result = await broadcastViaPopup(
    signal,
    context,
    await sessionAdminTx(context, message),
    params.agentName,
    true,
  );
  return { ...result, expires_at: params.expiresAt };
};

const handleRevokeSession = async (
  core: InjectCore,
  request: AgentHostRequest,
  signal: AbortSignal,
): Promise<Record<string, unknown>> => {
  const params = parseRevokeSessionParams(request.params);
  const context = await resolveWalletContext(core, request.authorizedAccountId);
  requireSessionSupport(context);
  requireExpectedContext(context, params);

  const message = createMessageOfRevokeSession({
    creator: context.address,
    sessionPublicKey: params.sessionPublicKey,
  });
  return broadcastViaPopup(
    signal,
    context,
    await sessionAdminTx(context, message),
    params.agentName,
    true,
  );
};

const handleSendTransaction = async (
  core: InjectCore,
  request: AgentHostRequest,
  signal: AbortSignal,
): Promise<Record<string, unknown>> => {
  const context = await resolveWalletContext(core, request.authorizedAccountId);
  await requireMasterRequestsAllowed(core);
  const tx = parseTransactionParams(request.params, context.address);
  return broadcastViaPopup(signal, context, tx, agentNameOf(request));
};

const handleSignTransaction = async (
  core: InjectCore,
  request: AgentHostRequest,
  signal: AbortSignal,
): Promise<Record<string, unknown>> => {
  const context = await resolveWalletContext(core, request.authorizedAccountId);
  await requireMasterRequestsAllowed(core);
  const tx = parseTransactionParams(request.params, context.address);

  const rejectType = WalletResponseRejectType.SIGN_REJECTED;
  const response = await openPopup(signal, agentNameOf(request), {
    route: RoutePath.ApproveSignTransaction,
    type: 'SIGN_TX',
    rejectType,
    data: transactionPopupData(context, tx),
  });

  if (response?.status !== 'success') {
    failureFrom(response, rejectType);
  }

  // The popup signs with the current account and network; the result is only
  // reported for the context the request was made in.
  requireSameContext(context, await resolveWalletContext(core));

  const data = (response.data ?? {}) as { encodedTransaction?: unknown };
  return {
    signed_tx: data.encodedTransaction ?? null,
    signer_address: context.address,
    chain_id: context.network.chainId,
  };
};

// Requests that act for the user or reveal the address need an approved
// connection; status and connect itself do not.
const CONNECTION_REQUIRED: ReadonlySet<string> = new Set([
  'get_account',
  'create_session',
  'revoke_session',
  'send_transaction',
  'sign_transaction',
]);

// Returns null for messages that expect no response, such as cancel.
export const handleAgentHostMessage = async (
  inMemoryProvider: MemoryProvider,
  raw: unknown,
): Promise<AgentHostResponse | null> => {
  const id = typeof (raw as { id?: unknown })?.id === 'string' ? (raw as { id: string }).id : '';

  let request: AgentHostRequest;
  try {
    request = parseAgentHostRequest(raw);
  }
  catch (error) {
    return toErrorResponse(id, error);
  }

  if (request.method === 'cancel') {
    try {
      requests.cancel(parseCancelParams(request.params));
    }
    catch {
      // A malformed cancel has nothing to cancel and expects no response.
    }
    return null;
  }

  // Registered before the first await, so a cancel that arrives while the
  // request is still being prepared is not lost.
  const signal = requests.begin(id);

  try {
    const core = new InjectCore(inMemoryProvider);

    if (CONNECTION_REQUIRED.has(request.method)) {
      request.authorizedAccountId = await requireConnected(core, agentNameOf(request), request);
    }

    switch (request.method) {
      case 'ping':
        return { id, result: { version: chrome.runtime.getManifest().version } };
      case 'get_status':
        return { id, result: await handleGetStatus(core, request) };
      case 'connect':
        return { id, result: await handleConnect(core, request, signal) };
      case 'get_account':
        return { id, result: await handleGetAccount(core, request) };
      case 'create_session':
        return { id, result: await handleCreateSession(core, request, signal) };
      case 'revoke_session':
        return { id, result: await handleRevokeSession(core, request, signal) };
      case 'send_transaction':
        return { id, result: await handleSendTransaction(core, request, signal) };
      case 'sign_transaction':
        return { id, result: await handleSignTransaction(core, request, signal) };
      default:
        throw new AgentHostRequestError('invalid_request', 'unknown method');
    }
  }
  catch (error) {
    return toErrorResponse(id, error);
  }
  finally {
    requests.end(id, signal);
  }
};
