import {
  assertTransactionRequestUsable,
  InvalidRequestError,
  parseTransactionRequest,
  TransactionRequest,
} from '@adena-wallet/ai-sdk';
import {
  AI_ACTIVITY_STORAGE_KEY,
  AiActivity,
  aiActivityId,
  AiActivityState,
  clearAiActivities,
  readAiActivities,
  toActivityItems,
} from '@common/ai/ai-activity';
import { AiTransactionError, AiTransactionReply } from '@common/ai/ai-transaction-messages';

/** What the wallet has selected. Taken from the background's own state, never from a message. */
export interface AiWalletContext {
  accountId: string;
  chainId: string;
  rpcUrl: string;
  fallbackRpcUrl?: string;
  owner: string;
  signer: string;
}

export type AiWalletSelection = Pick<AiWalletContext, 'accountId' | 'chainId' | 'rpcUrl'> & { locked: boolean };

/** A device record with what the background needs to check and settle it. */
interface TransactionRecord extends AiActivity {
  accountId: string;
  rpcUrl: string;
  fallbackRpcUrl?: string;
  /** Identifies one opened approval. An earlier one of the same proposal cannot send. */
  requestKey: string;
  windowId?: number;
}

export interface TransactionExecution {
  requestKey: string;
  request: TransactionRequest;
  context: AiWalletContext;
  requestWindowId?: number;
}

export interface TransactionAnswer {
  outcome: 'success' | 'failure';
  /** The chain itself refused it. */
  rejectedByChain?: boolean;
  /** The executor stopped before broadcasting. */
  notSent?: boolean;
}

/**
 * Obtains a signature and broadcasts. It must call `markSubmitted` with its
 * request key right before the broadcast and send only when that returns true.
 * It never changes a record itself, so every executor passes the same checks.
 */
export interface TransactionExecutor {
  /** Resolves once started and throws when it could not. `onAnswer` is called once, at its end. */
  start(
    execution: TransactionExecution,
    report: { onWindow: (windowId: number) => void; onAnswer: (answer: TransactionAnswer) => void },
  ): Promise<void>;
  /** Whether an approval from before a worker restart is still on screen. */
  isStillOpen(windowId: number): Promise<boolean>;
}

export type TransactionLookup = (rpcUrl: string, hash: string) => Promise<'confirmed' | 'failed' | 'not_found'>;

export interface AiTransactionsOptions {
  executor: TransactionExecutor;
  /** Null while locked. Throws an AiTransactionError for an account that cannot use it. */
  getContext: () => Promise<AiWalletContext | null>;
  getSelection: () => Promise<AiWalletSelection>;
  lookup: TransactionLookup;
  createKey: () => string;
  now?: () => number;
  lookupIntervalMs?: number;
}

const LOOKUP_ATTEMPTS = 10;
const LOOKUP_INTERVAL_MS = 2_000;
// Clean "not found" answers needed before a refusal counts as final: a first
// node may have accepted the transaction that a second one then refused.
const MISSES_BEFORE_FAILED = 5;
const MAX_RECORDS = 100;
const THREAD_ID = /^[\w-]{1,64}$/;

const isUnsettled = ({ state }: AiActivity): boolean => state === 'reviewing' || state === 'submitted';

/** The only writer of AI activity, and the only gate before a broadcast. */
export class AiTransactions {
  private queue: Promise<unknown> = Promise.resolve();
  // Approvals this worker opened and still listens to.
  private readonly active = new Set<string>();
  // Those and the ones already answered here. A late message of theirs is no answer.
  private readonly handled = new Set<string>();
  private readonly settling = new Set<string>();
  private readonly now: () => number;

