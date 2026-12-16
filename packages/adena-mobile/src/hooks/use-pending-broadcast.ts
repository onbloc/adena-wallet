import { QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { TransactionPendingError } from '../core/errors';
import { useContainer } from '../di/container-provider';
import { Account } from '../domain/account';
import { Network } from '../domain/network';
import { BroadcastResult } from '../domain/transaction';
import { queryKeys } from '../queries/query-keys';
import { PendingBroadcastRepository } from '../repositories/pending-broadcast.repository';
import { PendingReconciliation, PendingSettlement, SettledPending } from '../services/transaction.service';
import { PendingBroadcast, pendingScope, usePendingBroadcastStore } from '../stores/pending-broadcast.store';
import { useToastStore } from '../stores/toast.store';
import { StatusTone } from '../theme/colors';

export const PENDING_POLL_INTERVAL_MS = 3_000;
export const PENDING_POLL_ATTEMPTS = 20;

export const PENDING_NOTICE = 'Your transaction was sent but is not confirmed yet. Check Activity before sending again.';
export const UNCONFIRMED_NOTICE = 'We still couldn’t confirm your previous transaction. Sending stays paused until it is confirmed or fails. Check Activity, or reopen this screen to check again.';
export const REPLACEABLE_NOTICE = 'Your previous transaction was not confirmed. Sending again replaces it, so only one can go through.';
export const NOT_INCLUDED_MESSAGE = 'Your previous transaction was not sent. You can send again.';
export const PREVIOUS_CONFIRMED_MESSAGE = 'Your previous transaction was confirmed.';

const SETTLED_TOASTS: Record<SettledPending['status'], [string, StatusTone]> = {
  committed: [PREVIOUS_CONFIRMED_MESSAGE, 'success'],
  failed: ['The transaction failed. You can try again.', 'error'],
  not_included: [NOT_INCLUDED_MESSAGE, 'info'],
};

export interface PendingBroadcastGuard {
  // False while a previous send of unknown outcome blocks this account and chain, unless it may be replaced.
  canSend: boolean;
  // A send now must go through signAndBroadcast's `replacePending` path.
  replacesPending: boolean;
  notice?: string;
  // Takes over an unknown broadcast outcome; returns false for any other error.
  track: (error: unknown, account: Account, network: Network) => boolean;
  // Takes over a tx the node accepted but has not committed yet (BroadcastResult.committed false).
  trackSubmitted: (result: BroadcastResult, account: Account, network: Network) => void;
  // signAndBroadcast's onSigned: claims the journaled tx before it is sent, so a reconcile settling it mid-broadcast
  // still reaches this screen.
  claim: (hash: string, account: Account, network: Network) => void;
}

let nextOwnerId = 1;
let nextRound = 1;

interface PendingPoll {
  round: number;
  observers: number;
  stop: () => void;
}

const activePolls = new WeakMap<PendingBroadcastRepository, Map<string, PendingPoll>>();

interface Owner {
  onCommitted: (hash: string) => void;
  onSettled?: (status: SettledPending['status']) => void;
}

// Mounted hooks by ownerId, so a tx settled by any reconcile (e.g. a dApp approval) reaches the screen that sent it.
const owners = new Map<number, Owner>();

interface Claim {
  ownerId: number;
  // Every hash this screen sent for the record, e.g. the original and a replacement.
  hashes: Set<string>;
  // Hashes whose broadcast result has not reached the screen yet; an outcome settled meanwhile waits for them.
  inFlight: Set<string>;
  outcome?: SettledPending;
}

// The screen that sent each record, by record id; kept apart from the polling entry, which another reconcile may clear.
const claims = new Map<string, Claim>();
// Settlements already handled: each arrives once as an event and again in the result of the reconcile that made it.
const delivered = new WeakSet<SettledPending>();

interface DeliveryContext {
  repository: PendingBroadcastRepository;
  showToast: (message: string, tone?: StatusTone) => void;
  queryClient: QueryClient;
}

// Runs each settled record once, whichever reconcile settled it and however it arrived. Like a poll used to:
// toasts first, one refresh, then the owner's callbacks, so its own announcement is the last one shown.
const deliver = ({ accountId, chainId, settled }: PendingSettlement, { repository, showToast, queryClient }: DeliveryContext): void => {
  const fresh = settled.filter(item => !delivered.has(item));
  const handOver: [Owner, SettledPending][] = [];

  for (const item of fresh) {
    delivered.add(item);

    // reconcilePending already dropped the record; repeated here in case another writer re-saved it.
    if (item.status !== 'not_included') {
      repository.remove(accountId, chainId, item.hash);
    }

    const claim = claims.get(item.id);
    const owner = claim ? owners.get(claim.ownerId) : undefined;

    if (!owner || item.status !== 'committed') {
      showToast(...SETTLED_TOASTS[item.status]);
    }

    if (owner && claim && claim.inFlight.size > 0) {
      claim.outcome = item;
    }
    else {
      claims.delete(item.id);

      if (owner) {
        handOver.push([owner, item]);
      }
    }
  }

  // Any landed tx moved balances (a failed one still paid its fee), whichever screen sent it.
  if (fresh.some(item => item.status !== 'not_included')) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.balances() });
    void queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'activities'] });
  }

  handOver.forEach(([owner, item]) => notifyOwner(owner, item));
};

