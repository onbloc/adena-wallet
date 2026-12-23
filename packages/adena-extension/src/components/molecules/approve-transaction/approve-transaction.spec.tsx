import { GlobalPopupStyle } from '@styles/global-style';
import theme from '@styles/theme';
import { fireEvent, render, screen } from '@testing-library/react';
import { NetworkFeeSettingType } from '@types';
import { Provider as JotaiProvider } from 'jotai';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { ApproveTransaction, ApproveTransactionProps } from '.';

const args: ApproveTransactionProps = {
  domain: '',
  loading: true,
  logo: '',
  title: 'Sign Transaction',
  memo: '',
  hasMemo: true,
  transactionMessages: [],
  changeTransactionMessages: () => {
    return;
  },
  contracts: [
    {
      type: '/vm.m_call',
      function: 'GetBoardIDFromName',
      value: '',
    },
  ],
  networkFee: {
    amount: '0.0048',
    denom: 'GNOT',
  },
  transactionData: '',
  opened: false,
  processing: false,
  done: false,
  changeMemo: () => {
    return;
  },
  onResponse: () => {
    return;
  },
  onTimeout: () => {
    return;
  },
  onToggleTransactionData: () => {
    return;
  },
  onClickConfirm: () => {
    return;
  },
  onClickCancel: () => {
    return;
  },
  openScannerLink: vi.fn(),
  useNetworkFeeReturn: {
    isLoading: false,
    isFetchedEstimateGasInfo: true,
    isFetchedPriceTiers: true,
    isSimulateError: false,
    currentGasInfo: {
      gasFee: 0.00000048,
      gasPrice: 0.00000000048,
      gasUsed: 100000,
      gasWanted: 150000,
      simulateErrorMessage: null,
    },
    currentStorageDeposits: {
      storageDeposit: 0,
      unlockDeposit: 0,
      storageUsage: 0,
      releaseStorageUsage: 0,
    },
    networkFee: {
      amount: '0.0048',
      denom: 'GNOT',
    },
    gasAdjustment: '1.5',
    setGasAdjustment: () => {
      return;
    },
    currentGasFeeRawAmount: 4800,
    changedGasInfo: null,
    networkFeeSettingType: NetworkFeeSettingType.AVERAGE,
    networkFeeSettings: [],
    setNetworkFeeSetting: () => {
      return;
    },
    save: () => {
      return;
    },
  },
};

const show = (props: Partial<ApproveTransactionProps> = {}): void => {
  render(
    <JotaiProvider>
      <GlobalPopupStyle />
      <ThemeProvider theme={theme}>
        <ApproveTransaction {...args} {...props} />
      </ThemeProvider>
    </JotaiProvider>,
  );
};

describe('ApproveTransaction Component', () => {
  it('ApproveTransaction render', () => {
    show();
  });

  it('explains a blocked AI proposal whose transaction was never read', () => {
    const onClickCancel = vi.fn();
    const onClickConfirm = vi.fn();
    show({
      loading: false,
      contracts: [],
      transactionData: undefined,
      networkFee: null,
      aiProposalBannerMessage: 'The network was changed.',
      onClickCancel,
      onClickConfirm,
    });
    expect(screen.getByText('The network was changed.')).toBeInTheDocument();
    expect(screen.queryByText('Insufficient Fees')).toBeNull();
    fireEvent.click(screen.getByText('Approve'));
    expect(onClickConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Cancel'));
    expect(onClickCancel).toHaveBeenCalled();
  });

  it('cannot approve a blocked AI proposal that was read before', () => {
    const onClickConfirm = vi.fn();
    show({ loading: false, aiProposalBannerMessage: 'This proposal has expired.', onClickConfirm });
    fireEvent.click(screen.getByText('Approve'));
    expect(onClickConfirm).not.toHaveBeenCalled();
  });
});
