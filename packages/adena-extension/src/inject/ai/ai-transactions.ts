import {
  assertTransactionRequestUsable,
  InvalidRequestError,
  parseTransactionRequest,
  TransactionRequest,
} from '@adena-wallet/ai-sdk';
import {
  AI_ACTIVITY_STORAGE_KEY,
  AI_UNLINKED_CHATS_STORAGE_KEY,
  AiActivity,
  aiActivityId,
  AiActivityOwner,
  AiActivityState,
  aiChatId,
  clearAiActivities,
  readAiActivities,
  readUnlinkedChats,
  toActivityItems,
} from '@common/ai/ai-activity';
import { AiTransactionError, AiTransactionRefusal, AiTransactionReply, TransactionAnswer } from '@common/ai/ai-transaction-messages';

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
  /** Identifies one attempt. An earlier one of the same proposal cannot send. */
  requestKey: string;
}

export type TransactionLookup = (rpcUrl: string, hash: string) => Promise<'confirmed' | 'failed' | 'not_found'>;

export interface AiTransactionsOptions {
  /** Null while locked. Throws an AiTransactionError for an account that cannot use it. */
  getContext: () => Promise<AiWalletContext | null>;
  getSelection: () => Promise<AiWalletSelection>;
  /** Whether the AI is still on and allowed for this address. */
  isAllowed: (owner: string) => Promise<boolean>;
  lookup: TransactionLookup;
  createKey: () => string;
  now?: () => number;
  lookupIntervalMs?: number;
}

const LOOKUP_ATTEMPTS = 10;
const LOOKUP_INTERVAL_MS = 2_000;
const MAX_RECORDS = 100;
// The service can renew an expired proposal this long.
const RENEWAL_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;
const THREAD_ID = /^[\w-]{1,64}$/;
const MAX_UNLINKED_CHATS = 100;

const isUnsettled = ({ state }: AiActivity): boolean => state === 'reviewing' || state === 'submitted';

/** The only writer of AI activity, and the only gate before a broadcast. */
export class AiTransactions {
  private queue: Promise<unknown> = Promise.resolve();
  // Attempts whose page this worker still listens to.
  private readonly active = new Set<string>();
  private readonly settling = new Set<string>();
  private readonly now: () => number;

  constructor(private readonly options: AiTransactionsOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Records that a page is about to sign. One proposal is signed or sent at most once at a time. */
  public request = async (
    input: unknown,
    signer: string,
    rpcUrl: string,
    threadId?: unknown,
  ): Promise<AiTransactionReply> => {
    try {
      const request = parseTransactionRequest(input);
      const context = await this.options.getContext();
      if (!context) throw new AiTransactionError('wallet_locked');
      assertTransactionRequestUsable(request, context, this.now());
      if (context.signer !== signer) throw new AiTransactionError('account_mismatch');
      // The page would sign and send through another node than the one recorded here.
      if (context.rpcUrl !== rpcUrl) throw new AiTransactionError('refused');
      await this.reconcile();
      return await this.start(request, context, threadId);
    }
    catch (error) {
      if (error instanceof InvalidRequestError) return { ok: false, reason: error.reason };
      if (error instanceof AiTransactionError) return { ok: false, reason: error.reason as AiTransactionRefusal };
      console.warn(error);
      return { ok: false, reason: 'failed' };
    }
  };

  private start = async (
    request: TransactionRequest,
    context: AiWalletContext,
    threadId?: unknown,
  ): Promise<AiTransactionReply> => {
    const requestKey = this.options.createKey();
    const id = aiActivityId(context, request.proposalId);
    this.active.add(requestKey);
    let claimed = false;
    try {
      claimed = await this.update(async (records) => {
        const previous = records.find(record => record.id === id);
        if (previous && previous.state !== 'rejected') return null;
        const now = this.now();
        // Read in the same turn as the write: the chat can have been deleted while this was checked.
        const isLinked = typeof threadId === 'string' && THREAD_ID.test(threadId)
          && !(await readUnlinkedChats()).includes(aiChatId(context, threadId));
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
          ...(isLinked ? { threadId: threadId as string } : {}),
        };
        return [record, ...records.filter(item => item !== previous)];
      });
    }
    finally {
      if (!claimed) this.active.delete(requestKey);
    }
    return claimed ? { ok: true, status: 'started', requestKey } : { ok: true, status: 'already_started' };
  };

  /**
   * The gate right before a broadcast: send only when it returned true. The
   * hash is stored first, so a crash after it can still be settled.
   */
  public markSubmitted = async (requestKey: string, hash: string): Promise<boolean> => {
    if (!/^[0-9a-f]{64}$/i.test(hash)) return false;
    return this.enqueue(async () => {
      const records = await readAiActivities<TransactionRecord>();
      const record = records.find(item => item.requestKey === requestKey);
      const now = this.now();
      if (
        !record
        || record.state !== 'reviewing'
        || now >= record.expiresAt
        || !(await this.maySend(record))
      ) {
        return false;
      }
      await this.write(records.map(item =>
        item === record ? { ...item, state: 'submitted', hash, updatedAt: now } : item));
      // The write takes time, so the wallet or the AI settings may have changed during it.
      if (await this.maySend(record)) return true;
      // Read again: a wallet reset may have removed the records meanwhile.
      const current = await readAiActivities<TransactionRecord>();
      await this.write(current.map(item => (item.requestKey === requestKey ? record : item)));
      return false;
    });
  };

