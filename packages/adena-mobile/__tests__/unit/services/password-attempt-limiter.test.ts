import { AppError, isAppError } from '../../../src/core/errors';
import { createDeviceClock } from '../../../src/infrastructure/clock/monotonic-clock';
import * as monotonicClockModule from '../../../src/native/NativeAdenaMonotonicClock';
import { PasswordAttemptRepository, PasswordAttemptState, SecurePasswordAttemptRepository } from '../../../src/repositories/password-attempt.repository';
import { MemorySecureStore } from '../../../src/security/memory-secure-store';
import { SecureKey } from '../../../src/security/secure-keys';
import { delayAfter, FREE_PASSWORD_ATTEMPTS, PasswordAttemptLimiter } from '../../../src/services/password-attempt-limiter';
import { catchError } from '../../helpers/service-fakes';

class MemoryAttemptRepository implements PasswordAttemptRepository {
  state: PasswordAttemptState = { failures: 0, lockedAtElapsed: null, bootId: '' };
  clear = jest.fn(async () => {
    this.state = { failures: 0, lockedAtElapsed: null, bootId: '' };
  });

  async get(): Promise<PasswordAttemptState> {
    return this.state;
  }

  async save(state: PasswordAttemptState): Promise<void> {
    this.state = state;
  }
}

const wrongPassword = async (): Promise<never> => {
  throw new AppError('INVALID_PASSWORD');
};

const fakeClock = (start = 1_000_000, boot = 'boot-1') => {
  const clock = { now: start, boot, elapsedMs: () => clock.now, bootId: () => clock.boot };

  return clock;
};

const setup = () => {
  const clock = fakeClock();
  const repository = new MemoryAttemptRepository();

  return { clock, repository, limiter: new PasswordAttemptLimiter(repository, clock) };
};

const MINUTE = 60 * 1000;
const LOCKED = FREE_PASSWORD_ATTEMPTS + 1;

const fail = (limiter: PasswordAttemptLimiter, times: number) =>
  Array.from({ length: times }).reduce<Promise<unknown>>(previous => previous.then(() => catchError(() => limiter.run(wrongPassword))), Promise.resolve());

describe('delayAfter', () => {
  it('is free for the first attempts, then doubles from 30s and caps at an hour', () => {
    expect(delayAfter(0)).toBe(0);
    expect(delayAfter(FREE_PASSWORD_ATTEMPTS)).toBe(0);
    expect(delayAfter(FREE_PASSWORD_ATTEMPTS + 1)).toBe(30_000);
    expect(delayAfter(FREE_PASSWORD_ATTEMPTS + 3)).toBe(120_000);
    expect(delayAfter(FREE_PASSWORD_ATTEMPTS + 8)).toBe(60 * 60 * 1000);
    expect(delayAfter(1000)).toBe(60 * 60 * 1000);
  });
});

