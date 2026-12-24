import {
  AiServiceError,
  type AnswerCard,
  type ChatMessage,
  type ProposalDisplay,
  type ProposalRenewal,
  type TransactionRequest,
} from '@adena-wallet/ai-sdk';
import { aiActivityId } from '@common/ai/ai-activity';
import { aiErrorText } from '@common/ai/ai-error-text';
import { isAiTab, openAiTab } from '@common/ai/ai-tab';
import { toChatTurns } from '@common/ai/chat-turns';
import { withoutRecipient } from '@common/ai/saved-addresses';
import type { AiTransactionFee } from '@common/ai/sign-ai-transaction';
import { AiDepositChain } from '@common/ai/suggestions';
import { repeatRequestText, singleSend } from '@common/ai/transaction-text';
import { AiAccount } from '@common/provider/ai/ai-context';
import { AiAccountDeposit } from '@components/pages/ai/ai-account-deposit';
import { AiAccountRoute } from '@components/pages/ai/ai-account-route';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { AiIconButton, AiPageHeader } from '@components/pages/ai/ai-layout';
import { AiLoginGate } from '@components/pages/ai/ai-login-gate';
import { AiTurn, AiUserBubble } from '@components/pages/ai/ai-messages';
import { AiNotice } from '@components/pages/ai/ai-notice';
import { AiPriceCard } from '@components/pages/ai/ai-price-card';
import { AiProposalCard } from '@components/pages/ai/ai-proposal-card';
import { AiOutOfRunsInput, isOutOfRuns } from '@components/pages/ai/ai-run-limits';
import { AiSavedAddresses } from '@components/pages/ai/ai-saved-addresses';
import { AiThread } from '@components/pages/ai/ai-thread';
import { AiTransactionResult } from '@components/pages/ai/ai-transaction-result';
import { AiTransactionReview } from '@components/pages/ai/ai-transaction-review';
import { AiWalletInputRequestCard } from '@components/pages/ai/ai-wallet-input-request-card';
import { AiWalletPriceCard, useGnotPriceActions } from '@components/pages/ai/ai-wallet-price-card';
import { AiWalletRealmsCard } from '@components/pages/ai/ai-wallet-realms-card';
import { AiWorkingCard, AiWorkingLine } from '@components/pages/ai/ai-working';
import { AiAnswerCard } from '@components/pages/ai/cards';
import { asksForRealm, realmMessage } from '@components/pages/ai/cards/ai-realms-card';
import { NATIVE_ASSET } from '@components/pages/ai/cards/ai-token-price-card';
import { useAi } from '@hooks/ai/use-ai';
import { useAiActivities } from '@hooks/ai/use-ai-activities';
import { useAiRunLimits } from '@hooks/ai/use-ai-run-limits';
import { useAiTabHandoff } from '@hooks/ai/use-ai-tab-handoff';
import { useChatSession } from '@hooks/ai/use-chat-session';
import { useGnotQuote } from '@hooks/ai/use-gnot-quote';
import { useRecipientCheck } from '@hooks/ai/use-recipient-check';
import useAppNavigate from '@hooks/use-app-navigate';
import useLink from '@hooks/use-link';
import { useNetwork } from '@hooks/use-network';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import React, { ReactElement, ReactNode, useEffect, useRef, useState } from 'react';
import { generatePath, useNavigate, useParams } from 'react-router';
import styled from 'styled-components';

/** For addresses the AI service names: the page must not reach the wallet's window. */
const openExternalLink = (url: string): void => {
  window.open(url, '_blank', 'noopener,noreferrer');
};

const PASTED_PATH = /^gno\.land\/[rp]\/[a-zA-Z0-9_/-]+$/;

const isGnotPrice = (message: ChatMessage): boolean =>
  message.kind === 'card' && message.card.kind === 'token_price' && message.card.asset === NATIVE_ASSET;

export const AiChat = (): ReactElement => (
  <AiAccountRoute>
    {account => <AiSavedAddresses account={account}><AiChatView account={account} /></AiSavedAddresses>}
  </AiAccountRoute>
);

