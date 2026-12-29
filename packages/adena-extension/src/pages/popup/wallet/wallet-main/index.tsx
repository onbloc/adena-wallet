import IconDeposit from '@assets/icon-deposit';
import IconSend from '@assets/icon-send';
import IconSign from '@assets/icon-sign';
import { getTokenPriceKeyOf } from '@common/utils/price-utils';
import { MainActionButton, OfflineBanner } from '@components/atoms';
import MainManageTokenButton from '@components/pages/main/main-manage-token-button/main-manage-token-button';
import MainNetworkLabel from '@components/pages/main/main-network-label/main-network-label';
import MainTokenBalance from '@components/pages/main/main-token-balance/main-token-balance';
import MainTotalPrice from '@components/pages/main/main-total-price/main-total-price';
import TokenList, { TokenListItemState } from '@components/pages/wallet-main/token-list/token-list';
import useAppNavigate from '@hooks/use-app-navigate';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useLoadImages } from '@hooks/use-load-images';
import { useNetwork } from '@hooks/use-network';
import { useChainBlockTime } from '@hooks/wallet/use-chain-block-time';
import { useIsCurrentSessionRevoked } from '@hooks/wallet/use-current-session-revoked';
import { useHomeLifecycle } from '@hooks/wallet/use-home-lifecycle';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { useVestingInfo } from '@hooks/wallet/use-vesting-info';
import mixins from '@styles/mixins';
import { revokedDimStyle } from '@styles/session-revoked';
import { getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import { isAirgapAccount, isMultisigAccount, isSessionAccount } from 'adena-module';
import type { JSX, ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled, { css } from 'styled-components';

const ROW_COUNT_CACHE_KEY = 'walletMain.tokenRowCount';
// The vesting panel needs the chain's clock, not the device's. It is polled
// once a second while a panel is open so Spendable keeps moving, and slowly the
// rest of the time so opening a panel finds a value already cached.
const VESTING_BLOCK_TIME_OPEN_INTERVAL = 1_000;
const VESTING_BLOCK_TIME_IDLE_INTERVAL = 30_000;

// Read the last known visible token row count synchronously so the first
// frame can reserve N placeholder rows. This keeps the list height stable
// across cold starts where tokenMetainfos hydrate from chrome.storage and
// would otherwise grow row-by-row (0 → 1 → 3) as Gno + Cosmos arrive.
function readCachedRowCount(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(ROW_COUNT_CACHE_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  catch {
    return 0;
  }
}

// The network label is position: fixed, so the flow reserves its slot with padding.
const NETWORK_LABEL_SLOT_HEIGHT = 37;
// `main` gets `padding: 0 20px` from GlobalPopupStyle; full-bleed children cancel it.
const MAIN_SIDE_PADDING = 20;

// A see-through bar would show the undimmed notice under it, so only its content is dimmed.
const opaqueDimmedBar = css`
  opacity: 1;
  background-color: ${getTheme('neutral', '_8')};

  > * {
    opacity: 0.5;
  }
`;

const Wrapper = styled.main<{ $dimmed: boolean }>`
  padding-top: ${NETWORK_LABEL_SLOT_HEIGHT}px;
  text-align: center;
  overflow-x: hidden;
  overflow-y: auto;

  ${revokedDimStyle}

  /* Negative margins cancel the global main padding so the bar spans the
     scrollport. top: 0 holds it at its own flow position (the bottom of the
     reserved slot); a positive offset would push it down and open a gap for
     content to scroll through. z-index stays under the label (10). */
  .offline-banner-slot {
    position: sticky;
    top: 0;
    z-index: 9;
    margin: 0 -${MAIN_SIDE_PADDING}px 12px;
  }

  /* The banner renders null when online. */
  .offline-banner-slot:empty {
    display: none;
  }

  /* Not about the current account, so a revoked session does not dim it. */
  .notice-slot {
    margin-bottom: 12px;
    text-align: left;
    opacity: 1;
    pointer-events: auto;
  }

  .notice-slot:empty {
    display: none;
  }

  ${({ $dimmed }): ReturnType<typeof css> | false =>
    $dimmed
    && css`
      /* The bar still takes the click, which would else reach a Stop button hidden under it. */
      .offline-banner-slot,
      .network-label-wrapper {
        pointer-events: auto;

        > * {
          pointer-events: none;
        }
      }

      .offline-banner-slot:has(~ .notice-slot:not(:empty)),
      .network-label-wrapper:has(~ .notice-slot:not(:empty)) {
        ${opaqueDimmedBar}
      }

      /* Firefox before 121 has no :has, so there the bars cannot depend on the notice. */
      @supports not selector(:has(*)) {
        .offline-banner-slot,
        .network-label-wrapper {
          ${opaqueDimmedBar}
        }
      }
    `}

  .network-label-wrapper {
    position: fixed;
    height: auto;
    top: 48px;
    left: var(--adena-page-inset, 0px);
    right: var(--adena-page-inset, 0px);
    background-color: ${({ theme }): string => theme.neutral._8};
    z-index: 10;
  }

  .token-balance-wrapper {
    display: flex;
    align-items: center;
    justify-content: flex-start;
  }

  .main-button-wrapper {
    ${mixins.flex({ direction: 'row', justify: 'space-between' })};
    width: 100%;
    gap: 8px;
    margin: 14px 0px 30px;
  }

  .manage-token-button-wrapper {
    display: flex;
    margin: 24px auto 60px auto;
    align-items: center;
    justify-content: center;
  }
`;

interface WalletMainProps {
  /** Shown between the network label and the balance. Takes no space while empty. */
  notice?: ReactNode;
}

export const WalletMain = ({ notice }: WalletMainProps): JSX.Element => {
  useHomeLifecycle();
  const { navigate } = useAppNavigate();
  const { currentNetwork } = useNetwork();
  const { currentAccount } = useCurrentAccount();
  const { failedNetwork } = useNetwork();

  const networkUnresponsive = failedNetwork === true;
  const sessionRevoked = useIsCurrentSessionRevoked();
  const actionsDisabled = networkUnresponsive || sessionRevoked;
  // A SessionAccount address can never receive tokens, so depositing to it is
  // blocked; users deposit to the Master Account instead.
  const isSession = useMemo(
    () => (currentAccount ? isSessionAccount(currentAccount) : false),
    [currentAccount],
  );

  const { addLoadingImages, completeImageLoading } = useLoadImages();

  // Null for every account without a grant, which is all but a handful; the
  // native token row reveals the padlock and expander only when it is set.
  const { vestingInfo } = useVestingInfo();
  const {
    balance: { mainTokenBalance, currentBalances, loadingTokenKeys, errorNetworkIds },
    tokens,
    tokenPrices,
    isAwaitingQuotes,
    isQuotePartial,
    portfolioValue,
    usdDisplayMode,
    mainBalanceValue,
    headline,
  } = useMainPortfolio(vestingInfo);
  // The open panel lives here rather than inside the row so the block-time poll
  // can follow it, and so the rows stay presentational.
  const [expandedVestingTokenId, setExpandedVestingTokenId] = useState<string | null>(null);
  const blockTimeSec = useChainBlockTime(
    !!vestingInfo,
    expandedVestingTokenId === null
      ? VESTING_BLOCK_TIME_IDLE_INTERVAL
      : VESTING_BLOCK_TIME_OPEN_INTERVAL,
  );

  const onToggleVesting = useCallback((tokenId: string) => {
    setExpandedVestingTokenId(prev => (prev === tokenId ? null : tokenId));
  }, []);

  // An account with no grant has no panel to keep open.
  useEffect(() => {
    if (!vestingInfo) {
      setExpandedVestingTokenId(null);
    }
  }, [vestingInfo]);

  // Captured once on first render — never updates so the placeholder count
  // can't shift while metainfos hydrate.
  const cachedRowCountRef = useRef<number>(readCachedRowCount());

  const showSignTxButton = useMemo(() => {
    if (!currentAccount) return false;

    return !isAirgapAccount(currentAccount) && !isMultisigAccount(currentAccount);
  }, [currentAccount]);

  const onClickDepositButton = (): void =>
    navigate(RoutePath.WalletSearch, { state: { type: 'deposit' } });

  const onClickActionButton = (): void => {
    if (!currentAccount) {
      return;
    }
    if (isAirgapAccount(currentAccount)) {
      navigate(RoutePath.BroadcastTransaction);
      return;
    }
    if (isMultisigAccount(currentAccount)) {
      navigate(RoutePath.BroadcastMultisigTransactionScreen);
      return;
    }
    navigate(RoutePath.WalletSearch, { state: { type: 'send' } });
  };

  const onClickSignButton = (): void => {
    if (!currentAccount) {
      return;
    }

    navigate(RoutePath.SignMultisigTransactionScreen);
    return;
  };

  const actionButtonText: string | null = useMemo(() => {
    if (!currentAccount) {
      return null;
    }

    if (isMultisigAccount(currentAccount)) {
      return 'Broadcast';
    }

    return 'Send';
  }, [isMultisigAccount, currentAccount]);

  const itemStateByTokenId = useMemo<Record<string, TokenListItemState>>(() => {
    const map: Record<string, TokenListItemState> = {};
    for (const tokenBalance of currentBalances) {
      const key = `${tokenBalance.tokenId}:${tokenBalance.networkId}`;
      const error = errorNetworkIds.has(tokenBalance.networkId);
      const quoteMissing = isQuotePartial && !tokenPrices[getTokenPriceKeyOf(tokenBalance)];
      map[tokenBalance.tokenId] = {
        loading: !error && (isAwaitingQuotes || quoteMissing || loadingTokenKeys.has(key)),
        error,
      };
    }
    return map;
  }, [
    currentBalances,
    loadingTokenKeys,
    errorNetworkIds,
    isAwaitingQuotes,
    isQuotePartial,
    tokenPrices,
  ]);

  const tokenImages = useMemo(() => {
    return tokens.map(token => token.logo);
  }, [tokens]);

  const onClickTokenListItem = useCallback(
    (tokenId: string) => {
      const tokenBalance = currentBalances.find(tokenBalance => tokenBalance.tokenId === tokenId);
      if (!tokenBalance) {
        window.alert('Token not found');
        return;
      }
      navigate(RoutePath.TokenDetails, {
        state: { tokenBalance },
      });
    },
    [navigate, currentBalances],
  );

  const onClickManageButton = useCallback(() => {
    navigate(RoutePath.ManageToken);
  }, [navigate]);

  useEffect(() => {
    addLoadingImages(tokenImages);
  }, [tokenImages.length]);

  useEffect(() => {
    if (tokens.length === 0) return;
    try {
      window.localStorage.setItem(ROW_COUNT_CACHE_KEY, String(tokens.length));
    }
    catch {
      // Storage may be unavailable (private mode, quota); placeholder count
      // simply stays at its previous value next mount.
    }
  }, [tokens.length]);

  return (
    <Wrapper $dimmed={sessionRevoked}>
      <div className='offline-banner-slot'>
        <OfflineBanner />
      </div>
      <div className='network-label-wrapper'>
        <MainNetworkLabel
          networkName={currentNetwork.networkName}
          onClick={(): void => navigate(RoutePath.ChangeNetwork)}
        />
      </div>
      <div className='notice-slot'>{notice}</div>
      <div className='token-balance-wrapper'>
        {portfolioValue && headline.mode === 'usd'
          ? (
              <MainTotalPrice
                value={portfolioValue}
                unavailable={headline.unavailable}
                loading={headline.loading}
              />
            )
          : (
              <MainTokenBalance
                amount={{
                  value: mainBalanceValue,
                  denom: mainTokenBalance === null ? '' : mainTokenBalance.denom,
                }}
                loading={headline.loading}
              />
            )}
      </div>

      <div className='main-button-wrapper'>
        <MainActionButton
          icon={<IconDeposit />}
          label='Deposit'
          onClick={onClickDepositButton}
          disabled={actionsDisabled || isSession}
        />
        <MainActionButton
          icon={<IconSend />}
          label={actionButtonText ?? ''}
          onClick={onClickActionButton}
          disabled={actionsDisabled}
        />
        {showSignTxButton && (
          <MainActionButton
            icon={<IconSign />}
            label='Sign'
            onClick={onClickSignButton}
            disabled={actionsDisabled}
          />
        )}
      </div>

      <div className='token-list-wrapper'>
        <TokenList
          tokens={tokens}
          usdDisplay={usdDisplayMode}
          itemStateByTokenId={itemStateByTokenId}
          expandedVestingTokenId={expandedVestingTokenId}
          blockTimeSec={blockTimeSec}
          onToggleVesting={onToggleVesting}
          placeholderCount={cachedRowCountRef.current}
          disabled={actionsDisabled}
          completeImageLoading={completeImageLoading}
          onClickTokenItem={onClickTokenListItem}
        />
      </div>

      <div className='manage-token-button-wrapper'>
        <MainManageTokenButton onClick={onClickManageButton} disabled={actionsDisabled} />
      </div>
    </Wrapper>
  );
};
