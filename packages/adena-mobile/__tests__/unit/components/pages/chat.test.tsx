import { act, fireEvent, screen } from '@testing-library/react-native';
import React from 'react';
import { FlatList } from 'react-native';

import { Chat, ChatProps } from '../../../../src/components/pages';
import { CHAT_MESSAGES, CHAT_REVIEW } from '../../../../src/stories/fixtures';
import { renderPage, wrapPage } from './render-page';

const props = (overrides: Partial<ChatProps> = {}): ChatProps => ({
  messages: CHAT_MESSAGES,
  input: 'hi',
  onChangeInput: jest.fn(),
  sending: false,
  onSend: jest.fn(),
  onStop: jest.fn(),
  onNewChat: jest.fn(),
  onBack: jest.fn(),
  onReviewDraft: jest.fn(),
  onDismissDraft: jest.fn(),
  onOpenActivity: jest.fn(),
  onOpenNft: jest.fn(),
  onOpenTransaction: jest.fn(),
  onOpenAsset: jest.fn(),
  onOpenSwap: jest.fn(),
  onOpenHistory: jest.fn(),
  onCopyValue: jest.fn(),
  onOpenExplorer: jest.fn(),
  ...overrides,
});

describe('Chat', () => {
  it('renders the transcript and routes composer and draft actions', async () => {
    const page = props();

    await renderPage(<Chat {...page} />);
    expect(screen.getByText('What is my GNOT balance?')).toBeTruthy();
    expect(screen.queryByTestId('chat-usage')).toBeNull();
    expect(screen.queryByText('I prepared the transfer. Review it before sending.')).toBeNull();
    expect(screen.getByText('This address has never received funds from you.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('chat-send'));
    await fireEvent.press(screen.getByTestId('chat-draft-review-draft-1'));
    await fireEvent.press(screen.getByTestId('chat-draft-dismiss-draft-1'));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await fireEvent.press(screen.getByRole('button', { name: 'New chat' }));

    expect(page.onSend).toHaveBeenCalledTimes(1);
    expect(page.onReviewDraft).toHaveBeenCalledWith('draft-1');
    expect(page.onDismissDraft).toHaveBeenCalledWith('draft-1');
    expect(page.onBack).toHaveBeenCalledTimes(1);
    expect(page.onNewChat).toHaveBeenCalledTimes(1);
  });

  it.each([
    { used: 12, limit: 30, percent: 40, remainingLabel: '18 runs left' },
    { used: 9, limit: 10, percent: 90, remainingLabel: '1 run left' },
    { used: 12, limit: 10, percent: 100, remainingLabel: 'No runs left' },
    { used: 0, limit: 0, percent: 0, remainingLabel: 'No runs left' },
  ])('shows daily usage of $used / $limit without overflowing the meter', async ({ used, limit, percent, remainingLabel }) => {
    const resetsAt = new Date(2026, 11, 16, 15, 5).getTime();
    const resetTime = new Date(resetsAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const remaining = Math.max(0, limit - used);

    await renderPage(<Chat {...props({ usage: { state: 'limited', used, limit, remaining, resetsAt } })} />);

    expect(screen.queryByTestId('chat-usage')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Assistant settings' }));

    const countLabel = `${used} of ${limit} runs used`;

    expect(screen.getByText(countLabel)).toBeTruthy();
    expect(screen.getByText(remainingLabel)).toBeTruthy();
    expect(screen.getByText(`Resets ${resetTime}`)).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Daily usage' })).toHaveAccessibilityValue({ min: 0, max: 100, now: percent, text: countLabel });
  });

  it.each([
    { state: 'loading', label: 'Loading usage…' },
    { state: 'unlimited', label: 'Unlimited daily usage' },
  ] as const)('shows $state without a usage meter', async ({ state, label }) => {
    await renderPage(<Chat {...props({ usage: { state } })} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Assistant settings' }));

    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it.each([
    { state: 'signed-out', label: 'Sign in to see usage' },
    { state: 'unavailable', label: 'Retry' },
  ] as const)('offers the usage action when $state', async ({ state, label }) => {
    const onUsageAction = jest.fn();

    await renderPage(<Chat {...props({ usage: { state }, onUsageAction })} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Assistant settings' }));

    if (state === 'unavailable') {
      expect(screen.getByText('Usage unavailable')).toBeTruthy();
    }

    await fireEvent.press(screen.getByRole('button', { name: label }));
    expect(onUsageAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('shows the chosen signer and warns before using an inactive session', async () => {
    const sessions: NonNullable<ChatProps['sessions']> = {
      entries: new Map(),
      allowSession: true,
      mode: 'wallet',
      now: Date.UTC(2026, 11, 15),
      busy: false,
      onSelectMode: jest.fn(),
      onRevoke: jest.fn(),
      onRefresh: jest.fn(),
      onReview: jest.fn(),
      onReject: jest.fn(),
      onCheckResult: jest.fn(),
    };
    const { rerender } = await renderPage(<Chat {...props({ sessions })} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Assistant settings' }));
    expect(screen.getByRole('radio', { name: 'Wallet', checked: true })).toBeTruthy();
    expect(screen.getByText('No Onyx session set up.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'Session', checked: false }));
    expect(sessions.onSelectMode).toHaveBeenCalledWith('session');

    await rerender(wrapPage(<Chat {...props({ sessions: { ...sessions, mode: 'session' } })} />));

    expect(screen.getByRole('radio', { name: 'Session', checked: true })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Wallet', checked: false })).toBeTruthy();
    expect(screen.getByText('Session calls require an active session. Chat will not switch to wallet signing.')).toBeTruthy();
  });

  it('shows the empty state with suggestions that fill the composer', async () => {
    const page = props({ messages: [], suggestions: ['What is my GNOT balance?'], onSelectSuggestion: jest.fn() });

    await renderPage(<Chat {...page} />);
    expect(screen.getByTestId('chat-empty')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'What is my GNOT balance?' }));

    expect(page.onSelectSuggestion).toHaveBeenCalledWith('What is my GNOT balance?');
    expect(screen.getByRole('button', { name: 'New chat' }).props.accessibilityState.disabled).toBe(true);
  });

  it('disables new chat while a reply is streaming', async () => {
    await renderPage(<Chat {...props({ sending: true })} />);
    expect(screen.getByRole('button', { name: 'New chat' }).props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId('chat-stop')).toBeTruthy();
  });

  it('shows the review sheet only when a review is given', async () => {
    const page = props({ review: { ...CHAT_REVIEW, onConfirm: jest.fn() } });
    const { rerender } = await renderPage(<Chat {...props()} />);

    expect(screen.queryByTestId('review-confirm')).toBeNull();
    await rerender(wrapPage(<Chat {...page} />));
    await fireEvent.press(screen.getByTestId('review-confirm'));

    expect(screen.getByText('Review send')).toBeTruthy();
    expect(page.review?.onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('Chat NFT artwork', () => {
  const withNfts = (imageUri: string | null, imageLoading: boolean): ChatProps => props({
    messages: [{ id: 'm', role: 'assistant', text: '', nfts: [{ key: 'm:1', title: '#1', subtitle: 'Gnoswap NFT', imageUri, imageLoading }] }],
  });

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('scrolls to the end again once the artwork of the newest NFTs has settled, not on unrelated rerenders', async () => {
    const scrollToEnd = jest.spyOn(FlatList.prototype, 'scrollToEnd').mockImplementation(() => undefined);
    const { rerender } = await renderPage(<Chat {...withNfts(null, true)} />);

    await act(async () => jest.advanceTimersByTime(200));
    expect(scrollToEnd).toHaveBeenCalledTimes(1);

    await rerender(wrapPage(<Chat {...withNfts('https://img.example/1.png', false)} />));
    await act(async () => jest.advanceTimersByTime(200));
    expect(scrollToEnd).toHaveBeenCalledTimes(2);

    await rerender(wrapPage(<Chat {...withNfts('https://img.example/1.png', false)} input='typing' />));
    await act(async () => jest.advanceTimersByTime(200));
    expect(scrollToEnd).toHaveBeenCalledTimes(2);

    scrollToEnd.mockRestore();
  });
});
