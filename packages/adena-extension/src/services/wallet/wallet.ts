import { dropScheduleSecrets, reencryptSchedules } from '@common/ai/ai-schedule-store';
import { clearAiTokens } from '@common/ai/ai-token-store';
import { clearAiStorage } from '@common/ai/clear-ai-storage';
import { pruneAiConsents, pruneAiConsentsBeforeSave } from '@common/ai/prune-ai-consents';
import { QUESTIONNAIRE_EXPIRATION_MIN, WALLET_RESET_LOCK } from '@common/constants/storage.constant';
import { WalletError } from '@common/errors/wallet/wallet-error';
import { withPasswordLock, withSessionLock } from '@common/utils/password-lock';
import { runAllSteps } from '@common/utils/run-all-steps';
import { runExclusive } from '@common/utils/web-lock';
import {
  AgentPolicyKey,
  clearAgentStorage,
  reencryptAgentStorage,
} from '@inject/agent-host/agent-host-settings';
import { CommandMessage } from '@inject/message/command-message';
import { clearMigrationCopies } from '@migrates/storage-migrator';
import { WalletRepository } from '@repositories/wallet';
import { reencryptAddressBook } from '@repositories/wallet/wallet-address';
import {
  Account,
  AdenaWallet,
  generateKdfSalt,
  MultisigAccount,
  MultisigConfig,
  MultisigKeyring,
  SignerPublicKeyInfo,
  Wallet,
} from 'adena-module';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';

export const WALLET_REPLACED_MESSAGE = 'The wallet has changed. Please reload this page.';

/** What a change to the latest stored wallet decided. */
export interface WalletEdit<R extends string = never> {
  /** Why nothing is to be written. The wallet must not have been changed. */
  rejected?: R;
  /** Stored as the current account with the wallet. With `rejected` it is only reported. */
  selected?: Account;
  /** `selected` only replaces a current account that the edit removed. */
  keepsCurrent?: boolean;
  /** Undoes what the edit stored elsewhere when the wallet cannot be written. */
  revert?: () => Promise<void>;
  /** Runs once the wallet is written, before another window can change it. Must not throw. */
  afterWrite?: () => Promise<void>;
}

// AI consents are kept per gno funding address; the gno chain's prefix is always `g`.
const CONSENT_ADDRESS_PREFIX = 'g';

/** Tells one stored wallet from another. The id is null for one stored by an earlier version. */
export interface WalletIdentity {
  salt: string | null;
  id: string | null;
}

export interface StoredWalletParts extends WalletIdentity {
  vault: boolean;
}

const identityOf = (salt: Uint8Array | null, id: string | null): WalletIdentity =>
  ({ salt: salt?.join(',') ?? null, id });

/**
 * A seed phrase restore keeps the salt, so the id decides. Without a stored id the salt does:
 * a late write can bring back a vault whose id a reset has removed.
 */
export const isSameWallet = (known: WalletIdentity, stored: WalletIdentity): boolean =>
  known.salt === stored.salt && (stored.id === null || known.id === stored.id);

// The stored wallet each instance was read from. A new setup and a restore change it.
const walletIdentities = new WeakMap<Wallet, WalletIdentity>();
// The stored vault each wallet instance was read from or written as.
const walletVaults = new WeakMap<Wallet, string>();

export class WalletService {
  private _id: string;
  private walletRepository: WalletRepository;
  private currentWalletResolver: (() => Wallet | null) | null = null;
  // Of the wallet this window shows. Kept across a lock, which drops the resolver.
  private windowIdentity: WalletIdentity | null = null;
  // The vault last found to hold only the account being removed; unchanged, it still does.
  private onlyAccountVault: string | null = null;
  private walletListener: ((wallet: Wallet) => void) | null = null;

  constructor(walletRepository: WalletRepository) {
    this._id = uuidv4();
    this.walletRepository = walletRepository;
  }

  public get id(): string {
    return this._id;
  }

