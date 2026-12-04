import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { AiSettingsSheetProps } from '../../../components/molecules';
import { Chat } from '../../../components/pages/chat';
import { ChatAssetOwner, ChatDraftView, ChatMessageView, ChatSetup, ChatSwapView } from '../../../components/view-models';
import { AI_CONFIG } from '../../../config/ai';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { Activity, ActivityType } from '../../../domain/activity';
import { AiConfig, AiDraft, AiDraftOutcome, AiLocalModel, AiSwapRequest } from '../../../domain/ai';
import { NftCollection, NftItem } from '../../../domain/nft';
import { Token } from '../../../domain/token';
import { useAiDraftReview } from '../../../hooks/use-ai-draft-review';
import { ChatBalanceSet, useChatBalances } from '../../../hooks/use-chat-balances';
import { ChatNftSet, useChatNfts } from '../../../hooks/use-chat-nfts';
import { useChatSwapQuotes } from '../../../hooks/use-chat-swap-quotes';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useWalletSnapshot, WalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { groupActivities, toActivityDetail, toActivitySectionViews } from '../../../presenters/activity.presenter';
import { useTokenListQuery, useTokenPricesQuery } from '../../../queries/token.queries';
import { PriceService } from '../../../services/price.service';
import { useToastStore } from '../../../stores/toast.store';
import { formatTokenAmount } from '../../../utils/amount';
import { explorerName } from '../../../utils/explorer';
import { createId } from '../../../utils/id';

const INITIAL_CONFIG: AiConfig = { provider: 'openai', model: AI_CONFIG.defaultModel, hasApiKey: false, models: [] };
const INITIAL_LOCAL: AiSettingsSheetProps['local'] = { state: 'idle' };

const draftView = (draft: AiDraft): ChatDraftView => {
  if (draft.kind === 'realm-call') {
    return {
      id: draft.id,
      title: `Call ${draft.func}`,
      rows: [
        { label: 'From', value: draft.account.name },
        { label: 'Realm', value: draft.pkgPath, multiline: true },
        ...draft.args.map(arg => ({ label: arg.name, value: arg.value, multiline: true })),
        { label: 'Network', value: draft.network.networkName },
      ],
      state: 'pending',
    };
  }

  if (draft.kind === 'approval') {
    return {
      id: draft.id,
      title: `Approve ${formatTokenAmount(draft.amount, draft.token.decimals)} ${draft.token.symbol}`,
      symbol: draft.token.symbol,
      tokenLocalIcon: draft.token.localIcon,
      tokenImageUrl: draft.token.imageUrl,
      rows: [
        { label: 'From', value: draft.account.name },
        { label: 'Spender', value: draft.spenderAddress, multiline: true },
        ...(draft.spenderName ? [{ label: 'Name', value: draft.spenderName }] : []),
        { label: 'Network', value: draft.network.networkName },
      ],
      state: 'pending',
    };
  }

  return {
    id: draft.id,
    title: `Send ${formatTokenAmount(draft.amount, draft.token.decimals)} ${draft.token.symbol}`,
    symbol: draft.token.symbol,
    tokenLocalIcon: draft.token.localIcon,
    tokenImageUrl: draft.token.imageUrl,
    rows: [
      { label: 'From', value: draft.account.name },
      { label: 'To', value: draft.toAddress, multiline: true },
      ...(draft.recipientName ? [{ label: 'Recipient', value: draft.recipientName }] : []),
      { label: 'Network', value: draft.network.networkName },
    ],
    state: 'pending',
  };
};

// 'Swap 1 GNOT → GNS'; the ids and amount prefill the swap screen.
const swapView = ({ from, to, amount, inputTokenId, outputTokenId }: AiSwapRequest): ChatSwapView => ({
  title: `Swap ${amount === undefined ? '' : `${amount} `}${from} → ${to}`,
  inputTokenId,
  outputTokenId,
  amount,
});

const TOOL_LABELS: Readonly<Record<string, string>> = {
  get_balance: 'Balance',
  get_native_balance: 'GNOT balance',
  get_token_balances: 'Token balances',
  get_nfts_balance: 'NFTs',
  list_account_transactions: 'Transactions',
  list_native_transfers: 'GNOT transfers',
  list_token_transfers: 'Token transfers',
  get_token_info: 'Token info',
  get_transaction: 'Transaction',
  get_realm_info: 'Realm info',
  get_realm_source: 'Realm source',
  transfer: 'Transfer',
  approve: 'Approval',
  call_realm: 'Realm call',
};

