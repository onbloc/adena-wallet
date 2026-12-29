import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { ChromeLocalStorage } from '@common/storage/chrome-local-storage';
import { ChromeSessionStorage } from '@common/storage/chrome-session-storage';
import { StorageManager } from '@common/storage/storage-manager';
import { SessionRepository } from '@repositories/session';
import { WalletRepository } from '@repositories/wallet';
import { AdenaWallet, Wallet } from 'adena-module';

import { WalletService } from '../wallet';

export const PASSWORD = 'Password-1';
export const MNEMONIC
  = 'source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast';

export interface TestWindow {
  service: WalletService;
  repository: WalletRepository;
  sessionRepository: SessionRepository;
  /** The wallet the window shows. */
  wallet: () => Wallet;
}

/** One holder per lock name, in request order, shared by every window of a test. */
const installLocks = (): void => {
  const tails = new Map<string, Promise<unknown>>();
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: {
      request: (name: string, task: () => Promise<unknown>) => {
        const run = (tails.get(name) ?? Promise.resolve()).then(task);
        tails.set(name, run.catch(() => undefined));
        return run;
      },
    },
  });
};

const createRepositories = (): { repository: WalletRepository; sessionRepository: SessionRepository } => {
  const local = new StorageManager(new ChromeLocalStorage());
  return {
    repository: new WalletRepository(local, new StorageManager(new ChromeSessionStorage())),
    sessionRepository: new SessionRepository(local),
  };
};

export const createService = (): WalletService => new WalletService(createRepositories().repository);

export const createWallet = async (): Promise<void> => {
  await createService().saveNewWallet(await AdenaWallet.createByMnemonic(MNEMONIC), PASSWORD);
};

let pendingEvents: (() => void)[] = [];

/** Change events arrive only when a test says so, long after the write. */
const delayChangeEvents = (): void => {
  const onChanged = chrome.storage.onChanged;
  const addListener = onChanged.addListener.bind(onChanged);
  onChanged.addListener = (listener): void =>
    addListener((changes, area) => {
      pendingEvents.push(() => listener(changes, area));
    });
};

export const deliverChangeEvents = (): void => {
  pendingEvents.splice(0).forEach(deliver => deliver());
};

export const setUpWindows = async (): Promise<Map<string, unknown>> => {
  const { local } = installFakeChrome();
  pendingEvents = [];
  delayChangeEvents();
  installLocks();
  await createWallet();
  return local;
};

export const tearDownWindows = (): void => {
  delete (globalThis.navigator as unknown as { locks?: unknown }).locks;
  removeFakeChrome();
};

/** A window with its own storage cache, showing the wallet as stored now. */
export const openWindow = async (): Promise<TestWindow> => {
  const { repository, sessionRepository } = createRepositories();
  const service = new WalletService(repository);
  let shown: Wallet = await service.loadWallet();
  const show = (wallet: Wallet): void => {
    shown = wallet;
    service.setCurrentWalletResolver(() => shown);
  };
  show(shown);
  service.setWalletListener(show);
  // A window that has written keeps what it wrote until it reads storage again.
  await repository.updatedQuestionnaireExpiredDate(0);
  return { service, repository, sessionRepository, wallet: () => shown };
};

export const storedWallet = (): Promise<AdenaWallet> => createService().loadWallet();
