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
import { AiDraft, AiDraftOutcome } from '../../../domain/ai';
import { AiHistoryTurn } from '../../../domain/ai-history';
import { NftCollection, NftItem } from '../../../domain/nft';
import { Token } from '../../../domain/token';
import { useAiDraftReview } from '../../../hooks/use-ai-draft-review';
import { ChatBalanceSet } from '../../../hooks/use-chat-balances';
import { useChatCards } from '../../../hooks/use-chat-cards';
import { ChatNftSet } from '../../../hooks/use-chat-nfts';
import { useChatSessionReview } from '../../../hooks/use-chat-session-review';
import { useChatSwaps } from '../../../hooks/use-chat-swaps';
import { useChatUsage } from '../../../hooks/use-chat-usage';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useWalletSnapshot, WalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { chatSwapView, draftView, toolLabel } from '../../../presenters/chat.presenter';
import { useTokenPricesQuery } from '../../../queries/token.queries';
import { PriceService } from '../../../services/price.service';
import { useToastStore } from '../../../stores/toast.store';
import { explorerName } from '../../../utils/explorer';
import { createId } from '../../../utils/id';

const mergeBalances = (current: ChatBalanceSet | undefined, account: string, assets: ChatBalanceSet['assets']): ChatBalanceSet => {
  if (current?.account !== account) {
    return { account, assets };
  }

  return { account, assets: [...current.assets, ...assets.filter(asset => !current.assets.some(known => known.assetId === asset.assetId))] };
};

type ActivitySet = { address?: string; activities: Activity[] };

