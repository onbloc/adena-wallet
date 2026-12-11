import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { ChatSwapCard } from '../../../../src/components/molecules';
import { ChatSwapView } from '../../../../src/components/view-models';

const swap = (quote?: ChatSwapView['quote']): ChatSwapView => ({ title: 'Swap 1 GNOT → GNS', amount: '1', quote });

describe('ChatSwapCard', () => {
  it('shows the estimate rows and warning of a ready quote', async () => {
    await render(<ChatSwapCard swap={swap({ status: 'ready', rows: [{ label: 'You receive', value: '≈ 4.15 GNS' }], warning: 'High price impact.' })} onOpen={jest.fn()} />);

    expect(screen.getByText('You receive')).toBeTruthy();
    expect(screen.getByText('≈ 4.15 GNS')).toBeTruthy();
    expect(screen.getByText('High price impact.')).toBeTruthy();
    expect(screen.queryByTestId('chat-swap-loading')).toBeNull();
  });

  it('says a quote is loading or unavailable, and the button still opens the swap screen', async () => {
    const onOpen = jest.fn();
    const { rerender } = await render(<ChatSwapCard swap={swap({ status: 'loading', rows: [] })} onOpen={onOpen} />);

    expect(screen.getByTestId('chat-swap-loading')).toBeTruthy();
    await rerender(<ChatSwapCard swap={swap({ status: 'unavailable', rows: [] })} onOpen={onOpen} />);
    expect(screen.getByTestId('chat-swap-unavailable')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('chat-swap-open'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('says an expired estimate is out of date and shows no rows', async () => {
    await render(<ChatSwapCard swap={swap({ status: 'expired', rows: [] })} onOpen={jest.fn()} />);

    expect(screen.getByTestId('chat-swap-expired')).toBeTruthy();
    expect(screen.queryByTestId('chat-swap-loading')).toBeNull();
  });
});
