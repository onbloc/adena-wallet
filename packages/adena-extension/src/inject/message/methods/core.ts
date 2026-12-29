import { toGnoNetworkProfile } from '@common/mapper/network-profile-mapper';
import { GnoProvider } from '@common/provider/gno/gno-provider';
import { MemoryProvider } from '@common/provider/memory/memory-provider';
import { AdenaStorage } from '@common/storage';
import {
  ATOMONE_CHAIN,
  GNO_CHAIN,
  makeAtomOneNetworkProfiles,
  makeGnoNetworkProfiles,
} from '@common/utils/chain-utils';
import { atomoneNetworkToProfile } from '@hooks/helpers/atomone-to-profile';
import type { AgentPolicyKey } from '@inject/agent-host/agent-policy-key';
import { ChainRepository, TokenRepository } from '@repositories/common';
import {
  WalletAccountRepository,
  WalletAddressRepository,
  WalletEstablishAtomOneRepository,
  WalletEstablishRepository,
  WalletRepository,
} from '@repositories/wallet';
import ATOMONE_CHAIN_DATA from '@resources/chains/atomone-chains.json';
import GNO_CHAIN_DATA from '@resources/chains/chains.json';
import { ChainService, TokenService } from '@services/resource';
import { TransactionService } from '@services/transaction';
import {
  WalletAccountService,
  WalletAddressBookService,
  WalletEstablishAtomOneService,
  WalletEstablishService,
  WalletService,
} from '@services/wallet';
import { NetworkMetainfo } from '@types';
import { Account, AdenaWallet, ChainRegistry, createChainRegistry } from 'adena-module';
import axios from 'axios';

import { decryptPassword, getInMemoryKey, isInMemoryKey } from '../commands/encrypt';

export class InjectCore {
  private inMemoryProvider: MemoryProvider;

  private gnoProvider: GnoProvider | null = null;

  private axiosInstance = axios.create({});

  private localStorage = AdenaStorage.local();

  private sessionStorage = AdenaStorage.session();

  private walletRepository = new WalletRepository(this.localStorage, this.sessionStorage);

  private accountRepository = new WalletAccountRepository(this.localStorage);

  private establishRepository = new WalletEstablishRepository(this.localStorage);

  private establishAtomOneRepository = new WalletEstablishAtomOneRepository(this.localStorage);

  private addressBookRepository = new WalletAddressRepository(this.localStorage);

  public chainRegistry: ChainRegistry = createChainRegistry({
    chains: [GNO_CHAIN, ATOMONE_CHAIN],
    gnoNetworkProfiles: makeGnoNetworkProfiles(GNO_CHAIN_DATA),
    atomoneNetworkProfiles: makeAtomOneNetworkProfiles(ATOMONE_CHAIN_DATA),
  });

  private chainRepository = new ChainRepository(this.localStorage, this.axiosInstance);

  private tokenRepository = new TokenRepository(
    this.localStorage,
    this.axiosInstance,
    null,
    this.gnoProvider,
  );

  public chainService = new ChainService(this.chainRepository);

  public tokenService = new TokenService(this.tokenRepository);

  public walletService = new WalletService(this.walletRepository);

  public accountService = new WalletAccountService(this.accountRepository, this.gnoProvider, this.walletService);

  public addressBookService = new WalletAddressBookService(
    this.walletRepository,
    this.addressBookRepository,
  );

  public establishService = new WalletEstablishService(
    this.establishRepository,
    this.chainRegistry,
  );

  public establishAtomOneService = new WalletEstablishAtomOneService(
    this.establishAtomOneRepository,
    this.chainRegistry,
  );

  public transactionService = new TransactionService(this.walletService, this.gnoProvider);

  constructor(inMemoryProvider: MemoryProvider) {
    this.inMemoryProvider = inMemoryProvider;
  }

  public async getInMemoryKey(): Promise<CryptoKey | null> {
    return getInMemoryKey(this.inMemoryProvider);
  }

  public async hydrateChainRegistry(): Promise<void> {
    try {
      const gnoNetworks = await this.chainService.getNetworks();
      for (const network of gnoNetworks) {
        if (network.deleted) continue;
        this.chainRegistry.register(toGnoNetworkProfile(network));
      }
    }
    catch (e) {
      console.error(e);
    }

    try {
      const atomoneNetworks = await this.chainService.getAtomoneNetworks();
      for (const network of atomoneNetworks) {
        if (network.deleted) continue;
        this.chainRegistry.register(atomoneNetworkToProfile(network));
      }
    }
    catch (e) {
      console.error(e);
    }
  }

