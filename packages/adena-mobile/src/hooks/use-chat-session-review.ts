import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';

import type { ChatSessionEntry, ChatSessionProps } from '../components/pages/chat/chat-session';
import { getAiChainId } from '../config/ai';
import { toErrorMessage } from '../core/error-message';
import { AppErrorCode, isAppError } from '../core/errors';
import { useContainer } from '../di/container-provider';
import { isWatchAccount } from '../domain/account';
import { AiRealmCallExecution, AiSessionProposal, AiSessionReviewResult } from '../domain/ai';
import { useToastStore } from '../stores/toast.store';
import { WalletSnapshot } from './use-wallet-snapshot';

interface Entry extends ChatSessionEntry {
  messageId: string;
  conversationId: string;
}

interface TransactionResult {
  hash: string;
  confirmed: boolean;
}

interface Prepared {
  fee: string;
  storageDeposit?: string;
  remaining?: string;
  execute: (assertCurrent: () => void) => Promise<TransactionResult>;
}

type Operation = { controller: AbortController } & (
  | { kind: 'review'; entry: Entry; phase: 'preparing' | 'ready' | 'confirming'; prepared?: Prepared; error?: string }
  | { kind: 'check'; entry: Entry }
  | { kind: 'revoke' }
);

const SCOPE_CHANGED = 'The active wallet or network changed. Review the transaction again in the correct wallet.';

interface ChatSessionReviewController {
  mode?: AiRealmCallExecution;
  add: (proposal: AiSessionProposal, conversationId: string, messageId: string, execution?: AiRealmCallExecution) => void;
  cancel: (messageId?: string, discard?: boolean) => void;
  refresh: (showError?: boolean) => Promise<void>;
  props?: ChatSessionProps;
}

