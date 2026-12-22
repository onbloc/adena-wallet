import { AppError, AppErrorCode, isAppError } from '../core/errors';
import { deviceClock, MonotonicClock } from '../infrastructure/clock/monotonic-clock';
import { PasswordAttemptRepository, PasswordAttemptState } from '../repositories/password-attempt.repository';
import { SerialQueue } from '../utils/serial-queue';

export const FREE_PASSWORD_ATTEMPTS = 4;
const BASE_DELAY_MS = 30 * 1000;
const MAX_DELAY_MS = 60 * 60 * 1000;

// Back-off after the free attempts: 30 s, doubling, capped at one hour.
export const delayAfter = (failures: number): number => {
  if (failures <= FREE_PASSWORD_ATTEMPTS) {
    return 0;
  }

  return Math.min(BASE_DELAY_MS * 2 ** (failures - FREE_PASSWORD_ATTEMPTS - 1), MAX_DELAY_MS);
};

const formatWait = (ms: number): string => {
  const seconds = Math.ceil(ms / 1000);

  return seconds < 60 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`;
};

// Shared by every limiter in the JS runtime: the main app and each inject sheet build their own container.
const attemptQueue = new SerialQueue();

// One persisted attempt limit for every password check (unlock, reveal, remove, settings, inject sheet).
export class PasswordAttemptLimiter {
  constructor(
    private readonly repository: PasswordAttemptRepository,
    private readonly clock: MonotonicClock = deviceClock,
  ) {}

  // A record the clock cannot be compared with (e.g. after a reboot) restarts the full wait, also for a
  // wait that ran out unseen. An expiry is kept only by an attempt that ends in a non-password error.
  async remainingMs(): Promise<number> {
    const { failures, lockedAtElapsed, bootId, expired } = await this.repository.get();
    const delay = delayAfter(failures);

    if (delay === 0 || expired) {
      return 0;
    }

    const now = this.readClock();

    if (lockedAtElapsed !== null && bootId === now.bootId && now.lockedAtElapsed >= lockedAtElapsed) {
      return Math.max(0, delay - (now.lockedAtElapsed - lockedAtElapsed));
    }

    await this.repository.save({ failures, ...now });
    return delay;
  }

  // Wait check, password check and failure update run as one queued step, so overlapping
  // attempts each see the failures recorded before them.
  run<T>(check: () => Promise<T>): Promise<T> {
    return attemptQueue.run(() => this.attempt(check));
  }

  private async attempt<T>(check: () => Promise<T>): Promise<T> {
    const remaining = await this.remainingMs();

    if (remaining > 0) {
      throw new AppError(AppErrorCode.PASSWORD_ATTEMPTS_EXCEEDED, `Too many attempts. Try again in ${formatWait(remaining)}.`);
    }

    // Counted as a failure before the slow check, so a reader elsewhere (or a killed process) cannot get a free guess.
    const stored = await this.repository.get();
    // Any wait on it has run out here. Marked in the rollback state only, to add no keychain write.
    const before: PasswordAttemptState = delayAfter(stored.failures) > 0 ? { ...stored, expired: true } : stored;
    const pending = { failures: before.failures + 1, ...this.readClock() };

    await this.repository.save(pending);

    try {
      const result = await check();

      await this.reset();
      return result;
    }
    catch (error) {
      if (!isAppError(error, AppErrorCode.INVALID_PASSWORD)) {
        await this.undo(pending, before);
      }

      throw error;
    }
  }

  async reset(): Promise<void> {
    const state = await this.repository.get();

    if (state.failures > 0 || state.lockedAtElapsed !== null) {
      await this.repository.clear();
    }
  }

  // Not a password failure: restores the earlier state unless another attempt changed it since.
  private async undo(pending: PasswordAttemptState, before: PasswordAttemptState): Promise<void> {
    const current = await this.repository.get();

    if (current.failures === pending.failures && current.lockedAtElapsed === pending.lockedAtElapsed && current.bootId === pending.bootId) {
      await this.repository.save(before);
    }
  }

  private readClock(): { lockedAtElapsed: number; bootId: string } {
    // elapsedMs() first: it decides which clock the boot id belongs to.
    const lockedAtElapsed = this.clock.elapsedMs();

    return { lockedAtElapsed, bootId: this.clock.bootId() };
  }
}