const AiChatView = ({ account }: { account: AiAccount }): ReactElement => {
  const { ai, identity, session } = account;
  const { threadId: routeThreadId } = useParams<{ threadId: string }>();
  const { navigate, params } = useAppNavigate<RoutePath.AiChat>();
  const navigatePath = useNavigate();
  const { currentNetwork } = useNetwork();
  const { login, sendTransaction } = useAi();
  const limits = useAiRunLimits(account);
  const { threadId, messages, status, progress, canStop, error, incomplete, unsentText, maybeSent, unfinished } = useChatSession(session);
  const { openScannerLink } = useLink();
  const activities = useAiActivities(identity);
  const checkRecipients = useRecipientCheck(activities);
  const [text, setText] = useState('');
  // What arrow up put into the input, while the input still starts with it.
  const recalledRef = useRef<string | null>(null);
  // Changing it moves the focus into the input.
  const [edits, setEdits] = useState(0);
  const answering = status === 'answering' || status === 'reconnecting';
  const showPrice = params?.showPrice === true;
  const deposit = params?.deposit;

  // The card the last question is waiting on, when it asks which realm is meant.
  const lastTurn = toChatTurns(messages).slice(-1)[0] ?? [];
  const realmCard = lastTurn
    .flatMap(message => (message.kind === 'card' && message.card.kind === 'realms' ? [message.card] : []))
    .find(asksForRealm);

  const onSend = (message: string): boolean => {
    // A pasted path answers the card like a choice on it does.
    const path = message.trim();
    const sent = realmCard && PASTED_PATH.test(path)
      // A refused one puts back what was pasted.
      ? session.send(realmMessage(realmCard, path), { offerBack: path })
      : session.send(message, { typed: true });
    if (sent) {
      recalledRef.current = null;
      setText('');
    }
    return sent;
  };

  useAiTabHandoff(account, (handoff) => {
    setText(current => current || handoff.text);
    if (handoff.state) navigatePath(generatePath(RoutePath.AiChat, { threadId: routeThreadId }), { replace: true, state: handoff.state });
  });
  const onOpenPage = (): void => {
    openAiTab({
      accountKey: account.key,
      path: generatePath(RoutePath.AiChat, { threadId: threadId ?? undefined }),
      text,
      state: params,
    }).catch(console.warn);
  };

  const onChange = (value: string): void => {
    if (recalledRef.current !== null && !value.startsWith(recalledRef.current)) recalledRef.current = null;
    setText(value);
  };

  /** Offers the text in the input, unless something was typed there. */
  const offer = (message: string): void => {
    setText(current => current || message);
    setEdits(count => count + 1);
  };

  const onAsk = (message: string, options?: { typed?: boolean; fromCard?: boolean }): void => {
    if (!session.send(message, options)) offer(message);
  };

  // The only place an action runs, and only for the user's click.
  const onSendTransaction = (
    request: TransactionRequest,
    fee: AiTransactionFee,
    signal: AbortSignal,
  ): Promise<void> => sendTransaction(request, { fee, signal, threadId: threadId ?? undefined });

  // Expired proposals that the service checked again, until the chat is left.
  const [renewals, setRenewals] = useState<Record<string, { request: TransactionRequest; display: ProposalDisplay }>>({});

  /** Checks the same transaction again. Returns why it cannot be signed, or null. */
  const renew = async (
    expired: TransactionRequest,
    askAgain: () => void,
    signal: AbortSignal,
  ): Promise<string | null> => {
    let renewal: ProposalRenewal = { status: 'new_proposal_required' };
    try {
      if (threadId) renewal = await ai.renewProposal(identity, threadId, expired, signal);
    }
    catch (error) {
      // Only a short pause between two checks, not the request limit.
      if (error instanceof AiServiceError && error.kind === 'rate_limited') {
        return 'It was checked a moment ago. Try again in a few seconds.';
      }
      throw error;
    }
    if (signal.aborted) return null;
    switch (renewal.status) {
      case 'renewed':
        setRenewals(current => ({ ...current, [expired.proposalId]: renewal }));
        return null;
      case 'new_proposal_required':
        askAgain();
        return null;
      case 'finished':
        return 'This transaction has already finished. Look in your transactions.';
      case 'refused':
        return 'This transaction would fail now, so it cannot be signed.';
    }
  };

  const requests = messages.flatMap(message => (message.kind === 'user' ? [message] : []));
  const renderProposal = (turn: ChatMessage[]) => (
    proposed: TransactionRequest,
    proposedDisplay: ProposalDisplay,
  ): ReactElement => {
    const { request, display } = renewals[proposed.proposalId] ?? { request: proposed, display: proposedDisplay };
    const question = turn.find(message => message.kind === 'user');
    const questionText = question?.kind === 'user' ? session.typedText(question) : '';
    // Calls hold arguments the AI worked out, which may be out of date: ask in the user's words.
    const askAgain = (): void => {
      if (singleSend(request)) onAsk(repeatRequestText(request));
      // A later question can lean on earlier ones, and an address in it can be out of date: the user completes it.
      else if (
        questionText && question === messages.find(message => message.kind === 'user')
        && withoutRecipient(questionText) === questionText
      ) {
        onAsk(questionText, { typed: true });
      }
      else offer(questionText);
    };
    return (
      <AiProposalCard
        request={request}
        display={display}
        renewed={proposed.proposalId in renewals}
        activity={activities?.find(({ id }) => id === aiActivityId(identity, request.proposalId))}
        ready={activities !== undefined}
        recipients={checkRecipients(request)}
        onSend={onSendTransaction}
        renderResult={(activity): ReactElement => <AiTransactionResult activity={activity} />}
        renderReview={review => <AiTransactionReview request={request} {...review} />}
        onOpenScanner={(txhash): void => openScannerLink('/transactions/details', { txhash })}
        onAskAgain={askAgain}
        onCheckAgain={(signal): Promise<string | null> => renew(request, askAgain, signal)}
        onEdit={(): void => offer(questionText)}
      />
    );
  };
  const canAsk = status === 'idle' && login === 'ready' && !isOutOfRuns(limits);
  const onCardAsk = (message: string): void => onAsk(message, { fromCard: true });
  const renderCard = (latest: boolean, question?: string) => (
    card: AnswerCard,
    answer?: ReactNode,
  ): ReactElement => {
    const context = {
      answer,
      question,
      answering: latest && answering,
      chainId: identity.chainId,
      latest,
      canAsk,
      onAsk: onCardAsk,
      onOpenLink: openExternalLink,
    };
    // These also show what only the wallet knows.
    if (card.kind === 'token_price') return <AiWalletPriceCard card={card} {...context} />;
    if (card.kind === 'realms' && card.purpose) return <AiWalletRealmsCard card={card} {...context} />;
    if (card.kind === 'input_request' && card.fields.some(({ type }) => type === 'address')) {
      return <AiWalletInputRequestCard account={account} card={card} {...context} />;
    }
    return <AiAnswerCard card={card} {...context} />;
  };
  const turns = toChatTurns(messages).map((turn, index, all) => {
    const part = (part: ChatMessage[]): ReactElement =>
      (
        <AiTurn
          messages={part}
          unfinished={unfinished}
          renderProposal={renderProposal(turn)}
          renderCard={renderCard(
            index === all.length - 1,
            turn.flatMap(message => (message.kind === 'user' ? [session.typedText(message)] : []))[0],
          )}
        />
      );
    if (!showPrice || index > 0) return <React.Fragment key={index}>{part(turn)}</React.Fragment>;
    // The wallet shows the GNOT price itself here until the service sends one.
    return (
      <React.Fragment key={index}>
        {part(turn.slice(0, 1))}
        <GnotPriceCard
          quotes={turn.filter(isGnotPrice)}
          renderQuotes={part}
          canAsk={canAsk}
          onAsk={onCardAsk}
        />
        {part(turn.slice(1).filter(message => !isGnotPrice(message)))}
      </React.Fragment>
    );
  });
  if (deposit) turns.unshift(<DepositAnswer key='deposit' chain={deposit.chain} symbols={deposit.symbols} />);

  useEffect(() => {
    if (routeThreadId && login === 'ready') session.open(routeThreadId).catch(console.warn);
  }, [routeThreadId, login, session]);

  // The first message creates the thread; its id then joins the URL.
  useEffect(() => {
    if (!routeThreadId && threadId) {
      navigatePath(generatePath(RoutePath.AiChat, { threadId }), { replace: true, state: params });
    }
  }, [routeThreadId, threadId]);

  useEffect(() => {
    if (unsentText === null) return;
    // A draft that arrow up started already holds it; anything typed stays below it.
    const inDraft = recalledRef.current === unsentText;
    recalledRef.current = null;
    setText((current) => {
      if (!current || current === unsentText) return unsentText;
      return inDraft ? current : `${unsentText}\n\n${current}`;
    });
    session.clearUnsentText();
  }, [unsentText, session]);

  const onStop = (): void => {
    session.stop().catch(console.warn);
  };

  useEffect(() => {
    if (!answering || !canStop) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return;
      // The browser would close the popup.
      event.preventDefault();
      onStop();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [answering, canStop, session]);

  const startOver = (): void => {
    session.startNew();
    navigatePath(generatePath(RoutePath.AiChat, {}), { replace: true, state: null });
  };

  const onNew = (): void => {
    startOver();
    recalledRef.current = null;
    setText('');
  };

  const title = deposit ? `Deposit ${deposit.symbols.join(' and ')}` : withoutRecipient(requests[0]?.text ?? 'New chat');
  const lastMessage = messages[messages.length - 1];
  const reconnecting = status === 'reconnecting';
  // An unchecked message can carry the 404 of its run while the chat is still there.
  const deleted = status === 'idle' && !maybeSent && error instanceof AiServiceError && error.kind === 'not_found';

  const idlePlaceholder = turns.length > 0 ? 'Ask a follow-up' : 'Ask or tell Adena what to do';
  const placeholder = answering
    ? 'Adena is working...'
    : realmCard ? 'Paste a realm path' : idlePlaceholder;

  return (
    <AiThread
      networkName={currentNetwork.networkName}
      turns={turns}
      header={(
        <AiPageHeader title={title} onBack={(): void => navigate(RoutePath.Wallet, { replace: true })}>
          <AiIconButton icon='history' label='History' onClick={(): void => navigate(RoutePath.AiHistory)} />
          <AiIconButton icon='plus' label='New chat' onClick={onNew} />
        </AiPageHeader>
      )}
      footer={(
        <AiLoginGate>
          {isOutOfRuns(limits) && !answering
            ? <AiOutOfRunsInput limits={limits} />
            : (
                <AiComposer
                  compact
                  value={text}
                  placeholder={placeholder}
                  answering={answering}
                  canStop={canStop}
                  focusKey={edits}
                  lastRequest={requests.length > 0 ? session.typedText(requests[requests.length - 1]) : undefined}
                  onChange={onChange}
                  onRecall={(request): void => {
                    recalledRef.current = request;
                  }}
                  onSend={onSend}
                  onStop={onStop}
                  onOpenPage={isAiTab() ? undefined : onOpenPage}
                  // Until the run is confirmed, closing the popup could lose the message.
                  openPageDisabled={answering && !canStop}
                />
              )}
        </AiLoginGate>
      )}
    >
      {status === 'loading' && <Hint role='status'>Loading chat...</Hint>}
      {answering && (lastMessage?.kind === 'user' || progress.length > 0
        ? <AiWorkingCard reconnecting={reconnecting} steps={progress} />
        : <AiWorkingLine reconnecting={reconnecting} />)}
      {incomplete && !error && <Hint>This answer is not complete.</Hint>}
      {error !== null && (
        <AiNotice
          tone='error'
          text={maybeSent
            ? 'Your message may have been sent. Reload the chat before you send it again.'
            : aiErrorText(error)}
          action={deleted
            // Unsent text stays in the input.
            ? { text: 'Start a new chat', onClick: startOver }
            : threadId
              ? {
                  text: 'Reload chat',
                  onClick: (): void => {
                    session.open(threadId, true).catch(console.warn);
                  },
                }
              : undefined}
        />
      )}
    </AiThread>
  );
};

const GnotPriceCard = ({ quotes, renderQuotes, canAsk, onAsk }: {
  /** The GNOT price cards of the service in this answer. */
  quotes: ChatMessage[];
  renderQuotes: (quotes: ChatMessage[]) => ReactElement;
  canAsk: boolean;
  onAsk: (message: string) => void;
}): ReactElement => {
  const { token, price, balance, worth } = useGnotQuote(useMainPortfolio());
  const actions = useGnotPriceActions(canAsk, onAsk);
  // One price is shown once, so a quote of the service takes the wallet's place.
  if (quotes.length > 0 || !token || !price) return renderQuotes(quotes);
  return (
    <AiPriceCard price={price.usd} change24h={price.change24h} balance={balance} worth={worth} {...actions} />
  );
};

/** Answered by the wallet: nothing of it goes to the AI service. */
const DepositAnswer = ({ chain, symbols }: { chain: AiDepositChain; symbols: string[] }): ReactElement => (
  <>
    <AiUserBubble>{`I want to deposit ${symbols.join(' and ')}`}</AiUserBubble>
    <AiAccountDeposit chain={chain} symbols={symbols} />
  </>
);

const Hint = styled.p`
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};
`;
