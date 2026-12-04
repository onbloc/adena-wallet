import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { AiSettingsSheetProps } from '../../../components/molecules';
import { Chat } from '../../../components/pages/chat';
import { ChatMessageView, ChatSetup, ChatSwapView } from '../../../components/view-models';
import { AI_CONFIG } from '../../../config/ai';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { accountIdentity } from '../../../domain/account';
import { Activity } from '../../../domain/activity';
import { AiConfig, AiDraft, AiDraftOutcome, AiLocalModel } from '../../../domain/ai';
import { AiHistoryTurn } from '../../../domain/ai-history';
import { NftCollection, NftItem } from '../../../domain/nft';
import { Token } from '../../../domain/token';
import { useAiDraftReview } from '../../../hooks/use-ai-draft-review';
import { ChatBalanceSet } from '../../../hooks/use-chat-balances';
import { useChatCards } from '../../../hooks/use-chat-cards';
import { ChatNftSet } from '../../../hooks/use-chat-nfts';
import { useChatSwapQuotes } from '../../../hooks/use-chat-swap-quotes';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useWalletSnapshot, WalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { draftView, swapView, toolLabel } from '../../../presenters/chat.presenter';
import { useTokenPricesQuery } from '../../../queries/token.queries';
import { PriceService } from '../../../services/price.service';
import { useToastStore } from '../../../stores/toast.store';
import { explorerName } from '../../../utils/explorer';
import { createId } from '../../../utils/id';

const INITIAL_CONFIG: AiConfig = { provider: 'openai', model: AI_CONFIG.defaultModel, hasApiKey: false, models: [] };
const INITIAL_LOCAL: AiSettingsSheetProps['local'] = { state: 'idle' };

const mergeBalances = (current: ChatBalanceSet | undefined, account: string, assets: ChatBalanceSet['assets']): ChatBalanceSet => {
  if (current?.account !== account) {
    return { account, assets };
  }

  return { account, assets: [...current.assets, ...assets.filter(asset => !current.assets.some(known => known.assetId === asset.assetId))] };
};

