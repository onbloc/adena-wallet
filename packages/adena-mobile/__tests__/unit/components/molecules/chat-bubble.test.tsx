import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { ChatBubble } from '../../../../src/components/molecules';
import { ChatMessageView } from '../../../../src/components/view-models';
import { Trend } from '../../../../src/utils/price';

const message = (overrides: Partial<ChatMessageView> = {}): ChatMessageView => ({ id: 'm1', role: 'assistant', text: 'Hello', ...overrides });

describe('ChatBubble', () => {
  it('renders the message text', async () => {
    await render(<ChatBubble message={message({ role: 'user', text: 'Balance?' })} />);
    expect(screen.getByText('Balance?')).toBeTruthy();
  });

  it('renders tool chips with their status, warnings and the error', async () => {
    await render(
      <ChatBubble
        message={message({
          tools: [{ id: 't1', label: 'Get balance', status: 'done' }, { id: 't2', label: 'Look up activity', status: 'running' }],
          warnings: ['New recipient'],
          error: 'Request failed',
        })}
      />,
    );

    expect(screen.getByLabelText('Get balance, done')).toBeTruthy();
    expect(screen.getByLabelText('Look up activity, running')).toBeTruthy();
    expect(screen.getByText('New recipient')).toBeTruthy();
    expect(screen.getByText('Request failed')).toBeTruthy();
  });

  it('names the owner of looked-up balances, shortening an address', async () => {
    const item = { key: 'ugnot', symbol: 'GNOT', name: 'Gno.land', quantity: '1 GNOT', trend: Trend.NEUTRAL, loading: false } as const;
    const address = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
    const { rerender } = await render(<ChatBubble message={message({ assets: [item], assetsOwner: { name: 'Account 1', address } })} />);

    expect(screen.getByTestId('chat-assets-owner')).toHaveTextContent('Account 1 · g1jg8m...fvsqf5');
    expect(screen.queryByText(address)).toBeNull();

    await rerender(<ChatBubble message={message({ assets: [item], assetsOwner: { address } })} />);
    expect(screen.getByTestId('chat-assets-owner')).toHaveTextContent('g1jg8m...fvsqf5');
  });

  it('names the owner of looked-up transactions above the list', async () => {
    const sections = [{ title: '2025-01-02', items: [{ key: 'h1', title: 'Receive', description: 'From g1abc', tone: 'positive', failed: false, icon: 'activity' }] }] as ChatMessageView['activities'];
    const address = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

    await render(<ChatBubble message={message({ activities: sections, activitiesOwner: { name: 'Account 1', address } })} />);

    expect(screen.getByTestId('chat-activities-owner')).toHaveTextContent('Account 1 · g1jg8m...fvsqf5');
    expect(screen.getByText('Receive')).toBeTruthy();
  });

  it('names the owner of looked-up NFTs above the grid', async () => {
    const address = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

    await render(<ChatBubble message={message({ nfts: [{ key: 'k1', title: '#1', subtitle: 'Collection', imageLoading: false }], nftsOwner: { address } })} />);

    expect(screen.getByTestId('chat-nfts-owner')).toHaveTextContent('g1jg8m...fvsqf5');
    expect(screen.getByText('#1')).toBeTruthy();
  });

  it('hides a reply that only repeats the one card its lookup drew, and keeps it otherwise', async () => {
    const assets = [{ key: 'ugnot', symbol: 'GNOT', name: 'Gno.land', quantity: '1 GNOT', trend: Trend.NEUTRAL, loading: false }] as ChatMessageView['assets'];
    const drawn = (id: string): NonNullable<ChatMessageView['tools']>[number] => ({ id, label: 'Balance', status: 'done', drawn: true });
    const { rerender } = await render(<ChatBubble message={message({ text: 'You hold 1 GNOT.', assets, tools: [drawn('t1')] })} />);

    expect(screen.queryByText('You hold 1 GNOT.')).toBeNull();

    // A lookup that drew nothing (a price, a failed read) has its answer only in the text.
    await rerender(<ChatBubble message={message({ text: 'You hold 1 GNOT.', assets, tools: [drawn('t1'), { id: 't2', label: 'Prices', status: 'done', drawn: false }] })} />);
    expect(screen.getByText('You hold 1 GNOT.')).toBeTruthy();

    // Several lookups may share one card; the reply may add them up.
    await rerender(<ChatBubble message={message({ text: 'You hold 1 GNOT.', assets, tools: [drawn('t1'), drawn('t2')] })} />);
    expect(screen.getByText('You hold 1 GNOT.')).toBeTruthy();
  });

  it('says under the cards what they leave out', async () => {
    await render(<ChatBubble message={message({ text: '', notices: ['Some NFTs are not shown.'], nfts: [{ key: 'k1', title: '#1', imageLoading: false }] })} />);

    expect(screen.getByText('Some NFTs are not shown.')).toBeTruthy();
  });

  it('sends the swap line the reply asks for with one tap, only when it can be sent', async () => {
    const onSendLine = jest.fn();
    const line = '10 GNOT -> gno.land/r/gnoswap/gns.GNS';
    const text = `To confirm, send \`${line}\` as your next message.`;
    const { rerender } = await render(<ChatBubble message={message({ text })} onSendLine={onSendLine} />);

    await fireEvent.press(screen.getByLabelText(`Send ${line}`));
    expect(onSendLine).toHaveBeenCalledWith(line);

    await rerender(<ChatBubble message={message({ text })} onSendLine={onSendLine} sendLineDisabled />);
    expect(screen.getByLabelText(`Send ${line}`)).toBeDisabled();

    await rerender(<ChatBubble message={message({ text, streaming: true })} onSendLine={onSendLine} />);
    expect(screen.queryByTestId('chat-confirm-line')).toBeNull();

    await rerender(<ChatBubble message={message({ text })} />);
    expect(screen.queryByTestId('chat-confirm-line')).toBeNull();
  });

  it('draws a ranking as rows under its title', async () => {
    const ranking = {
      title: 'Most active NFT collections',
      truncated: true,
      rows: [{ key: '1:k', rank: 1, name: 'GNOSWAP NFT', caption: 'GNFT · 27 holders', value: '49 events', detail: '12 mints · 37 transfers', trend: Trend.NEUTRAL }],
    };

    await render(<ChatBubble message={message({ text: '', ranking })} />);

    expect(screen.getByText('Most active NFT collections')).toBeTruthy();
    expect(screen.getByText('GNOSWAP NFT')).toBeTruthy();
    expect(screen.getByText('49 events')).toBeTruthy();
    expect(screen.getByText('Lower-ranked rows are not shown.')).toBeTruthy();
  });

  it('opens the swap screen with the handed-over swap from its card', async () => {
    const onOpenSwap = jest.fn();
    const swap = { title: 'Swap 1 GNOT → GNS', inputTokenId: 'ugnot', outputTokenId: 'gns', amount: '1' };

    await render(<ChatBubble message={message({ swap })} onOpenSwap={onOpenSwap} />);
    expect(screen.getByText('Swap 1 GNOT → GNS')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('chat-swap-open'));
    expect(onOpenSwap).toHaveBeenCalledWith(swap);
  });

  it('shows a typing indicator before any text streams in', async () => {
    await render(<ChatBubble message={message({ text: '', streaming: true })} />);
    expect(screen.getByTestId('chat-typing')).toBeTruthy();
  });

  it('routes draft actions with the draft id', async () => {
    const onReviewDraft = jest.fn();
    const onDismissDraft = jest.fn();
    const drafts = [{ id: 'd1', title: 'Send 1 GNOT', symbol: 'GNOT', rows: [], state: 'pending' as const }];

    await render(<ChatBubble message={message({ drafts })} onReviewDraft={onReviewDraft} onDismissDraft={onDismissDraft} />);
    await fireEvent.press(screen.getByTestId('chat-draft-review-d1'));
    await fireEvent.press(screen.getByTestId('chat-draft-dismiss-d1'));

    expect(onReviewDraft).toHaveBeenCalledWith('d1');
    expect(onDismissDraft).toHaveBeenCalledWith('d1');
  });
});
