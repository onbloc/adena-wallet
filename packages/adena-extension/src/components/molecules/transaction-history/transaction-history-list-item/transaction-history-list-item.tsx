import AddPackageIcon from '@assets/addpkg.svg';
import UnknownTokenIcon from '@assets/common-unknown-token.svg';
import ContractIcon from '@assets/contract.svg';
import FailedIcon from '@assets/failed.svg';
import SuccessIcon from '@assets/success.svg';
import { TokenBalance } from '@components/molecules';
import { UseQueryOptions, UseQueryResult } from '@tanstack/react-query';
import React, { useMemo, useState } from 'react';

import { TransactionHistoryListItemWrapper } from './transaction-history-list-item.styles';

export interface TransactionHistoryListItemProps {
  hash: string;
  logo?: string;
  type: 'TRANSFER' | 'TRANSFER_GRC721' | 'ADD_PACKAGE' | 'CONTRACT_CALL' | 'MULTI_CONTRACT_CALL';
  status: 'SUCCESS' | 'FAIL';
  title: string;
  description?: string;
  extraInfo?: string;
  amount: {
    value: string;
    denom: string;
  };
  /** Base units with no known decimals; shown greyed out. */
  amountUnresolved?: boolean;
  valueType: 'DEFAULT' | 'ACTIVE' | 'BLUR';
  queryGRC721TokenUri?: (
    packagePath: string,
    tokenId: string,
    options?: Omit<UseQueryOptions<string | null, Error>, 'queryKey' | 'queryFn'>,
  ) => UseQueryResult<string | null>;
  onClickItem: (hash: string) => void;
}

const TransactionHistoryListItem: React.FC<TransactionHistoryListItemProps> = (args) => {
  const {
    hash,
    logo,
    type,
    status,
    title,
    extraInfo,
    description,
    amount,
    amountUnresolved = false,
    valueType,
    queryGRC721TokenUri,
    onClickItem,
  } = args;
  // The source that failed, not a row-wide flag, so a new logo URL is still tried.
  const [failedLogoSrc, setFailedLogoSrc] = useState<string | null>(null);
  const [isLoadedLogo, setIsLoadedLogo] = useState(false);

  const tokenUriQuery
    = type === 'TRANSFER_GRC721' && queryGRC721TokenUri !== undefined
      ? queryGRC721TokenUri(logo || '', '0')
      : null;

  const sourceImage = useMemo(() => {
    if (type === 'TRANSFER_GRC721' && tokenUriQuery) {
      if (!isLoadedLogo) {
        return `${UnknownTokenIcon}`;
      }

      return tokenUriQuery?.data || `${UnknownTokenIcon}`;
    }

    if (type === 'ADD_PACKAGE') {
      return `${AddPackageIcon}`;
    }

    if (type === 'CONTRACT_CALL') {
      return `${ContractIcon}`;
    }

    if (type === 'MULTI_CONTRACT_CALL') {
      return `${ContractIcon}`;
    }

    if (!logo) {
      return `${UnknownTokenIcon}`;
    }

    return `${logo}`;
  }, [isLoadedLogo, type, logo, tokenUriQuery]);

  const logoImage = sourceImage === failedLogoSrc ? `${UnknownTokenIcon}` : sourceImage;

  const handleLogoError = (event: React.SyntheticEvent<HTMLImageElement>): void => {
    setFailedLogoSrc(event.currentTarget.getAttribute('src'));
  };

  const handleLoadLogo = (): void => {
    setIsLoadedLogo(true);
  };

  const getValueTypeClassName = useMemo(() => {
    if (valueType === 'ACTIVE') {
      return 'active';
    }
    if (valueType === 'BLUR') {
      return 'blur';
    }
    return '';
  }, [valueType]);

  const withSignAmount = useMemo(() => {
    return valueType === 'ACTIVE';
  }, [valueType]);

  return (
    <TransactionHistoryListItemWrapper onClick={(): void => onClickItem(hash)}>
      <div className='logo-wrapper'>
        <img
          className='logo'
          src={logoImage}
          alt='logo image'
          onLoad={handleLoadLogo}
          onError={handleLogoError}
        />
        <img
          className='badge'
          src={status === 'SUCCESS' ? SuccessIcon : FailedIcon}
          alt='status badge'
        />
      </div>

      <div className='title-wrapper'>
        <span className={description ? 'title' : 'title extend'}>
          <span className='info'>{title}</span>
          {extraInfo && <span className='extra-info'>{extraInfo}</span>}
        </span>
        {description && <span className='description'>{description}</span>}
      </div>

      <div
        className={`value-wrapper ${getValueTypeClassName}${amountUnresolved ? ' unresolved' : ''}`}
      >
        {type === 'MULTI_CONTRACT_CALL'
          ? (
              <span className='value more'>More</span>
            )
          : type === 'TRANSFER_GRC721'
            ? (
                <span className='value grc721'>{`${amount.denom} #${amount.value}`}</span>
              )
            : (
                <TokenBalance
                  value={amount.value}
                  denom={amount.denom}
                  fontStyleKey='body2Reg'
                  minimumFontSize='11px'
                  orientation='HORIZONTAL'
                  withSign={withSignAmount}
                  truncateDecimal
                />
              )}
      </div>
    </TransactionHistoryListItemWrapper>
  );
};

export default TransactionHistoryListItem;