  constructor(private readonly options: AiTransactionsOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Opens a proposal for approval. One proposal is open or sent at most once. */
  public request = async (
    input: unknown,
    signer: string,
    requestWindowId?: number,
    threadId?: unknown,
  ): Promise<AiTransactionReply> => {
    try {
      const request = parseTransactionRequest(input);
      const context = await this.options.getContext();
      if (!context) throw new AiTransactionError('wallet_locked');
      assertTransactionRequestUsable(request, context, this.now());
      if (context.signer !== signer) throw new AiTransactionError('account_mismatch');
      await this.reconcile();
      return { ok: true, status: await this.start(request, context, requestWindowId, threadId) };
    }
    catch (error) {
      if (error instanceof InvalidRequestError || error instanceof AiTransactionError) {
        return { ok: false, reason: error.reason };
      }
      console.warn(error);
      return { ok: false, reason: 'failed' };
    }
  };

  private start = async (
    request: TransactionRequest,
    context: AiWalletContext,
    requestWindowId?: number,
    threadId?: unknown,
  ): Promise<'started' | 'already_started'> => {
    const requestKey = this.options.createKey();
    const id = aiActivityId(context, request.proposalId);
    this.active.add(requestKey);
    this.handled.add(requestKey);
    let previous: TransactionRecord | undefined;
    let claimed = false;
    try {
      claimed = await this.update((records) => {
        previous = records.find(record => record.id === id);
        if (previous && previous.state !== 'rejected') return null;
        const now = this.now();
        const record: TransactionRecord = {
          id,
          proposalId: request.proposalId,
          chainId: context.chainId,
          owner: context.owner,
          state: 'reviewing',
          items: toActivityItems(request.messages),
          expiresAt: request.expiresAt,
          createdAt: now,
          updatedAt: now,
          accountId: context.accountId,
          rpcUrl: context.rpcUrl,
          fallbackRpcUrl: context.fallbackRpcUrl,
          requestKey,
          ...(typeof threadId === 'string' && THREAD_ID.test(threadId) ? { threadId } : {}),
        };
        return [record, ...records.filter(item => item !== previous)];
      });
      if (!claimed) {
        this.active.delete(requestKey);
        return 'already_started';
      }
      await this.options.executor.start({ requestKey, request, context, requestWindowId }, {
        onWindow: (windowId) => {
          this.change(requestKey, record => ({ ...record, windowId })).catch(console.warn);
        },
        onAnswer: (answer) => {
          this.answer(requestKey, answer).catch(console.warn);
        },
      });
      return 'started';
    }
    catch (error) {
      this.active.delete(requestKey);
      // It never reached the user: leave no trace of it.
      if (claimed) {
        await this.update(records =>
          records.flatMap(record =>
            record.requestKey !== requestKey || record.state !== 'reviewing'
              ? [record]
              : previous ? [previous] : []));
      }
      throw error;
    }
  };

  /**
   * The gate right before a broadcast: send only when it returned true. The
   * hash is stored first, so a crash after it can still be settled.
   */
  public markSubmitted = async (requestKey: string, hash: string): Promise<boolean> => {
    if (!/^[0-9a-f]{64}$/i.test(hash)) return false;
    return this.enqueue(async () => {
      const selection = await this.options.getSelection();
      const records = await readAiActivities<TransactionRecord>();
      const record = records.find(item => item.requestKey === requestKey);
      const now = this.now();
      if (
        !record
        || record.state !== 'reviewing'
        || now >= record.expiresAt
        || selection.locked
        || selection.accountId !== record.accountId
        || selection.chainId !== record.chainId
        || selection.rpcUrl !== record.rpcUrl
      ) {
        return false;
      }
      await this.write(records.map(item =>
        item === record ? { ...item, state: 'submitted', hash, updatedAt: now } : item));
      return true;
    });
  };

  /** What an answer means depends on how far the transaction got, not on its type. */
  public answer = async (requestKey: string, answer: TransactionAnswer): Promise<void> => {
    this.active.delete(requestKey);
    this.handled.add(requestKey);
    let sent: TransactionRecord | undefined;
    await this.change(requestKey, (record) => {
      if (record.state === 'reviewing' || (record.state === 'submitted' && answer.notSent)) {
        return { ...record, state: 'rejected', hash: undefined };
      }
      if (record.state !== 'submitted' && record.state !== 'unknown') return record;
      if (answer.outcome === 'success') return { ...record, state: 'confirmed' };
      sent = record;
      return record;
    });
    if (sent) await this.settle(sent, answer.rejectedByChain === true);
  };

  /** Whether this worker hears, or already had, the answer of an approval. */
  public isHandled = (requestKey: string): boolean => this.handled.has(requestKey);

  /** Marks only the state that was sent: one that changed since is still to be reported. */
  public markReported = async (id: string, state: AiActivityState): Promise<void> => {
    await this.update(records =>
      records.some(record => record.id === id && record.state === state && record.reported !== state)
        ? records.map(record => (record.id === id ? { ...record, reported: state } : record))
        : null);
  };

  /** Queued, so a write in progress cannot bring the records back. */
  public clear = (): Promise<void> => this.enqueue(clearAiActivities);

  public findWindow = async (requestKey: string): Promise<number | undefined> =>
    (await readAiActivities<TransactionRecord>()).find(record => record.requestKey === requestKey)?.windowId;

  /** Settles what a stopped worker left behind. With `includeUnknown` it also looks for those again. */
  public reconcile = async (includeUnknown = false): Promise<void> => {
    const records = await readAiActivities<TransactionRecord>();
    for (const record of records) {
      if (this.active.has(record.requestKey)) continue;
      if (record.state === 'reviewing') {
        const { windowId } = record;
        if (windowId !== undefined && (await this.options.executor.isStillOpen(windowId))) continue;
        await this.change(record.requestKey, current =>
          current.state === 'reviewing' && !this.active.has(current.requestKey)
            ? { ...current, state: 'rejected' }
            : current);
      }
      else if (record.state === 'submitted') {
        this.settle(record, false).catch(console.warn);
      }
      else if (record.state === 'unknown' && includeUnknown) {
        this.settle(record, false, 1).catch(console.warn);
      }
    }
  };

  private settle = async (
    { requestKey, hash, rpcUrl, fallbackRpcUrl }: TransactionRecord,
    rejectedByChain: boolean,
    attempts = LOOKUP_ATTEMPTS,
  ): Promise<void> => {
    if (!hash || this.settling.has(requestKey)) return;
    this.settling.add(requestKey);
    try {
      const urls = [rpcUrl, ...(fallbackRpcUrl ? [fallbackRpcUrl] : [])];
      let misses = 0;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (attempt > 0) {
          await new Promise(resolve => setTimeout(resolve, this.options.lookupIntervalMs ?? LOOKUP_INTERVAL_MS));
        }
        const results = await Promise.all(
          urls.map(url => this.options.lookup(url, hash).catch(() => null)),
        );
        const found = results.find(result => result === 'confirmed' || result === 'failed');
        if (found === 'confirmed' || found === 'failed') {
          await this.change(requestKey, record =>
            record.state === 'submitted' || record.state === 'unknown' ? { ...record, state: found } : record);
          return;
        }
        if (results.every(result => result === 'not_found')) misses += 1;
      }
      const state = rejectedByChain && misses >= MISSES_BEFORE_FAILED ? 'failed' : 'unknown';
      await this.change(requestKey, record =>
        record.state === 'submitted' ? { ...record, state } : record);
    }
    finally {
      this.settling.delete(requestKey);
    }
  };

  private change = async (
    requestKey: string,
    next: (record: TransactionRecord) => TransactionRecord,
  ): Promise<void> => {
    await this.update((records) => {
      let changed = false;
      const updated = records.map((record) => {
        if (record.requestKey !== requestKey) return record;
        const value = next(record);
        if (value === record) return record;
        changed = true;
        return { ...value, updatedAt: this.now() };
      });
      return changed ? updated : null;
    });
  };

  /** Returns false when `next` left the records as they are. */
  private update = (
    next: (records: TransactionRecord[]) => TransactionRecord[] | null,
  ): Promise<boolean> =>
    this.enqueue(async () => {
      const updated = next(await readAiActivities<TransactionRecord>());
      if (updated) await this.write(updated);
      return updated !== null;
    });

  // An expired proposal cannot be opened again, so only those may be dropped.
  private write = async (records: TransactionRecord[]): Promise<void> => {
    const now = this.now();
    const kept = records.filter((record, index) =>
      index < MAX_RECORDS || isUnsettled(record) || record.expiresAt > now);
    await chrome.storage.local.set({ [AI_ACTIVITY_STORAGE_KEY]: kept });
  };

  private enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = this.queue.then(task);
    this.queue = next.catch(() => undefined);
    return next;
  };
}
