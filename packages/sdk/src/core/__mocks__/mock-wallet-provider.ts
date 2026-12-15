import type { Mocked } from 'vitest';

import { WalletProvider } from '../providers';
import {
  TransactionResultSync,
  WalletResponseFailureType,
  WalletResponseRejectType,
  WalletResponseSuccessType,
} from '../types';
import { makeResponseMessage } from '../utils';

export const mockWalletProvider: Mocked<WalletProvider> = {
  isConnected: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.CONNECTION_SUCCESS)),
  addEstablish: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.CONNECTION_SUCCESS)),
  getAccount: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.GET_ACCOUNT_SUCCESS)),
  getNetwork: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.GET_NETWORK_SUCCESS)),
  switchNetwork: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.SWITCH_NETWORK_SUCCESS)),
  addNetwork: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.ADD_NETWORK_SUCCESS)),
  signTransaction: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.SIGN_SUCCESS)),
  broadcastTransaction: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.TRANSACTION_SUCCESS)),
  signArbitrary: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.SIGN_ARBITRARY_SUCCESS)),
  createMultisigAccount: vi
    .fn()
    .mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.CREATE_MULTISIG_ACCOUNT_SUCCESS)),
  createMultisigTransaction: vi
    .fn()
    .mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.CREATE_MULTISIG_TRANSACTION_SUCCESS)),
  signMultisigTransaction: vi
    .fn()
    .mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.SIGN_MULTISIG_TRANSACTION_SUCCESS)),
  broadcastMultisigTransaction: vi
    .fn()
    .mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.BROADCAST_MULTISIG_TRANSACTION_SUCCESS)),
  onChangeAccount: vi.fn().mockImplementation(() => {
    return;
  }),
  onChangeNetwork: vi.fn().mockImplementation(() => {
    return;
  }),
};

export const isConnectedSuccessMock = makeResponseMessage(WalletResponseSuccessType.CONNECTION_SUCCESS, true);

export const isConnectedFailureMock = makeResponseMessage(WalletResponseFailureType.ALREADY_CONNECTED, false);

export const addEstablishSuccessMock = makeResponseMessage(WalletResponseSuccessType.CONNECTION_SUCCESS, true);

export const addEstablishFailureMock = makeResponseMessage(WalletResponseFailureType.ALREADY_CONNECTED, false);

export const addEstablishRejectMock = makeResponseMessage(WalletResponseRejectType.CONNECTION_REJECTED, false);

export const getAccountSuccessMock = makeResponseMessage(WalletResponseSuccessType.GET_ACCOUNT_SUCCESS);

export const getNetworkSuccessMock = makeResponseMessage(WalletResponseSuccessType.GET_NETWORK_SUCCESS);

export const switchNetworkSuccessMock = makeResponseMessage(WalletResponseSuccessType.SWITCH_NETWORK_SUCCESS);

export const addNetworkSuccessMock = makeResponseMessage<void>(WalletResponseSuccessType.ADD_NETWORK_SUCCESS);

export const addNetworkFailureMock = makeResponseMessage<void>(WalletResponseFailureType.UNADDED_NETWORK);

export const addNetworkRejectMock = makeResponseMessage<void>(WalletResponseRejectType.SWITCH_NETWORK_REJECTED);

export const signTransactionSuccessMock = makeResponseMessage(WalletResponseSuccessType.SIGN_SUCCESS);

export const broadcastTransactionSuccessMock = makeResponseMessage<TransactionResultSync>(
  WalletResponseSuccessType.TRANSACTION_SUCCESS,
);

export const broadcastTransactionFailureMock = makeResponseMessage<TransactionResultSync>(
  WalletResponseFailureType.TRANSACTION_FAILED,
);

export const onChangeAccountSuccessMock = makeResponseMessage(WalletResponseSuccessType.CONNECTION_SUCCESS);

export const onChangeNetworkSuccessMock = makeResponseMessage(WalletResponseSuccessType.SWITCH_NETWORK_SUCCESS);