describe('PasswordAttemptLimiter', () => {
  it('has no wait on a clean state', async () => {
    const { limiter } = setup();

    await expect(limiter.remainingMs()).resolves.toBe(0);
  });

  it('returns the check result and clears earlier failures on success', async () => {
    const { limiter, repository } = setup();

    await fail(limiter, 2);
    expect(repository.state.failures).toBe(2);
    await expect(limiter.run(async () => 'ok')).resolves.toBe('ok');
    expect(repository.state).toEqual({ failures: 0, lockedAtElapsed: null, bootId: '' });
  });

  it('skips the storage write when there is nothing to reset', async () => {
    const { limiter, repository } = setup();

    await limiter.reset();
    expect(repository.clear).not.toHaveBeenCalled();
    repository.state = { failures: 0, lockedAtElapsed: 5, bootId: 'boot-1' };
    await limiter.reset();
    expect(repository.clear).toHaveBeenCalledTimes(1);
  });

  it('only counts wrong passwords as failures', async () => {
    const { limiter, repository } = setup();
    const other = await catchError(() => limiter.run(async () => {
      throw new AppError('STORAGE_ERROR');
    }));
    const plain = await catchError(() => limiter.run(async () => {
      throw new Error('boom');
    }));

    expect(isAppError(other, 'STORAGE_ERROR')).toBe(true);
    expect(plain).toEqual(new Error('boom'));
    expect(repository.state.failures).toBe(0);
  });

  it('allows the free attempts without waiting, then locks for 30 seconds', async () => {
    const { limiter, clock } = setup();

    await fail(limiter, FREE_PASSWORD_ATTEMPTS);
    await expect(limiter.remainingMs()).resolves.toBe(0);
    await fail(limiter, 1);
    await expect(limiter.remainingMs()).resolves.toBe(30_000);

    const check = jest.fn(async () => 'ok');
    const blocked = await catchError(() => limiter.run(check));

    expect(isAppError(blocked, 'PASSWORD_ATTEMPTS_EXCEEDED')).toBe(true);
    expect((blocked as Error).message).toBe('Too many attempts. Try again in 30 seconds.');
    expect(check).not.toHaveBeenCalled();

    clock.now += 29_500;
    expect(((await catchError(() => limiter.run(check))) as Error).message).toContain('1 seconds');
    clock.now += 500;
    await expect(limiter.run(check)).resolves.toBe('ok');
  });

  it('doubles the wait and reports minutes', async () => {
    const { limiter, clock, repository } = setup();

    await fail(limiter, FREE_PASSWORD_ATTEMPTS + 1);
    clock.now += 30_000;
    await fail(limiter, 1);
    expect(repository.state.lockedAtElapsed).toBe(clock.now);
    expect(((await catchError(() => limiter.run(wrongPassword))) as Error).message).toBe('Too many attempts. Try again in 1 minutes.');
    clock.now += 60_000;
    await fail(limiter, 1);
    expect(((await catchError(() => limiter.run(wrongPassword))) as Error).message).toBe('Too many attempts. Try again in 2 minutes.');
    // A blocked attempt is not counted as another failure.
    expect(repository.state.failures).toBe(FREE_PASSWORD_ATTEMPTS + 3);
  });

  it('serializes attempts across limiter instances, so a second container cannot guess during the check', async () => {
    const { clock, repository, limiter } = setup();
    const other = new PasswordAttemptLimiter(repository, clock);
    let release: () => void = () => undefined;
    const slowWrong = () => new Promise<never>((_, reject) => {
      release = () => reject(new AppError('INVALID_PASSWORD'));
    });
    const otherCheck = jest.fn(wrongPassword);

    repository.state = { failures: FREE_PASSWORD_ATTEMPTS, lockedAtElapsed: null, bootId: '' };
    const first = catchError(() => limiter.run(slowWrong));
    const second = catchError(() => other.run(otherCheck));

    await new Promise(resolve => setTimeout(resolve, 0));
    release();
    await first;
    expect(isAppError(await second, 'PASSWORD_ATTEMPTS_EXCEEDED')).toBe(true);
    expect(otherCheck).not.toHaveBeenCalled();
    expect(repository.state.failures).toBe(FREE_PASSWORD_ATTEMPTS + 1);
  });

  it('records the failure before the check runs and undoes it on success', async () => {
    const { limiter, repository } = setup();
    let seen: PasswordAttemptState | undefined;

    await limiter.run(async () => {
      seen = repository.state;
      return 'ok';
    });
    // Another JS runtime reading during the check already sees this attempt counted.
    expect(seen?.failures).toBe(1);
    expect(repository.state).toEqual({ failures: 0, lockedAtElapsed: null, bootId: '' });
  });
});

