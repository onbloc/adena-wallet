import {
  AdenaAi,
  AiServiceError,
  ANSWER_CARD_KINDS,
  createAdenaAi,
  FetchLike,
  identityKey,
  SignLogin,
  TransactionRequest,
  WalletActionHandlers,
  WalletIdentity,
} from '@adena-wallet/ai-sdk';
import {
  AI_CHAIN_IDS,
  AI_SERVICE_URL,
  aiUnsupportedReason,
  needsDeviceLogin,
} from '@common/ai/ai-config';
import { aiErrorText } from '@common/ai/ai-error-text';
import { aiLastChatStore } from '@common/ai/ai-last-chat';
import { assertLoginContent, DeviceLoginRequiredError, findSigningAccount } from '@common/ai/ai-login';
import {
  addAiConsent,
  AiSettings,
  DEFAULT_AI_SETTINGS,
  getAiSettings,
  isAiAllowed,
  isAiEnabled,
  setAiLabsEnabled,
  setAiMode,
  watchAiSettings,
} from '@common/ai/ai-settings';
import { aiTokenStore, clearAiTokens, isWalletUnlocked, watchWalletLock } from '@common/ai/ai-token-store';
import { AiTransactionError } from '@common/ai/ai-transaction-messages';
import { ChatSession } from '@common/ai/chat-session';
import { unlessAborted, withDataConsent } from '@common/ai/consent-fetch';
import { hasDataConsent, watchDataConsentRemoved } from '@common/ai/firefox-data-consent';
import { requestAiTransaction, withTimeout } from '@common/ai/request-ai-transaction';
import { loadSavedAddresses, SavedAddressList, withRecipient } from '@common/ai/saved-addresses';
import { signAiTransaction } from '@common/ai/sign-ai-transaction';
import { useAiResultReports } from '@hooks/ai/use-ai-result-reports';
import { useAiThreadResults } from '@hooks/ai/use-ai-thread-results';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import type { TransactionService } from '@services/index';
import { CommonState } from '@states';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AdenaLedgerConnector, isLedgerAccount } from 'adena-module';
import { useSetAtom } from 'jotai';
import React, { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AiAccount, AiContext, AiContextProps, AiLoginState, AiSendTransactionOptions } from './ai-context';

const AI_QUERY_KEY = 'ai';
// The SDK signs in again when less than this is left.
const TOKEN_MARGIN_MS = 60_000;
const PERMISSION_TIMEOUT_MS = 10_000;

const extensionOrigin = (): string => chrome.runtime.getURL('').replace(/\/$/, '');

interface AiApproval extends AiSendTransactionOptions {
  accountId: string;
  transactionService: TransactionService;
}

interface AiProviderProps {
  children: ReactNode;
  serviceUrl?: string;
  fetch?: FetchLike;
}

export const AiProvider: React.FC<AiProviderProps> = ({
  children,
  serviceUrl = AI_SERVICE_URL,
  fetch,
}) => {
  // Without a service nothing below mounts, so such a build does no AI work at all.
  return serviceUrl
    ? <ActiveAiProvider serviceUrl={serviceUrl} fetch={fetch}>{children}</ActiveAiProvider>
    : <>{children}</>;
};

