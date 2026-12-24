import {
  AiServiceError,
  type AnswerCard,
  type ChatMessage,
  inputRequestMessage,
  type ProposalDisplay,
  type ProposalRenewal,
  readAmountAnswer,
  type TransactionRequest,
} from '@adena-wallet/ai-sdk';
import { aiActivityId } from '@common/ai/ai-activity';
import { aiErrorText } from '@common/ai/ai-error-text';
import { toChatTurns } from '@common/ai/chat-turns';
import type { RecipientCheck } from '@common/ai/recipient-check';
import { withoutRecipient } from '@common/ai/saved-addresses';
import type { AiTransactionFee } from '@common/ai/sign-ai-transaction';
import { AiDepositChain, SWAP_GNOT_MESSAGE } from '@common/ai/suggestions';
import { repeatRequestText, singleSend } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { AiAccount } from '@common/provider/ai/ai-context';
import { AiAccountDeposit } from '@components/pages/ai/ai-account-deposit';
import { AiAccountRoute } from '@components/pages/ai/ai-account-route';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { AiIconButton, AiPageHeader } from '@components/pages/ai/ai-layout';
import { AiLoginGate } from '@components/pages/ai/ai-login-gate';
import { AiTurn, AiUserBubble } from '@components/pages/ai/ai-messages';
import { AiNotice } from '@components/pages/ai/ai-notice';
import { AiPriceCard, formatUnitPrice } from '@components/pages/ai/ai-price-card';
import { AiProposalCard } from '@components/pages/ai/ai-proposal-card';
import { AiOutOfRunsInput, isOutOfRuns } from '@components/pages/ai/ai-run-limits';
import { AiSavedAddresses } from '@components/pages/ai/ai-saved-addresses';
import { AiSendMax } from '@components/pages/ai/ai-send-max';
import { AiThread } from '@components/pages/ai/ai-thread';
import { AiTransactionDone } from '@components/pages/ai/ai-transaction-done';
import { AiTransactionResult } from '@components/pages/ai/ai-transaction-result';
import { AiApproveButtons, AiTransactionEstimate } from '@components/pages/ai/ai-transaction-review';
import { AiWorkingCard, AiWorkingLine } from '@components/pages/ai/ai-working';
import { AiAnswerCard } from '@components/pages/ai/cards';
import { NATIVE_ASSET } from '@components/pages/ai/cards/ai-token-price-card';
import { useAi } from '@hooks/ai/use-ai';
import { useAiActivities } from '@hooks/ai/use-ai-activities';
import { useAiRunLimits } from '@hooks/ai/use-ai-run-limits';
import { useAiRealmUses, useAiTokenLookup } from '@hooks/ai/use-ai-wallet-facts';
import { useChatSession } from '@hooks/ai/use-chat-session';
import { useGnotQuote } from '@hooks/ai/use-gnot-quote';
import { useRecipientCheck } from '@hooks/ai/use-recipient-check';
import useAppNavigate from '@hooks/use-app-navigate';
import useLink from '@hooks/use-link';
import { useNetwork } from '@hooks/use-network';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { generatePath, useNavigate, useParams } from 'react-router';
import styled from 'styled-components';

/** For addresses the AI service names: the page must not reach the wallet's window. */
const openExternalLink = (url: string): void => {
  window.open(url, '_blank', 'noopener,noreferrer');
};

const isGnotPrice = (message: ChatMessage): boolean =>
  message.kind === 'card' && message.card.kind === 'token_price' && message.card.asset === NATIVE_ASSET;

/** The message that answers the open form when only an amount was typed, or null. */
const amountAnswer = (turn: readonly ChatMessage[], text: string): string | null => {
  const form = turn.flatMap(message =>
    (message.kind === 'card' && message.card.kind === 'input_request' ? [message.card] : [])).pop();
  if (!form || form.fields.length !== 1 || form.fields[0].type !== 'amount') return null;
  const { unit } = form.fields[0];
  const typed = text.trim();
  const number = unit && typed.toLowerCase().endsWith(unit.toLowerCase())
    ? typed.slice(0, -unit.length).trim()
    : typed;
  if (!readAmountAnswer(number)) return null;
  if (unit === GNOT_TOKEN.symbol && (number.split('.')[1] ?? '').length > GNOT_TOKEN.decimals) return null;
  return inputRequestMessage(form, [number]);
};

