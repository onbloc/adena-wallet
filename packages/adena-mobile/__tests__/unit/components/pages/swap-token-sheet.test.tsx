import { fireEvent, render, screen, within } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SwapTokenSheet, SwapTokenSheetProps, SwapTokenView, tokenRowCaption } from '../../../../src/components/pages';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

const GNOT: SwapTokenView = { id: 'ugnot', symbol: 'GNOT', name: 'Gno.land', localIcon: 'gnot', balanceLabel: '11.5', fiatLabel: '≈ $0.60', verified: true };
const GNS: SwapTokenView = { id: 'gno.land/r/gnoswap/gns.GNS', symbol: 'GNS', name: 'Gnoswap', pathLabel: 'gno.land/r/gnoswap/gns', verified: true };
const BUBBLE: SwapTokenView = { id: 'gno.land/r/demo/bubble.BUBBLE', symbol: 'BUBBLE', name: 'Bubble', pathLabel: 'gno.land/r/demo/bubble', verified: false };

const props = (overrides: Partial<SwapTokenSheetProps> = {}): SwapTokenSheetProps => ({
  visible: true,
  title: 'Select token',
  query: '',
  onChangeQuery: jest.fn(),
  networkLabel: 'Gno.land',
  quickTokens: [GNOT, GNS],
  tokens: [GNOT, GNS, BUBBLE],
  loading: false,
  onSelect: jest.fn(),
  onClose: jest.fn(),
  ...overrides,
});

const renderSheet = (overrides: Partial<SwapTokenSheetProps> = {}) =>
  render(<SafeAreaProvider initialMetrics={metrics}><SwapTokenSheet {...props(overrides)} /></SafeAreaProvider>);

describe('SwapTokenSheet', () => {
  it('lists suggested chips, your tokens and popular tokens, with the network beside the first section', async () => {
    const onSelect = jest.fn();

    await renderSheet({ onSelect });
    const headers = screen.getAllByRole('header').map(node => String(node.props.children));

    expect(headers).toEqual(expect.arrayContaining(['Suggested', 'Your tokens', 'Popular tokens']));
    expect(screen.queryByText('Tokens by 24H volume')).toBeNull();
    expect(screen.getAllByText('Gno.land').length).toBeGreaterThan(0);
    // Chips are text only, while a row also draws its token image.
    expect(screen.getByTestId(`swap-quick-token-${GNS.id}`).children).toHaveLength(1);
    expect(screen.getByTestId(`swap-token-${GNS.id}`).children.length).toBeGreaterThan(1);
    await fireEvent.press(screen.getByTestId(`swap-quick-token-${GNS.id}`));
    expect(onSelect).toHaveBeenCalledWith(GNS.id);
  });

  it('reads "SYMBOL · balance" under each held token and keeps the Unverified badge with the package', async () => {
    await renderSheet();

    expect(within(screen.getByTestId('swap-token-ugnot')).getByText('GNOT · 11.5')).toBeTruthy();
    expect(within(screen.getByTestId(`swap-token-${GNS.id}`)).getByText('GNS')).toBeTruthy();
    expect(within(screen.getByTestId(`swap-token-${BUBBLE.id}`)).getByText('Unverified')).toBeTruthy();
    expect(within(screen.getByTestId(`swap-token-${BUBBLE.id}`)).getByText('BUBBLE · gno.land/r/demo/bubble')).toBeTruthy();
  });

  it('shows results without the suggested chips while searching', async () => {
    await renderSheet({ query: 'gn', tokens: [GNS] });

    expect(screen.getByText('Results')).toBeTruthy();
    expect(screen.queryByText('Suggested')).toBeNull();
    expect(screen.queryByTestId(`swap-quick-token-${GNS.id}`)).toBeNull();
  });

  it('builds the row caption from symbol, balance and, for unverified tokens, the package', () => {
    expect(tokenRowCaption(GNOT)).toBe('GNOT · 11.5');
    expect(tokenRowCaption(GNS)).toBe('GNS');
    expect(tokenRowCaption({ ...BUBBLE, balanceLabel: '3' })).toBe('BUBBLE · 3 · gno.land/r/demo/bubble');
  });
});
