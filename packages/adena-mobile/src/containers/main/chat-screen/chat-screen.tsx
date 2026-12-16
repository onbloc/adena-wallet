import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Linking } from 'react-native';

import { Chat } from '../../../components/pages/chat';
import { ChatMessageView, ChatSwapView } from '../../../components/view-models';
import { toErrorMessage } from '../../../core/error-message';
import { VIEW_ONLY_ACCOUNT_MESSAGE } from '../../../core/errors';
import { useContainer } from '../../../di/container-provider';
import { accountIdentity, isWatchAccount } from '../../../domain/account';
import { Activity } from '../../../domain/activity';
import { AiCardEvent, AiDraft, AiDraftOutcome } from '../../../domain/ai';
import { NftCollection, NftItem } from '../../../domain/nft';
import { Token } from '../../../domain/token';
import { useAiDraftReview } from '../../../hooks/use-ai-draft-review';
import { useChatCards } from '../../../hooks/use-chat-cards';
import { useChatSessionReview } from '../../../hooks/use-chat-session-review';
import { useChatSwaps } from '../../../hooks/use-chat-swaps';
import { useChatUsage } from '../../../hooks/use-chat-usage';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useWalletSnapshot, WalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { chatSwapView, draftView, toCardSets, toolLabel, withCardMessages } from '../../../presenters/chat.presenter';
import { useTokenPricesQuery } from '../../../queries/token.queries';
import { cardKey, mergeCard } from '../../../services/ai-tool-results';
import { PriceService } from '../../../services/price.service';
import { useToastStore } from '../../../stores/toast.store';
import { approveAiSignIn } from '../../../utils/ai-sign-in';
import { explorerName } from '../../../utils/explorer';
import { createId } from '../../../utils/id';
import { swapConfirmationLines } from '../../../utils/swap-confirmation';