  /**
   * Registers the already-unlocked wallet instance held by the caller's context,
   * so `getCurrentWallet` can hand it out instead of deserializing again.
   *
   * Only UI contexts set this — the popup and the web pages keep the wallet for
   * the whole unlocked session anyway. The background service worker never
   * registers a resolver, so it keeps reading from storage.
   */
  public setCurrentWalletResolver = (resolver: (() => Wallet | null) | null): void => {
    this.currentWalletResolver = resolver;

    const wallet = resolver?.();
    if (wallet) {
      this.windowIdentity = walletIdentities.get(wallet) ?? this.windowIdentity;
    }
  };

  /**
   * `listener` gets the latest wallet after `mutateWallet`, with no lock held. It
   * must only keep it: loading or locking from there could wait on itself.
   */
  public setWalletListener = (listener: ((wallet: Wallet) => void) | null): void => {
    this.walletListener = listener;
  };

  /** The next read sees what other windows have stored. */
  public reload = (): void => {
    this.walletRepository.reload();
  };

  public existsWallet = (): Promise<boolean> => {
    return this.walletRepository
      .getSerializedWallet()
      .then(serializedWallet => !!serializedWallet)
      .catch(() => false);
  };

  /** The wallet on screen, or null when none is, as in a locked window. */
  public getShownWalletIdentity = (): WalletIdentity | null => {
    const wallet = this.currentWalletResolver?.();
    return (wallet && walletIdentities.get(wallet)) ?? null;
  };

  /** What is stored of a wallet; setup saves a vault, a salt and an id. Rejects when unreadable. */
  public getStoredWalletParts = async (): Promise<StoredWalletParts> => {
    // Decides whether to remove it, and another page may have saved.
    this.walletRepository.reload();
    // Read first: with a wallet stored in between, the old id does not match it.
    const id = await this.walletRepository.getWalletId();
    const vault = await this.walletRepository.getSerializedWallet().then(
      () => true,
      (error) => {
        if (error instanceof WalletError) {
          return false;
        }
        throw error;
      },
    );
    const salt = await this.walletRepository.getKdfSalt();
    return { vault, ...identityOf(salt, id) };
  };

  /**
   * This function creates a wallet instance.
   *
   * @param parmas Parameters
   * - mnemonic: mnemonic seeds
   * - password: wallet's password
   * @returns Wallet
   */
  public createWallet = async ({
    mnemonic,
    password,
  }: {
    mnemonic: string;
    password: string;
  }): Promise<AdenaWallet> => {
    const wallet = await this.createWalletByMnemonic(mnemonic);
    // Restoring from a seed phrase replaces the stored wallet, as its screen says.
    await this.saveNewWallet(wallet, password, { replaceExisting: true });
    return wallet;
  };

  /**
   * This function loads a wallet instance.
   *
   * @returns Wallet
   */
  public loadWallet = async (): Promise<AdenaWallet> => {
    const isExists = await this.existsWallet();
    if (!isExists) {
      throw new WalletError('NOT_FOUND_SERIALIZED');
    }
    const password = await this.walletRepository.getWalletPassword();
    const walletInstance = await this.deserializeWallet(password);
    return walletInstance;
  };

  /**
   * Returns the wallet of the unlocked session, reusing the instance the caller's
   * context already holds when one is registered and the wallet is still
   * unlocked.
   *
   * Prefer this over `loadWallet` for signing and for reads that only need the
   * current accounts and keyrings: `loadWallet` re-reads storage and re-runs the
   * Argon2id KDF every time (~160ms), which signing paths and pollers were
   * paying on every single call.
   *
   * Keep using `loadWallet` where the authoritative on-disk state is the point,
   * such as initializing a context. Changes to the wallet go through
   * `mutateWallet`.
   *
   * @returns Wallet
   */
  public getCurrentWallet = async (): Promise<Wallet> => {
    const currentWallet = this.currentWalletResolver?.() ?? null;
    if (!currentWallet) {
      return this.loadWallet();
    }

    // The session password is shared by every document, the resolver is not:
    // each popup window and each web page builds its own WalletService. Locking
    // in one document clears only that service's resolver, so without checking
    // the shared state here a document that was already open would keep signing
    // with its cached keyrings after the wallet had been locked elsewhere.
    // Falling through to `loadWallet` reproduces the pre-reuse behaviour: it
    // throws once the password is gone.
    if (await this.isLocked()) {
      return this.loadWallet();
    }

    return currentWallet;
  };

