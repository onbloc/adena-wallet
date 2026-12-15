import { WalletMessageInfo, WalletResponse, WalletResponseType } from '../types';

export const makeResponseMessage = <D>(messageType: WalletResponseType, data?: D): WalletResponse<D> => {
  const messageInfo = WalletMessageInfo[messageType];
  return {
    ...messageInfo,
    data: data || null,
  };
};

/** Replaces a response's generic message with the reason, when there is one. */
export const withMessage = <D>(response: WalletResponse<D>, reason: string | null | undefined): WalletResponse<D> =>
  reason ? { ...response, message: reason } : response;
