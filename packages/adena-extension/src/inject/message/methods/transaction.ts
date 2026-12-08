import { WalletResponseFailureType, WalletResponseRejectType } from '@adena-wallet/sdk';
import { GNO_CHAIN } from '@common/utils/chain-utils';
import { getSignArbitraryParamsError } from '@common/validation';
import { validateInjectionData } from '@common/validation/validation-transaction';
import {
  SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR,
  SignArbitraryParams,
  SignArbitraryPopupData,
} from '@inject/types';
import { RoutePath } from '@types';
import { validateArbitraryOrigin } from 'adena-module';

import { HandlerMethod } from '..';
import { InjectionMessage, InjectionMessageInstance } from '../message';
import { InjectCore } from './core';

export const signAmino = async (
  requestData: InjectionMessage,
  sendResponse: (message: any) => void,
): Promise<void> => {
  const validationMessage = validateInjectionData(requestData);
  if (validationMessage) {
    sendResponse(validationMessage);
    return;
  }

  HandlerMethod.createPopup(
    RoutePath.ApproveSign,
    requestData,
    InjectionMessageInstance.failure(WalletResponseRejectType.SIGN_REJECTED, {}, requestData.key),
    sendResponse,
  );
};

// The page writes its own `hostname`/`protocol`, so the origin a proof binds is
// taken from the sender, which only the browser sets.
export const getSenderOrigin = (sender: chrome.runtime.MessageSender): string | null => {
  if (sender.origin) {
    return sender.origin;
  }
  try {
    return sender.url ? new URL(sender.url).origin : null;
  }
  catch {
    return null;
  }
};

export const signArbitrary = async (
  core: InjectCore,
  requestData: InjectionMessage,
  sender: chrome.runtime.MessageSender,
  sendResponse: (message: any) => void,
): Promise<void> => {
  const origin = getSenderOrigin(sender);
  const error
    = getSignArbitraryParamsError(requestData.data)
      ?? (origin === null || origin === 'null'
        ? 'The requesting page has no origin (e.g. file:// or a sandboxed frame), so the proof cannot be bound to a site'
        : validateArbitraryOrigin(origin));
  if (error || origin === null) {
    sendResponse(
      InjectionMessageInstance.failure(
        WalletResponseFailureType.INVALID_FORMAT,
        { error },
        requestData.key,
      ),
    );
    return;
  }

  const { signer, data, purpose } = requestData.data as SignArbitraryParams;

  // Refuse a signer the user does not hold before opening anything. A window
  // that says signing proves you control this address, while showing one you
  // do not, is misleading even for the moment it is up.
  //
  // A locked wallet has no resolvable account here, in which case this yields
  // and the approval page runs the same check once the user has unlocked.
  const inMemoryKey = await core.getInMemoryKey();
  const currentAccount = await core.getCurrentAccount(inMemoryKey);
  if (currentAccount) {
    const currentAddress = await currentAccount.getAddress(GNO_CHAIN.bech32Prefix);
    if (currentAddress !== signer) {
      sendResponse(
        InjectionMessageInstance.failure(
          WalletResponseFailureType.ACCOUNT_MISMATCH,
          { error: SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR },
          requestData.key,
        ),
      );
      return;
    }
  }

  // A page can post to the content script directly and skip the executor's
  // narrowing, so only the validated fields are carried into the popup URL.
  const popupRequest: InjectionMessage = {
    code: requestData.code,
    key: requestData.key,
    type: requestData.type,
    status: requestData.status,
    message: '',
    hostname: requestData.hostname,
    protocol: requestData.protocol,
    withNotification: requestData.withNotification,
    data: { signer, data, purpose, origin } satisfies SignArbitraryPopupData,
  };

  HandlerMethod.createPopup(
    RoutePath.ApproveSignArbitrary,
    popupRequest,
    InjectionMessageInstance.failure(WalletResponseRejectType.SIGN_REJECTED, {}, requestData.key),
    sendResponse,
  );
};

export const signTransaction = async (
  requestData: InjectionMessage,
  sendResponse: (message: any) => void,
): Promise<void> => {
  const validationMessage = validateInjectionData(requestData);
  if (validationMessage) {
    sendResponse(validationMessage);
    return;
  }

  HandlerMethod.createPopup(
    RoutePath.ApproveSignTransaction,
    requestData,
    InjectionMessageInstance.failure(WalletResponseRejectType.SIGN_REJECTED, {}, requestData.key),
    sendResponse,
  );
};

export const doContract = async (
  requestData: InjectionMessage,
  sendResponse: (message: any) => void,
): Promise<void> => {
  const validationMessage = validateInjectionData(requestData);
  if (validationMessage) {
    sendResponse(validationMessage);
    return;
  }

  HandlerMethod.createPopup(
    RoutePath.ApproveTransaction,
    requestData,
    InjectionMessageInstance.failure(
      WalletResponseRejectType.TRANSACTION_REJECTED,
      {},
      requestData.key,
    ),
    sendResponse,
  );
};