  /**
   * This function loads a wallet instance with the password.
   *
   * @param password wallet's password
   * @returns Wallet
   */
  public loadWalletWithPassword = async (password: string): Promise<AdenaWallet> => {
    const isExists = await this.existsWallet();
    if (!isExists) {
      throw new WalletError('NOT_FOUND_SERIALIZED');
    }
    const walletInstance = await this.deserializeWallet(password);
    await this.walletRepository.updateWalletPassword(password);
    return walletInstance;
  };

  /**
   * This function checks if the wallet is locked.
   *
   * @returns boolean
   */
  public isLocked = async (): Promise<boolean> => {
    try {
      const existsPassword = await this.walletRepository.existsWalletPassword();
      return !existsPassword;
    }
    catch (e) {
      return true;
    }
  };

  public loadWalletPassword = async (): Promise<string> => {
    return this.walletRepository.getWalletPassword();
  };

  /**
   * This function creates a wallet with mnemonic seeds.
   *
   * @params Parameters
   * - mnemonic mnemonic seeds
   * - accountPaths (Optional) account path's numbers
   * @throws WalletError 'FAILED_TO_CREATE'
   * @returns Wallet
   */
  public createWalletByMnemonic = async (
    mnemonic: string,
    accountPaths?: Array<number>,
  ): Promise<AdenaWallet> => {
    try {
      const wallet = await AdenaWallet.createByMnemonic(mnemonic, accountPaths);
      return wallet;
    }
    catch (e) {
      throw new WalletError('FAILED_TO_CREATE');
    }
  };

  /**
   * Saves a new wallet, after any reset or save running on another page.
   * A stored wallet is replaced only when asked.
   *
   * @throws WalletError 'ALREADY_EXISTS'
   */
  public saveNewWallet = (
    wallet: Wallet,
    password: string,
    { replaceExisting = false }: { replaceExisting?: boolean } = {},
  ): Promise<void> =>
    runExclusive(WALLET_RESET_LOCK, () => withPasswordLock(async () => {
      // Reads afresh, and rejects before anything changes when the storage cannot be read.
      const { vault } = await this.getStoredWalletParts();
      // A window that still offers setup must not replace a wallet set up since.
      if (vault && !replaceExisting) {
        throw new WalletError('ALREADY_EXISTS');
      }
      // A replaced wallet keeps the salt, which the address book is sealed with. Otherwise
      // never the salt a removed wallet left behind, which also tells wallets apart.
      const salt = (vault && (await this.walletRepository.getKdfSalt())) || (await generateKdfSalt());
      const serializedWallet = await wallet.serialize(password, salt);
      await this.walletRepository.updateWalletPassword(password);
      const id = uuidv4();
      await this.walletRepository.createSerializedWallet(serializedWallet, salt, id);
      this.windowIdentity = identityOf(salt, id);
      walletIdentities.set(wallet, this.windowIdentity);
      walletVaults.set(wallet, serializedWallet);
    }));

  /**
   * Runs `write` (a switch of the current account) between wallet saves, while `accountId`
   * is still stored. False when a save since removed it; nothing is written then.
   */
  public selectAccount = (accountId: string, write: () => Promise<void>): Promise<boolean> =>
    withPasswordLock(async () => {
      this.walletRepository.reload();
      const stored = await this.walletRepository.getSerializedWallet().catch(() => null);
      const shown = this.currentWalletResolver?.() ?? null;
      // The list this window shows is the stored one, so it still has the account.
      const isShownStored = !!shown && stored !== null && walletVaults.get(shown) === stored;
      const accounts = isShownStored ? shown.accounts : (await this.loadWallet().catch(() => null))?.accounts;
      if (!accounts?.some(({ id }) => id === accountId)) {
        return false;
      }
      await write();
      return true;
    });

