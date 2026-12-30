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
import { isAiTab, openAiTab } from '@common/ai/ai-tab';
import type { SendOptions } from '@common/ai/chat-session';
import { toChatTurns } from '@common/ai/chat-turns';
import type { RecipientCheck } from '@common/ai/recipient-check';
import { withoutRecipient } from '@common/ai/saved-addresses';
import { holdsSeedPhrase } from '@common/ai/secret-text';
import type { AiTransactionFee } from '@common/ai/sign-ai-transaction';
import { transferAsset } from '@common/ai/signed-calls';
import { AiDepositChain, BUY_GNOT_MESSAGE } from '@common/ai/suggestions';
import { repeatRequestText, singleSend } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { AiAccount } from '@common/provider/ai/ai-context';
import { AiAccountDeposit } from '@components/pages/ai/ai-account-deposit';
import { AiAccountRoute } from '@components/pages/ai/ai-account-route';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { AiIconButton, AiPageHeader } from '@components/pages/ai/ai-layout';
import { AiLoginGate } from '@components/pages/ai/ai-login-gate';
import { AiTurn, AiUserBubble } from '@components/pages/ai/ai-messages';
import { AiNextActions } from '@components/pages/ai/ai-next-actions';
import { AiNotice } from '@components/pages/ai/ai-notice';
import { AiPriceCard } from '@components/pages/ai/ai-price-card';
import { AiProposalCard } from '@components/pages/ai/ai-proposal-card';
import { AiOutOfRunsInput, isOutOfRuns } from '@components/pages/ai/ai-run-limits';
import { AiSavedAddresses } from '@components/pages/ai/ai-saved-addresses';
import { AiSendMax } from '@components/pages/ai/ai-send-max';
import { AiShortfallWithFee } from '@components/pages/ai/ai-shortfall-fee';
import { AiThread } from '@components/pages/ai/ai-thread';
import { AiTransactionDone } from '@components/pages/ai/ai-transaction-done';
import { AiFailedNext } from '@components/pages/ai/ai-transaction-failed-next';
import { AiTransactionResult } from '@components/pages/ai/ai-transaction-result';
import { AiApproveButtons, AiTransactionEstimate } from '@components/pages/ai/ai-transaction-review';
import { AiStoppedCard, AiStoppedPanel } from '@components/pages/ai/ai-transaction-stopped';
import { AiWalletInputRequestCard } from '@components/pages/ai/ai-wallet-input-request-card';
import { AiWalletPriceCard, useGnotPriceActions } from '@components/pages/ai/ai-wallet-price-card';
import { AiWalletRealmsCard } from '@components/pages/ai/ai-wallet-realms-card';
import { AiWorkingCard, AiWorkingLine } from '@components/pages/ai/ai-working';
import { AiAnswerCard } from '@components/pages/ai/cards';
import { asksForRealm, realmMessage } from '@components/pages/ai/cards/ai-realms-card';
import { NATIVE_ASSET } from '@components/pages/ai/cards/ai-token-price-card';
import { CardChip } from '@components/pages/ai/cards/card-parts';
import { useAi } from '@hooks/ai/use-ai';
import { useAiActivities } from '@hooks/ai/use-ai-activities';
import { useAiRunLimits } from '@hooks/ai/use-ai-run-limits';
import { useAiTabHandoff } from '@hooks/ai/use-ai-tab-handoff';
import { useAiRealmUses, useAiTokenLookup } from '@hooks/ai/use-ai-wallet-facts';
import { useChatSession } from '@hooks/ai/use-chat-session';
import { useGnotQuote } from '@hooks/ai/use-gnot-quote';
import { useOpenTransfer } from '@hooks/ai/use-open-transfer';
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

/** The text of an answer stands above the alternatives it offers, though their card arrives first. */
const withTextFirst = (turn: ChatMessage[]): ChatMessage[] => {
  const ordered = [...turn];
  for (let index = 1; index < ordered.length; index++) {
    const before = ordered[index - 1];
    if (ordered[index].kind !== 'assistant' || before.kind !== 'card' || before.card.kind !== 'alternatives') continue;
    ordered[index - 1] = ordered[index];
    ordered[index] = before;
  }
  return ordered;
};

/** Whether the card asks the user something, which stays open wherever it stands in the last turn. */
const isQuestion = (card: AnswerCard): boolean =>
  card.kind === 'input_request' || (card.kind === 'realms' && asksForRealm(card));

