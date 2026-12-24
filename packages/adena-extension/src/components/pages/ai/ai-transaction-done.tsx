import type { PromptSuggestion, TransactionRequest } from '@adena-wallet/ai-sdk';
import type { AiActivity } from '@common/ai/ai-activity';
import type { RecipientCheck } from '@common/ai/recipient-check';
import { isPreparation } from '@common/ai/signed-calls';
import { AiDepositChain, makeSuggestions } from '@common/ai/suggestions';
import { formatCoins, shortenAddress, singleSend } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { AiAccount } from '@common/provider/ai/ai-context';
import { useNextSuggestions } from '@hooks/ai/use-next-suggestions';
import { useTransactionResult } from '@hooks/ai/use-transaction-result';
import useAppNavigate from '@hooks/use-app-navigate';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useNetwork } from '@hooks/use-network';
import { useQuery } from '@tanstack/react-query';
import { RoutePath } from '@types';
import React, { ReactElement, ReactNode, useContext, useState } from 'react';
import styled from 'styled-components';

import { AiAccountDeposit } from './ai-account-deposit';
import { AiButton } from './ai-button';
import { AiIconName, suggestionIcon } from './ai-icons';
import { AiLabel } from './ai-layout';
import { AiBadge, AiMessages, AiResult, AiSection } from './ai-proposal-card';
import { AiRow } from './ai-row';
import { AiNameOfAddress, AiSavedAddressContext } from './ai-saved-address';
import { AiTransactionResult } from './ai-transaction-result';

const MAX_NEXT = 2;

export interface AiNextItem {
  key: string;
  icon: AiIconName;
  title: string;
  description?: string;
  onClick: () => void;
}

export interface AiDonePanelProps {
  request: Pick<TransactionRequest, 'messages'>;
  blockHeight: number | null;
  /** What unfolds under the badge. */
  details: ReactNode;
  /** The own GNOT balance in ugnot, read after the confirmation. */
  balance: number | null;
  onOpenScanner?: () => void;
  onAskAgain: () => void;
  next: AiNextItem[];
  /** Shown after the list, e.g. a deposit address the user asked for. */
  children?: ReactNode;
}

export const AiDonePanel = (
  { request, blockHeight, details, balance, onOpenScanner, onAskAgain, next, children }: AiDonePanelProps,
): ReactElement => {
  const send = singleSend(request);
  const text = [
    send && `to ${shortenAddress(send.to)}`,
    balance !== null && `balance now ${formatCoins(`${balance}${GNOT_TOKEN.denom}`)}`,
  ].filter(Boolean).join(' · ');
  return (
    <AiSection>
      <AiBadge icon='shield' tone='good' details={details}>
        {blockHeight === null ? 'Confirmed on-chain' : `Confirmed on-chain · block ${blockHeight.toLocaleString('en-US')}`}
      </AiBadge>
      <AiResult title={send ? `${send.amount} sent` : 'Transaction confirmed'} text={text || undefined} />
      {send && <AiNameOfAddress address={send.to} />}
      {(onOpenScanner || send) && (
        <Buttons>
          {onOpenScanner && <AiButton $height={38} onClick={onOpenScanner}>View on GnoScan ↗</AiButton>}
          {send && <AiButton $height={38} onClick={onAskAgain}>Send again</AiButton>}
        </Buttons>
      )}
      {next.length > 0 && <AiNextList items={next} />}
      {children}
    </AiSection>
  );
};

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

/** A finished transaction, with what the user may want to do next. Nothing runs until it is clicked. */
export const AiTransactionDone = ({
  account, activity, settledAt, request, recipient, latest, canAsk, onAsk, onOpenScanner, onAskAgain,
}: {
  account: AiAccount;
  activity: AiActivity;
  /** When the account's last transaction ended, which can be a later one. */
  settledAt: number;
  request: TransactionRequest;
  recipient: RecipientCheck | undefined;
  /** Only the latest turn says what comes next. */
  latest: boolean;
  canAsk: boolean;
  onAsk: (message: string) => void;
  onOpenScanner: (hash: string) => void;
  onAskAgain: () => void;
}): ReactElement => {
  const { navigate } = useAppNavigate();
  const { addressBookService } = useAdenaContext();
  const { gnoProvider } = useWalletContext();
  const { currentNetwork } = useNetwork();
  const saved = useContext(AiSavedAddressContext);
  const [deposit, setDeposit] = useState<{ chain: AiDepositChain; symbols: string[] } | null>(null);
  const { result } = useTransactionResult(activity);
  const { hash } = activity;

  const balance = useQuery({
    queryKey: ['ai', 'balance-now', currentNetwork.rpcUrl, request.owner, hash],
    queryFn: () => {
      if (!gnoProvider) throw new Error('No provider');
      return gnoProvider.getBalance(request.owner, GNOT_TOKEN.denom);
    },
    enabled: latest && !!gnoProvider && currentNetwork.chainId === request.chainId,
    retry: false,
  });
  const suggestions = useNextSuggestions(account, settledAt, latest);

  const saveContact = async (address: string): Promise<void> => {
    // The full list, so the address book rejects what it already has.
    const addressList = await addressBookService.getAddressBook();
    navigate<RoutePath.AddAddress>(RoutePath.AddAddress, {
      state: { status: 'add', curr: { id: '', name: '', address, createdAt: '' }, addressList },
    });
  };

  const nextItems = (): AiNextItem[] => {
    if (!latest) return [];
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
    const items = suggestions.filter(item => !repeats(request, item));
    const cards = items.length > 0
      // Kept in place while the chat goes on by itself; a click then does nothing.
      ? makeSuggestions({ items, needsGnot: false, emptyTokens: [], canChat: true, max: MAX_NEXT })
      : [];
    return [
      ...contact,
      ...cards.map((card, index): AiNextItem => ({
        key: `${card.kind}-${index}`,
        icon: suggestionIcon(card.icon),
        title: card.title,
        description: card.description,
        onClick: (): void => {
          if (card.kind === 'deposit') setDeposit(card);
          else if (canAsk) onAsk(card.prompt);
        },
      })),
    ].slice(0, MAX_NEXT);
  };

  return (
    <AiDonePanel
      request={request}
      blockHeight={result?.height ?? null}
      details={(
        <>
          {hash && <AiTransactionResult activity={activity} />}
          <AiMessages request={request} />
        </>
      )}
      balance={latest ? balance.data ?? null : null}
      onOpenScanner={hash ? (): void => onOpenScanner(hash) : undefined}
      onAskAgain={onAskAgain}
      next={nextItems()}
    >
      {deposit && <AiAccountDeposit chain={deposit.chain} symbols={deposit.symbols} />}
    </AiDonePanel>
  );
};

const Buttons = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
`;

const NextLabel = styled(AiLabel)`
  margin-top: 4px;
`;

const NextList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
`;