const Conversation = ({ wallet, navigation, onBack, onOpenHistory, onOpenActivity, onOpenNft, onOpenTransaction, onOpenToken }: {
  wallet: WalletSnapshot;
  navigation: NativeStackScreenProps<MainStackParamList, 'Chat'>['navigation'];
  onBack: () => void;
  onOpenHistory: () => void;
  onOpenActivity: () => void;
  onOpenNft: (collection: NftCollection, item: NftItem) => void;
  onOpenTransaction: (activity: Activity) => void;
  onOpenToken: (tokenId: string) => void;
}): ReactElement => {
  const { aiAssistantService: assistant, aiSwapService, accountService, networkService } = useContainer();
  const toast = useToastStore(state => state.show);
  const copy = useCopyToClipboard();
  const { account, network } = wallet;
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [rateLimit, setRateLimit] = useState<{ retryAt?: number }>();
  const openingSwapRef = useRef(false);
  // The confirmation lines already sent for the user, and the proposal whose review opens by itself when it arrives.
  const autoConfirmedRef = useRef(new Set<string>());
  const autoReviewRef = useRef<string>(undefined);
  const activeRef = useRef<AbortController | undefined>(undefined);
  const mountedRef = useRef(true);
  const entrySignInAttemptedRef = useRef(false);
  // Each time the chat opens it starts empty, as a new conversation; the earlier ones are in the history. The server
  // conversation is started with its first question, so a chat that is only opened leaves nothing behind.
  const conversationRef = useRef<string>(undefined);
  const turnRef = useRef<string>(undefined);
  const draftsRef = useRef(new Map<string, AiDraft>());
  // Pricing still needs the original draft after it stops being actionable.
  const draftMetaRef = useRef(new Map<string, AiDraft>());
  // Drafts prepared by the reply that is running.
  const turnDraftsRef = useRef(new Set<string>());
  const [draftTokens, setDraftTokens] = useState<Token[]>([]);
  // What the lookups returned, one card per target of a reply, and the order each reply's cards follow it in.
  const [cardEvents, setCardEvents] = useState<Record<string, AiCardEvent>>({});
  const [cardOrder, setCardOrder] = useState<Record<string, string[]>>({});
  const isCurrentScope = useCallback((): boolean => {
    const selectedAccount = accountService.getCurrentAccount();
    const selectedNetwork = networkService.getCurrentNetwork();

    return mountedRef.current && selectedAccount?.id === account?.id && (selectedAccount && account ? accountIdentity(selectedAccount) === accountIdentity(account) : selectedAccount === account)
      && selectedNetwork.id === network.id && selectedNetwork.chainId === network.chainId
      && selectedNetwork.rpcUrl === network.rpcUrl && assistant.isSupported(selectedNetwork);
  }, [account, accountService, assistant, network, networkService]);

  const approveChatSignIn = useCallback((signal: AbortSignal): Promise<boolean> => approveAiSignIn(signal, isCurrentScope), [isCurrentScope]);
  const { usage, signingIn: usageSigningIn, refresh: refreshUsage } = useChatUsage(wallet, isCurrentScope, approveChatSignIn);
  const { mode: realmCallExecution, add: addSessionProposal, cancel: cancelSessionReview, refresh: refreshSession, props: sessionProps } = useChatSessionReview(wallet, isCurrentScope, approveChatSignIn);

  const addCard = useCallback((replyId: string, card: AiCardEvent): void => {
    const key = cardKey(replyId, card);

    setCardEvents(current => ({ ...current, [key]: mergeCard(current[key], card) }));
    setCardOrder(current => current[replyId]?.includes(key) ? current : { ...current, [replyId]: [...(current[replyId] ?? []), key] });
  }, []);

  const settled = useCallback((id: string, outcome: AiDraftOutcome, message?: string): void => {
    draftsRef.current.delete(id);

    if (mountedRef.current) {
      setMessages(current => current.map(item => item.drafts?.some(view => view.id === id)
        ? { ...item, drafts: item.drafts.map(view => view.id === id ? { ...view, state: outcome, message } : view) }
        : item));
    }
  }, []);
  const { review, open: openReview, invalidate: invalidateReview } = useAiDraftReview(account, network, settled);

  const dismissDraft = useCallback((id: string): void => {
    if (draftsRef.current.has(id) && invalidateReview(id)) {
      settled(id, 'dismissed');
    }
  }, [invalidateReview, settled]);

  const stop = useCallback((turnOnly = false, discard = false): void => {
    activeRef.current?.abort();
    cancelSessionReview(turnOnly ? turnRef.current : undefined, discard);

    for (const id of draftsRef.current.keys()) {
      if (!turnOnly || turnDraftsRef.current.has(id)) {
        dismissDraft(id);
      }
    }
  }, [cancelSessionReview, dismissDraft]);

  useEffect(() => {
    mountedRef.current = true;
    const drafts = draftsRef.current;

    // Only a real background ends the reply and cancels what is waiting; `inactive` also covers Face ID prompts, system
    // overlays and focus changes.
    let wasBackgrounded = false;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        wasBackgrounded = true;
        stop();
      }
      else if (state === 'active' && wasBackgrounded) {
        wasBackgrounded = false;
        void refreshSession();
        void refreshUsage();
      }
    });

    return (): void => {
      mountedRef.current = false;
      activeRef.current?.abort();
      drafts.clear();
      subscription.remove();
    };
  }, [refreshSession, refreshUsage, stop]);

  useEffect(() => {
    void refreshSession();
    void refreshUsage(!entrySignInAttemptedRef.current);
    entrySignInAttemptedRef.current = true;

    return navigation.addListener('focus', (): void => {
      void refreshSession();
      void refreshUsage();
    });
  }, [navigation, refreshSession, refreshUsage]);

  const retryAt = rateLimit?.retryAt;

  useEffect(() => {
    if (retryAt === undefined) {
      return;
    }

    const delay = (): number => Math.min(Math.max(retryAt - Date.now(), 0), 2_147_483_647);
    const waitForRetry = (): void => {
      const remaining = retryAt - Date.now();

      if (remaining <= 0) {
        setRateLimit(undefined);
      }
      else {
        timer = setTimeout(waitForRetry, delay());
      }
    };

    let timer = setTimeout(waitForRetry, delay());

    return (): void => clearTimeout(timer);
  }, [retryAt]);

  // `line` is a message sent as it is, without touching what is typed in the composer; `auto` marks one the chat sent itself.
  const send = async (line?: string, auto = false): Promise<void> => {
    const prompt = (line ?? input).trim();

    if (activeRef.current || usageSigningIn || !account || !prompt || !isCurrentScope() || (retryAt !== undefined && Date.now() < retryAt)) {
      return;
    }

    if (isWatchAccount(account)) {
      toast(VIEW_ONLY_ACCOUNT_MESSAGE, 'error');
      return;
    }

    const controller = new AbortController();
    const id = createId();
    let receivedText = false;
    let replyText = '';
    let completed = false;
    let failed = false;

    turnDraftsRef.current = new Set();
    turnRef.current = id;
    activeRef.current = controller;
    setSending(true);
    setRateLimit(undefined);

    if (line === undefined) {
      setInput('');
    }

    setMessages(current => [...current, { id: `${id}-user`, role: 'user', text: prompt }, { id, role: 'assistant', text: '', streaming: true }]);
    const update = (change: (message: ChatMessageView) => ChatMessageView): void => {
      if (isCurrentScope() && !controller.signal.aborted) {
        setMessages(current => current.map(message => message.id === id ? change(message) : message));
      }
    };
    const signInScope = { account, network, approveSignIn: (): Promise<boolean> => approveChatSignIn(controller.signal) };

    try {
      const conversationId = conversationRef.current ?? await assistant.startConversation(signInScope, controller.signal);

      if (controller.signal.aborted || !isCurrentScope()) {
        return;
      }

      conversationRef.current = conversationId;

      const onAccepted = (): void => {
        void refreshUsage();
      };

      for await (const event of assistant.run({ ...signInScope, conversationId, prompt, signal: controller.signal, onAccepted, realmCallExecution })) {
        if (controller.signal.aborted || !isCurrentScope()) {
          break;
        }

        switch (event.type) {
          case 'text':
            receivedText ||= event.delta.length > 0;
            replyText += event.delta;
            update(message => ({ ...message, text: message.text + event.delta }));
            break;
          case 'tool': {
            const tool = { id: event.id, label: toolLabel(event.name), status: event.status, drawn: event.drawn };

            update(message => ({ ...message, tools: [...(message.tools ?? []).filter(item => item.id !== event.id), tool] }));
            break;
          }

          case 'draft': {
            const { draft } = event;

            if (draftMetaRef.current.has(draft.id)) {
              break;
            }

            const view = draftView(draft);

            draftsRef.current.set(draft.id, draft);
            draftMetaRef.current.set(draft.id, draft);
            turnDraftsRef.current.add(draft.id);

            if (draft.kind !== 'action') {
              const { token } = draft;

              setDraftTokens(current => current.some(item => item.id === token.id) ? current : [...current, token]);
            }

            update(message => ({ ...message, drafts: [...(message.drafts ?? []), view] }));
            break;
          }

          case 'session-proposal':
            addSessionProposal(event.proposal, conversationId, id, realmCallExecution);
            break;
          case 'swap-proposal':
            autoReviewRef.current = event.proposal.id;
            update(message => message.swap ? message : { ...message, swap: chatSwapView(event.proposal) });
            break;
          case 'rate-limited':
            void refreshUsage();
            setRateLimit({ retryAt: event.retryAt });
            setInput(current => current || prompt);
            setMessages(current => current.filter(message => message.id !== id && message.id !== `${id}-user`));
            turnRef.current = undefined;
            break;
          case 'nfts':
          case 'activities':
          case 'transaction':
          case 'balances':
          case 'orders':
          case 'order':
          case 'order-fills':
          case 'reference-price':
          case 'positions':
          case 'position':
          case 'reward-summary':
          case 'pools':
          case 'ranking':
            // Several lookups of one target in a reply (native coin, tokens) share one card; another target gets its own.
            addCard(id, event);
            break;
          case 'error':
            failed = true;
            update(message => ({ ...message, error: event.message }));
            break;
          case 'done':
            completed = !event.aborted;
            update(message => ({ ...message, streaming: false }));
            break;
        }
      }
    }
    catch (error) {
      failed = true;
      update(message => ({ ...message, error: toErrorMessage(error) }));
    }
    finally {
      if (activeRef.current === controller) {
        activeRef.current = undefined;

        if (isCurrentScope()) {
          const stopped = !receivedText && controller.signal.aborted;

          setSending(false);
          setMessages(current => current.map(message => message.id === id
            ? { ...message, streaming: false, text: stopped ? 'Response stopped.' : message.text }
            : message));

          // The server asks for a swap's exact terms as the user's next message. They are the user's own request, and the
          // wallet's review still comes before anything is signed, so the chat sends the line instead of asking for a tap.
          // One line, once, and never as the answer to a line it sent itself.
          const lines = completed && !failed && !auto ? swapConfirmationLines(replyText) : [];

          if (lines.length === 1 && !autoConfirmedRef.current.has(lines[0])) {
            autoConfirmedRef.current.add(lines[0]);
            void send(lines[0], true);
          }
        }
      }
    }
  };

  const sets = useMemo(() => toCardSets(cardEvents), [cardEvents]);
  const { cards, resolveNft, tokenIdOf, findActivity } = useChatCards(wallet, sets);
  const prices = useTokenPricesQuery(network, draftTokens);
  const viewMessages = useMemo(() => withCardMessages(messages, cardOrder).map((message) => {
    if (!message.drafts && !cards[message.id]) {
      return message;
    }

    return {
      ...message,
      ...cards[message.id],
      drafts: message.drafts?.map((view) => {
        const draft = draftMetaRef.current.get(view.id);

        return draft?.kind === 'transfer' ? { ...view, fiatLabel: PriceService.fiatLabel(draft.amount, draft.token, prices.data) } : view;
      }),
    };
  }), [messages, cardOrder, cards, prices.data]);

  const swapMessages = useChatSwaps(viewMessages, wallet, true);

  const handleReviewSwap = (view: ChatSwapView): void => {
    const flow = view.flow;

    if (!flow?.action || !account || !isCurrentScope() || openingSwapRef.current) {
      return;
    }

    const open = async (unwrap: boolean): Promise<void> => {
      if (openingSwapRef.current || !isCurrentScope()) {
        return;
      }

      openingSwapRef.current = true;

      try {
        const handoff = flow.action === 'unwrap'
          ? aiSwapService.openUnwrap(flow.proposal.id, account, network)
          : await aiSwapService.openSwap(flow.proposal, account, network, unwrap);

        if (isCurrentScope()) {
          navigation.navigate('Swap', { chatSwap: handoff });
        }
      }
      catch (error) {
        if (isCurrentScope()) {
          toast(toErrorMessage(error), 'error');
        }
      }
      finally {
        openingSwapRef.current = false;
      }
    };

    if (flow.action === 'swap' && flow.proposal.canUnwrap) {
      Alert.alert('Receive GNOT or WGNOT?', 'GnoSwap pays out WGNOT. To receive GNOT, review a separate unwrap after the swap confirms.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Keep WGNOT', onPress: (): void => { void open(false); } },
        { text: 'Unwrap to GNOT', onPress: (): void => { void open(true); } },
      ]);
    }
    else {
      void open(false);
    }
  };

  // A swap the assistant has just prepared opens its review by itself, as the swap card's Review would, while this chat
  // is the screen in front.
  useEffect(() => {
    const id = autoReviewRef.current;
    const view = id ? swapMessages.find(message => message.swap?.flow?.proposal.id === id)?.swap : undefined;

    if (view?.flow?.action && navigation.isFocused()) {
      autoReviewRef.current = undefined;
      handleReviewSwap(view);
    }
  });

  const handleNewChat = (): void => {
    stop(false, true);
    conversationRef.current = undefined;
    turnRef.current = undefined;
    draftMetaRef.current.clear();
    setDraftTokens([]);
    setCardEvents({});
    setCardOrder({});
    autoConfirmedRef.current.clear();
    autoReviewRef.current = undefined;
    setMessages([]);
  };

  const handleReviewDraft = (id: string): void => {
    const draft = draftsRef.current.get(id);

    if (!draft) {
      return;
    }

    openReview(draft).catch((error: unknown) => {
      if (!draftsRef.current.has(id)) {
        return;
      }

      toast(toErrorMessage(error), 'error');

      // A proposal is only good for a few minutes: once it has run out there is nothing left to review.
      if (draft.expiresAt <= Date.now()) {
        settled(id, 'dismissed');
      }
    });
  };

  return (
    <Chat
      messages={swapMessages}
      input={input}
      onChangeInput={setInput}
      sending={sending}
      sendDisabled={retryAt !== undefined || usageSigningIn}
      usage={usage}
      onOpenSettings={(): void => {
        void refreshUsage();
        void refreshSession();
      }}
      onUsageAction={sending
        ? undefined
        : (): void => {
            if (!activeRef.current) {
              void refreshUsage(usage?.state === 'signed-out');
            }
          }}
      sendNotice={rateLimit && (retryAt === undefined
        ? 'Chat run limit reached. Try again later.'
        : `Chat run limit reached. Try again after ${new Date(retryAt).toLocaleString()}.`)}
      onSend={(): void => { void send(); }}
      onStop={(): void => stop(true)}
      onBack={onBack}
      onOpenHistory={onOpenHistory}
      onOpenActivity={onOpenActivity}
      onOpenNft={(key): void => {
        const target = resolveNft(key);

        if (target) {
          onOpenNft(target.collection, target.item);
        }
      }}
      onOpenTransaction={(messageId, hash): void => {
        const activity = findActivity(messageId, hash);

        if (activity) {
          onOpenTransaction(activity);
        }
      }}
      onCopyValue={(value, message): void => copy(value, message)}
      onOpenExplorer={(url): void => {
        Linking.openURL(url).catch(() => toast(`Couldn’t open ${explorerName(network)}`, 'error'));
      }}
      onOpenAsset={(key): void => {
        const tokenId = tokenIdOf(key);

        if (tokenId) {
          onOpenToken(tokenId);
        }
      }}
      review={review}
      sessions={sessionProps}
      onReviewDraft={handleReviewDraft}
      onOpenSwap={handleReviewSwap}
      onDismissDraft={dismissDraft}
      onNewChat={handleNewChat}
      suggestions={['What is my GNOT balance?', 'Show my recent transactions', 'Which tokens are most active today?', 'Show active NFT collections today']}
      onSelectSuggestion={setInput}
    />
  );
};

export const ChatScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'Chat'>): ReactElement => {
  const wallet = useWalletSnapshot();
  const { aiAssistantService } = useContainer();

  useEffect(() => {
    if (!wallet.account || !aiAssistantService.isSupported(wallet.network)) {
      navigation.goBack();
    }
  }, [aiAssistantService, navigation, wallet.account, wallet.network]);

  if (!wallet.account || !aiAssistantService.isSupported(wallet.network)) {
    return <></>;
  }

  return (
    <Conversation
      key={`${wallet.account.id}.${accountIdentity(wallet.account)}.${wallet.network.id}.${wallet.network.chainId}.${wallet.network.rpcUrl}`}
      wallet={wallet}
      navigation={navigation}
      onBack={navigation.goBack}
      onOpenHistory={(): void => navigation.navigate('ChatHistory')}
      onOpenActivity={(): void => navigation.navigate('Main', { screen: 'Activity' })}
      onOpenNft={(collection, item): void => navigation.navigate('NftDetail', { collection, item })}
      onOpenTransaction={(activity): void => navigation.navigate('ActivityDetail', { activity })}
      onOpenToken={(tokenId): void => navigation.navigate('TokenDetails', { tokenId })}
    />
  );
};
