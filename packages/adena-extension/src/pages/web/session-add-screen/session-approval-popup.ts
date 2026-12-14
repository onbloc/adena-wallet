import { takeKeepApprovalOpen } from '@common/utils/approval-response';
import { encodeParameter } from '@common/utils/client-utils';

// Spawn approve-transaction popup from the web tab and wait for its
// response over chrome.runtime.onMessage. Matches the same query-string
// shape used by createPopup() in inject/message/methods/common.ts so the
// existing ApproveTransaction popup can be reused as-is.
//
// session private key NEVER crosses into the popup payload, only the
// pre-built MsgCreateSession (which already contains session pubkey).
export const approveSessionViaPopup = (
  message: { type: string; value: unknown },
  gasWanted: number,
  gasFeeUgnot: number,
  chainId: string,
  rpcUrl: string,
  signerAccountId: string,
): Promise<{ ok: true; hash?: string } | { ok: false; reason: string }> => {
  const requestKey
    = typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);

  const injectionMessage = {
    code: 0,
    key: requestKey,
    type: 'DO_CONTRACT',
    status: 'request',
    message: '',
    withNotification: false,
    hostname: 'adena-wallet',
    protocol: 'extension',
    data: {
      messages: [message],
      memo: '',
      gasWanted,
      gasFee: gasFeeUgnot,
      networkInfo: { chainId, rpcUrl },
      signerAccountId,
      commit: true,
    },
  };

  const encoded = encodeParameter(injectionMessage);
  if (!encoded) {
    return Promise.resolve({
      ok: false,
      reason: 'Failed to encode session approval request.',
    });
  }

  const popupPath = '/approve/wallet/transaction';
  const url = chrome.runtime.getURL(
    `popup.html#${popupPath}?key=${requestKey}`
    + `&hostname=adena-wallet&protocol=extension&data=${encoded}`,
  );

  return new Promise((resolve) => {
    let resolved = false;
    let popupId: number | undefined;

    // keepOpen: the popup answered from its result screen, which stays until the user closes it.
    const settle = (
      result: { ok: true; hash?: string } | { ok: false; reason: string },
      keepOpen = false,
    ): void => {
      if (resolved) return;
      resolved = true;
      chrome.runtime.onMessage.removeListener(messageListener);
      chrome.windows.onRemoved.removeListener(removedListener);
      if (popupId !== undefined && !keepOpen) {
        chrome.windows.remove(popupId).catch(() => undefined);
      }
      resolve(result);
    };

    const messageListener = (message: unknown): void => {
      const { response, keepOpen } = takeKeepApprovalOpen(message);
      const msg = response as {
        key?: string;
        status?: string;
        message?: string;
        data?: { hash?: string; error?: string; log?: string };
      } | null;
      if (!msg || msg.key !== requestKey) return;
      if (msg.status === 'success') {
        settle({ ok: true, hash: msg.data?.hash }, keepOpen);
      }
      else {
        const reason
          = msg.data?.log || msg.data?.error || msg.message || msg.status || 'popup_rejected';
        settle(
          {
            ok: false,
            reason,
          },
          keepOpen,
        );
      }
    };

    const removedListener = (windowId: number): void => {
      if (windowId !== popupId) return;
      settle({ ok: false, reason: 'popup_closed' });
    };

    chrome.runtime.onMessage.addListener(messageListener);
    chrome.windows.onRemoved.addListener(removedListener);

    chrome.windows.create(
      { url, type: 'popup', height: 590, width: 380, left: 800, top: 300 },
      (window) => {
        popupId = window?.id;
      },
    );
  });
};
