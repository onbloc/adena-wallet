import { toCosmosNetworkProfile } from '@common/mapper/network-profile-mapper';
import { CosmosLcdProvider } from '@common/provider/cosmos/cosmos-lcd-provider';
import { AdenaStorage } from '@common/storage';
import {
  ATOMONE_CHAIN,
  GNO_CHAIN,
  makeAtomOneNetworkProfiles,
  makeGnoNetworkProfiles,
} from '@common/utils/chain-utils';
import { getGrc20RegistryPaths } from '@common/utils/grc20reg-config';
import { useWindowSize } from '@hooks/use-window-size';
import { ChainRepository } from '@repositories/common';
import { TokenRepository } from '@repositories/common/token';
import { TokenPriceRepository } from '@repositories/price';
import { SessionRepository } from '@repositories/session';
import {
  TransactionHistoryApiRepository,
  TransactionHistoryIndexerRepository,
} from '@repositories/transaction';
import { TransactionGasRepository } from '@repositories/transaction/transaction-gas';
import {
  WalletAccountRepository,
  WalletAddressRepository,
  WalletEstablishAtomOneRepository,
  WalletEstablishRepository,
  WalletRepository,
} from '@repositories/wallet';
import ATOMONE_CHAIN_DATA from '@resources/chains/atomone-chains.json';
import GNO_CHAIN_DATA from '@resources/chains/chains.json';
import { MultisigService } from '@services/multisig';
import { TokenPriceService } from '@services/price';
import { ChainService, TokenService } from '@services/resource';
import {
  TransactionGasService,
  TransactionHistoryService,
  TransactionService,
} from '@services/transaction';
import {
  CosmosBalanceService,
  WalletAccountService,
  WalletAddressBookService,
  WalletBalanceService,
  WalletEstablishAtomOneService,
  WalletEstablishService,
  WalletService,
  WalletSessionService,
} from '@services/wallet';
import { NetworkState } from '@states';
import {
  ALL_TOKENS,
  ChainRegistry,
  createChainRegistry,
  TokenRegistry,
  TokenRegistryImpl,
} from 'adena-module';
import axios from 'axios';
import { useAtomValue } from 'jotai';
import React, { createContext, useMemo } from 'react';

import { GnoProvider } from '../gno/gno-provider';

export interface AdenaContextProps {
  walletService: WalletService;
  balanceService: WalletBalanceService;
  cosmosBalanceService: CosmosBalanceService;
  cosmosProvider: CosmosLcdProvider | null;
  chainRegistry: ChainRegistry;
  tokenRegistry: TokenRegistry;
  accountService: WalletAccountService;
  addressBookService: WalletAddressBookService;
  establishService: WalletEstablishService;
  establishAtomOneService: WalletEstablishAtomOneService;
  chainService: ChainService;
  tokenService: TokenService;
  transactionService: TransactionService;
  transactionHistoryService: TransactionHistoryService;
  transactionGasService: TransactionGasService | null;
  multisigService: MultisigService;
  tokenPriceService: TokenPriceService;
  sessionRepository: SessionRepository;
  walletSessionService: WalletSessionService;
}

export const AdenaContext = createContext<AdenaContextProps | null>(null);

