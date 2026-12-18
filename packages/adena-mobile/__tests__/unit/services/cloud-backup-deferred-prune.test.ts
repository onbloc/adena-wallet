import { AppError, AppErrorCode } from '../../../src/core/errors';
import { StorageKey } from '../../../src/migration/storage-keys';
import { backupFileName, backupVersionFileName, parseBackupFileName } from '../../../src/repositories/cloud-backup/cloud-backup-store';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const BACKUP_PASSWORD = 'violet orbit lantern 42';
const OTHER_PASSWORD = 'quiet meadow trumpet 7';

type Env = ReturnType<typeof createTestContainer>;
type Store = Env['cloudBackupStore'];

const revisionsIn = (store: Store): number[] =>
  [...store.files.values()].map(file => JSON.parse(file.contents).revision as number).sort((a, b) => a - b);

const nameOf = (store: Store, revision: number): string =>
  [...store.files.keys()].find(name => parseBackupFileName(name)?.revision === revision)!;

const create = (env: Pick<Env, 'container'>, walletPassword = TEST_PASSWORD) => env.container.cloudBackupService.createBackup({
  walletPassword,
  backupPassword: BACKUP_PASSWORD,
  confirmPassword: BACKUP_PASSWORD,
});

// Pruning after a status check runs on the backup queue without holding up the check.
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 10));

const check = async (backup: Env['container']['cloudBackupService']) => {
  const status = await backup.getStatus();

  await settle();
  return status;
};

