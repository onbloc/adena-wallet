import { getWalletFundingAddress } from '@common/utils/account-address';
import { isGRC20TokenModel, isNativeTokenModel } from '@common/validation/validation-token';
import { TOKEN_METAINFOS_RETRY_MS } from '@services/resource/token';
import { TokenState } from '@states';
import { useQuery } from '@tanstack/react-query';
import { GRC20TokenModel, TokenModel } from '@types';
import { Account, TokenProfile } from 'adena-module';
import BigNumber from 'bignumber.js';
import { useAtom } from 'jotai';
import { useCallback, useEffect, useMemo } from 'react';

import {
  buildAccountTokenLogoMap,
  buildTokenLogoMap,
  buildTokenMetaMap,
  fallbackDenomOf,
  makeTokenKey,
  makeTokenKeyByDenom,
  makeTokenKeyByPackagePath,
  mergeTokenMetaMaps,
  resolveTransactionTokenImage,
  tokenResolutionRevision,
} from './helpers/token-metainfo-maps';
import { useChain } from './use-chain';
import { useAdenaContext } from './use-context';
import { useCurrentAccount } from './use-current-account';
import { useGRC20Tokens } from './use-grc20-tokens';
import { useNetwork } from './use-network';
import { useTransferTokens } from './wallet/use-transfer-tokens';

interface GRC20Token {
  tokenId: string;
  name: string;
  symbol: string;
  path: string;
  decimals: number;
  chainId: string;
}

export type UseTokenMetainfoReturn = {
  tokenMetainfos: TokenModel[];
  allTokenMetainfos: TokenModel[] | null;
  currentTokenMetainfos: TokenModel[];
  tokenLogoMap: Record<string, string | null>;
  getTokenAmount: (amount: { value: string; denom: string }) => { value: string; denom: string };
  initTokenMetainfos: () => Promise<void>;
  updateAllTokenMetainfos: () => Promise<void>;
  updateTokenMetainfos: (account: Account, tokenMetainfos: TokenModel[]) => Promise<void>;
  addTokenMetainfo: (tokenMetainfo: GRC20TokenModel) => Promise<boolean>;
  addGRC20TokenMetainfo: ({
    tokenId,
    name,
    symbol,
    path,
    decimals,
  }: GRC20Token) => Promise<boolean>;
  addTokenMetainfos: (tokenMetainfos: TokenModel[]) => Promise<boolean>;
  convertDenom: (
    amount: string,
    denom: string,
    convertType?: 'COMMON' | 'MINIMAL',
  ) => { value: string; denom: string };
  getTokenImage: (token: TokenModel) => string | null;
  getTokenImageByDenom: (denom: string) => string | null;
  getTokenImageByPkgPath: (pkgPath: string) => string | null;
  getTransactionTokenImage: (denom: string) => string | null;
  /** Changes whenever what getTokenAmount / getTransactionTokenImage resolve changes. */
  tokenResolutionRevision: string;
};

