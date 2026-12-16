import { VaultWriteUnconfirmedError } from '../core/errors';
import { SecureKey } from '../security/secure-keys';
import { SecureStore } from '../security/secure-store';
import { EncryptedPayload } from '../security/vault-cipher';

// contentVersion tracks the decrypted content schema (see vault-migrations).
export interface VaultRecord {
  contentVersion: number;
  payload: EncryptedPayload;
}

export interface VaultRepository {
  exists(): Promise<boolean>;
  read(): Promise<VaultRecord | null>;
  // Resolves once the record is stored, i.e. every later read returns it. Rejects with VaultWriteUnconfirmedError
  // when that cannot be told, otherwise only when it is not stored.
  write(record: VaultRecord): Promise<void>;
  // Replaces a copy an interrupted write left behind, or rebuilds a missing one, from the newest one.
  // Callers serialize it with writes and resets.
  sync(): Promise<void>;
  clear(): Promise<void>;
}

interface VaultCopy {
  key: SecureKey;
  raw: string;
  seq: number;
  record: VaultRecord;
}

const COPIES = [SecureKey.VAULT_STAGING, SecureKey.VAULT] as const;

// Keychain replaces an item by delete-then-add, so the vault is kept in two items. Each holds a
// sequence number and the newest complete copy wins; a write never replaces that copy first.
export class SecureVaultRepository implements VaultRepository {
  constructor(private readonly secureStore: SecureStore) {}

  async exists(): Promise<boolean> {
    return (await this.latest()) !== null;
  }

  async read(): Promise<VaultRecord | null> {
    return (await this.latest())?.record ?? null;
  }

  async write(record: VaultRecord): Promise<void> {
    const latest = await this.latest();
    const seq = (latest?.seq ?? 0) + 1;
    // The item that does not hold the newest copy (absent or older) is replaced first.
    const [first, second] = latest?.key === SecureKey.VAULT_STAGING ? [SecureKey.VAULT, SecureKey.VAULT_STAGING] : [SecureKey.VAULT_STAGING, SecureKey.VAULT];
    const value = JSON.stringify({ seq, record });

    // The commit point: once the first item holds the record, every read returns it.
    try {
      await this.secureStore.setItem(first, value);
    }
    catch (error) {
      const stored = await this.secureStore.getItem(first).then(raw => raw === value, () => null);

      if (stored === null) {
        throw new VaultWriteUnconfirmedError(undefined, { cause: error });
      }

      if (!stored) {
        throw error;
      }
    }

    // The other item gets the same record too, so the replaced secrets survive nowhere. Failing here
    // does not undo the commit; `sync` replaces the stale copy later.
    await this.secureStore.setItem(second, JSON.stringify({ seq: seq + 1, record })).catch(() => undefined);
  }

  async sync(): Promise<void> {
    const latest = await this.latest();

    if (!latest) {
      return;
    }

    const other = latest.key === SecureKey.VAULT ? SecureKey.VAULT_STAGING : SecureKey.VAULT;
    const raw = await this.secureStore.getItem(other);
    const copy = raw ? (JSON.parse(raw) as Pick<VaultCopy, 'seq' | 'record'>) : null;

    // A copy committed after `latest` was read is newer, not stale; a matching copy needs nothing.
    if (copy && (copy.seq >= latest.seq || JSON.stringify(copy.record) === JSON.stringify(latest.record))) {
      return;
    }

    // Another root's unlock-time re-save runs outside this caller's lock: both items must still be as read.
    if ((await this.secureStore.getItem(latest.key)) !== latest.raw || (await this.secureStore.getItem(other)) !== raw) {
      return;
    }

    await this.secureStore.setItem(other, JSON.stringify({ seq: latest.seq + 1, record: latest.record }));

    // A reset that removed the newest item meanwhile must not find this copy.
    if ((await this.secureStore.getItem(latest.key)) === null) {
      await this.secureStore.removeItem(other);
    }
  }

  async clear(): Promise<void> {
    await this.secureStore.removeItem(SecureKey.VAULT);
    await this.secureStore.removeItem(SecureKey.VAULT_STAGING);

    // Another root's `sync` may have copied an item back between the two removals.
    for (const key of COPIES) {
      if (await this.secureStore.hasItem(key)) {
        await this.secureStore.removeItem(key);
      }
    }
  }

  // Corrupt data is surfaced rather than silently replaced by the other copy.
  private async latest(): Promise<VaultCopy | null> {
    let latest: VaultCopy | null = null;

    for (const key of COPIES) {
      const raw = await this.secureStore.getItem(key);

      if (raw) {
        const copy = JSON.parse(raw) as Pick<VaultCopy, 'seq' | 'record'>;

        if (!latest || copy.seq > latest.seq) {
          latest = { ...copy, key, raw };
        }
      }
    }

    return latest;
  }
}
