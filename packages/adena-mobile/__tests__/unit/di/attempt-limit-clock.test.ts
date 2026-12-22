import { AppErrorCode, isAppError } from '../../../src/core/errors';
import { FREE_PASSWORD_ATTEMPTS } from '../../../src/services/password-attempt-limiter';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const BACKUP_PASSWORD = 'violet orbit lantern 42';

const codeOf = async (run: () => unknown) => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

// Both limiters of a container, each locked after the free attempts.
const lockBoth = async () => {
  const clock = { now: 1_000_000, boot: 'boot-1', elapsedMs: () => clock.now, bootId: () => clock.boot };
  const { container, cloudBackupStore } = createTestContainer({ clock });
  const { walletService, cloudBackupService } = container;

  await walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  await cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
  const fileName = [...cloudBackupStore.files.keys()][0];

  walletService.lock();

  for (let attempt = 0; attempt <= FREE_PASSWORD_ATTEMPTS; attempt += 1) {
    await catchError(() => walletService.unlock('wrong password'));
    await catchError(() => cloudBackupService.openBackup(fileName, 'wrong password'));
  }

  const attempts = [
    () => walletService.unlock(TEST_PASSWORD),
    () => cloudBackupService.openBackup(fileName, BACKUP_PASSWORD),
  ];

  return { clock, attempts };
};

describe('password waits of the wallet and backup limiters', () => {
  it('both follow the injected clock', async () => {
    const { clock, attempts } = await lockBoth();

    for (const attempt of attempts) {
      expect(await codeOf(attempt)).toBe(AppErrorCode.PASSWORD_ATTEMPTS_EXCEEDED);
    }

    clock.now += 30_000;

    for (const attempt of attempts) {
      await expect(attempt()).resolves.not.toThrow();
    }
  });

  it('both restart once after a reboot and then run out', async () => {
    const { clock, attempts } = await lockBoth();

    Object.assign(clock, { boot: 'boot-2', now: 500 });

    for (const attempt of attempts) {
      expect(await codeOf(attempt)).toBe(AppErrorCode.PASSWORD_ATTEMPTS_EXCEEDED);
    }

    clock.now += 29_000;

    for (const attempt of attempts) {
      expect(await codeOf(attempt)).toBe(AppErrorCode.PASSWORD_ATTEMPTS_EXCEEDED);
    }

    clock.now += 1_000;

    for (const attempt of attempts) {
      await expect(attempt()).resolves.not.toThrow();
    }
  });
});