// After a proposal they say that the request goes on. Before it, the proposal has settled them.
const UNFINISHED_CARDS: readonly AnswerCard['kind'][] = [
  'alternatives', 'verification_stopped', 'balance_shortfall', 'insufficient_balance',
];

/** The proposal a turn ended with, or null while the turn asks for something or goes on with the request. */
const lastProposal = (turn: readonly ChatMessage[]): { request: TransactionRequest; display: ProposalDisplay } | null => {
  const index = turn.map(({ kind }) => kind).lastIndexOf('proposal');
  const message = turn[index];
  if (message?.kind !== 'proposal' || message.proposal.status !== 'valid') return null;
  const goesOn = turn.some((other, at) => other.kind === 'card'
    && (isQuestion(other.card) || (at > index && UNFINISHED_CARDS.includes(other.card.kind))));
  return goesOn ? null : message.proposal;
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
  if (last?.kind === 'card' && last.card.kind === 'verification_stopped') return 'Ask something else';
  const shortfall = last?.kind === 'card'
    && (last.card.kind === 'balance_shortfall' || last.card.kind === 'insufficient_balance');
  return shortfall ? 'Change the amount' : 'Ask a follow-up';
};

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
    threadId, messages, status, progress, understood, canStop, error, incomplete, unsentText, maybeSent, unfinished,
    awaited,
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
  // A card or a button would repeat a seed phrase of an earlier request.
  const [seedRefused, setSeedRefused] = useState(false);
  const answering = status === 'answering' || status === 'reconnecting';
  const showPrice = params?.showPrice === true;
  const deposit = params?.deposit;

  // The card the last question is waiting on, when it asks which realm is meant.
  const lastTurn = toChatTurns(messages).slice(-1)[0] ?? [];
  const realmCard = lastTurn
    .flatMap(message => (message.kind === 'card' && message.card.kind === 'realms' ? [message.card] : []))
    .find(asksForRealm);
  const lastQuestion = lastTurn.flatMap(message => (message.kind === 'user' ? [session.typedText(message)] : []))[0];

  const onSend = (message: string, confirmed: boolean): boolean => {
    const typed = message.trim();
    const answer = status === 'idle' ? amountAnswer(lastTurn, typed) : null;
    // A pasted path or a typed amount answers the card; a refused one puts back what was typed.
    const composed = realmCard && PASTED_PATH.test(typed) ? realmMessage(realmCard, typed, lastQuestion) : answer;
    // An earlier question can hold a seed phrase, which is not sent again: what was typed goes alone.
    const sent = composed && !holdsSeedPhrase(composed)
      ? session.send(composed, { offerBack: typed, confirmed })
      : session.send(message, { typed: true, confirmed });
    if (sent) {
      recalledRef.current = null;
      setSeedRefused(false);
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

  const onAsk = (message: string, options?: SendOptions): boolean => {
    const sent = session.send(message, options);
    const repeatsSeed = !sent && holdsSeedPhrase(message);
    setSeedRefused(repeatsSeed);
    if (!sent && !repeatsSeed) offer(message);
    return sent;
  };

  // The only place an action runs, and only for the user's click.
  const onSendTransaction = (
    request: TransactionRequest,
    fee: AiTransactionFee,
    signal: AbortSignal,
  ): Promise<void> => sendTransaction(request, { fee, signal, threadId: threadId ?? undefined });

  // Expired proposals that the service checked again, until the chat is left.
  const [renewals, setRenewals] = useState<Record<string, {
    request: TransactionRequest;
    display: ProposalDisplay;
    /** It was verified before and could not be when it was checked again, so it is not signed. */
    stopped: boolean;
  }>>({});

  /** Checks the same transaction again. Returns why it cannot be signed, or null. */
  const renew = async (
    expired: TransactionRequest,
    { verification }: ProposalDisplay,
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
      case 'renewed': {
        const { request, display } = renewal;
        const stopped = verification !== undefined && display.verification === undefined;
        setRenewals(current => ({ ...current, [expired.proposalId]: { request, display, stopped } }));
        return null;
      }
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
        // Sent in this chat before, so a hash in it is not asked about again.
        onAsk(questionText, { typed: true, confirmed: true });
      }
      else offer(questionText);
    };
    return (
      <AiProposalCard
        request={request}
        display={display}
        renewed={proposed.proposalId in renewals}
        stopped={renewals[proposed.proposalId]?.stopped
          ? <StoppedRenewal request={request} latest={latest} canAsk={canAsk} onTryAgain={askAgain} />
          : undefined}
        activity={activities?.find(({ id }) => id === aiActivityId(identity, request.proposalId))}
        ready={activities !== undefined}
        recipients={recipients}
        latest={latest}
        tokens={tokens}
        realmUses={realmUses}
        onSend={onSendTransaction}
        renderResult={(activity): ReactElement => <AiTransactionResult activity={activity} />}
        renderFailedNext={(activity): ReactNode => latest && (
          <AiFailedNext activity={activity} request={request} canAsk={canAsk} onAsk={onCardAsk} />
        )}
        renderEstimate={(run, render) => (
          <AiTransactionEstimate request={request} run={run}>{render}</AiTransactionEstimate>
        )}
        renderReview={({ estimate, ...review }) => (
          <AiApproveButtons {...review} fee={estimate?.fee ?? null} usesDevice={estimate?.usesDevice ?? false} />
        )}
        renderConfirmed={(activity): ReactElement => (
          <AiTransactionDone
            activity={activity}
            request={request}
            latest={latest}
            onOpenScanner={(txhash): void => openScannerLink('/transactions/details', { txhash })}
            onAskAgain={askAgain}
          />
        )}
        onOpenScanner={(txhash): void => openScannerLink('/transactions/details', { txhash })}
        onAskAgain={askAgain}
        onCheckAgain={(signal): Promise<string | null> => renew(request, display, askAgain, signal)}
        onEdit={(): void => offer(questionText)}
      />
    );
  };
  const onCardAsk = (message: string): boolean => onAsk(message, { fromCard: true });
  /** Below everything that answers the last question, and only once that is complete. */
  const renderNext = (): ReactNode => {
    const proposed = status === 'idle' ? lastProposal(lastTurn) : null;
    if (!proposed) return null;
    const { request, display } = renewals[proposed.request.proposalId] ?? proposed;
    const activity = activities?.find(({ id }) => id === aiActivityId(identity, request.proposalId));
    return activity?.state === 'confirmed' && (
      <AiNextActions
        activity={activity}
        request={request}
        actions={canAsk ? display.nextActions ?? [] : []}
        recipient={checkRecipients(request)?.find(({ sentCount }) => sentCount > 0)}
        awaited={awaited.includes(request.proposalId)}
        onAsk={onAsk}
      />
    );
  };
  const renderCard = (latest: boolean, question: string | undefined, proposed: boolean) => (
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
    if (card.kind === 'verification_stopped') {
      return (
        <AiStoppedCard
          card={card}
          {...context}
          // The request as it was typed, so a saved name gets its address again. After a
          // transaction of the same request it could prepare that one twice: the user edits it.
          onAsk={(message): void => {
            if (proposed) offer(message);
            else onAsk(message, { typed: true, confirmed: true });
          }}
          // The card does not say which token it was, so the user picks it.
          onSendInWallet={(): void => navigate(RoutePath.WalletSearch, { state: { type: 'send' } })}
        />
      );
    }
    const walletContext = {
      ...context,
      tokens,
      recipientOf: (address: string): RecipientCheck | undefined => checkRecipients({
        owner: identity.owner,
        messages: [{ type: '/bank.MsgSend', value: { from_address: identity.owner, to_address: address, amount: '' } }],
      })?.[0],
      renderSendMax: (recipient: string): ReactElement => (
        <AiSendMax
          chainId={identity.chainId}
          owner={identity.owner}
          recipient={recipient}
          disabled={!canAsk}
          onAsk={onCardAsk}
        />
      ),
    };
    if (card.kind === 'balance_shortfall') {
      return <AiShortfallWithFee card={card} owner={identity.owner} {...walletContext} />;
    }
    return <AiAnswerCard card={card} {...walletContext} />;
  };
  const turns = toChatTurns(messages).map((turn, index, all) => {
    const latest = index === all.length - 1;
    const part = (part: ChatMessage[]): ReactElement =>
      (
        <AiTurn
          messages={withTextFirst(part)}
          unfinished={unfinished}
          renderProposal={renderProposal(turn, latest)}
          renderCard={renderCard(
            latest,
            turn.flatMap(message => (message.kind === 'user' ? [session.typedText(message)] : []))[0],
            turn.some(({ kind }) => kind === 'proposal'),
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
  if (deposit) {
    turns.unshift(
      <DepositAnswer
        key='deposit'
        chain={deposit.chain}
        symbols={deposit.symbols}
        canAsk={canAsk}
        onAsk={onCardAsk}
      />,
    );
  }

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
    // It belongs to the chat that is open, which is another one until the route's is opened.
    if (unsentText === null || (routeThreadId && routeThreadId !== threadId)) return;
    // A draft that arrow up started already holds it; anything typed stays below it.
    const inDraft = recalledRef.current === unsentText;
    recalledRef.current = null;
    setText((current) => {
      if (!current || current === unsentText) return unsentText;
      return inDraft ? current : `${unsentText}\n\n${current}`;
    });
    session.clearUnsentText();
  }, [unsentText, session, routeThreadId, threadId]);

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

  const startOver = (keepsInput: boolean): void => {
    setSeedRefused(false);
    session.startNew({ keepsInput });
    navigatePath(generatePath(RoutePath.AiChat, {}), { replace: true, state: null });
  };

  const onNew = (): void => {
    startOver(false);
    recalledRef.current = null;
    setText('');
  };

  const title = deposit ? `Deposit ${deposit.symbols.join(' and ')}` : withoutRecipient(requests[0]?.text ?? 'New chat');
  const lastMessage = messages[messages.length - 1];
  // Also for the rest of the run, and for the one that reports its result.
  const proposed = lastTurn.some(({ kind }) => kind === 'proposal');
  const reconnecting = status === 'reconnecting';
  // An unchecked message can carry the 404 of its run while the chat is still there.
  const deleted = status === 'idle' && !maybeSent && error instanceof AiServiceError && error.kind === 'not_found';

  const isOpenProposal = (proposed: TransactionRequest): boolean => {
    if (renewals[proposed.proposalId]?.stopped) return false;
    const { proposalId, expiresAt } = renewals[proposed.proposalId]?.request ?? proposed;
    const state = activities?.find(({ id }) => id === aiActivityId(identity, proposalId))?.state;
    return Date.now() < expiresAt && (state === undefined || state === 'rejected');
  };
  const idlePlaceholder = turns.length > 0
    ? followUpPlaceholder(lastTurn, isOpenProposal)
    : 'Ask or tell Adena what to do';
  const placeholder = answering
    ? 'Adena is working...'
    : realmCard ? 'Paste a realm path' : idlePlaceholder;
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
                  onOpenPage={isAiTab() ? undefined : onOpenPage}
                  // Until the run is confirmed, closing the popup could lose the message.
                  openPageDisabled={answering && !canStop}
                />
              )}
        </AiLoginGate>
      )}
    >
      {status === 'loading' && <Hint role='status'>Loading chat...</Hint>}
      {/* A proposal is the answer itself, so its steps make room for it. */}
      {answering && (!proposed && (lastMessage?.kind === 'user' || progress.length > 0)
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
            ? { text: 'Start a new chat', onClick: (): void => startOver(text !== '') }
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
      {seedRefused && (
        <AiNotice
          tone='error'
          text='This request holds a seed phrase, so it was not sent. Type what you need below, without the phrase.'
        />
      )}
      {renderNext()}
    </AiThread>
  );
};

