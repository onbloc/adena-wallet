import { SecureKey } from '../security/secure-keys';
import { SecureStore } from '../security/secure-store';

export interface PasswordAttemptState {
  failures: number;
  // Monotonic clock reading when the wait began; null when unknown, which restarts the wait.
  lockedAtElapsed: number | null;
  bootId: string;
  // Set once the wait was seen to run out, so a later reboot does not restart it.
  expired?: true;
}

export interface PasswordAttemptRepository {
  get(): Promise<PasswordAttemptState>;
  save(state: PasswordAttemptState): Promise<void>;
  clear(): Promise<void>;
}

const EMPTY: PasswordAttemptState = { failures: 0, lockedAtElapsed: null, bootId: '' };

// Kept in the keychain so wiping general storage does not reset the counter.
export class SecurePasswordAttemptRepository implements PasswordAttemptRepository {
  constructor(
    private readonly secureStore: SecureStore,
    private readonly key: SecureKey = SecureKey.PASSWORD_ATTEMPTS,
  ) {}

  async get(): Promise<PasswordAttemptState> {
    const raw = await this.secureStore.getItem(this.key);

    if (!raw) {
      return EMPTY;
    }

    try {
      const parsed = JSON.parse(raw) as Partial<PasswordAttemptState>;

      const anchored = typeof parsed.bootId === 'string' && typeof parsed.lockedAtElapsed === 'number';

      return {
        failures: Number.isInteger(parsed.failures) && parsed.failures! > 0 ? parsed.failures! : 0,
        lockedAtElapsed: anchored ? parsed.lockedAtElapsed! : null,
        bootId: anchored ? parsed.bootId! : '',
        ...(parsed.expired === true && { expired: true as const }),
      };
    }
    catch {
      return EMPTY;
    }
  }

  save(state: PasswordAttemptState): Promise<void> {
    return this.secureStore.setItem(this.key, JSON.stringify(state));
  }

  clear(): Promise<void> {
    return this.secureStore.removeItem(this.key);
  }
}
