import { scheduleErrorText } from '@common/ai/ai-schedule-text';
import type { AiScheduleQuote, AiScheduleWallet, Leaving } from '@common/ai/start-ai-schedule';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { NetworkState } from '@states';
import { useAtomValue } from 'jotai';
import { useEffect, useRef, useState } from 'react';

export interface ScheduleApprovalSteps {
  quote: (signing: AiScheduleWallet) => Promise<AiScheduleQuote>;
  /** Calls `onSending` once it is being sent. */
  approve: (
    signing: AiScheduleWallet, quote: AiScheduleQuote, signal: AbortSignal, onSending: () => void, leaving: Leaving,
  ) => Promise<void>;
  /** The quote was not used. */
  discard?: (quote: AiScheduleQuote) => Promise<void>;
  /** Asked when the view goes away while it is approved. A yes lets the approval go on. */
  goesOnWithoutView?: () => Promise<boolean>;
}

export interface ScheduleApproval {
  /** The review is open; its quote may still be loading. */
  open: boolean;
  quote: AiScheduleQuote | null;
  sending: boolean;
  /** It is on its way, so it cannot be cancelled any more. */
  sent: boolean;
  error: string | null;
  start: () => void;
  approve: () => void;
  cancel: () => void;
  /** Closes a review whose time is up and says why. */
  expire: (message: string) => void;
}

/** One transaction that is worked out, shown and then signed for the user's click. */
export const useScheduleApproval = (steps: ScheduleApprovalSteps): ScheduleApproval => {
  const { accountService, chainService, transactionService, transactionGasService } = useAdenaContext();
  const { wallet, gnoProvider } = useWalletContext();
  const { currentAccount, currentAddress } = useCurrentAccount();
  const currentNetwork = useAtomValue(NetworkState.currentNetwork);
  const [open, setOpen] = useState(false);
  const [quote, setQuote] = useState<AiScheduleQuote | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Belongs to the open review. An aborted one must not change the state any more.
  const controllerRef = useRef<AbortController | null>(null);
  const quoteRef = useRef<AiScheduleQuote | null>(null);
  const isApprovingRef = useRef(false);
  const leavingRef = useRef<Promise<void> | null>(null);

  const signingWallet = (): AiScheduleWallet | null => gnoProvider && transactionGasService && currentAddress
    ? {
        wallet,
        currentAccount,
        transactionService,
        transactionGasService,
        gnoProvider,
        signer: currentAddress,
        accountService,
        chainService,
        rpcUrl: currentNetwork?.rpcUrl ?? '',
      }
    : null;

  /** Takes the quote, so that it is either approved or discarded once. */
  const takeQuote = (): AiScheduleQuote | null => {
    const taken = quoteRef.current;
    quoteRef.current = null;
    return taken;
  };

  const close = (): void => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    const unused = takeQuote();
    if (unused) steps.discard?.(unused).catch(console.warn);
  };
  const leave = (): void => {
    const controller = controllerRef.current;
    const { goesOnWithoutView } = steps;
    if (!goesOnWithoutView || !isApprovingRef.current) {
      close();
      return;
    }
    leavingRef.current = goesOnWithoutView().catch(() => false).then((goesOn) => {
      if (!goesOn) controller?.abort();
    });
  };
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });
  // Leaving the chat stops it, unless its broadcast has started.
  useEffect(() => () => leaveRef.current(), []);

  const reset = (message: string | null): void => {
    controllerRef.current = null;
    isApprovingRef.current = false;
    setOpen(false);
    setSending(false);
    setSent(false);
    setQuote(null);
    setError(message);
  };

  const start = async (): Promise<void> => {
    const signing = signingWallet();
    if (controllerRef.current || !signing) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setError(null);
    setOpen(true);
    try {
      const made = await steps.quote(signing);
      if (controller.signal.aborted) {
        await steps.discard?.(made);
        return;
      }
      quoteRef.current = made;
      setQuote(made);
    }
    catch (reason) {
      if (!controller.signal.aborted) reset(scheduleErrorText(reason));
    }
  };

  const approve = async (): Promise<void> => {
    const controller = controllerRef.current;
    const signing = signingWallet();
    if (!controller || !signing) return;
    const taken = takeQuote();
    if (!taken) return;
    isApprovingRef.current = true;
    setSending(true);
    try {
      const noteSent = (): void => {
        if (controllerRef.current === controller) setSent(true);
      };
      await steps.approve(signing, taken, controller.signal, noteSent, () => leavingRef.current);
      if (controllerRef.current === controller) reset(null);
    }
    catch (reason) {
      await steps.discard?.(taken).catch(console.warn);
      if (controllerRef.current === controller) reset(scheduleErrorText(reason));
    }
  };

  return {
    open,
    quote,
    sending,
    sent,
    error,
    start: () => {
      start().catch(console.warn);
    },
    approve: () => {
      approve().catch(console.warn);
    },
    cancel: () => {
      close();
      reset(null);
    },
    expire: (message) => {
      close();
      reset(message);
    },
  };
};