  /** Removes an account from the stored wallet. The only one is left for a reset to remove. */
  public removeAccount = (
    accountId: string,
    isOnlyAccountShown: boolean,
    // Cleans up what belongs to the removed account, before another window can add it again.
    onRemoved?: (removed: Account, remaining: readonly Account[]) => Promise<void>,
  ): Promise<WalletEdit<'not-found' | 'list-changed' | 'last' | 'wallet-replaced'>> =>
    this.mutateWallet<'not-found' | 'list-changed' | 'last'>(async (wallet) => {
      const storedId = await this.walletRepository.getCurrentAccountId();
      // The one another window switched to, else the last that remains.
      const nextAccount = (): Account =>
        wallet.accounts.find(({ id }) => id === storedId) ?? wallet.accounts[wallet.accounts.length - 1];

      const target = wallet.accounts.find(({ id }) => id === accountId);
      if (!target) {
        return { rejected: 'not-found', selected: nextAccount() };
      }
      const isOnlyAccount = wallet.accounts.length === 1;
      // A window that sees otherwise did not ask for what this would do.
      if (isOnlyAccount !== isOnlyAccountShown) {
        return { rejected: 'list-changed' };
      }
      if (isOnlyAccount) {
        return { rejected: 'last' };
      }
      wallet.removeAccount(target);
      return {
        selected: nextAccount(),
        keepsCurrent: true,
        afterWrite: onRemoved && ((): Promise<void> => onRemoved(target, wallet.accounts)),
      };
    });

  /**
   * Removes the wallet while `accountId` is still its only account, checked and removed
   * under one hold of the password lock. False leaves the wallet as it is; true also
   * when there is no wallet left to keep.
   */
  public clearIfOnlyAccount = (accountId: string): Promise<boolean> =>
    withPasswordLock(async () => {
      const { vault, salt } = await this.getStoredWalletParts();
      // Without both there is only what a reset cut short left, for the reset to remove.
      if (!vault || salt === null) {
        return true;
      }
      // Any change seals the vault again. A failed reset can leave it without a password.
      const serialized = await this.walletRepository.getSerializedWallet();
      if (serialized !== this.onlyAccountVault) {
        const { accounts } = await this.loadWallet();
        if (accounts.length !== 1 || accounts[0].id !== accountId) {
          return false;
        }
        this.onlyAccountVault = serialized;
      }
      // The rest of the reset runs these steps again and reports what still fails.
      await this.clear().catch(async (error) => {
        if ((await this.getStoredWalletParts().catch(() => null))?.vault !== false) {
          throw error;
        }
        console.warn(error);
      });
      return true;
    });

  /**
   * Add multisig account to wallet
   *
   * @param publicKey - Multisig public key (Amino encoded PubKeyMultisigThreshold)
   * @param addressBytes - Multisig address bytes (20 bytes)
   * @param multisigConfig - Multisig Config (signers, threshold)
   * @param multisigAddress - Multisig bech32 address
   * @returns The added multisig account
   * @throws Error if multisig account operations fail
   */
  public addMultisigAccount = async (
    publicKey: Uint8Array,
    addressBytes: Uint8Array,
    multisigConfig: MultisigConfig,
    multisigAddress: string,
    signerPublicKeys: SignerPublicKeyInfo[],
  ): Promise<MultisigAccount> => {
    try {
      const multisigKeyring = new MultisigKeyring({
        type: 'MULTISIG',
        addressBytes: Array.from(addressBytes),
        publicKey: Array.from(publicKey),
        multisigConfig,
        signerPublicKeys,
      });

      const { rejected, selected } = await this.mutateWallet<'duplicate'>(async (wallet) => {
        if (await wallet.hasAddress(multisigAddress)) {
          return { rejected: 'duplicate' };
        }

        const addedIndex = wallet.lastAccountIndex + 1;
        const multisigName = wallet.nextMultisigAccountName;
        const multisigAccount = await MultisigAccount.createBy(
          multisigKeyring,
          multisigName,
          addedIndex,
        );
        multisigAccount.index = addedIndex;
        multisigAccount.name = multisigName;

        wallet.addKeyring(multisigKeyring);
        wallet.addAccount(multisigAccount);
        return { selected: multisigAccount };
      });

      if (rejected === 'duplicate') {
        throw new Error(`Multisig account already exists: ${multisigAddress}`);
      }
      if (rejected) {
        throw new Error(WALLET_REPLACED_MESSAGE);
      }
      return selected as MultisigAccount;
    }
    catch (error) {
      console.error('Failed to add multisig account:', error);
      throw error;
    }
  };

