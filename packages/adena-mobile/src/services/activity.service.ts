import { Account } from '../domain/account';
import { Activity, ActivityFilter, ActivitySwap, ActivityType } from '../domain/activity';
import { Network } from '../domain/network';
import { Page } from '../domain/nft';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { AccountService } from './account.service';

export class ActivityService {
  constructor(private readonly chainRegistry: ChainRegistry, private readonly accountService: AccountService) {}

  isSupported(network: Network): boolean {
    return this.chainRegistry.history(network).isSupported(network);
  }

  getActivities(account: Account, network: Network, filter: ActivityFilter, cursor?: string | null): Promise<Page<Activity>> {
    return this.getActivitiesOf(this.accountService.getAddress(account, network), network, filter, cursor);
  }

  getActivitiesOf(address: string, network: Network, filter: ActivityFilter, cursor?: string | null): Promise<Page<Activity>> {
    return this.chainRegistry.history(network).getActivities(address, network, filter, cursor);
  }

  async getSwap(hash: string, network: Network, type?: ActivityType): Promise<ActivitySwap | null> {
    return (await this.chainRegistry.history(network).getSwap?.(hash, network, type)) ?? null;
  }
}
