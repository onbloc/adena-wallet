import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo } from 'react';

import { ChatHistoryPage } from '../../../components/pages';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { formatDateTime } from '../../../presenters/activity.presenter';
import { useAiHistoryList } from '../../../queries/ai-history.queries';

export const ChatHistoryScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'ChatHistory'>): ReactElement => {
  const query = useAiHistoryList(useWalletSnapshot());
  const conversations = useMemo(() => query.data?.pages.flatMap(page => page.conversations.map(item => ({
    id: item.id,
    startedAt: item.startedAt,
    title: item.title,
    subtitle: item.failed
      ? `${formatDateTime(item.startedAt) ?? '-'} · Couldn’t load preview. Open to try again`
      : `${formatDateTime(item.startedAt) ?? '-'} · ${item.turnCount} ${item.turnCount === 1 ? 'question' : 'questions'}`,
  }))) ?? [], [query.data]);

  return (
    <ChatHistoryPage
      conversations={conversations}
      onOpen={(conversationId, startedAt): void => navigation.navigate('ChatHistoryDetail', { conversationId, startedAt })}
      available={query.isEnabled}
      loading={query.isLoading}
      failed={query.isLoadingError}
      onRetry={(): void => { void query.refetch(); }}
      moreLabel={query.isFetchNextPageError ? 'Try again' : 'Load more'}
      loadingMore={query.isFetchingNextPage}
      onLoadMore={query.hasNextPage ? (): void => { void query.fetchNextPage(); } : undefined}
      onBack={navigation.goBack}
    />
  );
};