// Every way the stored record can stop matching the clock restarts the full wait once; it must then run out.
describe('PasswordAttemptLimiter after the record stops matching the clock', () => {
  const runsOut = async (limiter: PasswordAttemptLimiter, pass: (ms: number) => void, delay = 30_000) => {
    await expect(limiter.remainingMs()).resolves.toBe(delay);
    pass(delay / 3);
    await expect(limiter.remainingMs()).resolves.toBe(delay - delay / 3);
    pass(delay / 3);
    await expect(limiter.remainingMs()).resolves.toBe(delay / 3);
    pass(delay / 3);
    await expect(limiter.remainingMs()).resolves.toBe(0);
    await expect(limiter.run(async () => 'ok')).resolves.toBe('ok');
  };

  it.each([
    ['a reboot with a smaller reading', (clock: ReturnType<typeof fakeClock>) => Object.assign(clock, { boot: 'boot-2', now: 10 })],
    ['a reboot with a larger reading', (clock: ReturnType<typeof fakeClock>) => Object.assign(clock, { boot: 'boot-2', now: 90 * MINUTE })],
    ['a reading that went back', (clock: ReturnType<typeof fakeClock>) => Object.assign(clock, { now: 10 })],
    ['a boot id that became unreadable', (clock: ReturnType<typeof fakeClock>) => Object.assign(clock, { boot: '' })],
  ])('after %s', async (_name, change) => {
    const { limiter, clock } = setup();

    await fail(limiter, LOCKED);
    clock.now += 20_000;
    change(clock);
    await runsOut(limiter, (ms) => {
      clock.now += ms;
    });
  });

  it('with no boot id at all: a smaller reading restarts, otherwise it counts down', async () => {
    const { limiter, clock } = setup();

    clock.boot = '';
    await fail(limiter, LOCKED);
    clock.now += 10_000;
    await expect(limiter.remainingMs()).resolves.toBe(20_000);
    clock.now = 10;
    await runsOut(limiter, (ms) => {
      clock.now += ms;
    });
  });

  it.each([
    ['an expired', 1],
    ['a far future', Number.MAX_SAFE_INTEGER],
  ])('for an older record with %s deadline, also when retried while waiting', async (_name, lockedUntil) => {
    const secureStore = new MemorySecureStore();
    const clock = fakeClock();
    const limiter = new PasswordAttemptLimiter(new SecurePasswordAttemptRepository(secureStore), clock);

    await secureStore.setItem(SecureKey.PASSWORD_ATTEMPTS, JSON.stringify({ failures: LOCKED, lockedUntil }));
    expect(isAppError(await catchError(() => limiter.run(async () => 'ok')), 'PASSWORD_ATTEMPTS_EXCEEDED')).toBe(true);
    clock.now += 29_000;
    expect(isAppError(await catchError(() => limiter.run(async () => 'ok')), 'PASSWORD_ATTEMPTS_EXCEEDED')).toBe(true);
    clock.now += 1_000;
    await expect(limiter.run(async () => 'ok')).resolves.toBe('ok');
  });

  it('runs out the one-hour cap after a reboot', async () => {
    const { limiter, clock, repository } = setup();

    repository.state = { failures: 1000, lockedAtElapsed: 5, bootId: 'earlier' };
    await runsOut(limiter, (ms) => {
      clock.now += ms;
    }, 60 * MINUTE);
  });

  it('adds no wait while attempts are free', async () => {
    const { limiter, clock, repository } = setup();

    await fail(limiter, FREE_PASSWORD_ATTEMPTS);
    clock.boot = 'boot-2';
    await expect(limiter.remainingMs()).resolves.toBe(0);
    expect(repository.state.bootId).toBe('boot-1');
  });
});

describe('PasswordAttemptLimiter once a wait has run out', () => {
  const storageError = async (): Promise<never> => {
    throw new AppError('STORAGE_ERROR');
  };

  const setupSecure = async () => {
    const clock = fakeClock();
    const repository = new SecurePasswordAttemptRepository(new MemorySecureStore());
    const limiter = new PasswordAttemptLimiter(repository, clock);
    const reboot = () => Object.assign(clock, { boot: 'boot-2', now: 10 });

    await fail(limiter, LOCKED);
    clock.now += 30_000;
    return { clock, repository, limiter, reboot };
  };

  // An attempt that ends in another error sees the expiry and leaves the failure count alone.
  const observe = (limiter: PasswordAttemptLimiter) => catchError(() => limiter.run(storageError));

  it('does not restart it on a reboot', async () => {
    const { limiter, repository, reboot } = await setupSecure();

    expect(isAppError(await observe(limiter), 'STORAGE_ERROR')).toBe(true);
    reboot();
    await expect(limiter.remainingMs()).resolves.toBe(0);
    expect((await repository.get()).failures).toBe(LOCKED);
    await expect(limiter.run(async () => 'ok')).resolves.toBe('ok');
  });

  it('starts the next, longer wait on the following wrong password', async () => {
    const { limiter, repository, reboot } = await setupSecure();

    await observe(limiter);
    reboot();
    await fail(limiter, 1);
    expect((await repository.get()).failures).toBe(LOCKED + 1);
    await expect(limiter.remainingMs()).resolves.toBe(60_000);
  });

  // Each keychain write replaces the record, so checking expiry must not add one before the password check.
  it('writes once before the password check and keeps the count when rolling back', async () => {
    const { limiter, repository } = await setupSecure();
    const save = jest.spyOn(repository, 'save');
    let savesBeforeCheck = 0;

    await catchError(() => limiter.run(async () => {
      savesBeforeCheck = save.mock.calls.length;
      return storageError();
    }));

    expect(savesBeforeCheck).toBe(1);
    expect(await repository.get()).toMatchObject({ failures: LOCKED, expired: true });
  });

  it('marks nothing while attempts are still free', async () => {
    const repository = new SecurePasswordAttemptRepository(new MemorySecureStore());
    const limiter = new PasswordAttemptLimiter(repository, fakeClock());

    await fail(limiter, FREE_PASSWORD_ATTEMPTS);
    await catchError(() => limiter.run(storageError));
    expect(await repository.get()).toMatchObject({ failures: FREE_PASSWORD_ATTEMPTS });
    expect(await repository.get()).not.toHaveProperty('expired');
  });

  it('restarts once when the device rebooted before any attempt saw it run out', async () => {
    const { clock, limiter, reboot } = await setupSecure();

    reboot();
    await expect(limiter.remainingMs()).resolves.toBe(30_000);
    clock.now += 30_000;
    await expect(limiter.remainingMs()).resolves.toBe(0);
  });
});

