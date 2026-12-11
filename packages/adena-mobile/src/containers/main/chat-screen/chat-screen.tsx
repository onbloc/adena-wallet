import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { Chat } from '../../../components/pages/chat';
import { ChatMessageView } from '../../../components/view-models';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { accountIdentity } from '../../../domain/account';
import { Activity } from '../../../domain/activity';
import { AiHistoryTurn } from '../../../domain/ai-history';
import { NftCollection, NftItem } from '../../../domain/nft';
import { ChatBalanceSet } from '../../../hooks/use-chat-balances';
import { useChatCards } from '../../../hooks/use-chat-cards';
import { ChatNftSet } from '../../../hooks/use-chat-nfts';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useWalletSnapshot, WalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { toolLabel } from '../../../presenters/chat.presenter';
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

const Conversation = ({ wallet, onBack, onOpenHistory, onOpenActivity, onOpenNft, onOpenTransaction, onOpenToken }: {
  wallet: WalletSnapshot;
  onBack: () => void;
  onOpenHistory: () => void;
  onOpenActivity: () => void;
  onOpenNft: (collection: NftCollection, item: NftItem) => void;
  onOpenTransaction: (activity: Activity) => void;
  onOpenToken: (tokenId: string) => void;
}): ReactElement => {
  const { aiAssistantService: assistant, aiHistoryService: history, accountService, networkService } = useContainer();
  const toast = useToastStore(state => state.show);
  const copy = useCopyToClipboard();
  const { account, network } = wallet;
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const activeRef = useRef<AbortController | undefined>(undefined);
  const mountedRef = useRef(true);
  // Each time the chat opens it starts empty, as a new conversation; the earlier ones are in the history. The server
  // conversation is started with its first question, so a chat that is only opened leaves nothing behind.
  const conversationRef = useRef<string>(undefined);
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

  useEffect(() => {
    mountedRef.current = true;

    // Only a real background stops the reply; `inactive` also covers Face ID prompts, system overlays and focus changes.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        activeRef.current?.abort();
      }
    });

    return (): void => {
      mountedRef.current = false;
      activeRef.current?.abort();
      subscription.remove();
    };
  }, []);

  const send = async (): Promise<void> => {
    const prompt = input.trim();

    if (activeRef.current || !account || !prompt || !isCurrentScope()) {
      return;
    }

    const controller = new AbortController();
    const id = createId();
    // The reply as it will be saved to the history.
    let record: AiHistoryTurn = { id, at: new Date().toISOString(), prompt, text: '' };

    activeRef.current = controller;
    setSending(true);
    setInput('');
    setMessages(current => [...current, { id: `${id}-user`, role: 'user', text: prompt }, { id, role: 'assistant', text: '', streaming: true }]);
    const remember = (change: (turn: AiHistoryTurn) => AiHistoryTurn): void => {
      record = change(record);
    };
    const update = (change: (message: ChatMessageView) => ChatMessageView): void => {
      if (isCurrentScope() && !controller.signal.aborted) {
        setMessages(current => current.map(message => message.id === id ? change(message) : message));
      }
    };

    try {
      conversationRef.current ??= await assistant.startConversation();

      for await (const event of assistant.run({ conversationId: conversationRef.current, prompt, account, network, signal: controller.signal })) {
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
          const stopped = !record.text && controller.signal.aborted;

          if (stopped) {
            remember(turn => ({ ...turn, text: 'Response stopped.' }));
          }

          // A question that never reached the server leaves no conversation behind.
          if (conversationRef.current) {
            history.saveTurn(scope, conversationRef.current, record);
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
  const viewMessages = useMemo(() => messages.map(message => cards[message.id] ? { ...message, ...cards[message.id] } : message), [messages, cards]);

  const handleNewChat = (): void => {
    activeRef.current?.abort();
    conversationRef.current = undefined;
    setNftSets({});
    setActivitySets({});
    setTransactionSets({});
    setBalanceSets({});
    setMessages([]);
  };

  return (
    <Chat
      messages={viewMessages}
      input={input}
      onChangeInput={setInput}
      sending={sending}
      onSend={(): void => { void send(); }}
      onStop={(): void => activeRef.current?.abort()}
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
      key={`${wallet.account?.id}.${wallet.network.id}.${wallet.network.chainId}.${wallet.network.rpcUrl}`}
      wallet={wallet}
      onBack={navigation.goBack}
      onOpenHistory={(): void => navigation.navigate('ChatHistory')}
      onOpenActivity={(): void => navigation.navigate('Main', { screen: 'Activity' })}
      onOpenNft={(collection, item): void => navigation.navigate('NftDetail', { collection, item })}
      onOpenTransaction={(activity): void => navigation.navigate('ActivityDetail', { activity })}
      onOpenToken={(tokenId): void => navigation.navigate('TokenDetails', { tokenId })}
    />
  );
};
