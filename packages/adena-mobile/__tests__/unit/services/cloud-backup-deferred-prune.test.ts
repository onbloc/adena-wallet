import { AppError, AppErrorCode } from '../../../src/core/errors';
import { StorageKey } from '../../../src/migration/storage-keys';
import { backupVersionFileName, parseBackupFileName } from '../../../src/repositories/cloud-backup/cloud-backup-store';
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

const waitFor = async (condition: () => boolean): Promise<void> => {
  for (let tries = 0; !condition() && tries < 500; tries += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
};

// iCloud-style store; revisions 1 and 2 are uploaded and revision 3 is written but still uploading.
const setup = async () => {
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

  tick();
  expect(await create(env)).toMatchObject({ uploading: {} });
  expect(revisionsIn(store)).toEqual([1, 2, 3]);

  return { ...env, backup, store, now, tick };
};

describe('CloudBackupService pruning after a deferred upload', () => {
  afterEach(() => jest.restoreAllMocks());

  it('prunes the versions a write replaced once a later status check confirms its upload', async () => {
    const { backup, store } = await setup();

    // Never before the new version is uploaded.
    expect(await backup.getStatus()).toMatchObject({ uploading: {} });
    expect(revisionsIn(store)).toEqual([1, 2, 3]);

    store.finishUpload(nameOf(store, 3));
    const status = await backup.getStatus();

    expect(status).toMatchObject({ kind: 'backedUp', fileName: nameOf(store, 3) });
    expect(status).not.toHaveProperty('uploading');
    // The replaced version stays as the fallback.
    expect(revisionsIn(store)).toEqual([2, 3]);
  });

  it('prunes when the upload is confirmed on a later launch', async () => {
    const { store, secureStore, keyValueStore, now } = await setup();
    // The upload finished while the app was closed: a new store has no pending upload.
    const relaunched = createTestContainer({ now, cloudBackup: { files: store.files, backgroundUploads: true }, relaunch: { secureStore, keyValueStore } });

    expect(await relaunched.container.cloudBackupService.getStatus()).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([2, 3]);
  });

  it('keeps every version while the upload fails, and prunes once it succeeds', async () => {
    const { backup, store } = await setup();
    const quota = new AppError(AppErrorCode.CLOUD_BACKUP_QUOTA, 'iCloud storage is full');

    store.failUpload(nameOf(store, 3), quota);
    expect(await backup.getStatus()).toMatchObject({ uploading: { error: quota } });
    jest.spyOn(store, 'uploadStatus').mockRejectedValueOnce(new AppError(AppErrorCode.NETWORK_ERROR));
    expect(await backup.getStatus()).toMatchObject({ uploading: {} });
    expect(revisionsIn(store)).toEqual([1, 2, 3]);

    store.finishUpload(nameOf(store, 3));
    expect(await backup.getStatus()).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([2, 3]);
  });

  it('retries a removal that failed on a later status check, without failing the check', async () => {
    const { backup, store, keyValueStore } = await setup();

    store.finishUpload(nameOf(store, 3));
    jest.spyOn(store, 'remove').mockRejectedValueOnce(new AppError(AppErrorCode.NETWORK_ERROR));
    expect(await backup.getStatus()).toMatchObject({ kind: 'backedUp' });
    expect(revisionsIn(store)).toEqual([1, 2, 3]);
    jest.restoreAllMocks();

    expect(await backup.getStatus()).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([2, 3]);
    // Nothing is left to prune, so later checks remove nothing.
    expect(JSON.parse(keyValueStore.getString(StorageKey.CLOUD_BACKUP)!)).not.toHaveProperty('supersededFiles');
    const remove = jest.spyOn(store, 'remove');

    await backup.getStatus();
    expect(remove).not.toHaveBeenCalled();
  });

  it('treats a version already gone as pruned', async () => {
    const { backup, store } = await setup();

    store.finishUpload(nameOf(store, 3));
    store.files.delete(nameOf(store, 1));
    const remove = jest.spyOn(store, 'remove').mockRejectedValueOnce(new AppError(AppErrorCode.BACKUP_NOT_FOUND));

    await backup.getStatus();
    expect(remove).toHaveBeenCalledTimes(1);
    await backup.getStatus();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(revisionsIn(store)).toEqual([2, 3]);
  });

  it('prunes a write that timed out but landed, once it is adopted and uploaded', async () => {
    const { backup, store, tick, keyValueStore } = await setup();

    store.finishUpload(nameOf(store, 3));
    await backup.getStatus();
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

    expect(await backup.getStatus()).toMatchObject({ uploading: {} });
    expect(keyValueStore.getString(StorageKey.CLOUD_BACKUP_PENDING_WRITE)).toBeUndefined();
    expect(revisionsIn(store)).toEqual([2, 3, 4]);

    store.finishUpload(nameOf(store, 4));
    expect(await backup.getStatus()).not.toHaveProperty('uploading');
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
    expect(await backup.getStatus()).toMatchObject({ uploading: {} });
    expect(revisionsIn(store)).toEqual([1, 2, 3, 4]);

    store.finishUpload(nameOf(store, 4));
    expect(await backup.getStatus()).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([3, 4]);
  });

  it('waits for a write in progress and leaves its versions to it', async () => {
    const env = await setup();
    const { backup, store, tick } = env;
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
    store.finishUpload(nameOf(store, 3));
    const checking = backup.getStatus();

    await new Promise(resolve => setTimeout(resolve, 20));
    // Nothing is removed while the write is in flight.
    expect(revisionsIn(store)).toEqual([1, 2, 3]);
    release();
    await writing;
    await checking;
    expect(revisionsIn(store)).toEqual([1, 2, 3, 4]);

    store.finishUpload(nameOf(store, 4));
    expect(await backup.getStatus()).not.toHaveProperty('uploading');
    expect(revisionsIn(store)).toEqual([3, 4]);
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
    await backup.getStatus();

    expect(store.files.has(first)).toBe(false);
    expect(store.files.has(second)).toBe(true);
    expect(store.files.has(late)).toBe(true);
    expect(otherFiles.every(name => store.files.has(name))).toBe(true);
    const ownFiles = [...store.files.keys()].filter(name => parseBackupFileName(name)?.backupId === backupId);

    expect(ownFiles.map(name => parseBackupFileName(name)?.revision).sort()).toEqual([1, 2, 3]);
    expect(ownFiles).toContain(late);
  });
});
