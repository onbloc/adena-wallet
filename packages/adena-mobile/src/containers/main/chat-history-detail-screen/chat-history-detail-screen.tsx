import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo } from 'react';
import { ActivityIndicator, Linking } from 'react-native';

import { EmptyState } from '../../../components/molecules';
import { ChatHistoryDetailPage } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { useChatCards } from '../../../hooks/use-chat-cards';
import { useChatSwaps } from '../../../hooks/use-chat-swaps';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { formatDateTime } from '../../../presenters/activity.presenter';
import { toChatTranscript } from '../../../presenters/chat.presenter';
import { useAiHistoryDetail } from '../../../queries/ai-history.queries';
import { useToastStore } from '../../../stores/toast.store';
import { explorerName } from '../../../utils/explorer';

export const ChatHistoryDetailScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'ChatHistoryDetail'>): ReactElement => {
  const { conversationId, startedAt } = route.params;
  const { aiSwapService } = useContainer();
  const wallet = useWalletSnapshot();
  const toast = useToastStore(state => state.show);
  const copy = useCopyToClipboard();
  const { account, network } = wallet;
  const query = useAiHistoryDetail(wallet, conversationId);
  const transcript = useMemo(() => query.data && toChatTranscript(query.data), [query.data]);
  const emptySets = useMemo(() => ({ nfts: {}, balances: {}, activities: {}, transactions: {} }), []);
  const { cards, resolveNft, tokenIdOf, findActivity } = useChatCards(wallet, transcript?.sets ?? emptySets);
  const transcriptMessages = useMemo(() => (transcript?.messages ?? []).map(message => cards[message.id] ? { ...message, ...cards[message.id] } : message), [transcript, cards]);
  const messages = useChatSwaps(transcriptMessages, wallet, false);
  let empty: ReactElement;

  if (!query.isEnabled) {
    empty = <EmptyState title='History unavailable' description='Use a signing account on a supported network to view chat history.' />;
  }
  else if (query.isLoading) {
    empty = <ActivityIndicator accessibilityLabel='Loading conversation' />;
  }
  else if (query.isError) {
    empty = <EmptyState title='Couldn’t load conversation' actionLabel='Try again' onAction={(): void => void query.refetch()} />;
  }
  else {
    empty = <EmptyState title='Conversation unavailable' />;
  }

  return (
    <ChatHistoryDetailPage
      title={messages.length ? formatDateTime(startedAt) ?? 'Conversation' : 'Conversation'}
      messages={messages}
      empty={empty}
      onBack={navigation.goBack}
      onOpenActivity={(): void => navigation.navigate('Main', { screen: 'Activity' })}
      onOpenNft={(key): void => {
        const target = resolveNft(key);

        if (target) {
          navigation.navigate('NftDetail', { collection: target.collection, item: target.item });
        }
      }}
      onOpenTransaction={(messageId, hash): void => {
        const activity = findActivity(messageId, hash);

        if (activity) {
          navigation.navigate('ActivityDetail', { activity });
        }
      }}
      onOpenAsset={(key): void => {
        const tokenId = tokenIdOf(key);

        if (tokenId) {
          navigation.navigate('TokenDetails', { tokenId });
        }
      }}
      onOpenSwap={(swap): void => {
        if (account && swap.flow?.action === 'unwrap') {
          try {
            const handoff = aiSwapService.openUnwrap(swap.flow.proposal.id, account, network);

            navigation.navigate('Swap', { chatSwap: handoff });
          }
          catch (error) {
            toast(toErrorMessage(error), 'error');
          }
        }
      }}
      onCopyValue={(value, message): void => copy(value, message)}
      onOpenExplorer={(url): void => {
        Linking.openURL(url).catch(() => toast(`Couldn’t open ${explorerName(network)}`, 'error'));
      }}
    />
  );
};
