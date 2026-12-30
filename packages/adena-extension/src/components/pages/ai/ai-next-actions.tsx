import type { PromptSuggestion, TransactionRequest } from '@adena-wallet/ai-sdk';
import type { AiActivity } from '@common/ai/ai-activity';
import type { RecipientCheck } from '@common/ai/recipient-check';
import { isPreparation } from '@common/ai/signed-calls';
import { shortenAddress, singleSend } from '@common/ai/transaction-text';
import useAppNavigate from '@hooks/use-app-navigate';
import { useAdenaContext } from '@hooks/use-context';
import { AddressBookUnreadableError } from '@repositories/wallet';
import { RoutePath } from '@types';
import React, { ReactElement, useContext, useEffect, useState } from 'react';
import styled from 'styled-components';

import { AiIconName, suggestionIcon } from './ai-icons';
import { AiLabel } from './ai-layout';
import { AiRow } from './ai-row';
import { AiSavedAddressContext } from './ai-saved-address';

const MAX_NEXT = 2;
// Only for a report that never ends: one that fails or needs no answer ends the wait itself.
const MAX_REPLY_WAIT_MS = 15_000;

export interface AiNextItem {
  key: string;
  icon: AiIconName;
  title: string;
  description?: string;
  onClick: () => void;
}

export const AiNextList = ({ items }: { items: AiNextItem[] }): ReactElement => (
  <>
    <NextLabel>Next</NextLabel>
    <NextList>
      {items.map(({ key, ...item }) => <AiRow key={key} {...item} />)}
    </NextList>
  </>
);

const sentBefore = (check: RecipientCheck | undefined): string | undefined => {
  if (!check || check.sentCount === 0) return undefined;
  const times = check.sentCount === 1 ? 'once' : `${check.sentCount} times`;
  return `You have sent there ${times}${check.complete ? '' : ' recently'}`;
};

/** Leaves out a card that offers to do again what was just done. */
const repeats = ({ messages }: Pick<TransactionRequest, 'messages'>, item: PromptSuggestion): boolean =>
  // An approval or a wrap only prepares the rest, so its token can still be offered.
  messages.some(message => (messages.length === 1 || !isPreparation(message)) && (message.type === '/bank.MsgSend'
    ? item.kind.startsWith('send') || item.prompt.includes(message.value.to_address)
    : (message.value.func.includes('Swap') && item.kind.includes('swap')) || item.prompt.includes(message.value.pkg_path)));

/** Whether the answer about a transaction that settled at `settledAt` has had its time to start. */
const useReplyOverdue = (settledAt: number): boolean => {
  const [waitedFor, setWaitedFor] = useState<number | null>(null);
  const overdue = waitedFor === settledAt || Date.now() - settledAt >= MAX_REPLY_WAIT_MS;
  useEffect(() => {
    if (overdue) return;
    // A clock that was set back must not make it wait longer.
    const left = Math.min(settledAt + MAX_REPLY_WAIT_MS - Date.now(), MAX_REPLY_WAIT_MS);
    const timer = setTimeout(() => setWaitedFor(settledAt), left);
    return () => clearTimeout(timer);
  }, [settledAt, overdue]);
  return overdue;
};

/** What the user may want to do after a confirmed transaction. Nothing runs until it is clicked. */
export const AiNextActions = ({ activity, request, actions, recipient, awaited, onAsk }: {
  activity: AiActivity;
  request: TransactionRequest;
  /** Chosen by the service when it proposed the transaction; an older service sends none. */
  actions: readonly PromptSuggestion[];
  recipient: RecipientCheck | undefined;
  /** An answer about the result may still come, and this belongs below it. */
  awaited: boolean;
  onAsk: (message: string) => void;
}): ReactElement | null => {
  const { navigate } = useAppNavigate();
  const { addressBookService } = useAdenaContext();
  const saved = useContext(AiSavedAddressContext);
  const overdue = useReplyOverdue(activity.updatedAt);
  if (awaited && !overdue) return null;

  const saveContact = async (address: string): Promise<void> => {
    // The full list, so the address book rejects what it already has. One that does not
    // open has nothing to compare with; the form says when saving fails.
    const addressList = await addressBookService.getAddressBook().catch((error) => {
      if (error instanceof AddressBookUnreadableError) return [];
      throw error;
    });
    navigate<RoutePath.AddAddress>(RoutePath.AddAddress, {
      state: { status: 'add', curr: { id: '', name: '', address, createdAt: '' }, addressList },
    });
  };

  const to = singleSend(request)?.to;
  const contact: AiNextItem[] = to && to !== request.owner && !saved.some(entry => entry.address === to)
    ? [{
        key: 'contact',
        icon: 'send',
        title: `Save ${shortenAddress(to)} as a contact`,
        description: sentBefore(recipient),
        onClick: (): void => {
          saveContact(to).catch(console.warn);
        },
      }]
    : [];
  const items = [
    ...contact,
    ...actions.filter(action => !repeats(request, action)).map(({ kind, icon, title, reason, prompt }, index): AiNextItem => ({
      key: `${kind}-${index}`,
      icon: suggestionIcon(icon),
      title,
      description: reason,
      onClick: (): void => onAsk(prompt),
    })),
  ].slice(0, MAX_NEXT);
  return items.length > 0 ? <AiNextList items={items} /> : null;
};

const NextLabel = styled(AiLabel)`
  margin-top: 4px;
`;

const NextList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
`;
