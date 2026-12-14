import { WalletResponseFailureType } from '@adena-wallet/sdk';

import { InjectionMessageInstance } from './message';

const postToPage = (event: MessageEvent, response: unknown): void => {
  event.source?.postMessage(response, { targetOrigin: event.origin });
};

// Without an answer the page's request would wait forever, e.g. when the
// extension was reloaded or its worker stopped before replying.
const postFailureToPage = (event: MessageEvent): void => {
  const key = event.data?.key;
  if (typeof key !== 'string') {
    return;
  }
  postToPage(
    event,
    InjectionMessageInstance.failure(WalletResponseFailureType.UNEXPECTED_ERROR, {}, key),
  );
};

const isRuntimeReachable = (): Promise<boolean> =>
  new Promise<boolean>((resolve) => {
    chrome.runtime.sendMessage({ type: 'ping' }, () => {
      resolve(!chrome.runtime.lastError);
    });
  });

/** Hands a page's wallet request to the background and posts its answer back to the page. */
export const forwardPageRequest = async (event: MessageEvent): Promise<void> => {
  try {
    if (!(await isRuntimeReachable())) {
      postFailureToPage(event);
      return;
    }

    chrome.runtime.sendMessage(event.data, (response) => {
      if (chrome.runtime.lastError || !response) {
        console.warn('Failed to send message:', chrome.runtime.lastError);
        postFailureToPage(event);
        return;
      }
      postToPage(event, response);
    });
  }
  catch (error) {
    console.warn('Failed to send message to runtime', error);
    postFailureToPage(event);
  }
};