describe('PasswordAttemptLimiter on the device clock', () => {
  let elapsed: number;

  const lockedLimiter = async (clock = createDeviceClock(), repository = new MemoryAttemptRepository()) => {
    const limiter = new PasswordAttemptLimiter(repository, clock);

    await fail(limiter, LOCKED);
    return { limiter, repository };
  };

  beforeEach(() => {
    elapsed = 500_000;
    jest.useFakeTimers({ now: 1_000_000 });
    jest.spyOn(monotonicClockModule.default!, 'elapsedRealtimeMs').mockImplementation(() => elapsed);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('ignores the wall clock in both directions', async () => {
    const { limiter } = await lockedLimiter();

    jest.setSystemTime(Date.now() + 24 * 60 * MINUTE);
    await expect(limiter.remainingMs()).resolves.toBe(30_000);
    jest.setSystemTime(Date.now() - 48 * 60 * MINUTE);
    await expect(limiter.remainingMs()).resolves.toBe(30_000);
    elapsed += 30_000;
    await expect(limiter.remainingMs()).resolves.toBe(0);
  });

  it.each([
    ['is missing', () => jest.replaceProperty(monotonicClockModule, 'default', null)],
    ['fails', () => jest.mocked(monotonicClockModule.default!.elapsedRealtimeMs).mockImplementation(() => {
      throw new Error('no clock');
    })],
  ])('waits and releases on the process clock when the native module %s, once more per process', async (_name, breakClock) => {
    breakClock();
    const { limiter, repository } = await lockedLimiter();

    await expect(limiter.remainingMs()).resolves.toBe(30_000);
    jest.advanceTimersByTime(10_000);
    await expect(limiter.remainingMs()).resolves.toBe(20_000);

    const restarted = new PasswordAttemptLimiter(repository, createDeviceClock());

    await expect(restarted.remainingMs()).resolves.toBe(30_000);
    jest.advanceTimersByTime(29_000);
    await expect(restarted.remainingMs()).resolves.toBe(1_000);
    jest.advanceTimersByTime(1_000);
    await expect(restarted.remainingMs()).resolves.toBe(0);
  });

  it('restarts once when the native clock stops working, and does not switch back', async () => {
    const { limiter } = await lockedLimiter();
    const read = jest.mocked(monotonicClockModule.default!.elapsedRealtimeMs);

    read.mockImplementationOnce(() => {
      throw new Error('no clock');
    });
    await expect(limiter.remainingMs()).resolves.toBe(30_000);
    jest.advanceTimersByTime(30_000);
    await expect(limiter.remainingMs()).resolves.toBe(0);
  });

  it('still runs out when the native boot id is not a string', async () => {
    jest.spyOn(monotonicClockModule.default!, 'bootId').mockReturnValue(undefined as never);
    const repository = new SecurePasswordAttemptRepository(new MemorySecureStore());
    const limiter = new PasswordAttemptLimiter(repository, createDeviceClock());

    await fail(limiter, LOCKED);
    elapsed += 30_000;
    await expect(limiter.remainingMs()).resolves.toBe(0);
  });

  it.each([
    ['fails after the first read', ['boot-a', null, 'boot-a', null]],
    ['fails on the first read', [null, 'boot-a', null, 'boot-a']],
  ])('keeps one boot id for the process when the native one %s', async (_name, reads) => {
    let call = 0;

    jest.spyOn(monotonicClockModule.default!, 'bootId').mockImplementation(() => {
      const bootId = reads[call++ % reads.length];

      if (bootId === null) {
        throw new Error('unreadable');
      }

      return bootId;
    });
    const { limiter } = await lockedLimiter();

    for (const remaining of [20_000, 10_000, 0]) {
      elapsed += 10_000;
      await expect(limiter.remainingMs()).resolves.toBe(remaining);
    }
  });

  it('is the same clock for every limiter in the runtime', async () => {
    jest.replaceProperty(monotonicClockModule, 'default', null);
    const repository = new MemoryAttemptRepository();
    const first = new PasswordAttemptLimiter(repository);
    const second = new PasswordAttemptLimiter(repository);

    await fail(first, LOCKED);
    jest.advanceTimersByTime(10_000);
    await expect(second.remainingMs()).resolves.toBe(20_000);
    await expect(first.remainingMs()).resolves.toBe(20_000);
  });
});