// Several lookups of one account in a reply (coin and token transfers) share one list, newest first.
const mergeActivities = (current: ActivitySet | undefined, address: string | undefined, activities: Activity[]): ActivitySet => {
  if (!current || current.address !== address) {
    return { address, activities };
  }

  const added = activities.filter(activity => !current.activities.some(known => known.hash === activity.hash));

  return { address, activities: [...current.activities, ...added].sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? '')) };
};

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
  const { aiAssistantService: assistant, aiHistoryService: history, aiSwapService, accountService, networkService } = useContainer();
  const toast = useToastStore(state => state.show);
  const copy = useCopyToClipboard();
  const { account, network } = wallet;
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [rateLimit, setRateLimit] = useState<{ retryAt?: number }>();
  const openingSwapRef = useRef(false);
  const activeRef = useRef<AbortController | undefined>(undefined);
  const mountedRef = useRef(true);
  // Each time the chat opens it starts empty, as a new conversation; the earlier ones are in the history. The server
  // conversation is started with its first question, so a chat that is only opened leaves nothing behind.
  const conversationRef = useRef<string>(undefined);
  // The reply that is running, kept as it will be saved to the history.
  const recordRef = useRef<AiHistoryTurn | undefined>(undefined);
  // History and pricing still need the original draft after it stops being actionable.
  const draftsRef = useRef(new Map<string, AiDraft>());
  const draftMetaRef = useRef(new Map<string, { draft: AiDraft; conversationId: string }>());
  // Drafts prepared by the reply that is running.
  const turnDraftsRef = useRef(new Set<string>());
  const [draftTokens, setDraftTokens] = useState<Token[]>([]);
  const [nftSets, setNftSets] = useState<Record<string, ChatNftSet>>({});
  const [activitySets, setActivitySets] = useState<Record<string, ActivitySet>>({});
  const [transactionSets, setTransactionSets] = useState<Record<string, Activity>>({});
  const [balanceSets, setBalanceSets] = useState<Record<string, ChatBalanceSet>>({});
  const scope = { networkId: network.id, accountId: account?.id ?? '' };
  const isCurrentScope = useCallback((): boolean => {
    const selectedAccount = accountService.getCurrentAccount();
    const selectedNetwork = networkService.getCurrentNetwork();

    return mountedRef.current && selectedAccount?.id === account?.id && (selectedAccount && account ? accountIdentity(selectedAccount) === accountIdentity(account) : selectedAccount === account)
      && selectedNetwork.id === network.id && selectedNetwork.chainId === network.chainId
      && selectedNetwork.rpcUrl === network.rpcUrl && assistant.isSupported(selectedNetwork);
  }, [account, accountService, assistant, network, networkService]);

  const approveChatSignIn = useCallback((signal: AbortSignal): Promise<boolean> => new Promise((resolve) => {
    if (signal.aborted || !isCurrentScope()) {
      resolve(false);
      return;
    }

    const finish = (approved: boolean): void => {
      signal.removeEventListener('abort', cancel);
      resolve(approved && !signal.aborted && isCurrentScope());
    };
    const cancel = (): void => finish(false);

    signal.addEventListener('abort', cancel, { once: true });
    Alert.alert('Sign in to Chat', 'Prove you own this wallet to use Chat. This only signs a login message and does not submit a transaction.', [
      { text: 'Cancel', style: 'cancel', onPress: cancel },
      { text: 'Sign in', onPress: (): void => finish(true) },
    ], { cancelable: true, onDismiss: cancel });
  }), [isCurrentScope]);
  const { usage, signingIn: usageSigningIn, refresh: refreshUsage } = useChatUsage(wallet, isCurrentScope, approveChatSignIn);
  const { mode: realmCallExecution, add: addSessionProposal, cancel: cancelSessionReview, refresh: refreshSession, props: sessionProps } = useChatSessionReview(wallet, isCurrentScope, approveChatSignIn);

  // What became of a draft: shown on its card and kept in the history, in the reply still running or already saved.
  const settled = useCallback((id: string, outcome: AiDraftOutcome, message?: string): void => {
    const meta = draftMetaRef.current.get(id);

    draftsRef.current.delete(id);

    if (meta) {
      const { draft, conversationId } = meta;
      const owner = { networkId: draft.network.id, accountId: draft.account.id };

      if (recordRef.current?.drafts?.some(item => item.id === id)) {
        recordRef.current = { ...recordRef.current, drafts: recordRef.current.drafts.map(item => item.id === id ? { ...item, state: outcome, message } : item) };
      }

      history.settleDraft(owner, conversationId, id, outcome, message);
    }

    if (mountedRef.current) {
      setMessages(current => current.map(item => item.drafts?.some(view => view.id === id)
        ? { ...item, drafts: item.drafts.map(view => view.id === id ? { ...view, state: outcome, message } : view) }
        : item));
    }
  }, [history]);
  const { review, open: openReview, invalidate: invalidateReview } = useAiDraftReview(account, network, settled);

  const dismissDraft = useCallback((id: string): void => {
    if (draftsRef.current.has(id) && invalidateReview(id)) {
      settled(id, 'dismissed');
    }
  }, [invalidateReview, settled]);

  const stop = useCallback((turnOnly = false, discard = false): void => {
    activeRef.current?.abort();
    cancelSessionReview(turnOnly ? recordRef.current?.id : undefined, discard);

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
    void refreshUsage();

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

  const send = async (): Promise<void> => {
    const prompt = input.trim();

    if (activeRef.current || usageSigningIn || !account || !prompt || !isCurrentScope() || (retryAt !== undefined && Date.now() < retryAt)) {
      return;
    }

    if (isWatchAccount(account)) {
      toast(VIEW_ONLY_ACCOUNT_MESSAGE, 'error');
      return;
    }

    const controller = new AbortController();
    const id = createId();

    turnDraftsRef.current = new Set();
    recordRef.current = { id, at: new Date().toISOString(), prompt, text: '' };
    activeRef.current = controller;
    setSending(true);
    setRateLimit(undefined);
    setInput('');
    setMessages(current => [...current, { id: `${id}-user`, role: 'user', text: prompt }, { id, role: 'assistant', text: '', streaming: true }]);
    const remember = (change: (turn: AiHistoryTurn) => AiHistoryTurn): void => {
      if (recordRef.current?.id === id) {
        recordRef.current = change(recordRef.current);
      }
    };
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

      for await (const event of assistant.run({ ...signInScope, conversationId, prompt, signal: controller.signal, onAccepted, ...(realmCallExecution && { realmCallExecution }) })) {
        if (controller.signal.aborted || !isCurrentScope()) {
          break;
        }

        switch (event.type) {
          case 'text':
            update(message => ({ ...message, text: message.text + event.delta }));
            remember(turn => ({ ...turn, text: turn.text + event.delta }));
            break;
          case 'tool': {
            const tool = { id: event.id, label: toolLabel(event.name), status: event.status };

            update(message => ({ ...message, tools: [...(message.tools ?? []).filter(item => item.id !== event.id), tool] }));
            remember(turn => ({ ...turn, tools: [...(turn.tools ?? []).filter(item => item.id !== event.id), tool] }));
            break;
          }

          case 'draft': {
            const { draft } = event;

            if (draftMetaRef.current.has(draft.id)) {
              break;
            }

            const view = draftView(draft);

            draftsRef.current.set(draft.id, draft);
            draftMetaRef.current.set(draft.id, { draft, conversationId });
            turnDraftsRef.current.add(draft.id);
            setDraftTokens(current => current.some(item => item.id === draft.token.id) ? current : [...current, draft.token]);
            update(message => ({ ...message, drafts: [...(message.drafts ?? []), view] }));
            remember(turn => ({ ...turn, drafts: [...(turn.drafts ?? []), view] }));
            break;
          }

          case 'session-proposal':
            addSessionProposal(event.proposal, conversationId, id, realmCallExecution);
            break;
          case 'swap-proposal':
            update(message => message.swap ? message : { ...message, swap: chatSwapView(event.proposal) });
            remember(turn => turn.swap ? turn : { ...turn, swap: event.proposal });
            break;
          case 'rate-limited':
            void refreshUsage();
            setRateLimit({ retryAt: event.retryAt });
            setInput(current => current || prompt);
            setMessages(current => current.filter(message => message.id !== id && message.id !== `${id}-user`));
            recordRef.current = undefined;
            break;
          case 'nfts':
            setNftSets(current => ({ ...current, [id]: { address: event.address, items: event.items } }));
            remember(turn => ({ ...turn, nfts: { address: event.address, items: event.items } }));
            break;
          case 'activities':
            setActivitySets(current => ({ ...current, [id]: mergeActivities(current[id], event.address, event.activities) }));
            remember(turn => ({ ...turn, activities: mergeActivities(turn.activities, event.address, event.activities) }));
            break;
          case 'transaction':
            setTransactionSets(current => ({ ...current, [id]: event.activity }));
            remember(turn => ({ ...turn, transaction: event.activity }));
            break;
          case 'balances':
            // Several lookups of one account in a reply (native coin, tokens) share one card.
            setBalanceSets(current => ({ ...current, [id]: mergeBalances(current[id], event.account, event.assets) }));
            remember(turn => ({ ...turn, balances: mergeBalances(turn.balances, event.account, event.assets) }));
            break;
          case 'error':
            update(message => ({ ...message, error: event.message }));
            remember(turn => ({ ...turn, error: event.message }));
            break;
          case 'done':
            update(message => ({ ...message, streaming: false }));
            break;
        }
      }
    }
    catch (error) {
      update(message => ({ ...message, error: toErrorMessage(error) }));
      remember(turn => ({ ...turn, error: toErrorMessage(error) }));
    }
    finally {
      if (activeRef.current === controller) {
        activeRef.current = undefined;

        if (isCurrentScope()) {
          const stopped = !recordRef.current?.text && controller.signal.aborted;

          if (stopped) {
            remember(turn => ({ ...turn, text: 'Response stopped.' }));
          }

          // A question that never reached the server leaves no conversation behind.
          if (recordRef.current?.id === id && conversationRef.current) {
            history.saveTurn(scope, conversationRef.current, recordRef.current);
          }

          setSending(false);
          setMessages(current => current.map(message => message.id === id
            ? { ...message, streaming: false, text: stopped ? 'Response stopped.' : message.text }
            : message));
        }
      }
    }
  };

  const sets = useMemo(() => ({ nfts: nftSets, balances: balanceSets, activities: activitySets, transactions: transactionSets }), [nftSets, balanceSets, activitySets, transactionSets]);
  const { cards, resolveNft, tokenIdOf, findActivity } = useChatCards(wallet, sets);
  const prices = useTokenPricesQuery(network, draftTokens);
  const viewMessages = useMemo(() => messages.map((message) => {
    if (!message.drafts && !cards[message.id]) {
      return message;
    }

    return {
      ...message,
      ...cards[message.id],
      drafts: message.drafts?.map((view) => {
        const draft = draftMetaRef.current.get(view.id)?.draft;

        return draft?.kind === 'transfer' ? { ...view, fiatLabel: PriceService.fiatLabel(draft.amount, draft.token, prices.data) } : view;
      }),
    };
  }), [messages, cards, prices.data]);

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

  const handleNewChat = (): void => {
    stop(false, true);
    conversationRef.current = undefined;
    recordRef.current = undefined;
    setDraftTokens([]);
    setNftSets({});
    setActivitySets({});
    setTransactionSets({});
    setBalanceSets({});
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
      onOpenTransaction={(hash): void => {
        const activity = findActivity(hash);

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
      suggestions={['What is my GNOT balance?', 'Show my recent transactions']}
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