const ActiveAiProvider: React.FC<AiProviderProps & { serviceUrl: string }> = ({
  children,
  serviceUrl,
  fetch,
}) => {
  const queryClient = useQueryClient();
  const showToast = useSetAtom(CommonState.toastMessage);
  const { accountService, addressBookService, chainService, transactionService } = useAdenaContext();
  const { wallet } = useWalletContext();
  const { currentAccount, currentAddress, currentFundingAddress } = useCurrentAccount();
  const { currentNetwork } = useNetwork();

  const [settings, setSettings] = useState<AiSettings | null>(null);
  // While locked there is no AI account, so nothing calls the service. Null until known.
  const [locked, setLocked] = useState<boolean | null>(null);
  // Whether the browser lets data leave (Firefox asks for it). Null until known.
  const [dataAllowed, setDataAllowed] = useState<boolean | null>(null);
  const [deviceWaiting, setDeviceWaiting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const { labsEnabled, aiMode, consents } = settings ?? DEFAULT_AI_SETTINGS;
  const agreed = !!currentFundingAddress && consents.includes(currentFundingAddress);
  const consented = agreed && dataAllowed === true;
  const hasConsents = consents.length > 0;

  useEffect(() => {
    let mounted = true;
    const load = (): void => {
      getAiSettings()
        .catch(() => DEFAULT_AI_SETTINGS)
        .then(value => mounted && setSettings(value));
    };
    load();
    const unwatch = watchAiSettings(load);
    return (): void => {
      mounted = false;
      unwatch();
    };
  }, []);

  const aiRef = useRef<AdenaAi | null>(null);

  // Consent withdrawn in Firefox's add-on settings turns the beta off.
  const checkDataConsent = useCallback(async (): Promise<void> => {
    const granted = await hasDataConsent().catch(() => undefined);
    setDataAllowed(granted === true || granted === null);
    if (granted !== false) return;
    await setAiLabsEnabled(false);
    await clearAiTokens();
    queryClient.removeQueries({ queryKey: [AI_QUERY_KEY] });
  }, [queryClient]);

  useEffect(() => {
    // Before the first consent Firefox has not been asked either.
    if (!hasConsents) return;
    const check = (): void => {
      checkDataConsent().catch(console.warn);
    };
    check();
    const unwatch = watchDataConsentRemoved(() => {
      // Before the permissions are read again, so that no sign-in under way goes on.
      aiRef.current?.signOut().catch(console.warn);
      check();
    });
    return (): void => {
      unwatch();
      setDataAllowed(null);
    };
  }, [hasConsents, checkDataConsent]);

  useEffect(() => {
    let changed = false;
    const unwatch = watchWalletLock((value) => {
      changed = true;
      setLocked(value);
    });
    isWalletUnlocked()
      .catch(() => false)
      .then(unlocked => changed || setLocked(!unlocked));
    return (): void => {
      changed = true;
      unwatch();
    };
  }, []);

  // Read when a login is signed, which can be long after the client was made.
  const signer = {
    wallet, currentAccount, accountService, addressBookService, chainService, transactionService, rpcUrl: currentNetwork.rpcUrl,
  };
  const signerRef = useRef(signer);
  useEffect(() => {
    signerRef.current = signer;
  });
  const deviceLoginRef = useRef(false);

  const signLoginContent = useCallback<SignLogin>(async (content, identity) => {
    assertLoginContent(content, identity, extensionOrigin());
    const signer = signerRef.current;
    const account = await findSigningAccount(
      signer.wallet?.accounts ?? [],
      signer.currentAccount,
      identity.signer,
    );
    if (!isLedgerAccount(account)) {
      return signer.transactionService.signArbitraryDoc(account.id, content);
    }
    if (!deviceLoginRef.current) {
      // An expired or refused token is gone by now, so the sign-in button shows again.
      queryClient.invalidateQueries({ queryKey: [AI_QUERY_KEY, identityKey(identity), 'login'] });
      throw new DeviceLoginRequiredError();
    }
    const transport = await AdenaLedgerConnector.openConnected();
    if (!transport) throw new DeviceLoginRequiredError();
    try {
      return await signer.transactionService.signArbitraryDocWithLedger(
        AdenaLedgerConnector.fromTransport(transport),
        account,
        content,
      );
    }
    finally {
      await transport.close().catch(() => undefined);
    }
  }, [queryClient]);

  const signLogin = useCallback<SignLogin>(async (content, identity, signal) => {
    const proof = await signLoginContent(content, identity, signal);
    // The proof leaves as soon as this returns, and signing can take long.
    const read = withTimeout(isAiAllowed(identity.owner), PERMISSION_TIMEOUT_MS);
    if (!(await unlessAborted(read, signal).catch(() => false))) {
      throw new AiServiceError('signed_out', 'The AI is not allowed to sign in');
    }
    return proof;
  }, [signLoginContent]);

  const consentFetch = useMemo(
    () => withDataConsent(fetch ?? ((input, init): Promise<Response> => globalThis.fetch(input, init))),
    [fetch],
  );

  // What the user approved, for the handler that runs once the request passed its checks.
  const approvalsRef = useRef(new Map<string, AiApproval>());
  const requestTransaction = useCallback<NonNullable<WalletActionHandlers['requestTransaction']>>(
    async (request, { identity, threadId }) => {
      const approval = approvalsRef.current.get(request.proposalId);
      if (!approval) throw new AiTransactionError('cancelled');
      const { fee, signal, accountId } = approval;
      const isStillSelected = async (): Promise<boolean> => {
        const { accountService, chainService } = signerRef.current;
        const [selectedId, network] = await Promise.all([
          accountService.getCurrentAccountId(),
          chainService.getCurrentNetwork(),
        ]);
        return selectedId === accountId
          && network.chainId === request.chainId
          && network.rpcUrl === fee.rpcUrl
          && isWalletUnlocked();
      };
      return requestAiTransaction(request, {
        signer: identity.signer,
        rpcUrl: fee.rpcUrl,
        threadId,
        signal,
        isStillSelected,
        sign: () => {
          const { wallet, currentAccount } = signerRef.current;
          const signing = { wallet, currentAccount, transactionService: approval.transactionService };
          return signAiTransaction(signing, request, identity.signer, fee, signal);
        },
      });
    },
    [],
  );

  const ai = useMemo<AdenaAi | null>(
    () => labsEnabled
      ? createAdenaAi({
          baseUrl: serviceUrl,
          origin: extensionOrigin(),
          tokenStore: aiTokenStore,
          signLogin,
          handlers: { requestTransaction },
          cards: ANSWER_CARD_KINDS,
          fetch: consentFetch,
        })
      : null,
    [labsEnabled, serviceUrl, signLogin, requestTransaction, consentFetch],
  );

  useEffect(() => {
    aiRef.current = ai;
    if (!ai) return;
    const unwatch = watchWalletLock((isLocked) => {
      if (!isLocked) return;
      ai.signOut()
        .then(clearAiTokens)
        .catch(console.warn);
      queryClient.removeQueries({ queryKey: [AI_QUERY_KEY] });
    });
    return (): void => {
      unwatch();
      ai.signOut().catch(() => undefined);
    };
  }, [ai, queryClient]);

  const unsupportedReason = aiUnsupportedReason(currentAccount);
  const chainId = currentNetwork.chainId;
  const isSupportedNetwork = AI_CHAIN_IDS.includes(chainId);
  const inAiMode = aiMode && !unsupportedReason;
  // Whether this account agreed is not known until its address and the browser's permission are.
  // A page opened in a tab reaches an AI screen before its account is read.
  const resolving = inAiMode && (currentAccount === null
    ? locked === false
    : !currentFundingAddress || (agreed && dataAllowed === null));
  const usable = isSupportedNetwork && !unsupportedReason && consented;

  const account = useMemo<AiAccount | null>(() => {
    if (!ai || locked !== false || !usable || !currentAccount || !currentAddress || !currentFundingAddress) return null;
    const identity: WalletIdentity = {
      chainId,
      owner: currentFundingAddress,
      signer: currentAddress,
    };
    const key = identityKey(identity);
    // Read at each use: another window can change a name or its address.
    const loadSaved = async (): Promise<SavedAddressList> => {
      const { wallet, accountService, addressBookService } = signerRef.current;
      return loadSavedAddresses({
        accountService, addressBookService, accounts: wallet?.accounts ?? [], own: [identity.owner, identity.signer],
      });
    };
    const session = new ChatSession({
      ai,
      identity,
      lastChats: aiLastChatStore,
      onChanged: () => {
        queryClient.invalidateQueries({ queryKey: [AI_QUERY_KEY, key] });
      },
      // AI mode is in English, and the answers follow the language of the question.
      locale: 'en',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || undefined,
      // A name is matched only against every saved one, or another of that name could be missed.
      addRecipient: async (text: string): Promise<string> => {
        const { entries, complete } = await loadSaved();
        return complete ? withRecipient(text, entries) : text;
      },
    });
    return { key, identity, ai, session, loadSavedAddresses: loadSaved };
  }, [ai, usable, currentAccount?.id, chainId, currentAddress, currentFundingAddress, locked, queryClient]);

  useEffect(() => () => account?.session.dispose(), [account]);
  useEffect(() => setLoginError(null), [account]);

  const usesDevice = needsDeviceLogin(currentAccount);
  const { data: hasToken } = useQuery({
    queryKey: [AI_QUERY_KEY, account?.key, 'login'],
    queryFn: async () => {
      const token = await aiTokenStore.get(account?.key ?? '');
      return token !== null && token.expiresAt - TOKEN_MARGIN_MS > Date.now();
    },
    enabled: usesDevice && account !== null,
    staleTime: 0,
    retry: false,
  });

  const connectDevice = useCallback(async (): Promise<void> => {
    if (!account || deviceLoginRef.current) return;
    deviceLoginRef.current = true;
    setDeviceWaiting(true);
    setLoginError(null);
    try {
      await account.ai.signIn(account.identity);
    }
    catch (error) {
      setLoginError(
        error instanceof DeviceLoginRequiredError
          ? 'Connect your Ledger, open its Gno or Cosmos app and try again.'
          : error instanceof Error && error.name === 'AiServiceError'
            ? aiErrorText(error)
            : 'The sign-in was not confirmed on your Ledger.',
      );
    }
    finally {
      deviceLoginRef.current = false;
      setDeviceWaiting(false);
      await queryClient.invalidateQueries({ queryKey: [AI_QUERY_KEY, account.key] });
    }
  }, [account, queryClient]);

  const sendTransaction = useCallback(async (
    request: TransactionRequest,
    options: AiSendTransactionOptions,
  ): Promise<void> => {
    const approvals = approvalsRef.current;
    if (!account || approvals.has(request.proposalId)) return;
    const { currentAccount, transactionService, rpcUrl } = signerRef.current;
    if (!currentAccount || rpcUrl !== options.fee.rpcUrl) throw new AiTransactionError('refused');
    // The service keeps its node, so a later network change cannot move the send to another one.
    approvals.set(request.proposalId, { ...options, accountId: currentAccount.id, transactionService });
    // Before it is sent: the record can change before the send returns.
    account.session.expectResult(request.proposalId);
    try {
      const { status } = await account.ai.execute(
        account.identity,
        { name: 'requestTransaction', version: 1, params: request },
        { threadId: options.threadId },
      );
      if (status === 'already_started') account.session.dropResult(request.proposalId);
    }
    catch (error) {
      account.session.dropResult(request.proposalId);
      // Turning the AI off leaves the chat, so the card cannot say this. A removed account only takes its consent.
      const isOff = await isAiEnabled().then(isOn => !isOn, () => false);
      if (isOff) showToast('Nothing was sent. AI mode was turned off.');
      throw error;
    }
    finally {
      approvals.delete(request.proposalId);
    }
  }, [account, showToast]);

  const setLabsEnabled = useCallback(async (enabled: boolean): Promise<void> => {
    await setAiLabsEnabled(enabled);
    setSettings(await getAiSettings());
    if (!enabled) {
      await clearAiTokens();
      queryClient.removeQueries({ queryKey: [AI_QUERY_KEY] });
    }
  }, [queryClient]);

  const setMode = useCallback(async (enabled: boolean): Promise<void> => {
    await setAiMode(enabled);
    setSettings(await getAiSettings());
  }, []);

  const giveConsent = useCallback(async (): Promise<void> => {
    if (!currentFundingAddress) return;
    await addAiConsent(currentFundingAddress);
    await checkDataConsent();
    setSettings(await getAiSettings());
  }, [currentFundingAddress, checkDataConsent]);

  const login: AiLoginState = !usesDevice || hasToken
    ? 'ready'
    : deviceWaiting
      ? 'device_waiting'
      : hasToken === undefined
        ? 'checking'
        : 'device_required';
  useAiResultReports(account, inAiMode && login === 'ready');
  useAiThreadResults(account, inAiMode && login === 'ready');

  const value = useMemo<AiContextProps>(() => ({
    available: true,
    loaded: settings !== null && locked !== null && !resolving,
    labsEnabled,
    active: inAiMode && (consented || resolving),
    consentRequired: inAiMode && !consented && !resolving,
    unsupportedReason,
    isSupportedNetwork,
    account,
    login,
    loginError,
    setLabsEnabled,
    setMode,
    giveConsent,
    connectDevice,
    sendTransaction,
  }), [settings, locked, labsEnabled, inAiMode, resolving, consented, unsupportedReason, isSupportedNetwork, account, login, loginError, setLabsEnabled, setMode, giveConsent, connectDevice, sendTransaction]);

  return <AiContext value={value}>{children}</AiContext>;
};
