import type { ChatThread } from '@adena-wallet/ai-sdk';
import { ActivityResultLine, activityResultLines, latestActivities, threadResultLine } from '@common/ai/activity-result-line';
import { aiErrorText } from '@common/ai/ai-error-text';
import { groupThreadsByDay } from '@common/ai/group-threads';
import { deleteThread } from '@common/ai/thread-results';
import { AiAccount } from '@common/provider/ai/ai-context';
import { AiAccountRoute } from '@components/pages/ai/ai-account-route';
import { AiActivityTab } from '@components/pages/ai/ai-activity-tab';
import { AiIcon } from '@components/pages/ai/ai-icons';
import { AiIconButton, AiLabel, AiLayout, AiPageHeader } from '@components/pages/ai/ai-layout';
import { AiLoginGate } from '@components/pages/ai/ai-login-gate';
import { AiNotice } from '@components/pages/ai/ai-notice';
import { AiRow } from '@components/pages/ai/ai-row';
import { AiRunLimits } from '@components/pages/ai/ai-run-limits';
import { useAi } from '@hooks/ai/use-ai';
import { useAiActivities } from '@hooks/ai/use-ai-activities';
import { useAiRunLimits } from '@hooks/ai/use-ai-run-limits';
import useAppNavigate from '@hooks/use-app-navigate';
import { useNetwork } from '@hooks/use-network';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { RoutePath } from '@types';
import React, { ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { generatePath, useNavigate } from 'react-router';
import styled from 'styled-components';

const PAGE_SIZE = 20;

export const AiHistory = (): ReactElement => (
  <AiAccountRoute>{account => <AiHistoryView account={account} />}</AiAccountRoute>
);

const AiHistoryView = ({ account }: { account: AiAccount }): ReactElement => {
  const { key, identity, ai, session } = account;
  const { currentNetwork } = useNetwork();
  const { login, setMode } = useAi();
  const { navigate } = useAppNavigate();
  const navigatePath = useNavigate();
  const queryClient = useQueryClient();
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
  const limits = useAiRunLimits(account);
  const activities = useAiActivities(identity);
  const results = useMemo(() => activityResultLines(activities ?? []), [activities]);
  const records = useMemo(() => latestActivities(activities ?? []), [activities]);
  // This device's record first. The thread's result waits until the records are read.
  const lineOf = (thread: ChatThread): ActivityResultLine | undefined => {
    const { id, result } = thread;
    const record = records.get(id);
    // What was declined here can have been sent from another device afterwards.
    const sentSince = record?.state === 'rejected' && result && 'proposalId' in result
      && result.at > record.updatedAt;
    return (sentSince ? undefined : results.get(id))
      ?? (activities === undefined ? undefined : threadResultLine(thread));
  };

  const loaded = useMemo(() => threads.data?.pages.flat() ?? [], [threads.data]);
  // Offsets move when a chat does, so a page can repeat a thread.
  const unique = useMemo(() => [...new Map(loaded.map(thread => [thread.id, thread])).values()], [loaded]);
  const groups = useMemo(() => groupThreadsByDay(unique, Date.now()), [unique]);
  const repeated = unique.length < loaded.length;
  const { refetch } = threads;

  // A repeat means a chat moved to the top, past the pages read, so they are read again.
  useEffect(() => {
    if (repeated) refetch().catch(console.warn);
  }, [repeated, loaded, refetch]);

  // Only once this screen is gone: leaving AI mode while it shows leads to the wallet home.
  const openingWalletRef = useRef(false);
  useEffect(() => (): void => {
    if (openingWalletRef.current) setMode(false).catch(console.warn);
  }, [setMode]);
  const openWalletHistory = (): void => {
    openingWalletRef.current = true;
    navigate(RoutePath.History);
  };

  const openChat = (threadId?: string): void => {
    if (!threadId) session.startNew();
    navigatePath(generatePath(RoutePath.AiChat, { threadId }));
  };

  const onDelete = async ({ id }: ChatThread): Promise<void> => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteThread({ ai, identity, key }, id);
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
        <FullHistoryButton type='button' onClick={openWalletHistory}>
          Open full history in Wallet
          <AiIcon name='right' size={14} />
        </FullHistoryButton>
      )}
    >
      <Stack>
        <Tabs role='tablist'>
          {(['chats', 'activity'] as const).map(name => (
            <button key={name} type='button' role='tab' aria-selected={tab === name} onClick={(): void => setTab(name)}>
              {name === 'chats' ? 'Chats' : 'Activity'}
            </button>
          ))}
        </Tabs>
        {limits && <AiRunLimits limits={limits} />}
        {tab === 'activity' && <AiActivityTab owner={identity} />}
        {tab === 'chats' && (
          <AiLoginGate>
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
                <AiLabel as='h2'>{group.title}</AiLabel>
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
                              description={thread.isRunning ? 'Answering...' : lineOf(thread)?.text}
                              success={!thread.isRunning && lineOf(thread)?.executed}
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
      </Stack>
    </AiLayout>
  );
};

const Hint = styled.p`
  ${fonts.body3Reg};
  padding: 16px 0;
  text-align: center;
  color: ${getTheme('neutral', '_3')};
`;

const Tabs = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px;
  padding: 3px;
  border-radius: 13px;
  background-color: ${getTheme('neutral', '_7')};

  button {
    height: 30px;
    border-radius: 10px;
    font-size: 13px;
    font-weight: 600;
    color: ${getTheme('neutral', '_3')};
  }

  [aria-selected='true'] {
    color: ${getTheme('neutral', '_1')};
    background-color: ${getTheme('neutral', 'b')};
  }
`;

const Stack = styled.div`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;
`;

const Group = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;

  h2 {
    margin-top: 6px;
    padding: 0 2px;
  }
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
  height: 46px;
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
  ${mixins.flex({ direction: 'row' })};
  width: 100%;
  height: 40px;
  gap: 6px;
  border: 1px solid ${getTheme('neutral', 'b')};
  border-radius: 14px;
  font-size: 13px;
  font-weight: 600;

  &:hover {
    background-color: ${getTheme('neutral', '_7')};
  }
`;

const MoreButton = styled(FullHistoryButton)`
  border: none;
`;
