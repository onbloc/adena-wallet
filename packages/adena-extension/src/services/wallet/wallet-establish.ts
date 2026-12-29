import { runAllSteps } from '@common/utils/run-all-steps';
import { AGENT_REQUEST_PROTOCOL } from '@inject/agent-host/agent-host-protocol';
import { dropConnectionGrants } from '@inject/agent-host/agent-host-settings';
import { EstablishSite, WalletEstablishRepository } from '@repositories/wallet';
import { ChainRegistry } from 'adena-module';

import { EstablishRevert, revertEstablishedSites } from './establish-revert';

export class WalletEstablishService {
  private walletEstablishRepository: WalletEstablishRepository;
  private chainRegistry: ChainRegistry;

  constructor(walletEstablishRepository: WalletEstablishRepository, chainRegistry: ChainRegistry) {
    this.walletEstablishRepository = walletEstablishRepository;
    this.chainRegistry = chainRegistry;
  }

  public getEstablishedSitesBy = async (accountId: string): Promise<EstablishSite[]> => {
    const establishedSites = await this.walletEstablishRepository.getEstablishedSites();
    return this.selectEstablishedSitesBy(accountId, establishedSites);
  };

  public isEstablishedBy = async (
    accountId: string,
    hostname: string,
    chainId?: string,
  ): Promise<boolean> => {
    const accountSites = await this.getEstablishedSitesBy(accountId);
    if (chainId === undefined) {
      // Legacy hostname-only check: any chainGroup connection counts. Used by
      // header status indicators and other UI gates that pre-date the
      // chainId-aware paths.
      return accountSites.some(site => site.hostname === hostname);
    }
    const siblingChainIds = this.resolveSiblingChainIds(chainId);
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

    await this.walletEstablishRepository.updateEstablishedSitesWith((establishedSites) => {
      const accountSites = this.selectEstablishedSitesBy(accountId, establishedSites);

      // Collapse any existing entry in the same (hostname, chainGroup) bucket so
      // a single approval covers the whole chainGroup. Mirrors
      // WalletEstablishAtomOneService.establishBy.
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
    await this.walletEstablishRepository.updateEstablishedSitesWith(sites =>
      revertEstablishedSites(sites, revert),
    );
  };

  public unEstablishBy = async (
    accountId: string,
    hostname: string,
    chainId?: string,
  ): Promise<void> => {
    await this.walletEstablishRepository.updateEstablishedSitesWith((establishedSites) => {
      const accountSites = this.selectEstablishedSitesBy(accountId, establishedSites);
      const retained = accountSites.filter((site) => {
        if (chainId === undefined) {
          // Legacy: revoke every entry for the hostname.
          return site.hostname !== hostname;
        }
        const siblingChainIds = this.resolveSiblingChainIds(chainId);
        return !(site.hostname === hostname && siblingChainIds.includes(site.chainId));
      });
      return {
        ...establishedSites,
        [accountId]: retained,
      };
    });

    // An agent connection also ends the tokens issued to its processes.
    if (hostname.startsWith(AGENT_REQUEST_PROTOCOL)) {
      await dropConnectionGrants(accountId, hostname);
    }
  };

  public clear = async (): Promise<boolean> => {
    await runAllSteps([
      () => this.walletEstablishRepository.deleteEstablishedSites(),
      () => dropConnectionGrants(),
    ]);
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
