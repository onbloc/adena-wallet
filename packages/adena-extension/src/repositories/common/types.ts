import {
  Grc20RouteMap,
  GRC20TokenModel,
  GRC721CollectionModel,
  GRC721MetadataModel,
  GRC721Model,
  NetworkMetainfo,
  TokenModel,
} from '@types';

import { AppInfoResponse } from './response';

/** gno-token-resource documents; `complete` is false when one failed to load (not 404). */
export interface TokenMetainfosResult {
  tokenMetainfos: TokenModel[];
  complete: boolean;
}

export interface ITokenRepository extends IGRC721TokenRepository {
  supported: boolean;
  apiUrl: string | null;
  queryUrl: string | null;

  setNetworkMetainfo: (networkMetainfo: NetworkMetainfo) => void;
  fetchTokenMetainfos: () => Promise<TokenMetainfosResult>;
  fetchGrc20Routes: () => Promise<Grc20RouteMap>;
  fetchAppInfos: () => Promise<AppInfoResponse[]>;
  fetchAllGRC20Tokens: () => Promise<GRC20TokenModel[]>;
  fetchGRC20Tokens: (params?: {
    offset?: number;
    limit?: number;
  }) => Promise<{ items: GRC20TokenModel[]; totalCount: number }>;
  fetchAllTransferGRC20TokenPathsBy: (address: string) => Promise<string[]>;
  fetchAccountGRC20Tokens: (address: string) => Promise<GRC20TokenModel[] | null>;
  fetchGRC20TokenByPackagePath: (packagePath: string) => Promise<GRC20TokenModel>;

  getAccountTokenMetainfos: (accountId: string) => Promise<TokenModel[]>;
  updateTokenMetainfos: (accountId: string, tokenMetainfos: TokenModel[]) => Promise<boolean>;
  deleteTokenMetainfos: (accountId: string) => Promise<boolean>;
  deleteAllTokenMetainfo: () => Promise<boolean>;

  deleteGRC721SyncCache: () => Promise<boolean>;
}

export interface IGRC721TokenRepository {
  fetchGRC721Collections: () => Promise<GRC721CollectionModel[]>;
  fetchAccountGRC721CollectionsBy: (address: string) => Promise<GRC721CollectionModel[]>;
  fetchGRC721CollectionByPackagePath: (packagePath: string) => Promise<GRC721CollectionModel>;
  fetchGRC721TokenUriBy: (packagePath: string, tokenId: string) => Promise<string>;
  fetchGRC721TokenMetadataBy: (
    packagePath: string,
    tokenId: string,
  ) => Promise<GRC721MetadataModel>;
  fetchGRC721BalanceBy: (packagePath: string, address: string) => Promise<number>;
  fetchGRC721TokensBy: (packagePath: string, address: string) => Promise<GRC721Model[]>;

  getAccountGRC721CollectionsBy: (
    accountId: string,
    networkId: string,
  ) => Promise<GRC721CollectionModel[]>;
  saveAccountGRC721CollectionsBy: (
    accountId: string,
    networkId: string,
    collections: GRC721CollectionModel[],
  ) => Promise<boolean>;
  getAccountGRC721PinnedPackagesBy: (accountId: string, networkId: string) => Promise<string[]>;
  saveAccountGRC721PinnedPackagesBy: (
    accountId: string,
    networkId: string,
    packagePaths: string[],
  ) => Promise<boolean>;
}
