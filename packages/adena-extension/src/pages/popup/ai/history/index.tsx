import type { ChatThread } from '@adena-wallet/ai-sdk';
import { AiActivityOwner } from '@common/ai/ai-activity';
import { aiErrorText } from '@common/ai/ai-error-text';
import { groupThreadsByDay } from '@common/ai/group-threads';
import { AiAccount } from '@common/provider/ai/ai-context';
import { AiAccountRoute } from '@components/pages/ai/ai-account-route';
import { AiActivityList } from '@components/pages/ai/ai-activity-list';
import { AiIconButton, AiLayout, AiPageHeader } from '@components/pages/ai/ai-layout';
import { AiLoginGate } from '@components/pages/ai/ai-login-gate';
import { AiNotice } from '@components/pages/ai/ai-notice';
import { AiRow } from '@components/pages/ai/ai-row';
import { AiRunLimits } from '@components/pages/ai/ai-run-limits';
import { useAi } from '@hooks/ai/use-ai';
import { useAiActivities } from '@hooks/ai/use-ai-activities';
import useAppNavigate from '@hooks/use-app-navigate';
import useLink from '@hooks/use-link';
import { useNetwork } from '@hooks/use-network';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { RoutePath } from '@types';
import React, { ReactElement, useMemo, useState } from 'react';
import { generatePath, useNavigate } from 'react-router';
import styled from 'styled-components';

const PAGE_SIZE = 20;

export const AiHistory = (): ReactElement => (
  <AiAccountRoute>{account => <AiHistoryView account={account} />}</AiAccountRoute>
);

const AiHistoryView = ({ account }: { account: AiAccount }): ReactElement => {
  const { key, identity, ai, session } = account;
  const { currentNetwork } = useNetwork();
  const { login } = useAi();
  const { navigate } = useAppNavigate();
  const navigatePath = useNavigate();
  const queryClient = useQueryClient();
  const { openScannerLink } = useLink();
  const [tab, setTab] = useState<'chats' | 'activity'>('chats');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const threads = useInfiniteQuery({
    queryKey: ['ai', key, 'threads'],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      ai.threads.list(identity, { limit: PAGE_SIZE, offset: pageParam }, signal),
    getNextPageParam: (lastPage, _pages, offset) =>
      lastPage.length === PAGE_SIZE ? offset + PAGE_SIZE : null,
    enabled: login === 'ready',
    staleTime: 0,
    retry: false,
  });
  const limits = useQuery({
    queryKey: ['ai', key, 'limits'],
    queryFn: ({ signal }) => ai.getRunLimits(identity, signal),
    enabled: login === 'ready',
    staleTime: 0,
    retry: false,
  });

  const groups = useMemo(() => {
    // Offsets move when a chat is added, so a page can repeat a thread.
    const unique = new Map((threads.data?.pages.flat() ?? []).map(thread => [thread.id, thread]));
    return groupThreadsByDay([...unique.values()], Date.now());
  }, [threads.data]);

  const openChat = (threadId?: string): void => {
    if (!threadId) session.startNew();
    navigatePath(generatePath(RoutePath.AiChat, { threadId }));
  };

  const onDelete = async ({ id }: ChatThread): Promise<void> => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await ai.threads.delete(identity, id);
      session.remove(id);
      setConfirming(null);
      await queryClient.invalidateQueries({ queryKey: ['ai', key] });
    }
    catch (error) {
      setDeleteError(aiErrorText(error));
    }
    finally {
      setDeleting(false);
    }
  };

  return (
    <AiLayout
      networkName={currentNetwork.networkName}
      header={(
        <AiPageHeader title='History' onBack={(): void => navigate(RoutePath.Wallet, { replace: true })}>
          <AiIconButton icon='plus' label='New chat' onClick={(): void => openChat()} />
        </AiPageHeader>
      )}
      footer={(
        <FullHistoryButton type='button' onClick={(): void => navigate(RoutePath.History)}>
          Open full history in Wallet
        </FullHistoryButton>
      )}
    >
      <Tabs role='tablist'>
        {(['chats', 'activity'] as const).map(name => (
          <Tab key={name} type='button' role='tab' aria-selected={tab === name} onClick={(): void => setTab(name)}>
            {name === 'chats' ? 'Chats' : 'Activity'}
          </Tab>
        ))}
      </Tabs>
      {tab === 'activity' && (
        <ActivityTab
          owner={identity}
          onOpenScanner={(txhash): void => openScannerLink('/transactions/details', { txhash })}
        />
      )}
      {tab === 'chats' && (
        <AiLoginGate>
          {limits.data && <AiRunLimits limits={limits.data} />}
          {threads.error && (
            <AiNotice
              tone='error'
              text={aiErrorText(threads.error)}
              action={{
                text: 'Try again',
                onClick: (): void => {
                  threads.refetch().catch(console.warn);
                },
              }}
            />
          )}
          {deleteError && <AiNotice tone='error' text={deleteError} />}
          {threads.isPending && <Hint role='status'>Loading chats...</Hint>}
          {threads.data && groups.length === 0 && <Hint>No chats yet.</Hint>}
          {groups.map(group => (
            <Group key={group.title}>
              <GroupTitle>{group.title}</GroupTitle>
              {group.threads.map(thread => (
                <ThreadRow key={thread.id}>
                  {confirming === thread.id
                    ? (
                        <Confirm>
                          <span>Delete this chat?</span>
                          <button type='button' disabled={deleting} onClick={(): void => setConfirming(null)}>
                            Cancel
                          </button>
                          <button
                            type='button'
                            className='danger'
                            disabled={deleting}
                            onClick={(): void => {
                              onDelete(thread).catch(console.warn);
                            }}
                          >
                            Delete
                          </button>
                        </Confirm>
                      )
                    : (
                        <>
                          <AiRow
                            icon='chat'
                            title={thread.title || 'Untitled chat'}
                            description={thread.isRunning ? 'Answering...' : undefined}
                            onClick={(): void => openChat(thread.id)}
                          />
                          <AiIconButton
                            icon='trash'
                            label='Delete chat'
                            onClick={(): void => setConfirming(thread.id)}
                          />
                        </>
                      )}
                </ThreadRow>
              ))}
            </Group>
          ))}
          {threads.hasNextPage && (
            <MoreButton
              type='button'
              disabled={threads.isFetchingNextPage}
              onClick={(): void => {
                threads.fetchNextPage().catch(console.warn);
              }}
            >
              {threads.isFetchingNextPage ? 'Loading...' : 'Show more'}
            </MoreButton>
          )}
        </AiLoginGate>
      )}
    </AiLayout>
  );
};