  /**
   * The way to change the stored wallet: `edit` gets the wallet as stored now, and
   * no other window saves until the result is written. It runs under the password
   * lock, so it must not take that lock again or wait for the user.
   */
  public mutateWallet = async <R extends string = never>(
    edit: (wallet: AdenaWallet) => WalletEdit<R> | Promise<WalletEdit<R>>,
  ): Promise<WalletEdit<R | 'wallet-replaced'>> => {
    const { result, wallet } = await withPasswordLock(() => this.applyWalletEdit(edit));

    // A wallet locked in the meantime must not come back into the window.
    if (wallet && !(await this.isLocked())) {
      this.walletListener?.(wallet);
    }
    return result;
  };

  /** Runs `task` on the stored wallet while no window can save it. */
  public withLatestWallet = <T>(task: (wallet: AdenaWallet) => Promise<T>): Promise<T> =>
    withPasswordLock(async () => {
      this.walletRepository.reload();
      return task(await this.loadWallet());
    });

  private applyWalletEdit = async <R extends string>(
    edit: (wallet: AdenaWallet) => WalletEdit<R> | Promise<WalletEdit<R>>,
  ): Promise<{ result: WalletEdit<R | 'wallet-replaced'>; wallet: AdenaWallet | null }> => {
    this.walletRepository.reload();
    const password = await this.walletRepository.getWalletPassword();
    const salt = await this.walletRepository.getKdfSalt();
    if (!salt) {
      throw new WalletError('FAILED_TO_LOAD');
    }
    // What this window chose to add must not go into a wallet set up since.
    const stored = identityOf(salt, await this.walletRepository.getWalletId());
    if (this.windowIdentity && !isSameWallet(this.windowIdentity, stored)) {
      return { result: { rejected: 'wallet-replaced' }, wallet: null };
    }

    const wallet = await this.deserializeWallet(password);
    const storedAccountId = await this.walletRepository.getCurrentAccountId();
    // The edit changes the wallet in place.
    const saved = [...wallet.accounts];
    const result = await edit(wallet);

    const current = wallet.accounts.find(account => account.id === storedAccountId) ?? wallet.accounts[0];
    wallet.currentAccountId = result.selected?.id ?? current?.id ?? '';

    if (!result.rejected) {
      try {
        // Before anything is added, so no added account gets a consent that was left behind.
        await pruneAiConsentsBeforeSave(saved, wallet.accounts, CONSENT_ADDRESS_PREFIX);
        const serializedWallet = await wallet.serialize(password, salt);
        result.selected = await this.writeEditedWallet(serializedWallet, wallet.accounts, result);
        wallet.currentAccountId = result.selected?.id ?? wallet.currentAccountId;
        walletVaults.set(wallet, serializedWallet);
      }
      catch (e) {
        await result.revert?.().catch(console.warn);
        throw e;
      }
      // Still under the lock: later, another window could have added an account.
      await pruneAiConsents(wallet.accounts, CONSENT_ADDRESS_PREFIX).catch(console.warn);
      await result.afterWrite?.().catch(console.warn);
    }
    return { result, wallet };
  };

  /** Writes the edited wallet; returns the account that is current once it is stored. */
  private writeEditedWallet = async (
    serializedWallet: string,
    accounts: readonly Account[],
    { selected, keepsCurrent }: WalletEdit<string>,
  ): Promise<Account | undefined> => {
    if (!selected) {
      await this.walletRepository.updateSerializedWallet(serializedWallet);
      return undefined;
    }
    if (!keepsCurrent) {
      await this.walletRepository.updateSerializedWalletAndAccount(serializedWallet, selected.id);
      return selected;
    }
    // Switched before the vault drops an account, so sites can still be told what they saw.
    // Switching accounts takes no lock, so a selection another window made meanwhile stays.
    let currentId = selected.id;
    let switched: { from: string; to: string } | null = null;
    await this.walletRepository.replaceCurrentAccountId((stored) => {
      switched = accounts.some(({ id }) => id === stored) ? null : { from: stored, to: selected.id };
      currentId = switched ? selected.id : stored;
      return currentId;
    });
    try {
      await this.walletRepository.updateSerializedWallet(serializedWallet);
    }
    catch (error) {
      const undo = switched as { from: string; to: string } | null;
      if (undo) {
        await this.walletRepository
          .replaceCurrentAccountId(stored => (stored === undo.to ? undo.from : stored))
          .catch(console.warn);
      }
      throw error;
    }
    return accounts.find(({ id }) => id === currentId) ?? selected;
  };