const notifyOwner = (owner: Owner, item: SettledPending): void => {
  if (item.status === 'committed') {
    owner.onCommitted(item.hash);
  }

  owner.onSettled?.(item.status);
};

// A broadcast that timed out may still commit, so re-sending could pay twice.
// Records are persisted per account and chain and each is reconciled against the chain; sending stays
// blocked until every one commits, fails, or has its sequence consumed by another tx. While a single
// record is left with its sequence still current, only a replacement pinned to that sequence is allowed.
// `onSettled` fires once this screen's own tracked tx settles with any status, after `onCommitted` for a commit.
export const usePendingBroadcast = (
  account: Account | null,
  network: Network,
  // Gets the committed hash, which may be another hash of the same record (e.g. the original, not its replacement):
  // a screen reports its own success only for a hash it submitted, and PREVIOUS_CONFIRMED_MESSAGE otherwise.
  onCommitted: (hash: string) => void,
  onSettled?: (status: SettledPending['status']) => void,
): PendingBroadcastGuard => {
  const { transactionService, pendingBroadcastRepository: repository } = useContainer();
  const showToast = useToastStore(state => state.show);
  const queryClient = useQueryClient();
  const accountId = account?.id;
  const scope = accountId ? pendingScope(accountId, network.chainId) : null;
  const pending = usePendingBroadcastStore(state => (scope ? state.entries[scope] : undefined)) ?? null;
  const setEntry = usePendingBroadcastStore(state => state.set);
  const stored = accountId ? repository.list(accountId, network.chainId).length > 0 : false;
  const [ownerId] = useState(() => nextOwnerId++);
  const onCommittedRef = useRef(onCommitted);
  const onSettledRef = useRef(onSettled);
  const accountRef = useRef(account);
  // This screen's tx settled while its broadcast was still out; handed over after the screen took the result.
  const lateOutcomesRef = useRef<SettledPending[]>([]);
  const [lateRound, setLateRound] = useState(0);

  useEffect(() => {
    onCommittedRef.current = onCommitted;
    onSettledRef.current = onSettled;
    accountRef.current = account;
  }, [account, onCommitted, onSettled]);

  useEffect(() => {
    owners.set(ownerId, {
      onCommitted: hash => onCommittedRef.current(hash),
      onSettled: status => onSettledRef.current?.(status),
    });

    return (): void => {
      owners.delete(ownerId);
      claims.forEach((claim, id) => {
        if (claim.ownerId === ownerId) {
          claims.delete(id);
        }
      });
    };
  }, [ownerId]);

  useEffect(() => {
    const late = lateOutcomesRef.current;
    const owner = owners.get(ownerId);

    lateOutcomesRef.current = [];

    if (owner) {
      late.forEach(item => notifyOwner(owner, item));
    }
  }, [lateRound, ownerId]);

  // Records settled outside this hook's poll, e.g. by a dApp approval, are reported here instead.
  useEffect(() => transactionService.onPendingSettled((settlement) => {
    deliver(settlement, { repository, showToast, queryClient });

    // Nothing is left to wait for, so a screen that gave up polling is not kept blocked.
    if (repository.list(settlement.accountId, settlement.chainId).length === 0) {
      setEntry(pendingScope(settlement.accountId, settlement.chainId), null);
    }
  }), [queryClient, repository, setEntry, showToast, transactionService]);

  // Opening a send screen checks a given-up or persisted tx again, whoever wrote the record
  // (e.g. TransactionService right before the app was killed mid-broadcast).
  useEffect(() => {
    if (!accountId) {
      return;
    }

    const key = pendingScope(accountId, network.chainId);
    const current = usePendingBroadcastStore.getState().entries[key];
    const recorded = repository.list(accountId, network.chainId).length > 0;

    // Settled while no screen was watching (e.g. by a dApp approval): nothing is left to block on.
    if (current && !recorded) {
      setEntry(key, null);
    }
    else if (current?.phase === 'unconfirmed') {
      setEntry(key, { ...current, phase: 'checking', round: nextRound++ });
    }
    else if (!current && recorded) {
      setEntry(key, { accountId, network, phase: 'checking', round: nextRound++, replaceable: false });
    }
  }, [accountId, network, repository, setEntry]);

  // Keyed by round, so updating `replaceable` mid-round does not restart polling.
  const checkingRound = pending?.phase === 'checking' && scope ? pending.round : null;

  useEffect(() => {
    const sender = accountRef.current;
    const checking = scope ? usePendingBroadcastStore.getState().entries[scope] : undefined;

    if (checkingRound === null || !scope || !sender || checking?.round !== checkingRound) {
      return;
    }

    const key = scope;
    const scopes = activePolls.get(repository) ?? new Map<string, PendingPoll>();

    activePolls.set(repository, scopes);

    const subscribe = (poll: PendingPoll): (() => void) => {
      poll.observers += 1;

      return (): void => {
        poll.observers -= 1;

        if (poll.observers === 0) {
          poll.stop();

          if (scopes.get(key) === poll) {
            scopes.delete(key);
          }
        }
      };
    };

    const existing = scopes.get(key);

    if (existing?.round === checkingRound) {
      return subscribe(existing);
    }

    existing?.stop();
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const settle = (next: PendingBroadcast | null): boolean => {
      // Another mounted screen may have settled the same entry already.
      if (cancelled || usePendingBroadcastStore.getState().entries[key]?.round !== checkingRound) {
        return false;
      }

      setEntry(key, next);
      return true;
    };

    const poll = async (): Promise<void> => {
      if (cancelled || usePendingBroadcastStore.getState().entries[key]?.round !== checkingRound) {
        return;
      }

      attempts += 1;

      const result: PendingReconciliation = await transactionService.reconcilePending(sender, checking.network)
        .catch(() => ({ status: 'pending' as const, settled: [] }));

      if (cancelled) {
        return;
      }

      // Each settled record is reported once, by the reconcile that removed it; usually already delivered as an event.
      deliver({ accountId: checking.accountId, chainId: checking.network.chainId, settled: result.settled }, { repository, showToast, queryClient });

      if (result.status === 'none') {
        settle(null);
        return;
      }

      const replaceable = result.status === 'replaceable';
      const exhausted = attempts >= PENDING_POLL_ATTEMPTS;
      const latest = usePendingBroadcastStore.getState().entries[key];

      if (latest && (exhausted || latest.replaceable !== replaceable)) {
        settle({ ...latest, replaceable, phase: exhausted ? 'unconfirmed' : 'checking' });
      }

      if (!exhausted) {
        timer = setTimeout(poll, PENDING_POLL_INTERVAL_MS);
      }
    };

    const shared: PendingPoll = {
      round: checkingRound,
      observers: 0,
      stop: (): void => {
        cancelled = true;
        clearTimeout(timer);
      },
    };

    scopes.set(key, shared);
    timer = setTimeout(poll, PENDING_POLL_INTERVAL_MS);

    return subscribe(shared);
  }, [checkingRound, queryClient, repository, scope, setEntry, showToast, transactionService]);

  const claim = useCallback((hash: string, sender: Account, sentNetwork: Network): void => {
    const record = repository.find(sender.id, sentNetwork.chainId, hash);

    if (!record) {
      return;
    }

    // A replacement joins the record's claim, so the original's outcome still reaches this screen if it is rejected.
    const current = claims.get(record.id);
    const owned = current?.ownerId === ownerId ? current : { ownerId, hashes: new Set<string>(), inFlight: new Set<string>() };

    owned.hashes.add(hash);
    owned.inFlight.add(hash);
    claims.set(record.id, owned);
  }, [ownerId, repository]);

  // Hands over an outcome that waited for the broadcast results once none is left.
  const settleLanded = useCallback((id: string, owned: Claim): void => {
    if (owned.inFlight.size > 0 || !owned.outcome) {
      return;
    }

    claims.delete(id);
    lateOutcomesRef.current.push(owned.outcome);
    setLateRound(round => round + 1);
  }, []);

  const watch = useCallback((hash: string, sender: Account, sentNetwork: Network): void => {
    const key = pendingScope(sender.id, sentNetwork.chainId);
    const claimed = [...claims.entries()].find(([, item]) => item.ownerId === ownerId && item.hashes.has(hash));
    const record = repository.find(sender.id, sentNetwork.chainId, hash);

    claimed?.[1].inFlight.delete(hash);

    // signAndBroadcast journals every tx before sending, so one missing from the journal was settled by a reconcile,
    // whether or not it has published the outcome yet. It is never written again; a claimed one's outcome reaches
    // this screen when it is (or was) published.
    if (!record) {
      if (claimed) {
        settleLanded(...claimed);
      }

      if (!usePendingBroadcastStore.getState().entries[key] && repository.list(sender.id, sentNetwork.chainId).length > 0) {
        setEntry(key, { accountId: sender.id, network: sentNetwork, phase: 'checking', round: nextRound++, replaceable: false });
      }

      return;
    }

    const current = claims.get(record.id);

    // A result reaching a screen that already closed (or one another live screen now waits on) leaves the claim alone.
    if (owners.has(ownerId) && (!current || current.ownerId === ownerId || !owners.has(current.ownerId))) {
      const owned = current?.ownerId === ownerId ? current : { ownerId, hashes: new Set<string>(), inFlight: new Set<string>() };

      if (claimed && claimed[0] !== record.id) {
        claims.delete(claimed[0]);
      }

      owned.hashes.add(hash);
      claims.set(record.id, owned);
    }

    setEntry(key, { accountId: sender.id, network: sentNetwork, phase: 'checking', round: nextRound++, replaceable: false });
    showToast('Transaction sent. Waiting for confirmation.', 'info');
  }, [ownerId, repository, setEntry, settleLanded, showToast]);

  // A send rejected outright (or stopped before signing) is no longer awaited; an earlier tx it would have
  // replaced keeps its owner and gets any outcome that waited for it.
  const release = useCallback((): void => {
    claims.forEach((owned, id) => {
      if (owned.ownerId === ownerId && owned.inFlight.size > 0) {
        owned.inFlight.clear();
        settleLanded(id, owned);
      }
    });
  }, [ownerId, settleLanded]);

  const track = useCallback((error: unknown, sender: Account, sentNetwork: Network): boolean => {
    if (!(error instanceof TransactionPendingError)) {
      release();
      return false;
    }

    watch(error.hash, sender, sentNetwork);
    return true;
  }, [release, watch]);

  const trackSubmitted = useCallback((result: BroadcastResult, sender: Account, sentNetwork: Network): void => {
    watch(result.hash, sender, sentNetwork);
  }, [watch]);

  const blocked = Boolean(pending || stored);
  const replaceable = blocked && Boolean(pending?.replaceable);

  return {
    canSend: !blocked || replaceable,
    replacesPending: replaceable,
    notice: !blocked ? undefined : replaceable ? REPLACEABLE_NOTICE : pending?.phase === 'unconfirmed' ? UNCONFIRMED_NOTICE : PENDING_NOTICE,
    track,
    trackSubmitted,
    claim,
  };
};