const toolLabel = (name: string): string => TOOL_LABELS[name] ?? name.replace(/_/g, ' ');

const mergeBalances = (current: ChatBalanceSet | undefined, account: string, assets: ChatBalanceSet['assets']): ChatBalanceSet => {
  if (current?.account !== account) {
    return { account, assets };
  }

  return { account, assets: [...current.assets, ...assets.filter(asset => !current.assets.some(known => known.assetId === asset.assetId))] };
};

const Conversation = ({ wallet, onBack, onOpenActivity, onOpenNft, onOpenTransaction, onOpenToken, onOpenSwap }: {
  wallet: WalletSnapshot;
  onBack: () => void;
  onOpenActivity: () => void;
  onOpenNft: (collection: NftCollection, item: NftItem) => void;
  onOpenTransaction: (activity: Activity) => void;
  onOpenToken: (tokenId: string) => void;
  onOpenSwap: (swap: ChatSwapView) => void;
}): ReactElement => {
  const { aiAssistantService: assistant, accountService, networkService } = useContainer();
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
  const [draftTokens, setDraftTokens] = useState<Token[]>([]);
  const [nftSets, setNftSets] = useState<Record<string, ChatNftSet>>({});
  const [activitySets, setActivitySets] = useState<Record<string, { address?: string; activities: Activity[] }>>({});
  const [transactionSets, setTransactionSets] = useState<Record<string, Activity>>({});
  const [balanceSets, setBalanceSets] = useState<Record<string, ChatBalanceSet>>({});
  const scope = { networkId: network.id, accountId: account?.id ?? '' };
  const isCurrentScope = (): boolean => {
    const selectedAccount = accountService.getCurrentAccount();
    const selectedNetwork = networkService.getCurrentNetwork();

    return mountedRef.current && selectedAccount?.id === account?.id && selectedAccount?.publicKey === account?.publicKey
      && selectedNetwork.id === network.id && selectedNetwork.chainId === network.chainId
      && selectedNetwork.rpcUrl === network.rpcUrl && assistant.isSupported(selectedNetwork);
  };

  const settled = useCallback((id: string, outcome: AiDraftOutcome, message?: string): void => {
    const draft = draftsRef.current.get(id);

    draftsRef.current.delete(id);

    if (draft) {
      assistant.recordDraftOutcome({ networkId: draft.network.id, accountId: draft.account.id }, draft, outcome);
    }

    setMessages(current => current.map(item => ({
      ...item,
      drafts: item.drafts?.map(view => view.id === id ? { ...view, state: outcome, message } : view),
    })));
  }, [assistant]);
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

    void Promise.all([refreshConfig(), assistant.getTurns(scope)])
      .then(async ([next, turns]) => {
        if (!isCurrentScope()) {
          return;
        }

        setMessages(turns.flatMap((turn, index) => [
          { id: `saved-${index}-user`, role: 'user' as const, text: turn.prompt },
          { id: `saved-${index}-assistant`, role: 'assistant' as const, text: turn.answer },
        ]));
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

    activeRef.current = controller;
    setSending(true);
    setInput('');
    setMessages(current => [...current, { id: `${id}-user`, role: 'user', text: prompt }, { id, role: 'assistant', text: '', streaming: true }]);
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
            break;
          case 'tool': update(message => ({
            ...message,
            tools: [...(message.tools ?? []).filter(tool => tool.id !== event.id), { id: event.id, label: toolLabel(event.name), status: event.status }],
          }));
            break;
          case 'draft':
            draftsRef.current.set(event.draft.id, event.draft);
            draftMetaRef.current.set(event.draft.id, event.draft);
            turnDraftsRef.current.add(event.draft.id);

            if (event.draft.kind === 'transfer') {
              const { token } = event.draft;

              setDraftTokens(current => current.some(item => item.id === token.id) ? current : [...current, token]);
            }

            update(message => ({ ...message, drafts: [...(message.drafts ?? []), draftView(event.draft)] }));
            break;
          case 'nfts':
            setNftSets(current => ({ ...current, [id]: { address: event.address, items: event.items } }));
            break;
          case 'activities':
            setActivitySets(current => ({ ...current, [id]: { address: event.address, activities: event.activities } }));
            break;
          case 'transaction':
            setTransactionSets(current => ({ ...current, [id]: event.activity }));
            break;
          case 'swap':
            update(message => ({ ...message, swap: swapView(event.request) }));
            break;
          case 'balances':
            // Several lookups of one account in a reply (native coin, tokens) share one card.
            setBalanceSets(current => ({ ...current, [id]: mergeBalances(current[id], event.account, event.assets) }));
            break;
          case 'error':
            update(message => ({ ...message, error: event.message }));
            break;
          case 'done':
            update(message => ({ ...message, warnings: event.warnings, streaming: false }));
            break;
        }
      }
    }
    catch (error) {
      update(message => ({ ...message, error: toErrorMessage(error) }));
    }
    finally {
      if (activeRef.current === controller) {
        activeRef.current = undefined;

        if (isCurrentScope()) {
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

  const nfts = useChatNfts(network, wallet.address, nftSets);
  const balances = useChatBalances(account, network, wallet.address, balanceSets);
  const swapQuotes = useChatSwapQuotes(network, messages);
  const prices = useTokenPricesQuery(network, draftTokens);
  const tokens = useTokenListQuery(account, network).data;
  const viewMessages = useMemo(() => messages.map((message) => {
    // The wallet's account name for its own address, the address alone otherwise.
    const ownerOf = (address: string): ChatAssetOwner => ({ address, name: address.toLowerCase() === wallet.address.toLowerCase() ? account?.name : undefined });
    const nftViews = nfts.views[message.id];
    const nftSet = nftSets[message.id];
    const balanceViews = balances.views[message.id];
    const activitySet = activitySets[message.id];
    const transactionActivity = transactionSets[message.id];

    const swapQuote = message.swap && swapQuotes[message.id];

    if (!message.drafts && !nftViews && !balanceViews && !activitySet && !transactionActivity && !swapQuote) {
      return message;
    }

    return {
      ...message,
      drafts: message.drafts?.map((view) => {
        const draft = draftMetaRef.current.get(view.id);

        return draft?.kind === 'transfer' ? { ...view, fiatLabel: PriceService.fiatLabel(draft.amount, draft.token, prices.data) } : view;
      }),
      nfts: nftViews?.cards,
      nftsMore: nftViews?.more,
      nftsOwner: nftSet && ownerOf(nftSet.address),
      assets: balanceViews?.items,
      assetsOpenable: balanceViews?.openable,
      assetsOwner: balanceViews?.owner,
      swap: message.swap && { ...message.swap, quote: swapQuote || undefined },
      activities: activitySet && toActivitySectionViews(groupActivities(activitySet.activities, tokens ?? [])),
      transaction: transactionActivity && {
        ...toActivityDetail(transactionActivity, tokens ?? [], network),
        // A transfer says what it was; a call does not say which function it called, so it carries no title.
        title: transactionActivity.type === ActivityType.TRANSFER ? transactionActivity.title : undefined,
      },
      activitiesOwner: activitySet?.address ? ownerOf(activitySet.address) : undefined,
    };
  }), [messages, prices.data, nfts.views, nftSets, balances.views, activitySets, transactionSets, tokens, network, swapQuotes, account?.name, wallet.address]);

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
      onOpenActivity={onOpenActivity}
      onOpenNft={(key): void => {
        const target = nfts.resolve(key);

        if (target) {
          onOpenNft(target.collection, target.item);
        }
      }}
      onOpenTransaction={(hash): void => {
        const activity = Object.values(activitySets).flatMap(set => set.activities).find(item => item.hash === hash);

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
        const tokenId = balances.tokenIdOf(key);

        if (tokenId) {
          onOpenToken(tokenId);
        }
      }}
      review={transferReview.review}
      onNewChat={(): void => {
        stop();
        assistant.reset(scope);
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
      onOpenActivity={(): void => navigation.navigate('Main', { screen: 'Activity' })}
      onOpenNft={(collection, item): void => navigation.navigate('NftDetail', { collection, item })}
      onOpenTransaction={(activity): void => navigation.navigate('ActivityDetail', { activity })}
      onOpenToken={(tokenId): void => navigation.navigate('TokenDetails', { tokenId })}
      onOpenSwap={({ inputTokenId, outputTokenId, amount }): void => navigation.navigate('Swap', { inputTokenId, outputTokenId, amount })}
    />
  );
};