// Kept on this device, so it needs no sign-in.
const ActivityTab = ({
  owner,
  onOpenScanner,
}: {
  owner: AiActivityOwner;
  onOpenScanner: (hash: string) => void;
}): ReactElement | null => {
  const activities = useAiActivities(owner);
  if (!activities) return null;
  if (activities.length === 0) return <Hint>No activity on this device yet.</Hint>;
  return <AiActivityList activities={activities} onOpenScanner={onOpenScanner} />;
};

const Tabs = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 16px;
`;

const Tab = styled.button`
  ${fonts.body2Bold};
  padding: 4px 0;
  border-bottom: 2px solid transparent;
  color: ${getTheme('neutral', '_3')};

  &[aria-selected='true'] {
    border-color: ${getTheme('primary', '_4')};
    color: ${getTheme('neutral', '_1')};
  }
`;

const Hint = styled.p`
  ${fonts.body3Reg};
  padding: 16px 0;
  text-align: center;
  color: ${getTheme('neutral', '_3')};
`;

const Group = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 8px;
  margin-top: 14px;
`;

const GroupTitle = styled.h2`
  ${fonts.captionReg};
  text-transform: uppercase;
  color: ${getTheme('neutral', '_3')};
`;

const ThreadRow = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 4px;
`;

const Confirm = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  ${fonts.body3Bold};
  flex: 1;
  gap: 12px;
  height: 48px;
  padding: 0 12px;
  border-radius: 12px;
  background-color: ${getTheme('neutral', '_9')};

  span {
    flex: 1;
  }

  .danger {
    color: ${getTheme('red', '_4')};
  }

  button:disabled {
    opacity: 0.4;
  }
`;

const FullHistoryButton = styled.button`
  ${fonts.body2Bold};
  width: 100%;
  height: 40px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 12px;

  &:hover {
    background-color: ${getTheme('neutral', '_7')};
  }
`;

const MoreButton = styled(FullHistoryButton)`
  margin-top: 14px;
  border: none;
`;
