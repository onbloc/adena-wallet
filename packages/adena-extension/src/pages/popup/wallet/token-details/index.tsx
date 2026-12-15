import etc from '@assets/etc.svg';
import { SCANNER_URL } from '@common/constants/resource.constant';
import { toRegistryKey } from '@common/utils/grc20-token-path';
import { makeQueryString } from '@common/utils/string-utils';
import { isCosmosNativeTokenModel, isGRC20TokenModel } from '@common/validation/validation-token';
import { HighlightNumber, LeftArrowBtn, StaticMultiTooltip, Text } from '@components/atoms';
import { DoubleButton, TransactionHistory } from '@components/molecules';
import useAppNavigate from '@hooks/use-app-navigate';
import { useCurrentAccount } from '@hooks/use-current-account';
import useHistoryData from '@hooks/use-history-data';
import useLink from '@hooks/use-link';
import { useNetwork } from '@hooks/use-network';
import { useNetworkProfile } from '@hooks/use-network-profile';
import useScrollHistory from '@hooks/use-scroll-history';
import useSessionParams from '@hooks/use-session-state';
import { useTokenBalance } from '@hooks/use-token-balance';
import { useTokenTransactions } from '@hooks/wallet/token-details/use-token-transactions';
import { useTokenTransactionsPage } from '@hooks/wallet/token-details/use-token-transactions-page';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import { isAirgapAccount, isMultisigAccount, isSessionAccount } from 'adena-module';
import BigNumber from 'bignumber.js';
import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled, { useTheme } from 'styled-components';

import LoadingTokenDetails from './loading-token-details';

const Wrapper = styled.main`
  ${mixins.flex({ align: 'flex-start', justify: 'flex-start' })};
  width: 100%;
  height: 100%;
  padding-top: 24px;
  padding-bottom: 84px;
  overflow-y: auto;
  .gnot-title {
    width: 100%;
    text-align: center;
    margin: 0px auto;
    line-height: 36px;
  }
  .desc {
    position: absolute;
    bottom: 175px;
    left: 50%;
    transform: translateX(-50%);
    white-space: nowrap;
  }
  .balance-wrapper {
    display: flex;
    width: 100%;
    justify-content: center;
    align-items: center;
  }
`;

const HeaderWrap = styled.div`
  ${mixins.flex({ direction: 'row' })};
  position: relative;
  width: 100%;
  margin-bottom: 20px;
  & > button {
    position: absolute;
    left: 0;
  }
`;

const EtcIcon = styled.div`
  position: absolute;
  right: 0px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  cursor: pointer;
  &.show-tooltip {
    background-color: ${getTheme('neutral', '_7')};
    & > .static-tooltip {
      visibility: visible;
      transition: all 0.1s ease-in-out;
      transform: scale(1);
    }
  }
`;

