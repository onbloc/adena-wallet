import { EstablishSite } from '@repositories/wallet';
import { WalletEstablishAtomOneRepository } from '@repositories/wallet/wallet-establish-atomone';
import { ChainRegistry } from 'adena-module';

import { EstablishRevert, revertEstablishedSites } from './establish-revert';

export class WalletEstablishAtomOneService {
  private repository: WalletEstablishAtomOneRepository;
  private chainRegistry: ChainRegistry;

  constructor(repository: WalletEstablishAtomOneRepository, chainRegistry: ChainRegistry) {
    this.repository = repository;
    this.chainRegistry = chainRegistry;
  }

  public getEstablishedSitesBy = async (accountId: string): Promise<EstablishSite[]> => {
    const establishedSites = await this.repository.getEstablishedSites();
    return this.selectEstablishedSitesBy(accountId, establishedSites);
  };

  public isEstablishedBy = async (
    accountId: string,
    hostname: string,
    chainId: string,
  ): Promise<boolean> => {
    const siblingChainIds = this.resolveSiblingChainIds(chainId);
    const accountSites = await this.getEstablishedSitesBy(accountId);
    return accountSites.some(
      site => site.hostname === hostname && siblingChainIds.includes(site.chainId),
    );
  };

  public establishBy = async (
    accountId: string,
    chainId: string,
    establishedInfo: {
      hostname: string;
      accountId: string;
      appName: string;
      favicon?: string | null;
    },
  ): Promise<EstablishRevert> => {
    const siblingChainIds = this.resolveSiblingChainIds(chainId);
    const written: EstablishSite = {
      hostname: establishedInfo.hostname,
      chainId,
      account: establishedInfo.accountId,
      name: establishedInfo.appName,
      favicon: establishedInfo.favicon ?? null,
      establishedTime: `${new Date().getTime()}`,
    };
    let replaced: EstablishSite[] = [];

    await this.repository.updateEstablishedSitesWith((establishedSites) => {
      const accountSites = this.selectEstablishedSitesBy(accountId, establishedSites);
      const isReplaced = (site: EstablishSite): boolean =>
        site.hostname === establishedInfo.hostname && siblingChainIds.includes(site.chainId);
      replaced = accountSites.filter(isReplaced);
      return {
        ...establishedSites,
        [accountId]: [...accountSites.filter(site => !isReplaced(site)), written],
      };
    });

    return { accountId, written, replaced };
  };

  /** Undoes an establishBy whose request ended; see revertEstablishedSites. */
  public revertEstablish = async (revert: EstablishRevert): Promise<void> => {
    await this.repository.updateEstablishedSitesWith(sites => revertEstablishedSites(sites, revert));
  };

  public unEstablishBy = async (
    accountId: string,
    hostname: string,
    chainId: string,
  ): Promise<void> => {
    const siblingChainIds = this.resolveSiblingChainIds(chainId);

    await this.repository.updateEstablishedSitesWith((establishedSites) => {
      const accountSites = this.selectEstablishedSitesBy(accountId, establishedSites);
      const retained = accountSites.filter(
        site => !(site.hostname === hostname && siblingChainIds.includes(site.chainId)),
      );
      return {
        ...establishedSites,
        [accountId]: retained,
      };
    });
  };

  public clear = async (): Promise<boolean> => {
    await this.repository.deleteEstablishedSites();
    return true;
  };

  private resolveSiblingChainIds = (chainId: string): string[] => {
    const chain = this.chainRegistry.getChainByChainId(chainId);
    if (!chain) {
      throw new Error(`Unknown chainId: ${chainId}`);
    }
    return this.chainRegistry
      .listNetworkProfilesByChain(chain.chainGroup)
      .map(profile => profile.chainId);
  };

  private selectEstablishedSitesBy = (
    accountId: string,
    establishedSites: { [key in string]: EstablishSite[] },
  ): EstablishSite[] => {
    return establishedSites[accountId] ?? [];
  };
}
