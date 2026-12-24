import { aiActivityId } from '@common/ai/ai-activity';
import { aiLastChatStore } from '@common/ai/ai-last-chat';
import { withoutRecipient } from '@common/ai/saved-addresses';
import { shortenAddress, singleSend } from '@common/ai/transaction-text';
import { AiAccount } from '@common/provider/ai/ai-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useAi } from './use-ai';
import { useAiActivities } from './use-ai-activities';
import { useChatSession } from './use-chat-session';

export interface AiResume {
  threadId: string;
  state: string;
  request: string;
  dismiss: () => void;
}

/** The chat whose answer was still coming when the user left it; null when there is none. */
export const useAiResume = (account: AiAccount | null): AiResume | null => {
  const { login } = useAi();
  const queryClient = useQueryClient();
  const session = account?.session ?? null;
  const { threadId, messages, status, error, incomplete } = useChatSession(session);

  const activities = useAiActivities(account?.identity ?? null);

  // Reads this device only. Nothing is asked when no answer was left running.
  const { data: running } = useQuery({
    queryKey: ['ai', account?.key, 'running-chat'],
    queryFn: async () => {
      const key = account?.key ?? '';
      const lastThreadId = await aiLastChatStore.getThread(key);
      const runId = lastThreadId ? await aiLastChatStore.getRun(key, lastThreadId) : null;
      return runId ? lastThreadId : null;
    },
    enabled: account !== null && login === 'ready',
    staleTime: 0,
  });

  useEffect(() => {
    if (running && session?.getSnapshot().status === 'idle' && session.getSnapshot().threadId === null) {
      session.open(running).catch(console.warn);
    }
  }, [running, session]);

  const working = threadId !== null
    && (status === 'answering' || status === 'reconnecting' || (status === 'loading' && running === threadId));
  // An answer that arrives while the user looks at the home stays reachable from it.
  const seenRef = useRef<string | null>(null);
  useEffect(() => {
    if (working) seenRef.current = threadId;
  }, [working, threadId]);

  // The chat whose answer could not be cancelled, so that the card says so.
  const [notStopped, setNotStopped] = useState<string | null>(null);
  // The card stays until the answer is cancelled: letting go earlier would look like it was.
  const dismiss = useCallback((): void => {
    setNotStopped(null);
    session?.discard()
      .then(() => {
        seenRef.current = null;
        queryClient.setQueryData(['ai', account?.key, 'running-chat'], null);
      })
      .catch((reason) => {
        console.warn(reason);
        setNotStopped(threadId);
      });
  }, [queryClient, account?.key, session, threadId]);

  if (threadId === null) return null;

  // The last thing the AI prepared, while it can still be signed.
  const last = [...messages].reverse().find(({ kind }) => kind === 'user' || kind === 'proposal');
  const proposal = !working && last?.kind === 'proposal' && last.proposal.status === 'valid' ? last.proposal.request : null;
  if (proposal && account && activities && proposal.expiresAt > Date.now()) {
    const state = activities.find(({ id }) => id === aiActivityId(account.identity, proposal.proposalId))?.state;
    if (state === undefined || state === 'rejected' || state === 'reviewing') {
      const send = singleSend(proposal);
      return {
        threadId,
        state: 'Awaiting signature',
        request: send ? `${send.amount} to ${shortenAddress(send.to)}` : 'A transaction the AI prepared',
        dismiss,
      };
    }
  }

  if (!working && seenRef.current !== threadId) return null;
  const request = [...messages].reverse().find(({ kind }) => kind === 'user');
  const unfinished = error !== null || incomplete;
  const finished = unfinished ? 'Not finished' : 'Answer ready';
  return {
    threadId,
    // Also said once the chat gave up on the answer: cancelling mostly fails for the same reason.
    state: notStopped === threadId && (working || unfinished) ? 'Couldn’t stop' : working ? 'Working' : finished,
    request: request?.kind === 'user' ? withoutRecipient(request.text) : 'Your last request',
    dismiss,
  };
};