export const useChatSessionReview = (
  { account, network, address }: WalletSnapshot,
  isCurrentScope: () => boolean,
  approveSignIn: (signal: AbortSignal) => Promise<boolean>,
): ChatSessionReviewController => {
  const { aiSessionService: service, aiAssistantService: assistant } = useContainer();
  const toast = useToastStore(state => state.show);
  const [mode, setMode] = useState<AiRealmCallExecution>();
  const [entries, setEntries] = useState<ReadonlyMap<string, Entry>>(() => new Map());
  const entriesRef = useRef(entries);
  const [operation, setOperation] = useState<Operation>();
  const operationRef = useRef(operation);
  const mountedRef = useRef(true);
  const [now, setNow] = useState(() => Date.now());
  const chainId = getAiChainId(network);
  const canSign = account !== null && !isWatchAccount(account);
  const allowSession = canSign && chainId === 'onyx-1';
  const activeSession = allowSession && account ? service.activeSession(account, network) : undefined;
  const session = activeSession && {
    address: activeSession.address, state: activeSession.state, expiresAt: activeSession.expiresAt * 1000, spendLimit: activeSession.spendLimit,
  };

  const replaceEntries = useCallback((next: ReadonlyMap<string, Entry>): void => {
    entriesRef.current = next;

    if (mountedRef.current) {
      setEntries(next);
    }
  }, []);

  const replaceOperation = useCallback((next: Operation | undefined): void => {
    operationRef.current = next;

    if (mountedRef.current) {
      setOperation(next);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    return (): void => {
      mountedRef.current = false;
      operationRef.current?.controller.abort();
    };
  }, []);

  const refresh = useCallback(async (showError = false): Promise<void> => {
    if (!allowSession || !account || !isCurrentScope()) {
      return;
    }

    try {
      await service.refresh(account, network);
    }
    catch (error) {
      if (showError && isCurrentScope()) {
        toast(toErrorMessage(error), 'error');
      }
    }
    finally {
      if (isCurrentScope()) {
        setNow(Date.now());
      }
    }
  }, [account, allowSession, isCurrentScope, network, service, toast]);

  const sessionExpiry = session?.expiresAt;

  useEffect(() => {
    const time = Date.now();
    let next = sessionExpiry && sessionExpiry > time ? sessionExpiry : Infinity;

    for (const { proposal, state } of entries.values()) {
      if (state === 'pending' && proposal.expiresAt > time) {
        next = Math.min(next, proposal.expiresAt);
      }
    }

    if (Number.isFinite(next)) {
      const timer = setTimeout(() => setNow(Date.now()), next - time);

      return (): void => clearTimeout(timer);
    }

    return undefined;
  }, [now, entries, sessionExpiry]);

  const add = (proposal: AiSessionProposal, conversationId: string, messageId: string, execution?: AiRealmCallExecution): void => {
    if (!canSign || !isCurrentScope() || proposal.chainId !== chainId || proposal.masterAddress !== address
      || proposal.expiresAt <= Date.now() || entriesRef.current.has(proposal.id)
      || (proposal.kind !== 'realm_call' && !allowSession)
      || (proposal.kind === 'realm_call' && execution !== 'wallet') || (proposal.kind === 'session_call' && execution !== 'session')) {
      return;
    }

    replaceEntries(new Map(entriesRef.current).set(proposal.id, { proposal, conversationId, messageId, state: 'pending' }));
  };

  const cancel = useCallback((messageId?: string, discard = false): void => {
    const current = operationRef.current;

    if (current && (!messageId || (current.kind !== 'revoke' && current.entry.messageId === messageId))) {
      current.controller.abort();

      if (current.kind === 'review' && current.phase !== 'confirming') {
        replaceOperation(undefined);
      }
    }

    if (discard) {
      replaceEntries(new Map());
      return;
    }

    let next: Map<string, Entry> | undefined;

    for (const [id, entry] of entriesRef.current) {
      if (entry.state === 'pending' && (!messageId || entry.messageId === messageId)) {
        (next ??= new Map(entriesRef.current)).set(id, { ...entry, state: 'canceled' });
      }
    }

    if (next) {
      replaceEntries(next);
    }
  }, [replaceEntries, replaceOperation]);

  const settle = (entry: Entry, state: ChatSessionEntry['state'], result?: AiSessionReviewResult, details?: { hash?: string; message?: string }): void => {
    if (entriesRef.current.get(entry.proposal.id)?.proposal === entry.proposal) {
      replaceEntries(new Map(entriesRef.current).set(entry.proposal.id, { ...entry, ...details, state }));
    }

    if (account && result && entry.proposal.kind !== 'realm_call') {
      const { signal } = new AbortController();

      void assistant.reportSessionReview({
        conversationId: entry.conversationId,
        proposalId: entry.proposal.id,
        account,
        network,
        approveSignIn: () => approveSignIn(signal),
        signal,
        result,
      }).catch(() => {
        if (isCurrentScope()) {
          toast('Couldn’t sync the Chat review result', 'error');
        }
      });
    }
  };

  const recordResult = (entry: Entry, { hash, confirmed }: TransactionResult): void => {
    settle(entry, confirmed ? 'confirmed' : 'submitted', confirmed ? { status: 'confirmed', tx_hash: hash } : undefined, { hash });
  };

  const checkScope = (controller: AbortController): void => {
    if (controller.signal.aborted || !isCurrentScope()) {
      throw new Error(SCOPE_CHANGED);
    }
  };

  const closeReview = (current: Operation): void => {
    if (operationRef.current === current && current.kind === 'review' && current.phase !== 'confirming') {
      current.controller.abort();
      replaceOperation(undefined);
    }
  };

  const release = (current: Operation): void => {
    if (operationRef.current?.controller === current.controller) {
      replaceOperation(undefined);
    }
  };

  const open = async (id: string): Promise<void> => {
    const entry = entriesRef.current.get(id);

    if (!account || !entry || entry.state !== 'pending' || entry.proposal.expiresAt <= Date.now() || operationRef.current || !isCurrentScope()) {
      return;
    }

    const controller = new AbortController();
    const current = { kind: 'review', phase: 'preparing', entry, controller } as const;
    let checkingKnownResult = true;

    replaceOperation(current);

    try {
      const existing = await service.checkResult(entry.proposal, account, network);

      checkingKnownResult = false;
      checkScope(controller);

      if (existing) {
        recordResult(entry, existing);
        release(current);
        return;
      }

      const prepared = await service.prepare(entry.proposal, account, network);

      checkScope(controller);
      replaceOperation({ ...current, phase: 'ready', prepared });
    }
    catch (error) {
      if (controller.signal.aborted || !isCurrentScope()) {
        release(current);
      }
      else if (checkingKnownResult && isAppError(error, AppErrorCode.TRANSACTION_FAILED)) {
        settle(entry, 'failed', { status: 'failed' }, { message: toErrorMessage(error) });
        release(current);
      }
      else {
        replaceOperation({ ...current, phase: 'ready', error: toErrorMessage(error) });
      }
    }
  };

  const confirm = async (current: Operation): Promise<void> => {
    if (operationRef.current !== current || current.kind !== 'review' || current.phase !== 'ready' || !current.prepared
      || current.entry.proposal.expiresAt <= Date.now() || !isCurrentScope()) {
      return;
    }

    const { controller, entry } = current;

    replaceOperation({ ...current, phase: 'confirming' });

    try {
      const assertCurrent = (): void => {
        checkScope(controller);

        if (entry.proposal.expiresAt <= Date.now()) {
          throw new Error('This Chat proposal has expired. Ask Chat to prepare it again.');
        }
      };

      assertCurrent();
      recordResult(entry, await current.prepared.execute(assertCurrent));
      release(current);
    }
    catch (error) {
      if (isAppError(error, AppErrorCode.TRANSACTION_FAILED)) {
        settle(entry, 'failed', { status: 'failed' }, { message: toErrorMessage(error) });
        release(current);
      }
      else if (!controller.signal.aborted && isCurrentScope()) {
        replaceOperation({ ...current, phase: 'ready', prepared: undefined, error: toErrorMessage(error) });
      }
      else {
        release(current);
      }
    }
  };

  const reject = (id: string): void => {
    const entry = entriesRef.current.get(id);

    if (entry?.state === 'pending' && entry.proposal.expiresAt > Date.now() && !operationRef.current && isCurrentScope()) {
      settle(entry, 'rejected', { status: 'rejected' });
    }
  };

  const checkResult = async (id: string): Promise<void> => {
    const entry = entriesRef.current.get(id);

    if (!account || entry?.state !== 'submitted' || operationRef.current || !isCurrentScope()) {
      return;
    }

    const current = { kind: 'check', entry, controller: new AbortController() } as const;

    replaceOperation(current);

    try {
      const result = await service.checkResult(entry.proposal, account, network);

      if (result) {
        recordResult(entry, result);
      }
    }
    catch (error) {
      if (isAppError(error, AppErrorCode.TRANSACTION_FAILED)) {
        settle(entry, 'failed', { status: 'failed' }, { message: toErrorMessage(error) });
      }
      else if (isCurrentScope()) {
        toast(toErrorMessage(error), 'error');
      }
    }
    finally {
      release(current);
    }
  };

  const revoke = (): void => {
    if (!account || !allowSession || session?.state !== 'active' || operationRef.current || !isCurrentScope()) {
      return;
    }

    const current = { kind: 'revoke', controller: new AbortController() } as const;

    replaceOperation(current);

    const submit = async (): Promise<void> => {
      if (operationRef.current !== current) {
        return;
      }

      try {
        checkScope(current.controller);

        if (service.activeSession(account, network)?.address !== session.address) {
          throw new Error('The session account changed. Review the current session again.');
        }

        const { confirmed } = await service.revoke(account, network, () => checkScope(current.controller));

        if (isCurrentScope()) {
          toast(confirmed ? 'Session revoked' : 'Session revocation submitted; confirmation is pending', confirmed ? 'success' : 'info');
        }
      }
      catch (error) {
        if (!current.controller.signal.aborted && isCurrentScope()) {
          toast(toErrorMessage(error), 'error');
        }
      }
      finally {
        release(current);
      }
    };

    Alert.alert('Revoke session?', `Revoke ${session.address} on ${network.networkName}? Your wallet signs the revocation and pays the network fee.`, [
      { text: 'Cancel', style: 'cancel', onPress: (): void => release(current) },
      { text: 'Revoke', style: 'destructive', onPress: (): void => { void submit(); } },
    ], { cancelable: true, onDismiss: () => release(current) });
  };

  const byMessage = useMemo(() => {
    const grouped = new Map<string, ChatSessionEntry[]>();

    for (const entry of entries.values()) {
      const group = grouped.get(entry.messageId);

      if (group) {
        group.push(entry);
      }
      else {
        grouped.set(entry.messageId, [entry]);
      }
    }

    return grouped;
  }, [entries]);

  const props: ChatSessionProps | undefined = canSign
    ? {
        entries: byMessage,
        allowSession,
        mode,
        onSelectMode: selected => setMode(previous => previous === selected ? undefined : selected),
        session,
        now,
        busy: operation !== undefined,
        onRevoke: revoke,
        onRefresh: (): void => { void refresh(true); },
        onReview: (id): void => { void open(id); },
        onReject: reject,
        onCheckResult: (id): void => { void checkResult(id); },
        review: operation?.kind === 'review' && !operation.controller.signal.aborted
          ? {
              proposal: operation.entry.proposal,
              network: `${network.networkName} (${network.chainId})`,
              phase: operation.phase,
              fee: operation.prepared?.fee,
              storageDeposit: operation.prepared?.storageDeposit,
              remaining: operation.prepared?.remaining,
              error: operation.error,
              onClose: () => closeReview(operation),
              onConfirm: (): void => { void confirm(operation); },
            }
          : undefined,
      }
    : undefined;

  return { mode, add, cancel, refresh, props };
};