export const TokenDetails = (): JSX.Element => {
  const theme = useTheme();
  const { scannerParameters } = useNetwork();
  const profile = useNetworkProfile();
  const scrollRef = useRef<HTMLDivElement>(null);
  const { saveScrollPosition } = useScrollHistory(scrollRef);
  const { openLink } = useLink();
  const { navigate } = useAppNavigate<RoutePath.TokenDetails>();
  const { params } = useSessionParams<RoutePath.TokenDetails>();
  const [etcClicked, setEtcClicked] = useState(false);
  const { currentAccount, currentFundingAddress } = useCurrentAccount();
  const tokenBalance = params?.tokenBalance;
  const [bodyElement, setBodyElement] = useState<HTMLBodyElement | undefined>();
  const [loadingNextFetch, setLoadingNextFetch] = useState(false);
  const { clearHistoryData } = useHistoryData();
  const { currentBalances } = useTokenBalance();

  const isNative = tokenBalance && !isGRC20TokenModel(tokenBalance);
  const isCosmosNative = !!tokenBalance && isCosmosNativeTokenModel(tokenBalance);

  // Multisig × Cosmos = permanent non-support (keyrings are Gno-only).
  // Disable the Send button with a tooltip instead of hiding the token so
  // users can still see balances but immediately understand they can't send.
  const isMultisigCosmosBlocked
    = isCosmosNative && !!currentAccount && isMultisigAccount(currentAccount);

  // A SessionAccount address can never receive tokens, so depositing to it is
  // blocked; users deposit to the Master Account instead.
  const isSession = !!currentAccount && isSessionAccount(currentAccount);

  const tokenPath = useMemo(() => {
    if (!tokenBalance || !isGRC20TokenModel(tokenBalance)) {
      return '';
    }
    // Pass the token path (tokenId) so the history query can match both direct
    // token transfers and helper-routed transfers by the token key.
    return tokenBalance.tokenId;
  }, [tokenBalance]);

  const isUsedApi = useMemo(() => {
    return profile?.chainType === 'gno' && !!profile.apiUrl;
  }, [profile]);

  const pageTransactionHistoryQuery = useTokenTransactionsPage(isNative, tokenPath, {
    enabled: isUsedApi && !isCosmosNative,
  });
  const commonTransactionHistoryQuery = useTokenTransactions(isNative, tokenPath, {
    enabled: !isUsedApi && !isCosmosNative,
  });

  const { status, isLoading, isFetching, data, isSupported, fetchNextPage } = useMemo(() => {
    if (isUsedApi) {
      return pageTransactionHistoryQuery;
    }
    return commonTransactionHistoryQuery;
  }, [isUsedApi, pageTransactionHistoryQuery, commonTransactionHistoryQuery]);

  useEffect(() => {
    if (loadingNextFetch && !isLoading && !isFetching) {
      fetchNextPage().then(() => setLoadingNextFetch(false));
    }
  }, [loadingNextFetch, isLoading, isFetching]);

  useEffect(() => {
    if (document.getElementsByTagName('body').length > 0) {
      setBodyElement(document.getElementsByTagName('body')[0]);
    }
  }, [document.getElementsByTagName('body')]);

  const tokenAmount = useMemo((): string => {
    const balance = currentBalances.find(balance => balance.tokenId === tokenBalance?.tokenId);
    return balance?.amount ? BigNumber(balance.amount.value).toFormat() : '0';
  }, [currentBalances, tokenBalance]);

  const transactions = useMemo(() => {
    if (!data) {
      return [];
    }
    return data;
  }, [data]);

  const onScrollListener = (): void => {
    if (bodyElement && scrollRef.current) {
      const scrollHeight = scrollRef.current.clientHeight + scrollRef.current.scrollTop;
      const remain = (scrollRef.current.lastElementChild?.clientHeight || 0) - scrollHeight;
      if (remain < 20) {
        setLoadingNextFetch(true);
      }
    }
  };

  const onClickItem = useCallback(
    (hash: string) => {
      const transactions = data?.flatMap(group => group.transactions) ?? [];
      const transactionInfo = transactions.find(transaction => transaction.hash === hash);
      if (transactionInfo) {
        saveScrollPosition(scrollRef.current?.scrollTop || 0);
        navigate(RoutePath.TransactionDetail, {
          state: { transactionInfo },
        });
      }
    },
    [data, bodyElement],
  );

  const handlePrevButtonClick = (): void => navigate(RoutePath.Wallet);
  const DepositButtonClick = (): void => {
    if (!tokenBalance) {
      return;
    }
    navigate(RoutePath.Deposit, { state: { type: 'token', token: tokenBalance } });
  };

  const SendButtonClick = (): void => {
    if (!currentAccount || !tokenBalance) {
      return;
    }
    clearHistoryData(RoutePath.TransferInput);
    if (isAirgapAccount(currentAccount)) {
      navigate(RoutePath.BroadcastTransaction);
      return;
    }
    navigate(RoutePath.TransferInput, { state: { tokenBalance } });
  };
  const etcButtonClick = (): void => setEtcClicked((prev: boolean) => !prev);

  const getAccountDetailUri = (): string => {
    const scannerUrl = profile?.linkUrl || SCANNER_URL;
    return scannerParameters
      ? `${scannerUrl}/account/${currentFundingAddress}?${makeQueryString(scannerParameters)}`
      : `${scannerUrl}/account/${currentFundingAddress}`;
  };

  const getTokenUri = (): string => {
    if (tokenBalance && isGRC20TokenModel(tokenBalance)) {
      const scannerUrl = profile?.linkUrl || SCANNER_URL;
      // The scanner identifies a GRC20 token by its registry fqname
      // `{packagePath}.{symbol}` — the same token key the wallet uses. Fall back
      // to the bare pkgPath for a legacy value with no symbol.
      const tokenPath = toRegistryKey(tokenBalance.tokenId) ?? tokenBalance.pkgPath;
      return scannerParameters
        ? `${scannerUrl}/tokens/${tokenPath}?${makeQueryString(scannerParameters)}`
        : `${scannerUrl}/tokens/${tokenPath}`;
    }
    return '';
  };

  const getTooltipItems = (): { tooltipText: string; onClick: () => void }[] => {
    const accountDetailItem = {
      tooltipText: 'View on GnoScan',
      onClick: () => openLink(getAccountDetailUri()),
    };
    if (tokenBalance && !isGRC20TokenModel(tokenBalance)) {
      return [accountDetailItem];
    }
    const realmDetailItem = {
      tooltipText: 'Token Details',
      onClick: () => openLink(getTokenUri()),
    };
    return [accountDetailItem, realmDetailItem];
  };

  return (
    <Wrapper ref={scrollRef} onScroll={onScrollListener}>
      <HeaderWrap>
        <LeftArrowBtn onClick={handlePrevButtonClick} />
        <Text type='header4'>{tokenBalance?.name}</Text>
        <EtcIcon className={etcClicked ? 'show-tooltip' : ''} onClick={etcButtonClick}>
          <img src={etc} alt='View on GnoScan' />
          <StaticMultiTooltip bgColor={theme.neutral._7} posTop='28px' items={getTooltipItems()} />
        </EtcIcon>
      </HeaderWrap>

      <div className='balance-wrapper'>
        <HighlightNumber
          value={tokenAmount}
          fontColor={theme.neutral._1}
          fontStyleKey='header2'
          minimumFontSize='24px'
          truncateDecimal
        />
      </div>

      <DoubleButton
        margin='20px 0px 25px'
        leftProps={{
          onClick: DepositButtonClick,
          text: 'Deposit',
          props: { disabled: isSession },
        }}
        rightProps={{
          onClick: SendButtonClick,
          text: 'Send',
          props: {
            disabled: isMultisigCosmosBlocked,
            title: isMultisigCosmosBlocked
              ? 'Multisig accounts do not support Cosmos chains'
              : undefined,
          },
        }}
      />
      {isCosmosNative
        ? (
            <Text className='desc' type='body1Reg' color={theme.neutral.a}>
              Transaction history is not supported yet
            </Text>
          )
        : isLoading && isSupported
          ? (
              <LoadingTokenDetails />
            )
          : transactions.length > 0
            ? (
                <TransactionHistory
                  status={status}
                  transactionInfoLists={isSupported ? transactions : []}
                  onClickItem={onClickItem}
                />
              )
            : (
                <Text className='desc' type='body1Reg' color={theme.neutral.a}>
                  No transaction to display
                </Text>
              )}
    </Wrapper>
  );
};