/** An expired proposal that was verified before, and could not be when it was checked again. */
const StoppedRenewal = ({ request, latest, canAsk, onTryAgain }: {
  request: TransactionRequest;
  latest: boolean;
  canAsk: boolean;
  onTryAgain: () => void;
}): ReactElement => {
  const openTransfer = useOpenTransfer();
  const asset = transferAsset(request);
  return (
    <AiStoppedPanel
      reason={null}
      transfer={asset !== null}
      maybeSent
      disabled={!canAsk}
      onTryAgain={latest ? onTryAgain : undefined}
      onSendInWallet={latest && asset !== null ? (): void => openTransfer(asset) : undefined}
    />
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
const DepositAnswer = ({ chain, symbols, canAsk, onAsk }: {
  chain: AiDepositChain;
  symbols: string[];
  canAsk: boolean;
  onAsk: (message: string) => void;
}): ReactElement => (
  <>
    <AiUserBubble>{`I want to deposit ${symbols.join(' and ')}`}</AiUserBubble>
    <AiAccountDeposit chain={chain} symbols={symbols} />
    {symbols.includes(GNOT_TOKEN.symbol) && (
      <CardChip disabled={!canAsk} onClick={(): void => onAsk(BUY_GNOT_MESSAGE)}>{BUY_GNOT_MESSAGE}</CardChip>
    )}
  </>
);

const Hint = styled.p`
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};
`;
