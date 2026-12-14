import { Icon } from '@components/atoms';
import { Datatable } from '@components/atoms/datatable';
import { BottomFixedButton, TitleWithDesc } from '@components/molecules';
import { Document } from 'adena-module';
import React, { useMemo } from 'react';

import { ApproveLedgerLoadingWrapper } from './approve-ledger-loading.styles';

export interface ApproveLedgerLoadingProps {
  document: Document | null;
  // Once the signed transaction is being sent it can no longer be cancelled.
  broadcasting?: boolean;
  onClickCancel: () => void;
}

export const ApproveLedgerLoading: React.FC<ApproveLedgerLoadingProps> = ({
  document,
  broadcasting = false,
  onClickCancel,
}) => {
  const documentData = useMemo(() => {
    if (!document) {
      return null;
    }
    const gasFee = document.fee.amount[0]
      ? `${document.fee.amount[0]?.amount}${document.fee.amount[0]?.denom}`
      : '';
    return [
      { key: 'Chain ID', value: document.chain_id },
      { key: 'Account', value: document.account_number },
      { key: 'Sequence', value: document.sequence },
      { key: 'Gas Fee', value: gasFee },
      { key: 'Gas Wanted', value: document.fee.gas },
    ];
  }, [document]);

  return (
    <ApproveLedgerLoadingWrapper>
      <Icon name='iconConnectLoading' className='icon' />
      {broadcasting
        ? (
            <TitleWithDesc
              title={'Broadcasting\nTransaction'}
              desc={'Your transaction was approved and is\nbeing sent. Please wait.'}
            />
          )
        : (
            <TitleWithDesc
              title={'Requesting Approval\non Hardware Wallet'}
              desc={'Please approve this transaction on your\nledger device to proceed.'}
            />
          )}

      {documentData && (
        <div className='data-wrapper'>
          <Datatable data={documentData} />
        </div>
      )}
      {!broadcasting && <BottomFixedButton text='Cancel' onClick={onClickCancel} />}
    </ApproveLedgerLoadingWrapper>
  );
};