  /** A check that cannot be made is a no. */
  private maySend = async (record: TransactionRecord): Promise<boolean> => {
    try {
      const [allowed, { locked, accountId, chainId, rpcUrl }] = await Promise.all([
        this.options.isAllowed(record.owner),
        this.options.getSelection(),
      ]);
      return allowed
        && !locked
        && accountId === record.accountId
        && chainId === record.chainId
        && rpcUrl === record.rpcUrl;
    }
    catch {
      return false;
    }
  };

  /** What an answer means depends on how far the transaction got, not on its type. */
  public answer = async (requestKey: string, answer: TransactionAnswer): Promise<void> => {
    this.active.delete(requestKey);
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
    if (sent) await this.settle(sent);
  };

  /** Marks only the state that was sent: one that changed since is still to be reported. */
  public markReported = async (id: string, state: AiActivityState): Promise<void> => {
    await this.update(records =>
      records.some(record => record.id === id && record.state === state && record.reported !== state)
        ? records.map(record => (record.id === id ? { ...record, reported: state } : record))
        : null);
  };

  public unlinkThread = (owner: AiActivityOwner, threadId: string): Promise<void> =>
    this.enqueue(async () => {
      const chat = aiChatId(owner, threadId);
      const others = (await readUnlinkedChats()).filter(item => item !== chat);
      // Kept, so that a request of the chat that is checked only now links nothing to it.
      await chrome.storage.local.set({ [AI_UNLINKED_CHATS_STORAGE_KEY]: [chat, ...others].slice(0, MAX_UNLINKED_CHATS) });
      const records = await readAiActivities<TransactionRecord>();
      const isLinked = (record: TransactionRecord): boolean =>
        record.threadId === threadId && aiChatId(record, threadId) === chat;
      if (!records.some(isLinked)) return;
      await this.write(records.map((record) => {
        if (!isLinked(record)) return record;
        const { threadId: _, ...rest } = record;
        return rest;
      }));
    });

  /** Queued, so a write in progress cannot bring the records back. */
  public clear = (): Promise<void> => this.enqueue(clearAiActivities);

  /** Settles what a stopped worker left behind. With `includeUnknown` it also looks for those again. */
  public reconcile = async (includeUnknown = false): Promise<void> => {
    const records = await readAiActivities<TransactionRecord>();
    for (const record of records) {
      if (this.active.has(record.requestKey)) continue;
      if (record.state === 'reviewing') {
        await this.change(record.requestKey, current =>
          current.state === 'reviewing' && !this.active.has(current.requestKey)
            ? { ...current, state: 'rejected' }
            : current);
      }
      else if (record.state === 'submitted') {
        this.settle(record).catch(console.warn);
      }
      else if (record.state === 'unknown' && includeUnknown) {
        this.settle(record, 1).catch(console.warn);
      }
    }
  };

  // Only a block can say it failed: a refusal and misses do not rule out a later commit.
  private settle = async (
    { requestKey, hash, rpcUrl, fallbackRpcUrl }: TransactionRecord,
    attempts = LOOKUP_ATTEMPTS,
  ): Promise<void> => {
    if (!hash || this.settling.has(requestKey)) return;
    this.settling.add(requestKey);
    try {
      const urls = [rpcUrl, ...(fallbackRpcUrl ? [fallbackRpcUrl] : [])];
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
      }
      await this.change(requestKey, record =>
        record.state === 'submitted' ? { ...record, state: 'unknown' } : record);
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
    next: (records: TransactionRecord[]) => TransactionRecord[] | null | Promise<TransactionRecord[] | null>,
  ): Promise<boolean> =>
    this.enqueue(async () => {
      const updated = await next(await readAiActivities<TransactionRecord>());
      if (updated) await this.write(updated);
      return updated !== null;
    });

  // A record that may have been sent stays until the service knows of it or cannot renew it.
  private write = async (records: TransactionRecord[]): Promise<void> => {
    const now = this.now();
    const kept = records.filter((record, index) =>
      index < MAX_RECORDS || isUnsettled(record) || record.expiresAt > now
      || (record.state !== 'rejected' && record.reported !== record.state && now - record.createdAt < RENEWAL_PERIOD_MS));
    await chrome.storage.local.set({ [AI_ACTIVITY_STORAGE_KEY]: kept });
  };

  private enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = this.queue.then(task);
    this.queue = next.catch(() => undefined);
    return next;
  };
}