const Conversation = ({ wallet, onBack, onOpenHistory, onOpenActivity, onOpenNft, onOpenTransaction, onOpenToken, onOpenSwap }: {
  wallet: WalletSnapshot;
  onBack: () => void;
  onOpenHistory: () => void;
  onOpenActivity: () => void;
  onOpenNft: (collection: NftCollection, item: NftItem) => void;
  onOpenTransaction: (activity: Activity) => void;
  onOpenToken: (tokenId: string) => void;
  onOpenSwap: (swap: ChatSwapView) => void;
}): ReactElement => {
  const { aiAssistantService: assistant, aiHistoryService: history, accountService, networkService } = useContainer();
  const toast = useToastStore(state => state.show);
  const copy = useCopyToClipboard();
  const { account, network } = wallet;
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<AiConfig>(INITIAL_CONFIG);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [provider, setProvider] = useState<AiConfig['provider']>('openai');
  const [model, setModel] = useState<string>(AI_CONFIG.defaultModel);
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string>();
  const [local, setLocal] = useState<AiSettingsSheetProps['local']>(INITIAL_LOCAL);
  const localModelRef = useRef<AiLocalModel | undefined>(undefined);
  const localUnsubscribeRef = useRef<(() => void) | undefined>(undefined);
  const activeRef = useRef<AbortController | undefined>(undefined);
  const mountedRef = useRef(true);
  const draftsRef = useRef(new Map<string, AiDraft>());
  // Every draft the chat has seen, kept after settling so its card can still show a fiat estimate.
  const draftMetaRef = useRef(new Map<string, AiDraft>());
  // Drafts prepared by the reply that is running.
  const turnDraftsRef = useRef(new Set<string>());
  // Each time the chat opens it starts empty, as a new conversation; the earlier ones are in the history.
  const conversationRef = useRef<string>(undefined);
  // The reply that is running, kept as it will be saved to the history.
  const recordRef = useRef<AiHistoryTurn | undefined>(undefined);
  const [draftTokens, setDraftTokens] = useState<Token[]>([]);
  const [nftSets, setNftSets] = useState<Record<string, ChatNftSet>>({});
  const [activitySets, setActivitySets] = useState<Record<string, { address?: string; activities: Activity[] }>>({});
  const [transactionSets, setTransactionSets] = useState<Record<string, Activity>>({});
  const [balanceSets, setBalanceSets] = useState<Record<string, ChatBalanceSet>>({});
  const scope = { networkId: network.id, accountId: account?.id ?? '' };
  const isCurrentScope = (): boolean => {
    const selectedAccount = accountService.getCurrentAccount();
    const selectedNetwork = networkService.getCurrentNetwork();

    return mountedRef.current && selectedAccount?.id === account?.id && (selectedAccount && account ? accountIdentity(selectedAccount) === accountIdentity(account) : selectedAccount === account)
      && selectedNetwork.id === network.id && selectedNetwork.chainId === network.chainId
      && selectedNetwork.rpcUrl === network.rpcUrl && assistant.isSupported(selectedNetwork);
  };

  const settled = useCallback((id: string, outcome: AiDraftOutcome, message?: string): void => {
    const draft = draftsRef.current.get(id);

    draftsRef.current.delete(id);

    if (draft) {
      const owner = { networkId: draft.network.id, accountId: draft.account.id };

      assistant.recordDraftOutcome(owner, draft, outcome);

      // The history holds the draft's last state: in the reply still running, or already saved.
      if (recordRef.current?.drafts?.some(item => item.id === id)) {
        recordRef.current = { ...recordRef.current, drafts: recordRef.current.drafts.map(item => item.id === id ? { ...item, state: outcome, message } : item) };
      }

      if (conversationRef.current) {
        history.settleDraft(owner, conversationRef.current, id, outcome, message);
      }
    }

    setMessages(current => current.map(item => ({
      ...item,
      drafts: item.drafts?.map(view => view.id === id ? { ...view, state: outcome, message } : view),
    })));
  }, [assistant, history]);
  const transferReview = useAiDraftReview(account, network, settled);

  // Cancels pending drafts, only the given ones when `ids` is set; an open review of a canceled draft closes with it.
  const dismissDrafts = (ids?: ReadonlySet<string>): void => {
    const matches = (id: string): boolean => !ids || ids.has(id);

    for (const id of [...draftsRef.current.keys()]) {
      if (matches(id)) {
        draftsRef.current.delete(id);
      }
    }

    if (!ids || (transferReview.activeId !== undefined && ids.has(transferReview.activeId))) {
      transferReview.invalidate();
    }

    setMessages(current => current.map(item => ({
      ...item,
      drafts: item.drafts?.map(view => view.state === 'pending' && matches(view.id) ? { ...view, state: 'dismissed' } : view),
    })));
  };

  // `turnOnly` is the Stop button: it ends the running reply and leaves drafts from earlier replies alone.
  const stop = (turnOnly = false): void => {
    activeRef.current?.abort();
    assistant.clearPending(scope);
    dismissDrafts(turnOnly ? turnDraftsRef.current : undefined);
  };

  const refreshConfig = async (): Promise<AiConfig> => {
    const next = await assistant.getConfig();

    if (isCurrentScope()) {
      setConfig(next);
      setProvider(next.provider);
      setModel(next.model);
    }

    return next;
  };

  const observeLocal = async (): Promise<AiLocalModel> => {
    if (!localModelRef.current) {
      const controller = await assistant.getLocalModel();

      if (!isCurrentScope()) {
        return controller;
      }

      localModelRef.current = controller;
      const update = (): void => {
        if (!isCurrentScope()) {
          return;
        }

        const status = controller.getStatus();

        setLocal({ ...status, state: status.state === 'unloading' ? 'loading' : status.state });
      };

      localUnsubscribeRef.current?.();
      localUnsubscribeRef.current = controller.subscribe(update);
      update();
    }

    return localModelRef.current;
  };

  useEffect(() => {
    mountedRef.current = true;
    const draftCache = draftsRef.current;

    // The assistant forgets the last conversation along with the screen; it is kept in the history only.
    assistant.reset(scope);
    conversationRef.current = history.startConversation();

    void refreshConfig()
      .then(async (next) => {
        if (!isCurrentScope()) {
          return;
        }

        setReady(true);

        if (next.provider === 'local') {
          await observeLocal();
        }
      })
      .catch((error) => {
        if (isCurrentScope()) {
          setSettingsError(toErrorMessage(error));
          setSettingsVisible(true);
        }
      });
    // Only a real background clears the chat state; `inactive` also covers Face ID prompts, system overlays and focus changes.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        stop();
        setApiKey('');
        setSettingsVisible(false);
      }
    });

    return (): void => {
      mountedRef.current = false;
      activeRef.current?.abort();
      assistant.clearPending(scope);
      draftCache.clear();
      localUnsubscribeRef.current?.();
      subscription.remove();
    };
    // Conversation is keyed by the account and network; it never changes scope in place.
    // eslint-disable-next-line @eslint-react/exhaustive-deps
  }, []);

  const send = async (): Promise<void> => {
    const prompt = input.trim();

    if (activeRef.current || !ready || !account || !prompt || !isCurrentScope()) {
      return;
    }

    const controller = new AbortController();
    const id = createId();

    turnDraftsRef.current = new Set();
    recordRef.current = { id, at: new Date().toISOString(), prompt, text: '' };

    activeRef.current = controller;
    setSending(true);
    setInput('');
    setMessages(current => [...current, { id: `${id}-user`, role: 'user', text: prompt }, { id, role: 'assistant', text: '', streaming: true }]);
    // Keeps what the chat shows for this reply, to save it once the reply ends.
    const remember = (change: (turn: AiHistoryTurn) => AiHistoryTurn): void => {
      if (recordRef.current?.id === id) {
        recordRef.current = change(recordRef.current);
      }
    };
    const update = (change: (message: ChatMessageView) => ChatMessageView): void => {
      if (isCurrentScope() && !controller.signal.aborted) {
        setMessages(current => isCurrentScope() && !controller.signal.aborted
          ? current.map(message => message.id === id ? change(message) : message)
          : current);
      }
    };

    try {
      for await (const event of assistant.run({ prompt, account, network, signal: controller.signal })) {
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

          case 'draft':
            draftsRef.current.set(event.draft.id, event.draft);
            draftMetaRef.current.set(event.draft.id, event.draft);
            turnDraftsRef.current.add(event.draft.id);

            if (event.draft.kind === 'transfer') {
              const { token } = event.draft;

              setDraftTokens(current => current.some(item => item.id === token.id) ? current : [...current, token]);
            }

            update(message => ({ ...message, drafts: [...(message.drafts ?? []), draftView(event.draft)] }));
            remember(turn => ({ ...turn, drafts: [...(turn.drafts ?? []), draftView(event.draft)] }));
            break;
          case 'nfts':
            setNftSets(current => ({ ...current, [id]: { address: event.address, items: event.items } }));
            remember(turn => ({ ...turn, nfts: { address: event.address, items: event.items } }));
            break;
          case 'activities':
            setActivitySets(current => ({ ...current, [id]: { address: event.address, activities: event.activities } }));
            remember(turn => ({ ...turn, activities: { address: event.address, activities: event.activities } }));
            break;
          case 'transaction':
            setTransactionSets(current => ({ ...current, [id]: event.activity }));
            remember(turn => ({ ...turn, transaction: event.activity }));
            break;
          case 'swap':
            update(message => ({ ...message, swap: swapView(event.request) }));
            remember(turn => ({ ...turn, swap: event.request }));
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
            update(message => ({ ...message, warnings: event.warnings, streaming: false }));
            remember(turn => ({ ...turn, warnings: event.warnings.length > 0 ? event.warnings : undefined }));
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
          if (!recordRef.current?.text && controller.signal.aborted) {
            remember(turn => ({ ...turn, text: 'Response stopped.' }));
          }

          if (recordRef.current?.id === id && conversationRef.current) {
            history.saveTurn(scope, conversationRef.current, recordRef.current);
          }

          setSending(false);
          setMessages(current => current.map(message => message.id === id
            ? {
                ...message,
                streaming: false,
                text: !message.text && controller.signal.aborted ? 'Response stopped.' : message.text,
              }
            : message));
        }
      }
    }
  };

  const save = async (removeKey = false): Promise<void> => {
    if (saving) {
      return;
    }

    stop();
    setSaving(true);
    setSettingsError(undefined);

    try {
      await assistant.saveConfig({ provider, model, apiKey: removeKey ? null : apiKey.trim() || undefined });

      if (!isCurrentScope()) {
        return;
      }

      await refreshConfig();

      if (!isCurrentScope()) {
        return;
      }

      setApiKey('');
      setReady(true);

      if (provider === 'local') {
        await observeLocal();
      }

      setSettingsVisible(false);
    }
    catch (error) {
      if (isCurrentScope()) {
        setSettingsError(toErrorMessage(error));
      }
    }
    finally {
      if (isCurrentScope()) {
        setSaving(false);
      }
    }
  };

  const localAction = async (action: 'load' | 'unload' | 'remove'): Promise<void> => {
    stop();

    try {
      const controller = await observeLocal();

      if (!isCurrentScope()) {
        return;
      }

      await controller[action]();
    }
    catch (error) {
      if (isCurrentScope()) {
        setSettingsError(toErrorMessage(error));
      }
    }
  };

  const openSettings = (): void => {
    setProvider(config.provider);
    setModel(config.model);
    setApiKey('');
    setSettingsVisible(true);
  };
  const settings: AiSettingsSheetProps = {
    visible: settingsVisible,
    provider,
    model,
    apiKey,
    hasApiKey: config.hasApiKey,
    modelOptions: config.models.map(option => ({ value: option.id, label: option.name })),
    onChangeProvider: (value) => {
      setProvider(value);

      if (value === 'local') {
        void observeLocal().catch(error => setSettingsError(toErrorMessage(error)));
      }
    },
    onChangeModel: setModel,
    onChangeApiKey: setApiKey,
    onRemoveApiKey: (): void => { void save(true); },
    local,
    onLoadLocal: (): void => { void localAction('load'); },
    onUnloadLocal: (): void => { void localAction('unload'); },
    onRemoveLocal: (): void => { void localAction('remove'); },
    saving,
    error: settingsError,
    onSave: (): void => { void save(); },
    onClose: (): void => {
      if (!saving) {
        setApiKey('');
        setSettingsVisible(false);
      }
    },
  };
  const setup: ChatSetup = config.provider === 'local'
    ? { kind: 'local-model', ...local }
    : ready && config.hasApiKey ? { kind: 'ready' } : { kind: 'needs-key' };

  const sets = useMemo(() => ({ nfts: nftSets, balances: balanceSets, activities: activitySets, transactions: transactionSets }), [nftSets, balanceSets, activitySets, transactionSets]);
  const { cards, resolveNft, tokenIdOf, findActivity } = useChatCards(wallet, sets);
  const swapQuotes = useChatSwapQuotes(network, messages);
  const prices = useTokenPricesQuery(network, draftTokens);
  const viewMessages = useMemo(() => messages.map((message) => {
    const swapQuote = message.swap && swapQuotes[message.id];

    if (!message.drafts && !cards[message.id] && !swapQuote) {
      return message;
    }

    return {
      ...message,
      ...cards[message.id],
      drafts: message.drafts?.map((view) => {
        const draft = draftMetaRef.current.get(view.id);

        return draft?.kind === 'transfer' ? { ...view, fiatLabel: PriceService.fiatLabel(draft.amount, draft.token, prices.data) } : view;
      }),
      swap: message.swap && { ...message.swap, quote: swapQuote || undefined },
    };
  }), [messages, cards, prices.data, swapQuotes]);

  return (
    <Chat
      messages={viewMessages}
      setup={setup}
      settings={settings}
      input={input}
      onChangeInput={setInput}
      sending={sending}
      onSend={(): void => { void send(); }}
      onStop={(): void => stop(true)}
      onOpenSettings={openSettings}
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
      onOpenSwap={onOpenSwap}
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
      review={transferReview.review}
      onNewChat={(): void => {
        stop();
        assistant.reset(scope);
        conversationRef.current = history.startConversation();
        recordRef.current = undefined;
        draftMetaRef.current.clear();
        setDraftTokens([]);
        setNftSets({});
        setActivitySets({});
        setTransactionSets({});
        setBalanceSets({});
        setMessages([]);
      }}
      onReviewDraft={(id) => {
        const draft = draftsRef.current.get(id);

        if (draft) {
          void transferReview.open(draft).catch(error => toast(toErrorMessage(error), 'error'));
        }
      }}
      onDismissDraft={id => settled(id, 'dismissed')}
      suggestions={['What can you do?', 'What is my GNOT balance?']}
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
      key={`${wallet.account?.id}.${wallet.network.id}.${wallet.network.chainId}.${wallet.network.rpcUrl}`}
      wallet={wallet}
      onBack={navigation.goBack}
      onOpenHistory={(): void => navigation.navigate('ChatHistory')}
      onOpenActivity={(): void => navigation.navigate('Main', { screen: 'Activity' })}
      onOpenNft={(collection, item): void => navigation.navigate('NftDetail', { collection, item })}
      onOpenTransaction={(activity): void => navigation.navigate('ActivityDetail', { activity })}
      onOpenToken={(tokenId): void => navigation.navigate('TokenDetails', { tokenId })}
      onOpenSwap={({ inputTokenId, outputTokenId, amount }): void => navigation.navigate('Swap', { inputTokenId, outputTokenId, amount })}
    />
  );
};