  public async initGnoProvider(): Promise<boolean> {
    try {
      const network = await this.chainService.getCurrentNetwork();
      this.tokenService.setNetworkMetainfo(network);
      this.gnoProvider = new GnoProvider(network.rpcUrl, network.networkId, network.fallbackRPCUrl);
      this.accountService.setGnoProvider(this.gnoProvider);
      this.transactionService.setGnoProvider(this.gnoProvider);
    }
    catch (e) {
      console.error(e);
      return false;
    }
    return true;
  }

  public getCurrentAccountId(): Promise<string> {
    return this.accountRepository.getCurrentAccountId().catch(() => '');
  }

  public async getCurrentNetwork(): Promise<NetworkMetainfo | null> {
    const networks = await this.chainRepository.getNetworks();
    if (networks.length === 0) {
      return null;
    }
    const networkId = await this.chainRepository.getCurrentNetworkId().catch(() => '');
    const network = networks.find(network => network.id === networkId) || networks[0];
    return network;
  }

  public getCurrentNetworkId(): Promise<string> {
    return this.chainRepository.getCurrentNetworkId().catch(() => '');
  }

  /** All wallet accounts; null while the wallet is locked. */
  public async getAccounts(inMemoryKey: CryptoKey | null): Promise<Account[] | null> {
    const password = await this.getPasswordBy(inMemoryKey);
    if (!password) {
      return null;
    }
    const wallet = await this.walletService.deserializeWallet(password);
    return wallet.accounts;
  }

  /** Accounts of a serialized wallet snapshot; null while the wallet is locked. */
  public async getAccountsFromSnapshot(
    inMemoryKey: CryptoKey | null,
    serializedWallet: string,
  ): Promise<Account[] | null> {
    const password = await this.getPasswordBy(inMemoryKey);
    const salt = await this.walletRepository.getKdfSalt();
    if (!password || !salt) {
      return null;
    }
    const wallet = await AdenaWallet.deserialize(serializedWallet, password, salt);
    return wallet.accounts;
  }

  public async getCurrentAccount(inMemoryKey: CryptoKey | null): Promise<Account | undefined> {
    const accounts = await this.getAccounts(inMemoryKey);
    if (!accounts) {
      return undefined;
    }

    const accountId = await this.accountService.getCurrentAccountId();
    const currentAccount = accounts.find(account => account.id === accountId);
    return currentAccount;
  }

  public async getCurrentAddress(inMemoryKey: CryptoKey | null): Promise<string | null> {
    const currentAccount = await this.getCurrentAccount(inMemoryKey);
    if (!currentAccount) {
      return null;
    }
    const network = await this.getCurrentNetwork();
    if (!network) {
      return null;
    }
    return currentAccount.getAddress(network.addressPrefix);
  }

  // The key the agent policy and grants are encrypted with; null while locked.
  public async getAgentPolicyKey(): Promise<AgentPolicyKey | null> {
    const password = await this.getPasswordBy(await this.getInMemoryKey()).catch(() => null);
    if (!password) {
      return null;
    }
    const salt = await this.walletRepository.getKdfSalt();
    return salt ? { password, salt } : null;
  }

  /** Null while locked. The answer tells without waiting whether the wallet was locked since. */
  public async getUnlockCheck(): Promise<(() => boolean) | null> {
    const key = await this.getInMemoryKey();
    if (!key || await this.isLockedBy(key)) {
      return null;
    }
    return () => isInMemoryKey(this.inMemoryProvider, key);
  }

  public async isLockedBy(inMemoryKey: CryptoKey | null): Promise<boolean> {
    return this.getPasswordBy(inMemoryKey)
      .then(password => !password)
      .catch(() => true);
  }

  private async getPasswordBy(inMemoryKey: CryptoKey | null): Promise<string | null> {
    if (!inMemoryKey) {
      return null;
    }

    const { iv, encryptedPassword } = await this.walletRepository.getSessionCryptPasswords();
    if (iv === '' || encryptedPassword === '') {
      return null;
    }

    return decryptPassword(inMemoryKey, iv, encryptedPassword);
  }
}