  /**
   * This function deserializes the wallet with the password.
   *
   * @throws WalletError 'FAILED_TO_LOAD'
   * @returns Wallet
   */
  public deserializeWallet = async (password: string): Promise<AdenaWallet> => {
    try {
      // Read first: after a restore in between, the old id leaves this wallet refused.
      const id = await this.walletRepository.getWalletId();
      const serializedWallet = await this.walletRepository.getSerializedWallet();
      const salt = await this.walletRepository.getKdfSalt();
      if (!salt) {
        throw new WalletError('FAILED_TO_LOAD');
      }

      const walletInstance = await AdenaWallet.deserialize(serializedWallet, password, salt);
      walletIdentities.set(walletInstance, identityOf(salt, id));
      walletVaults.set(walletInstance, serializedWallet);

      return walletInstance;
    }
    catch (e) {
      console.error(e);
      throw new WalletError('FAILED_TO_LOAD');
    }
  };

  public lockWallet = async (): Promise<void> => {
    // This used to deserialize the wallet just to call `destroy()` on it, which
    // cost an Argon2id derivation to wipe a throwaway copy — the instance the UI
    // holds was never the one being destroyed. Dropping the session password is
    // what actually locks the wallet; the caller drops its own reference right
    // after (see the lock flows in settings / side-menu-container).
    //
    // Drop the resolver in the same breath so a call that lands between this and
    // the caller's teardown cannot be served the still-referenced wallet. The
    // provider re-registers it on the next unlock.
    this.currentWalletResolver = null;

    try {
      await withSessionLock(() => this.walletRepository.deleteWalletPassword());
    }
    catch (e) {
      throw new WalletError('FAILED_TO_LOAD');
    }
    await clearAiTokens().catch(console.warn);
  };

  public equalsPassword = async (password: string): Promise<boolean> => {
    try {
      // Trigger migration (v018: AES-CBC → XChaCha20) before deserialization
      await this.walletRepository.updateStoragePassword(password);
      await this.deserializeWallet(password);
      return true;
    }
    catch (e) {
      return false;
    }
  };

  public updatePassword = async (password: string): Promise<boolean> => {
    return this.walletRepository.updateWalletPassword(password);
  };

  /**
   * Re-encrypts everything the password protects. True means the wallet is stored
   * under the new password; false means that this call has not changed it.
   */
  public changePassword = async (currentPassword: string, newPassword: string): Promise<boolean> => {
    return withPasswordLock(() => this.replacePassword(currentPassword, newPassword)).catch((e) => {
      console.error(e);
      return false;
    });
  };

  /**
   * For a wallet that did not load. A password change cut short can leave a session
   * password that no longer opens the wallet, so it is locked for a new unlock.
   *
   * @returns the wallet when it opens now, after any change still running
   */
  public loadWalletOrLock = async (): Promise<AdenaWallet | null> => {
    return withPasswordLock(() => {
      this.walletRepository.reload();
      return this.loadWallet().catch(async (e) => {
        console.error(e);
        await this.lockWallet();
        return null;
      });
    });
  };

  // Writing the wallet is the commit point: a failure before it keeps the previous
  // password, and nothing after it may throw or report a failure.
  private replacePassword = async (currentPassword: string, password: string): Promise<boolean> => {
    // The wallet and address book are written back from what is read here.
    this.walletRepository.reload();
    const previous = await this.currentAgentPolicyKey();
    if (!previous) {
      return false;
    }
    // Another window changed it first: a success only if it chose the same password and
    // that opens the wallet.
    if (previous.password !== currentPassword) {
      return previous.password === password && this.loadWallet().then(() => true, () => false);
    }
    const next = { password, salt: previous.salt };
    const wallet = await this.loadWallet();
    const serializedWallet = await wallet.serialize(password, next.salt);
    const addressBook = await reencryptAddressBook(
      await this.walletRepository.getEncryptedAddressBook(),
      previous,
      next,
    );

    const stored = await withSessionLock(() =>
      this.storePassword(previous.password, password, serializedWallet, addressBook),
    );
    if (stored === 'session-lost') {
      await this.lockWallet().catch(console.warn);
    }
    if (stored !== 'stored') {
      return false;
    }

    // Agent data and schedule keys that cannot be sealed again are removed. A page
    // closed here leaves them unreadable: defaults apply and schedules end as `key_lost`.
    await reencryptAgentStorage(previous, next).catch(async (e) => {
      console.warn(e);
      await clearAgentStorage().catch(console.warn);
    });
    await reencryptSchedules(previous, next).catch(async (e) => {
      console.warn(e);
      await dropScheduleSecrets().catch(console.warn);
    });
    return true;
  };

