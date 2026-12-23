import { APP_CONFIG } from '../config/app';
import { AppError, AppErrorCode } from '../core/errors';
import { StorageKey } from '../migration/storage-keys';
import { KeyValueStore, readJson, writeJson } from '../storage/key-value-store';

export const ProcessedDappRequestState = {
  // Approved and still signing or broadcasting; with a hash once the tx is journaled.
  IN_PROGRESS: 'in_progress',
  // Broadcast with an unknown outcome; the hash lets the dApp track it.
  PENDING: 'pending',
  DONE: 'done',
  FAILED: 'failed',
} as const;

export type ProcessedDappRequestState = (typeof ProcessedDappRequestState)[keyof typeof ProcessedDappRequestState];

// What a duplicate of the request is answered with. Only public data: never signed bytes, keys or account details.
export interface ProcessedDappRequest {
  state: ProcessedDappRequestState;
  // A broadcast transaction (pending or done).
  tx?: { hash: string; height?: string; committed?: boolean };
  // The failure the dApp was answered with (failed or pending).
  error?: { code: string; message: string };
  // Chain of `tx`, to look it up again after a restart.
  chainId?: string;
  // Network that signed it: several may share a chain id.
  networkId?: string;
  // Digest of what a relay session request asked to sign; a reused id with other content is not this request.
  digest?: string;
  // The request's deadline (ms); the entry is kept through it plus the clock skew allowance, whatever the clock said when it was written.
  expiresAt?: number;
}

// Remembers answered dApp requests so reopening the same link cannot prompt again.
export interface ProcessedDappRequestRepository {
  get(key: string): ProcessedDappRequest | undefined;
  has(key: string): boolean;
  // Throws TOO_MANY_REQUESTS when a new request would push out one that can still be accepted.
  set(key: string, record: ProcessedDappRequest): void;
  remove(key: string): void;
}

interface ProcessedEntry extends Partial<ProcessedDappRequest> {
  key: string;
  at: number;
}

export const PROCESSED_REQUEST_TTL_MS = APP_CONFIG.dappRequestTtlMs;
// Kept this much longer, so a wall clock set ahead and back again cannot revive an answered request.
export const PROCESSED_REQUEST_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;
// About 500 requests a day, as an entry may be kept for two days.
export const MAX_PROCESSED_REQUESTS = 1000;
export const PROCESSED_REQUESTS_FULL_MESSAGE = 'Too many requests in Adena in the last 2 days. Try again later.';

// What a full store does with a new key: refuse it, or push out the oldest entry (only where losing one is safe).
export const ProcessedOverflow = {
  REFUSE: 'refuse',
  EVICT_OLDEST: 'evict_oldest',
} as const;

export type ProcessedOverflow = (typeof ProcessedOverflow)[keyof typeof ProcessedOverflow];

const STATES: string[] = Object.values(ProcessedDappRequestState);

const isDeadline = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const toRecord = ({ state, tx, error, chainId, networkId, digest, expiresAt }: ProcessedEntry): ProcessedDappRequest => ({
  // Entries written before states existed only say the request was answered.
  state: state && STATES.includes(state) ? state : ProcessedDappRequestState.DONE,
  ...(typeof tx?.hash === 'string' ? { tx } : {}),
  ...(typeof error?.code === 'string' && typeof error.message === 'string' ? { error } : {}),
  ...(typeof chainId === 'string' ? { chainId } : {}),
  ...(typeof networkId === 'string' ? { networkId } : {}),
  ...(typeof digest === 'string' ? { digest } : {}),
  ...(isDeadline(expiresAt) ? { expiresAt } : {}),
});

export class StorageProcessedDappRequestRepository implements ProcessedDappRequestRepository {
  constructor(
    private readonly store: KeyValueStore,
    private readonly now: () => number = Date.now,
    private readonly ttlMs = PROCESSED_REQUEST_TTL_MS,
    private readonly maxEntries = MAX_PROCESSED_REQUESTS,
    private readonly storageKey: StorageKey = StorageKey.PROCESSED_DAPP_REQUESTS,
    private readonly overflow: ProcessedOverflow = ProcessedOverflow.REFUSE,
  ) {}

  get(key: string): ProcessedDappRequest | undefined {
    const entry = this.live().find(item => item.key === key);

    return entry ? toRecord(entry) : undefined;
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  // Every kept entry may still be accepted again, so by default none is pushed out to make room.
  set(key: string, record: ProcessedDappRequest): void {
    const entries = this.live();
    const previous = entries.find(entry => entry.key === key);
    const others = entries.filter(entry => entry.key !== key);
    const full = !previous && others.length >= this.maxEntries;

    if (full && this.overflow === ProcessedOverflow.REFUSE) {
      throw new AppError(AppErrorCode.TOO_MANY_REQUESTS, PROCESSED_REQUESTS_FULL_MESSAGE);
    }

    // An update never moves the entry's time back (e.g. after a clock correction), so it is never kept for less.
    const at = Math.max(previous?.at ?? 0, this.now());
    const deadlines = [previous?.expiresAt, record.expiresAt].filter(isDeadline);
    // Bounded like the parser bounds it, so a far-off deadline cannot keep an entry for good.
    const expiresAt = deadlines.length > 0 ? Math.min(Math.max(...deadlines), at + this.ttlMs + PROCESSED_REQUEST_CLOCK_SKEW_MS) : undefined;
    // Only reached when evicting: the oldest entries go.
    const kept = full ? others.slice(others.length - this.maxEntries + 1) : others;
    const { expiresAt: _ignored, ...rest } = record;

    writeJson(this.store, this.storageKey, [...kept, { ...rest, key, at, ...(expiresAt === undefined ? {} : { expiresAt }) }]);
  }

  remove(key: string): void {
    writeJson(this.store, this.storageKey, this.live().filter(entry => entry.key !== key));
  }

  private live(): ProcessedEntry[] {
    const entries = readJson<ProcessedEntry[]>(this.store, this.storageKey);
    const now = this.now();
    const cutoff = now - this.ttlMs - PROCESSED_REQUEST_CLOCK_SKEW_MS;
    // A request may still be accepted until its deadline even when the entry was written by a clock set back.
    const live = (entry: ProcessedEntry): boolean => entry.at > cutoff || (isDeadline(entry.expiresAt) && entry.expiresAt + PROCESSED_REQUEST_CLOCK_SKEW_MS >= now);

    return Array.isArray(entries)
      ? entries.filter(entry => typeof entry?.key === 'string' && typeof entry.at === 'number' && live(entry))
      : [];
  }
}

export class MemoryProcessedDappRequestRepository implements ProcessedDappRequestRepository {
  private readonly records = new Map<string, ProcessedDappRequest>();

  get(key: string): ProcessedDappRequest | undefined {
    return this.records.get(key);
  }

  has(key: string): boolean {
    return this.records.has(key);
  }

  set(key: string, record: ProcessedDappRequest): void {
    this.records.set(key, record);
  }

  remove(key: string): void {
    this.records.delete(key);
  }
}
