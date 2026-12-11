import { Activity, ActivityFilter, ActivitySwap } from '../../domain/activity';
import { ChainFamily, Network } from '../../domain/network';
import { Page } from '../../domain/nft';

export interface HistoryRepository {
  readonly family: ChainFamily;
  isSupported(network: Network): boolean;
  getActivities(address: string, network: Network, filter: ActivityFilter, cursor?: string | null): Promise<Page<Activity>>;
  // Executed swap amounts of one transaction, for histories whose list omits them.
  getSwap?(hash: string, network: Network): Promise<ActivitySwap | null>;
}