const waitFor = async (condition: () => boolean): Promise<void> => {
  for (let tries = 0; !condition() && tries < 500; tries += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
};

// iCloud-style store; revisions 1 and 2 are uploaded and revision 3 is written but still uploading.
// `beforeThird` adds files the third write then sees.
const setup = async (beforeThird?: (store: Store, backupId: string) => void) => {
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const env = createTestContainer({ now, cloudBackup: { backgroundUploads: true } });
  const backup = env.container.cloudBackupService;
  const store = env.cloudBackupStore;
  const tick = (): void => {
    clock += 1000;
  };

  await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

  for (const revision of [1, 2]) {
    tick();
    await create(env);
    store.finishUpload(nameOf(store, revision));
    expect(await backup.getStatus()).not.toHaveProperty('uploading');
  }

  beforeThird?.(store, parseBackupFileName(nameOf(store, 1))!.backupId);
  tick();
  expect(await create(env)).toMatchObject({ uploading: {} });

  return { ...env, backup, store, now, tick };
};

describe('CloudBackupService pruning after a deferred upload', () => {
  afterEach(() => jest.restoreAllMocks());

  it('prunes the versions a write replaced once a later status check confirms its upload', async () => {
    const { backup, store } = await setup();

    expect(revisionsIn(store)).toEqual([1, 2, 3]);
    // Never before the new version is uploaded.
    expect(await check(backup)).toMatchObject({ uploading: {} });
    expect(revisionsIn(store)).toEqual([1, 2, 3]);

    store.finishUpload(nameOf(store, 3));
    const status = await check(backup);

    expect(status).toMatchObject({ kind: 'backedUp', fileName: nameOf(store, 3) });
    expect(status).not.toHaveProperty('uploading');
    // The replaced version stays as the fallback.
    expect(revisionsIn(store)).toEqual([2, 3]);
  });

  it('prunes when the upload is confirmed on a later launch', async () => {
    const { store, secureStore, keyValueStore, now } = await setup();
    // The upload finished while the app was closed: a new store has no pending upload.
    const relaunched = createTestContainer({ now, cloudBackup: { files: store.files, backgroundUploads: true }, relaunch: { secureStore, keyValueStore } });

    expect(await check(relaunched.container.cloudBackupService)).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([2, 3]);
  });

  it('keeps every version while the upload fails, and prunes once it succeeds', async () => {
    const { backup, store } = await setup();
    const quota = new AppError(AppErrorCode.CLOUD_BACKUP_QUOTA, 'iCloud storage is full');

    store.failUpload(nameOf(store, 3), quota);
    expect(await check(backup)).toMatchObject({ uploading: { error: quota } });
    jest.spyOn(store, 'uploadStatus').mockRejectedValueOnce(new AppError(AppErrorCode.NETWORK_ERROR));
    expect(await check(backup)).toMatchObject({ uploading: {} });
    expect(revisionsIn(store)).toEqual([1, 2, 3]);

    store.finishUpload(nameOf(store, 3));
    expect(await check(backup)).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([2, 3]);
  });

  it('retries a removal that failed on a later status check, without failing the check', async () => {
    const { backup, store, keyValueStore } = await setup();

    store.finishUpload(nameOf(store, 3));
    jest.spyOn(store, 'remove').mockRejectedValueOnce(new AppError(AppErrorCode.NETWORK_ERROR));
    expect(await check(backup)).toMatchObject({ kind: 'backedUp' });
    expect(revisionsIn(store)).toEqual([1, 2, 3]);
    jest.restoreAllMocks();

    expect(await check(backup)).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([2, 3]);
    // Nothing is left to prune, so later checks remove nothing.
    expect(JSON.parse(keyValueStore.getString(StorageKey.CLOUD_BACKUP)!)).not.toHaveProperty('previousFiles');
    const remove = jest.spyOn(store, 'remove');

    await check(backup);
    expect(remove).not.toHaveBeenCalled();
  });

  it('treats a version already gone as pruned', async () => {
    const { backup, store, keyValueStore } = await setup();

    store.finishUpload(nameOf(store, 3));
    store.files.delete(nameOf(store, 1));
    const remove = jest.spyOn(store, 'remove');

    await check(backup);
    await check(backup);
    expect(remove).not.toHaveBeenCalled();
    expect(revisionsIn(store)).toEqual([2, 3]);
    expect(JSON.parse(keyValueStore.getString(StorageKey.CLOUD_BACKUP)!)).not.toHaveProperty('previousFiles');

    // Removed between its read and its removal: still counted as pruned.
    const next = await setup();

    next.store.finishUpload(nameOf(next.store, 3));
    const raced = jest.spyOn(next.store, 'remove').mockRejectedValueOnce(new AppError(AppErrorCode.BACKUP_NOT_FOUND));

    await check(next.backup);
    await check(next.backup);
    expect(raced).toHaveBeenCalledTimes(1);
    expect(JSON.parse(next.keyValueStore.getString(StorageKey.CLOUD_BACKUP)!)).not.toHaveProperty('previousFiles');
  });

  it('prunes a write that timed out but landed, once it is adopted and uploaded', async () => {
    const { backup, store, tick, keyValueStore } = await setup();

    store.finishUpload(nameOf(store, 3));
    await check(backup);
    expect(revisionsIn(store)).toEqual([2, 3]);

    const write = store.write.bind(store);

    jest.spyOn(store, 'write').mockImplementationOnce(async (name, contents) => {
      await write(name, contents);
      throw new AppError(AppErrorCode.NETWORK_ERROR, 'iCloud did not respond. Try again.');
    });
    tick();
    await expect(backup.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD }))
      .rejects.toMatchObject({ code: AppErrorCode.NETWORK_ERROR });
    expect(keyValueStore.getString(StorageKey.CLOUD_BACKUP_PENDING_WRITE)).toBeDefined();

    expect(await check(backup)).toMatchObject({ uploading: {} });
    expect(keyValueStore.getString(StorageKey.CLOUD_BACKUP_PENDING_WRITE)).toBeUndefined();
    expect(revisionsIn(store)).toEqual([2, 3, 4]);

    store.finishUpload(nameOf(store, 4));
    expect(await check(backup)).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([3, 4]);
  });

  it('leaves the newest version alone when a newer write replaced the record before the confirmation', async () => {
    const env = await setup();
    const { backup, store, tick } = env;

    tick();
    await create(env);
    expect(revisionsIn(store)).toEqual([1, 2, 3, 4]);

    // Only the older write is uploaded; the record is the newer one, which still waits.
    store.finishUpload(nameOf(store, 3));
    expect(await check(backup)).toMatchObject({ uploading: {} });
    expect(revisionsIn(store)).toEqual([1, 2, 3, 4]);

    store.finishUpload(nameOf(store, 4));
    expect(await check(backup)).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([3, 4]);
  });

  it('returns without waiting for a write in progress, which then keeps its versions', async () => {
    const env = await setup();
    const { backup, store, tick } = env;
    const third = nameOf(store, 3);
    const write = store.write.bind(store);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const spy = jest.spyOn(store, 'write').mockImplementationOnce(async (name, contents) => {
      await held;
      return write(name, contents);
    });

    tick();
    const writing = create(env);

    await waitFor(() => spy.mock.calls.length > 0);
    store.finishUpload(third);
    let status: Awaited<ReturnType<typeof backup.getStatus>> | undefined;

    void backup.getStatus().then((result) => {
      status = result;
    });
    await waitFor(() => status !== undefined);
    // The check reports the record it read, not one a write finished while it waited.
    expect(status).toMatchObject({ kind: 'backedUp', fileName: third });
    expect(status).not.toHaveProperty('uploading');
    // Nothing is removed while the write is in flight.
    expect(revisionsIn(store)).toEqual([1, 2, 3]);

    release();
    await writing;
    await settle();
    // The queued pruning finds the record replaced and leaves the versions to the newer write.
    expect(revisionsIn(store)).toEqual([1, 2, 3, 4]);

    store.finishUpload(nameOf(store, 4));
    expect(await check(backup)).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([3, 4]);
  });

  it('stops removing once a restore or reset replaces the record mid-way', async () => {
    for (const replace of ['reset', 'restore', 'reset while choosing the fallback'] as const) {
      let copy = '';
      const { backup, store, keyValueStore } = await setup((cloud, backupId) => {
        copy = backupVersionFileName(backupId, 1, 'cd'.repeat(8));
        cloud.files.set(copy, { ...cloud.files.get(nameOf(cloud, 1))! });
      });
      const first = nameOf(store, 1);
      const remove = store.remove.bind(store);
      const read = store.read.bind(store);
      let replaced = false;
      const replaceRecord = (): void => {
        replaced = true;

        if (replace === 'restore') {
          const record = JSON.parse(keyValueStore.getString(StorageKey.CLOUD_BACKUP)!);

          keyValueStore.setString(StorageKey.CLOUD_BACKUP, JSON.stringify({ ...record, fileName: nameOf(store, 2), revision: 2, uploading: true, previousFiles: undefined }));
        }
        else {
          keyValueStore.remove(StorageKey.CLOUD_BACKUP);
        }
      };
      const spy = jest.spyOn(store, 'remove').mockImplementation(async (name) => {
        await remove(name);

        if (replace !== 'reset while choosing the fallback') {
          replaceRecord();
        }
      });

      jest.spyOn(store, 'read').mockImplementation(async (name) => {
        const contents = await read(name);

        if (replace === 'reset while choosing the fallback' && !replaced && [first, copy].includes(name)) {
          replaceRecord();
        }

        return contents;
      });

      store.finishUpload(nameOf(store, 3));
      await check(backup);

      expect(spy).toHaveBeenCalledTimes(replace === 'reset while choosing the fallback' ? 0 : 1);
      expect([first, copy].filter(name => store.files.has(name))).toHaveLength(replace === 'reset while choosing the fallback' ? 2 : 1);
      jest.restoreAllMocks();
    }
  });

  it('removes nothing and keeps the list while the new version does not read back as written', async () => {
    for (const damage of ['tampered', 'corrupted', 'unreachable'] as const) {
      const { backup, store, keyValueStore } = await setup();
      const third = nameOf(store, 3);
      const record = keyValueStore.getString(StorageKey.CLOUD_BACKUP);

      if (damage === 'unreachable') {
        jest.spyOn(store, 'read').mockImplementation(async (name) => {
          throw new AppError(name === third ? AppErrorCode.NETWORK_ERROR : AppErrorCode.BACKUP_NOT_FOUND);
        });
        jest.spyOn(store, 'list').mockResolvedValue([...store.files.keys()].map(name => ({ name, modifiedAt: 1 })));
      }
      else {
        store.files.set(third, { ...store.files.get(third)!, contents: damage === 'tampered' ? store.files.get(nameOf(store, 2))!.contents : '{' });
      }

      store.finishUpload(third);
      const remove = jest.spyOn(store, 'remove');

      await check(backup).catch(() => undefined);
      expect(remove).not.toHaveBeenCalled();
      expect(store.files.size).toBe(3);
      expect(JSON.parse(keyValueStore.getString(StorageKey.CLOUD_BACKUP)!)).toMatchObject({ previousFiles: JSON.parse(record!).previousFiles });
      jest.restoreAllMocks();
    }
  });

  it('keeps a listed file that now holds a newer copy or another backup', async () => {
    let legacy = '';
    const { backup, store, now } = await setup((cloud, backupId) => {
      // An older install's single-file copy, as old as revision 1.
      legacy = backupFileName(backupId);
      cloud.files.set(legacy, { ...cloud.files.get(nameOf(cloud, 1))! });
    });
    const [first, second, third] = [1, 2, 3].map(revision => nameOf(store, revision));
    const other = createTestContainer({ now, cloudBackup: { files: new Map() } });

    await other.container.walletService.createWallet({ mnemonic: other.container.walletService.generateMnemonic(), password: OTHER_PASSWORD });
    await create(other, OTHER_PASSWORD);
    // Before the upload is confirmed, the older install rewrites its fixed name with revision 2,
    // and the first version's name ends up holding another wallet's backup.
    store.files.set(legacy, { ...store.files.get(second)! });
    store.files.set(first, { ...[...other.cloudBackupStore.files.values()][0] });

    store.finishUpload(third);
    await check(backup);

    expect(store.files.has(legacy)).toBe(true);
    expect(store.files.has(first)).toBe(true);
    // Neither is retried later.
    const remove = jest.spyOn(store, 'remove');

    await check(backup);
    expect(remove).not.toHaveBeenCalled();
  });

  it('keeps the last uploaded version when the one before the new write never uploaded', async () => {
    let clock = 1_700_000_000_000;
    const { container, cloudBackupStore: store } = createTestContainer({ now: () => clock, cloudBackup: { backgroundUploads: true } });
    const backup = container.cloudBackupService;
    const remove = jest.spyOn(store, 'remove');

    await container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

    // Revision 1 uploads, revision 2 fails to upload, revision 3 uploads.
    clock += 1000;
    await create({ container });
    store.finishUpload(nameOf(store, 1));
    await backup.getStatus();
    clock += 1000;
    await create({ container });
    store.failUpload(nameOf(store, 2), new AppError(AppErrorCode.CLOUD_BACKUP_QUOTA, 'iCloud storage is full'));
    clock += 1000;
    await create({ container });
    store.finishUpload(nameOf(store, 3));
    await check(backup);

    // Revision 2 is not a usable fallback, so revision 1 stays with it.
    expect(revisionsIn(store)).toEqual([1, 2, 3]);
    expect(remove).not.toHaveBeenCalled();
  });

  it('prunes once the previous version finishes uploading after the new one was confirmed', async () => {
    let clock = 1_700_000_000_000;
    const { container, cloudBackupStore: store, keyValueStore } = createTestContainer({ now: () => clock, cloudBackup: { backgroundUploads: true } });
    const backup = container.cloudBackupService;

    await container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

    // Revision 1 is uploaded, revision 2 is still uploading, and revision 3 uploads first.
    for (const revision of [1, 2, 3]) {
      clock += 1000;
      await create({ container });

      if (revision === 1) {
        store.finishUpload(nameOf(store, 1));
        await backup.getStatus();
      }
    }

    store.finishUpload(nameOf(store, 3));
    await check(backup);
    expect(revisionsIn(store)).toEqual([1, 2, 3]);
    expect(JSON.parse(keyValueStore.getString(StorageKey.CLOUD_BACKUP)!)).toHaveProperty('previousFiles');

    store.finishUpload(nameOf(store, 2));
    await check(backup);
    expect(revisionsIn(store)).toEqual([2, 3]);
    expect(JSON.parse(keyValueStore.getString(StorageKey.CLOUD_BACKUP)!)).not.toHaveProperty('previousFiles');
  });

  it('retries the pruning when the upload check of the previous version fails only now', async () => {
    const { backup, store, keyValueStore } = await setup();
    const second = nameOf(store, 2);
    const uploadStatus = store.uploadStatus.bind(store);

    store.finishUpload(nameOf(store, 3));
    jest.spyOn(store, 'uploadStatus').mockImplementation(async (name) => {
      if (name === second) {
        throw new AppError(AppErrorCode.NETWORK_ERROR);
      }

      return uploadStatus(name);
    });
    await check(backup);
    expect(revisionsIn(store)).toEqual([1, 2, 3]);
    expect(JSON.parse(keyValueStore.getString(StorageKey.CLOUD_BACKUP)!)).toHaveProperty('previousFiles');
    jest.restoreAllMocks();

    await check(backup);
    expect(revisionsIn(store)).toEqual([2, 3]);
    expect(JSON.parse(keyValueStore.getString(StorageKey.CLOUD_BACKUP)!)).not.toHaveProperty('previousFiles');
  });

  it('keeps the last uploaded version when the one before it disappears before the pruning', async () => {
    const { backup, store } = await setup();

    store.files.delete(nameOf(store, 2));
    store.finishUpload(nameOf(store, 3));
    await check(backup);

    expect(revisionsIn(store)).toEqual([1, 3]);
  });

  it('prunes only versions older than the fallback, never a fixed-name file', async () => {
    let legacy = '';
    const { backup, store } = await setup((cloud, backupId) => {
      // An older install's single-file copy, as old as revision 1.
      legacy = backupFileName(backupId);
      cloud.files.set(legacy, { ...cloud.files.get(nameOf(cloud, 1))! });
    });
    const first = nameOf(store, 1);
    const remove = jest.spyOn(store, 'remove');

    store.finishUpload(nameOf(store, 3));
    await check(backup);

    // Revision 2 is the fallback: the older versioned file goes, the fixed-name copy stays.
    expect(remove.mock.calls.map(([name]) => name)).toEqual([first]);
    expect(store.files.has(legacy)).toBe(true);
    expect(revisionsIn(store)).toEqual([1, 2, 3]);
  });

  it('never prunes another wallet\'s backup or a version that appeared after the write', async () => {
    const { backup, store, now } = await setup();
    const [first, second, third] = [1, 2, 3].map(revision => nameOf(store, revision));
    const backupId = parseBackupFileName(third)!.backupId;
    const other = createTestContainer({ now, cloudBackup: { files: store.files } });

    await other.container.walletService.createWallet({ mnemonic: other.container.walletService.generateMnemonic(), password: OTHER_PASSWORD });
    await create(other, OTHER_PASSWORD);
    await create(other, OTHER_PASSWORD);
    const otherFiles = [...store.files.keys()].filter(name => parseBackupFileName(name)?.backupId !== backupId);

    expect(otherFiles).toHaveLength(2);

    // A copy of an old revision written elsewhere after this device listed the versions.
    const late = backupVersionFileName(backupId, 1, 'ab'.repeat(8));

    store.files.set(late, { ...store.files.get(first)! });

    store.finishUpload(third);
    await check(backup);

    expect(store.files.has(first)).toBe(false);
    expect(store.files.has(second)).toBe(true);
    expect(store.files.has(late)).toBe(true);
    expect(otherFiles.every(name => store.files.has(name))).toBe(true);
    const ownFiles = [...store.files.keys()].filter(name => parseBackupFileName(name)?.backupId === backupId);

    expect(ownFiles.map(name => parseBackupFileName(name)?.revision).sort()).toEqual([1, 2, 3]);
    expect(ownFiles).toContain(late);
  });
});
