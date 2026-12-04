import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo, useState } from 'react';

import { ChatHistoryPage } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { formatDateTime } from '../../../presenters/activity.presenter';

export const ChatHistoryScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'ChatHistory'>): ReactElement => {
  const { aiHistoryService } = useContainer();
  const { account, network } = useWalletSnapshot();
  const scope = useMemo(() => ({ networkId: network.id, accountId: account?.id ?? '' }), [network.id, account?.id]);
  const [revision, setRevision] = useState(0);
  const [confirmingClear, setConfirmingClear] = useState(false);
  // `revision` is what makes the list read again after it was cleared.

  const conversations = useMemo(() => aiHistoryService.list(scope).map(item => ({
    id: item.id,
    title: item.title,
    subtitle: `${formatDateTime(item.startedAt) ?? '-'} · ${item.turnCount} ${item.turnCount === 1 ? 'question' : 'questions'}`,
  })), [aiHistoryService, scope, revision]);

  return (
    <ChatHistoryPage
      conversations={conversations}
      onOpen={(conversationId): void => navigation.navigate('ChatHistoryDetail', { conversationId })}
      confirmingClear={confirmingClear}
      onRequestClear={(): void => setConfirmingClear(true)}
      onConfirmClear={(): void => {
        aiHistoryService.clear(scope);
        setConfirmingClear(false);
        setRevision(current => current + 1);
      }}
      onCancelClear={(): void => setConfirmingClear(false)}
      onBack={navigation.goBack}
    />
  );
};
