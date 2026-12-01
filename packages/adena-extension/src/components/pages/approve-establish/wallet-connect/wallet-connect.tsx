import DefaultFavicon from '@assets/favicon-default.svg';
import { Text } from '@components/atoms';
import { ApproveLoading, BottomFixedLoadingButtonGroup } from '@components/molecules';
import React, { useEffect } from 'react';

import { WalletConnectWrapper } from './wallet-connect.styles';

// The programs behind an AI agent's request, as the operating system reports them.
export interface WalletConnectRequester {
  client?: string;
  program?: string;
}

const MAX_SHOWN_PATH = 120;

// Keeps both ends of a long path: the start says where it lives, the end
// which program it is.
const shortenMiddle = (text: string): string =>
  text.length <= MAX_SHOWN_PATH ? text : `${text.slice(0, 50)}…${text.slice(-(MAX_SHOWN_PATH - 51))}`;

export interface WalletConnectProps {
  loading: boolean;
  requester?: WalletConnectRequester;
  app: string;
  logo: string;
  domain: string;
  processing: boolean;
  done: boolean;
  onClickConnect: () => void;
  onClickCancel: () => void;
  onResponse: () => void;
  onTimeout: () => void;
}

const WalletConnect: React.FC<WalletConnectProps> = ({
  loading,
  requester,
  app,
  logo,
  domain,
  processing,
  done,
  onClickConnect,
  onClickCancel,
  onResponse,
}) => {
  if (loading) {
    return <ApproveLoading rightButtonText='Connect' />;
  }

  useEffect(() => {
    if (done) {
      onResponse();
    }
  }, [done, onResponse]);

  return (
    <WalletConnectWrapper>
      <Text className='main-title' type='header4'>
        {`Connect to ${app}`}
      </Text>

      <div className='logo-wrapper'>
        <img src={logo || DefaultFavicon} alt='logo img' />
      </div>

      <div className='domain-wrapper'>
        <span>{domain}</span>
      </div>

      {requester && (
        <div className='requester'>
          <span className='label'>Started by</span>
          <span className='value' title={requester.client}>
            {shortenMiddle(requester.client ?? 'Unknown program')}
          </span>
          <span className='label'>Agent program</span>
          <span className='value' title={requester.program}>
            {shortenMiddle(requester.program ?? 'Unknown program')}
          </span>
          <span className='hint'>
            Reported by the operating system. Connect only if this is the AI client you started.
          </span>
        </div>
      )}

      <div className='info-table'>
        <div className='info-table-header'>
          <span>Allow this site to:</span>
        </div>
        <div className='info-table-body'>
          <div className='row'>
            <span>See your address, balance and activity </span>
          </div>
          <div className='row'>
            <span>Suggest transactions to approve</span>
          </div>
        </div>
      </div>

      <div className='description-wrapper'>
        <span>Only connect to websites you trust.</span>
      </div>

      <BottomFixedLoadingButtonGroup
        filled
        leftButton={{
          text: 'Cancel',
          onClick: onClickCancel,
        }}
        rightButton={{
          primary: true,
          loading: processing,
          text: 'Connect',
          onClick: onClickConnect,
        }}
      />
    </WalletConnectWrapper>
  );
};

export default WalletConnect;