export const AdenaProvider: React.FC<React.PropsWithChildren<unknown>> = ({ children }) => {
  const currentGnoNetwork = useAtomValue(NetworkState.currentNetwork);

  const gnoProvider: GnoProvider | null = useMemo(() => {
    if (!currentGnoNetwork) {
      return null;
    }
    return new GnoProvider(
      currentGnoNetwork.rpcUrl,
      currentGnoNetwork.chainId,
      currentGnoNetwork.fallbackRPCUrl,
    );
  }, [currentGnoNetwork]);

  const chainRegistry = useMemo(
    () =>
      createChainRegistry({
        chains: [GNO_CHAIN, ATOMONE_CHAIN],
        gnoNetworkProfiles: makeGnoNetworkProfiles(GNO_CHAIN_DATA),
        atomoneNetworkProfiles: makeAtomOneNetworkProfiles(ATOMONE_CHAIN_DATA),
      }),
    [],
  );

  const tokenRegistry = useMemo(() => {
    const registry = new TokenRegistryImpl();
    ALL_TOKENS.forEach(t => registry.register(t));
    return registry;
  }, []);

  const currentAtomoneNetwork = useAtomValue(NetworkState.currentAtomoneNetwork);
  const cosmosProvider = useMemo<CosmosLcdProvider | null>(() => {
    if (!currentAtomoneNetwork) {
      return null;
    }
    return new CosmosLcdProvider(toCosmosNetworkProfile(currentAtomoneNetwork));
  }, [currentAtomoneNetwork]);

  const cosmosBalanceService = useMemo(() => new CosmosBalanceService(cosmosProvider), [
    cosmosProvider,
  ]);

  const axiosInstance = useMemo(() => axios.create({ timeout: 20_000 }), []);

  const localStorage = AdenaStorage.local();

  const sessionStorage = AdenaStorage.session();

  const walletRepository = useMemo(() => new WalletRepository(localStorage, sessionStorage), [
    localStorage,
    sessionStorage,
  ]);

  const accountRepository = useMemo(() => new WalletAccountRepository(localStorage), [
    localStorage,
  ]);

  const establishRepository = useMemo(() => new WalletEstablishRepository(localStorage), [
    localStorage,
  ]);

  const establishAtomOneRepository = useMemo(
    () => new WalletEstablishAtomOneRepository(localStorage),
    [localStorage],
  );

  const addressBookRepository = useMemo(() => new WalletAddressRepository(localStorage), [
    localStorage,
  ]);

  const sessionRepository = useMemo(() => new SessionRepository(localStorage), [localStorage]);

  const chainRepository = useMemo(() => new ChainRepository(localStorage, axiosInstance), [
    localStorage,
    axiosInstance,
  ]);

  const tokenRepository = useMemo(
    () => new TokenRepository(localStorage, axiosInstance, currentGnoNetwork, gnoProvider),
    [localStorage, axiosInstance, currentGnoNetwork, gnoProvider],
  );

  const tokenPriceRepository = useMemo(
    () => new TokenPriceRepository(axiosInstance, currentGnoNetwork),
    [axiosInstance, currentGnoNetwork],
  );

  const transactionHistoryRepository = useMemo(() => {
    if (currentGnoNetwork?.apiUrl) {
      return new TransactionHistoryApiRepository(axiosInstance, currentGnoNetwork);
    }

    return new TransactionHistoryIndexerRepository(axiosInstance, currentGnoNetwork);
  }, [axiosInstance, currentGnoNetwork]);

  const transactionGasRepository = useMemo(() => {
    if (!currentGnoNetwork) {
      return null;
    }

    return new TransactionGasRepository(gnoProvider, axiosInstance, currentGnoNetwork);
  }, [gnoProvider, transactionHistoryRepository, currentGnoNetwork]);

  const chainService = useMemo(() => new ChainService(chainRepository), [chainRepository]);

  const tokenService = useMemo(() => new TokenService(tokenRepository), [tokenRepository]);

  const walletService = useMemo(() => new WalletService(walletRepository), [walletRepository]);

  const balanceService: WalletBalanceService = useMemo(() => {
    const service = new WalletBalanceService(gnoProvider);
    service.setRegistryPaths(getGrc20RegistryPaths(currentGnoNetwork?.chainId));
    return service;
  }, [gnoProvider, currentGnoNetwork?.chainId]);

  const accountService = useMemo(
    () => new WalletAccountService(accountRepository, gnoProvider, walletService),
    [accountRepository, gnoProvider, walletService],
  );

  const addressBookService = useMemo(
    () => new WalletAddressBookService(walletRepository, addressBookRepository),
    [walletRepository, addressBookRepository],
  );

  const establishService = useMemo(
    () => new WalletEstablishService(establishRepository, chainRegistry),
    [establishRepository, chainRegistry],
  );

  const establishAtomOneService = useMemo(
    () => new WalletEstablishAtomOneService(establishAtomOneRepository, chainRegistry),
    [establishAtomOneRepository, chainRegistry],
  );

  const transactionService = useMemo(() => {
    const transactionService = new TransactionService(
      walletService,
      gnoProvider,
      chainRegistry,
      cosmosProvider,
    );
    return transactionService;
  }, [walletService, gnoProvider, chainRegistry, cosmosProvider]);

  const transactionHistoryService = useMemo(
    () => new TransactionHistoryService(gnoProvider, transactionHistoryRepository),
    [gnoProvider, transactionHistoryRepository],
  );

  const transactionGasService = useMemo(() => {
    if (!transactionGasRepository) {
      return null;
    }

    return new TransactionGasService(transactionGasRepository);
  }, [transactionGasRepository]);

  const multisigService = useMemo(() => {
    return new MultisigService(walletService, gnoProvider);
  }, [walletService, gnoProvider]);

  const walletSessionService = useMemo(() => {
    return new WalletSessionService(walletService, sessionRepository, gnoProvider, chainRegistry);
  }, [walletService, sessionRepository, gnoProvider, chainRegistry]);

  const tokenPriceService = useMemo(() => new TokenPriceService(tokenPriceRepository), [
    tokenPriceRepository,
  ]);

  useWindowSize(true);

  return (
    <AdenaContext.Provider
      value={{
        walletService,
        balanceService,
        cosmosBalanceService,
        cosmosProvider,
        chainRegistry,
        tokenRegistry,
        accountService,
        addressBookService,
        establishService,
        establishAtomOneService,
        chainService,
        tokenService,
        transactionService,
        transactionHistoryService,
        transactionGasService,
        multisigService,
        tokenPriceService,
        sessionRepository,
        walletSessionService,
      }}
    >
      {children}
    </AdenaContext.Provider>
  );
};