  // Runs under the session lock: no lock comes between the check and the writes.
  private storePassword = async (
    previous: string,
    next: string,
    serializedWallet: string,
    addressBook: string | null,
  ): Promise<'stored' | 'unchanged' | 'session-lost'> => {
    // A lock made since the change began must not be undone by writing the session.
    if ((await this.walletRepository.getWalletPassword()) !== previous) {
      return 'unchanged';
    }
    // The session goes first, so that whoever sees the new wallet can open it.
    try {
      if (!(await this.walletRepository.updateWalletPassword(next))) {
        throw new Error('could not store the session password');
      }
      await this.walletRepository.updateSerializedWallet(serializedWallet, addressBook);
      return 'stored';
    }
    catch (e) {
      console.error(e);
      const isRestored = await this.walletRepository.updateWalletPassword(previous);
      return isRestored ? 'unchanged' : 'session-lost';
    }
  };

  private currentAgentPolicyKey = async (): Promise<AgentPolicyKey | null> => {
    try {
      const [password, salt] = await Promise.all([
        this.walletRepository.getWalletPassword(),
        this.walletRepository.getKdfSalt(),
      ]);
      return password && salt ? { password, salt } : null;
    }
    catch {
      return null;
    }
  };

  public isSkipQuestionnaire = async (): Promise<boolean> => {
    const expiredDate = await this.walletRepository.getQuestionnaireExpiredDate();
    if (!expiredDate) {
      return false;
    }
    const currentTime = dayjs().unix();
    return expiredDate > currentTime;
  };

  public updateQuestionnaireExpiredDate = async (): Promise<void> => {
    const expiredDateTime = dayjs().add(QUESTIONNAIRE_EXPIRATION_MIN, 'minute').unix();
    await this.walletRepository.updatedQuestionnaireExpiredDate(expiredDateTime);
  };

  public isSkipWalletGuide = async (hasWallet: boolean): Promise<boolean> => {
    const confirmDate = hasWallet
      ? await this.walletRepository.getAddAccountGuideConfirmDate()
      : await this.walletRepository.getWalletCreationGuideConfirmDate();
    return !!confirmDate;
  };

  public updateWalletGuideConfirmDate = async (hasWallet: boolean): Promise<void> => {
    const confirmDate = dayjs().unix();
    const updateGuideConfirmDate = hasWallet
      ? this.walletRepository.updateAddAccountGuideConfirmDate.bind(this.walletRepository)
      : this.walletRepository.updateWalletCreationGuideConfirmDate.bind(this.walletRepository);
    await updateGuideConfirmDate(confirmDate);
  };

  public getAutoLockTimeoutMinutes = async (): Promise<number> => {
    return this.walletRepository.getAutoLockTimeoutMinutes();
  };

  public updateAutoLockTimeoutMinutes = async (minutes: number): Promise<void> => {
    await this.walletRepository.updateAutoLockTimeoutMinutes(minutes);
    try {
      await chrome.runtime.sendMessage(
        CommandMessage.command('updateAutoLockTimer', { minutes }),
      );
    }
    catch (e) {
      console.warn('Failed to notify background of auto-lock timer update', e);
    }
  };

  public clear = async (): Promise<boolean> => {
    this.currentWalletResolver = null;
    await runAllSteps([
      () => this.walletRepository.deleteSerializedWallet(),
      () => this.walletRepository.deleteWalletPassword(),
      () => this.walletRepository.deleteKdfSalt(),
      // After the wallet: a migration still writing its backup has finished by then.
      clearMigrationCopies,
      clearAgentStorage,
      clearAiStorage,
    ]);
    return true;
  };
}