/** What the input suggests while a card waits for an answer. */
const followUpPlaceholder = (
  turn: readonly ChatMessage[],
  /** Whether a proposal can still be signed. */
  isOpen: (request: TransactionRequest) => boolean,
): string => {
  const last = [...turn].reverse().find(message => message.kind === 'proposal' || message.kind === 'card');
  if (last?.kind === 'proposal' && last.proposal.status === 'valid') {
    if (!isOpen(last.proposal.request)) return 'Ask a follow-up';
    return singleSend(last.proposal.request) ? 'Change the amount or address' : 'Change the amount or token';
  }
  const shortfall = last?.kind === 'card'
    && (last.card.kind === 'balance_shortfall' || last.card.kind === 'insufficient_balance');
  return shortfall ? 'Change the amount' : 'Ask a follow-up';
};

/** Whether a quote of the service says nothing the wallet's own GNOT price does not. */
const repeatsPrice = (message: ChatMessage, chainId: string, usd: number): boolean =>
  message.kind === 'card' && message.card.kind === 'token_price'
  && message.card.sourceChain === chainId && !message.card.stale
  && formatUnitPrice(Number(message.card.price)) === formatUnitPrice(usd);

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
  const {
    threadId, messages, status, progress, understood, canStop, error, incomplete, unsentText, maybeSent,
  } = useChatSession(session);
  const { openScannerLink } = useLink();
  const activities = useAiActivities(identity);
  const checkRecipients = useRecipientCheck(activities);
  const tokens = useAiTokenLookup();
  const realmUses = useAiRealmUses();
  const [text, setText] = useState('');
  // What arrow up put into the input, while the input still starts with it.
  const recalledRef = useRef<string | null>(null);
  // Changing it moves the focus into the input.
  const [edits, setEdits] = useState(0);
  const answering = status === 'answering' || status === 'reconnecting';
  const showPrice = params?.showPrice === true;
  const deposit = params?.deposit;

  const onSend = (message: string): boolean => {
    const turns = toChatTurns(messages);
    const answer = status === 'idle' ? amountAnswer(turns[turns.length - 1] ?? [], message) : null;
    // An answer to the form goes as the form would send it.
    const sent = answer ? session.send(answer, { draft: message }) : session.send(message, { typed: true });
    if (sent) {
      recalledRef.current = null;
      setText('');
    }
    return sent;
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
  const canAsk = status === 'idle' && login === 'ready' && !isOutOfRuns(limits);
  const renderProposal = (turn: ChatMessage[], latestTurn: boolean) => (
    proposed: TransactionRequest,
    proposedDisplay: ProposalDisplay,
  ): ReactElement => {
    const { request, display } = renewals[proposed.proposalId] ?? { request: proposed, display: proposedDisplay };
    const last = turn.flatMap(message => (
      message.kind === 'proposal' && message.proposal.status === 'valid' ? [message.proposal.request] : [])).pop();
    const latest = latestTurn && last?.proposalId === proposed.proposalId;
    const recipients = checkRecipients(request);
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
        recipients={recipients}
        latest={latest}
        tokens={tokens}
        realmUses={realmUses}
        onSend={onSendTransaction}
        renderResult={(activity): ReactElement => <AiTransactionResult activity={activity} />}
        renderEstimate={(run, render) => (
          <AiTransactionEstimate request={request} run={run}>{render}</AiTransactionEstimate>
        )}
        renderReview={({ estimate, ...review }) => (
          <AiApproveButtons {...review} fee={estimate?.fee ?? null} usesDevice={estimate?.usesDevice ?? false} />
        )}
        renderConfirmed={(activity): ReactElement => (
          <AiTransactionDone
            account={account}
            activity={activity}
            request={request}
            recipient={recipients?.find(({ sentCount }) => sentCount > 0)}
            latest={latest}
            canAsk={canAsk}
            onAsk={onAsk}
            onOpenScanner={(txhash): void => openScannerLink('/transactions/details', { txhash })}
            onAskAgain={askAgain}
          />
        )}
        onOpenScanner={(txhash): void => openScannerLink('/transactions/details', { txhash })}
        onAskAgain={askAgain}
        onCheckAgain={(signal): Promise<string | null> => renew(request, askAgain, signal)}
        onEdit={(): void => offer(questionText)}
      />
    );
  };
  const renderCard = (latest: boolean) => (card: AnswerCard): ReactElement => (
    <AiAnswerCard
      card={card}
      chainId={identity.chainId}
      latest={latest}
      canAsk={canAsk}
      onAsk={(message): void => onAsk(message, { fromCard: true })}
      onOpenLink={openExternalLink}
      tokens={tokens}
      recipientOf={(address): RecipientCheck | undefined => checkRecipients({
        owner: identity.owner,
        messages: [{ type: '/bank.MsgSend', value: { from_address: identity.owner, to_address: address, amount: '' } }],
      })?.[0]}
      renderSendMax={(recipient): ReactElement => (
        <AiSendMax
          chainId={identity.chainId}
          owner={identity.owner}
          recipient={recipient}
          disabled={!canAsk}
          onAsk={(message): void => onAsk(message, { fromCard: true })}
        />
      )}
    />
  );
  const turns = toChatTurns(messages).map((turn, index, all) => {
    const latest = index === all.length - 1;
    const part = (part: ChatMessage[]): ReactElement =>
      <AiTurn messages={part} renderProposal={renderProposal(turn, latest)} renderCard={renderCard(latest)} />;
    if (!showPrice || index > 0) return <React.Fragment key={index}>{part(turn)}</React.Fragment>;
    // The wallet shows the GNOT price itself here, beside what the service says differently.
    return (
      <React.Fragment key={index}>
        {part(turn.slice(0, 1))}
        <GnotPriceCard
          chainId={identity.chainId}
          quotes={turn.filter(isGnotPrice)}
          renderQuotes={part}
          onClickSwap={(): void => onAsk(SWAP_GNOT_MESSAGE)}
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

  const chatTurns = toChatTurns(messages);
  const isOpenProposal = (proposed: TransactionRequest): boolean => {
    const { proposalId, expiresAt } = renewals[proposed.proposalId]?.request ?? proposed;
    const state = activities?.find(({ id }) => id === aiActivityId(identity, proposalId))?.state;
    return Date.now() < expiresAt && (state === undefined || state === 'rejected');
  };
  const placeholder = answering
    ? 'Adena is working...'
    : turns.length > 0
      ? followUpPlaceholder(chatTurns[chatTurns.length - 1] ?? [], isOpenProposal)
      : 'Ask or tell Adena what to do';
  const question = requests[requests.length - 1];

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
                />
              )}
        </AiLoginGate>
      )}
    >
      {status === 'loading' && <Hint role='status'>Loading chat...</Hint>}
      {answering && (lastMessage?.kind === 'user' || progress.length > 0
        ? (
            <AiWorkingCard
              reconnecting={reconnecting}
              steps={progress}
              understood={understood}
              canEdit={canStop}
              onEdit={(): void => {
                onStop();
                if (question) offer(session.typedText(question));
              }}
            />
          )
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

const GnotPriceCard = ({ chainId, quotes, renderQuotes, onClickSwap }: {
  chainId: string;
  /** The GNOT price cards of the service in this answer. */
  quotes: ChatMessage[];
  renderQuotes: (quotes: ChatMessage[]) => ReactElement;
  onClickSwap: () => void;
}): ReactElement => {
  const { navigate } = useAppNavigate();
  const { openScannerLink } = useLink();
  const { token, price, balance, worth } = useGnotQuote(useMainPortfolio());
  if (!token || !price) return renderQuotes(quotes);
  return (
    <>
      <AiPriceCard
        price={price.usd}
        change24h={price.change24h}
        balance={balance}
        worth={worth}
        onClickSwap={onClickSwap}
        onClickSend={(): void =>
          navigate(RoutePath.TransferInput, { state: { tokenBalance: token } })}
        onClickScan={(): void => openScannerLink('')}
      />
      {renderQuotes(quotes.filter(quote => !repeatsPrice(quote, chainId, price.usd)))}
    </>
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