export const useTokenMetainfo = (): UseTokenMetainfoReturn => {
  const { balanceService, tokenService, tokenRegistry } = useAdenaContext();
  const [tokenMetainfos, setTokenMetainfo] = useAtom(TokenState.tokenMetainfos);
  const { currentAccount } = useCurrentAccount();
  const { currentNetwork, currentAtomoneNetwork } = useNetwork();
  const chain = useChain();
  const { fetchTransferTokens } = useTransferTokens();
  const { data: grc20Tokens } = useGRC20Tokens();

  const { data: allTokenMetainfos = null } = useQuery<
    { tokenMetainfos: TokenModel[]; complete: boolean },
    Error,
    TokenModel[]
  >({
    queryKey: [
      'useTokenMetainfo/allTokenMetainfos',
      grc20Tokens?.map(token => token.tokenId),
      currentNetwork.networkId,
    ],

    queryFn: async (): Promise<{ tokenMetainfos: TokenModel[]; complete: boolean }> => {
      const { tokenMetainfos: fetchedTokenMetainfos, complete }
        = await tokenService.fetchTokenMetainfosResult({ waitForRetry: true });
      const remainGRC20Tokens = grc20Tokens
        ? grc20Tokens.filter(
            token =>
              !fetchedTokenMetainfos.find(
                // Dedupe by token key (`{packagePath}.{symbol}`), not pkgPath, so
                // two tokens from the same realm are treated as distinct.
                meta => isGRC20TokenModel(meta) && meta?.tokenId === token?.tokenId,
              ),
          )
        : [];

      return { tokenMetainfos: [...fetchedTokenMetainfos, ...remainGRC20Tokens], complete };
    },

    select: data => data.tokenMetainfos,

    staleTime: Infinity,
    // A list built from a partial read is refetched until it is complete.
    refetchInterval: query =>
      query.state.data?.complete === false ? TOKEN_METAINFOS_RETRY_MS : false,
    enabled: !!grc20Tokens,
  });

  const currentTokenMetainfos = useMemo(() => {
    return tokenMetainfos.filter(
      tokenMetainfo => tokenMetainfo.main || tokenMetainfo.networkId === currentNetwork.networkId,
    );
  }, [tokenMetainfos, currentNetwork]);

  // Seed cosmos token entries (e.g. ATONE/PHOTON) into the account's stored
  // metainfos when an AtomOne network is active. Source of truth is
  // `tokenRegistry`, which already enumerates every supported cosmos token per
  // chainProfileId. Without this, cosmos tokens have no persisted `display`
  // flag and the Manage Tokens toggle has nothing to flip.
  useEffect(() => {
    if (!currentAccount) return;
    const atomoneId = currentAtomoneNetwork?.id ?? null;
    if (!atomoneId) return;

    const cosmosProfiles = tokenRegistry.list(atomoneId);
    if (cosmosProfiles.length === 0) return;

    let cancelled = false;

    void (async (): Promise<void> => {
      // Read straight from storage to avoid a race with the recoil-state
      // initializer on first mount, which could overwrite stored entries.
      const stored = await tokenService.getTokenMetainfosByAccountId(currentAccount.id);
      if (cancelled) return;

      const missing = cosmosProfiles.filter(
        profile =>
          !stored.find(m => m.tokenId === profile.id && m.networkId === profile.chainProfileId),
      );
      if (missing.length === 0) return;

      const newEntries: TokenModel[] = missing.map(profile => ({
        main: false,
        tokenId: profile.id,
        networkId: profile.chainProfileId,
        display: true,
        type: 'cosmos-native',
        name: profile.name,
        symbol: profile.symbol,
        decimals: profile.decimals,
        image: profile.iconUrl ?? '',
        denom: getCosmosOriginDenom(profile),
      }));

      const merged = [...stored, ...newEntries];
      await tokenService.updateTokenMetainfosByAccountId(currentAccount.id, merged);
      if (!cancelled) {
        setTokenMetainfo(merged);
      }
    })();

    return (): void => {
      cancelled = true;
    };
  }, [currentAccount, currentAtomoneNetwork?.id, tokenRegistry, tokenService, setTokenMetainfo]);

  const tokenMetaMap = useMemo(
    () =>
      mergeTokenMetaMaps(
        buildTokenMetaMap(allTokenMetainfos ?? []),
        buildTokenMetaMap(currentTokenMetainfos),
      ),
    [allTokenMetainfos, currentTokenMetainfos],
  );

  const tokenLogoMap = useMemo(() => {
    if (!allTokenMetainfos) {
      return {};
    }
    return buildTokenLogoMap(allTokenMetainfos);
  }, [allTokenMetainfos]);

  const accountTokenLogoMap = useMemo(
    () => buildAccountTokenLogoMap(currentTokenMetainfos),
    [currentTokenMetainfos],
  );

  const resolutionRevision = useMemo(
    () => tokenResolutionRevision(tokenMetaMap, tokenLogoMap, accountTokenLogoMap),
    [tokenMetaMap, tokenLogoMap, accountTokenLogoMap],
  );

  const initTokenMetainfos = async (): Promise<void> => {
    if (!currentAccount) {
      return;
    }

    await setTokenMetainfo([]);
    const currentAddress = await getWalletFundingAddress(currentAccount, chain.bech32Prefix);

    /**
     * For accounts with no transfer events, initialize the state with the list of stored tokens.
     */
    const transferTokens = await fetchTransferTokens(currentAddress).catch(() => null);
    if (!transferTokens) {
      await tokenService.initAccountTokenMetainfos(currentAccount.id);
      const tokenMetainfos = await tokenService.getTokenMetainfosByAccountId(currentAccount.id);
      setTokenMetainfo([...tokenMetainfos]);
      return;
    }

    /**
     * When there is a transfer event, verify that the token is new and not part of the list of tokens stored in the existing account.
     * The new tokens are added to the account's token information.
     */
    const storedGRC20Tokens = await tokenService.getTokenMetainfosByAccountId(currentAccount.id);

    const storedGRC20Packages = storedGRC20Tokens
      .filter((token: TokenModel) => token.networkId === currentNetwork.networkId)
      .map(grc20Token => grc20Token.tokenId);

    const filteredGRC20Packages = (transferTokens.grc20Packages || []).filter(
      grc20Token => !storedGRC20Packages.includes(grc20Token.tokenId),
    );

    await addTokenMetainfos(filteredGRC20Packages);

    await tokenService.initAccountTokenMetainfos(currentAccount.id);
    const tokenMetainfos = await tokenService.getTokenMetainfosByAccountId(currentAccount.id);
    setTokenMetainfo([...tokenMetainfos]);
  };

  const updateAllTokenMetainfos = async (): Promise<void> => {
    if (!currentAccount) {
      return;
    }

    const currentAddress = await getWalletFundingAddress(currentAccount, chain.bech32Prefix);

    /**
     * For accounts with no transfer events, initialize the state with the list of stored tokens.
     */
    const transferTokens = await fetchTransferTokens(currentAddress).catch(() => null);
    if (!transferTokens) {
      await tokenService.initAccountTokenMetainfos(currentAccount.id);
      const tokenMetainfos = await tokenService.getTokenMetainfosByAccountId(currentAccount.id);
      setTokenMetainfo([...tokenMetainfos]);
      return;
    }

    /**
     * When there is a transfer event, verify that the token is new and not part of the list of tokens stored in the existing account.
     * The new tokens are added to the account's token information.
     */
    const storedGRC20Tokens = await tokenService.getTokenMetainfosByAccountId(currentAccount.id);

    const storedGRC20Packages = storedGRC20Tokens
      .filter((token: TokenModel) => token.networkId === currentNetwork.networkId)
      .map(grc20Token => grc20Token.tokenId);

    const filteredGRC20Packages = (transferTokens.grc20Packages || []).filter(
      grc20Token => !storedGRC20Packages.includes(grc20Token.tokenId),
    );

    await addTokenMetainfos(filteredGRC20Packages);

    await tokenService.initAccountTokenMetainfos(currentAccount.id);
    const tokenMetainfos = await tokenService.getTokenMetainfosByAccountId(currentAccount.id);
    setTokenMetainfo([...tokenMetainfos]);
  };

  const updateTokenMetainfos = async (
    account: Account,
    tokenMetainfos: TokenModel[],
  ): Promise<void> => {
    // Apply the change to Recoil first so consumers (e.g. wallet-main's
    // metadata-driven row shell) reflect the new display flag synchronously.
    // Without this, navigating away from manage-token immediately after a
    // toggle can race the storage write and briefly re-render the just-hidden
    // token before the atom catches up.
    setTokenMetainfo([...tokenMetainfos]);
    await tokenService.updateTokenMetainfosByAccountId(account.id, tokenMetainfos);
  };

  const convertDenom = (
    amount: string,
    denom: string,
    convertType?: 'COMMON' | 'MINIMAL',
  ): { value: string; denom: string } => {
    if (tokenMetainfos) {
      const tokenMetainfo = tokenMetainfos
        .filter(isNativeTokenModel)
        .find(
          tokenMetainfo =>
            denom.toUpperCase() === tokenMetainfo.symbol.toUpperCase()
            || denom.toUpperCase() === tokenMetainfo.denom.toUpperCase(),
        );

      if (tokenMetainfo) {
        return balanceService.convertDenom(amount, denom, tokenMetainfo, convertType);
      }
    }

    return {
      value: amount,
      denom,
    };
  };

  const getTokenAmount = useCallback(
    (amount: { value: string; denom: string }) => {
      const tokenMeta = tokenMetaMap[amount.denom];
      if (!tokenMeta) {
        return {
          ...amount,
          denom: fallbackDenomOf(amount.denom),
        };
      }
      const value = BigNumber(amount.value)
        .shiftedBy(tokenMeta.decimals * -1)
        .toString();
      const denom = tokenMeta.symbol;
      return {
        value,
        denom,
      };
    },
    [tokenMetaMap],
  );

  const getTokenImage = useCallback(
    (token: TokenModel): string | null => {
      const key = makeTokenKey(token);
      return tokenLogoMap[key] || null;
    },
    [tokenLogoMap],
  );

  const getTokenImageByDenom = useCallback(
    (denom: string): string | null => {
      const key = makeTokenKeyByDenom(denom);
      return tokenLogoMap[key] || null;
    },
    [tokenLogoMap],
  );

  const getTokenImageByPkgPath = useCallback(
    (packagePath: string): string | null => {
      const key = makeTokenKeyByPackagePath(packagePath);
      return tokenLogoMap[key] || null;
    },
    [tokenLogoMap],
  );

  const getTransactionTokenImage = useCallback(
    (denom: string): string | null =>
      resolveTransactionTokenImage(denom, tokenLogoMap, accountTokenLogoMap),
    [tokenLogoMap, accountTokenLogoMap],
  );

  const addTokenMetainfo = async (tokenMetainfo: GRC20TokenModel): Promise<boolean> => {
    if (!currentAccount) {
      return false;
    }
    const changedTokenMetainfo = {
      ...tokenMetainfo,
      // Resource logo first, the token's own contract data behind it — never
      // blank, which would discard an image only the chain knows about.
      image: getTokenImage(tokenMetainfo) || tokenMetainfo.image,
    };

    const tokenMetainfos = await tokenService.getTokenMetainfosByAccountId(currentAccount.id);
    if (
      tokenMetainfos.find(
        item =>
          item.tokenId === changedTokenMetainfo.tokenId
          && item.networkId === changedTokenMetainfo.networkId,
      )
    ) {
      return false;
    }

    await tokenService.updateTokenMetainfosByAccountId(currentAccount.id, [
      ...tokenMetainfos,
      changedTokenMetainfo,
    ]);
    const changedTokenMetainfos = await tokenService.getTokenMetainfosByAccountId(
      currentAccount.id,
    );
    setTokenMetainfo(changedTokenMetainfos);
    return true;
  };

  const addTokenMetainfos = async (tokenMetainfos: TokenModel[]): Promise<boolean> => {
    if (!currentAccount) {
      return false;
    }

    if (tokenMetainfos.length === 0) {
      return true;
    }

    const currentTokenMetainfos = await tokenService.getTokenMetainfosByAccountId(
      currentAccount.id,
    );

    const newTokenMetainfos = tokenMetainfos
      .filter(
        t1 =>
          !currentTokenMetainfos.find(
            t2 => t1.tokenId === t2.tokenId && t1.networkId === t2.networkId,
          ),
      )
      .map(tokenMetainfo => ({
        ...tokenMetainfo,
        main: false,
        display: true,
        image: getTokenImage(tokenMetainfo) || tokenMetainfo.image,
      }));

    await tokenService.updateTokenMetainfosByAccountId(currentAccount.id, [
      ...currentTokenMetainfos,
      ...newTokenMetainfos,
    ]);
    return true;
  };

  const addGRC20TokenMetainfo = async ({
    tokenId,
    name,
    symbol,
    path,
    decimals,
  }: GRC20Token): Promise<boolean> => {
    const tokenMetainfo: GRC20TokenModel = {
      main: false,
      tokenId,
      networkId: currentNetwork.networkId,
      pkgPath: path,
      symbol,
      type: 'grc20',
      name,
      decimals,
      image: getTokenImageByPkgPath(path) || '',
      display: true,
    };
    return addTokenMetainfo(tokenMetainfo);
  };

  return {
    tokenLogoMap,
    tokenMetainfos,
    allTokenMetainfos,
    currentTokenMetainfos,
    getTokenAmount,
    initTokenMetainfos,
    updateAllTokenMetainfos,
    addTokenMetainfo,
    addTokenMetainfos,
    addGRC20TokenMetainfo,
    convertDenom,
    getTokenImage,
    getTokenImageByDenom,
    getTokenImageByPkgPath,
    getTransactionTokenImage,
    tokenResolutionRevision: resolutionRevision,
    updateTokenMetainfos,
  };
};

// Extracts the raw on-chain denom (e.g. "uphoton") from a TokenProfile's
// origin discriminated union. Cosmos-native and cosmos-factory expose `denom`
// directly; cosmos-ibc uses `ibcDenom`. Used when seeding cosmos token
// metainfos so transfer flows can read `tokenMetainfo.denom` without going
// back to the registry.
export const getCosmosOriginDenom = (profile: TokenProfile): string => {
  const { origin } = profile;
  if (origin.kind === 'cosmos-native' || origin.kind === 'cosmos-factory') {
    return origin.denom;
  }
  if (origin.kind === 'cosmos-ibc') {
    return origin.ibcDenom;
  }
  return '';
};
