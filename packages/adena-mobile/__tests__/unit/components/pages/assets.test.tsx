import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { AssetsPage } from '../../../../src/components/pages';
import { Trend } from '../../../../src/components/view-models';
import { renderPage, wrapPage } from './render-page';

const assets = [{ key: 'ugnot', symbol: 'GNOT', name: 'Gno.land', quantity: '1.5 GNOT', value: '$1.50', trend: Trend.NEUTRAL, loading: false }];
const hiddenAssets = [{ key: 'bar', symbol: 'BAR', name: 'Bar Token', quantity: '2.5 BAR', value: '$9.00', trend: Trend.NEUTRAL, loading: false }];

describe('AssetsPage', () => {
  it('lists the visible tokens, then the hidden ones with their quantity only', async () => {
    const onOpenToken = jest.fn();

    await renderPage(<AssetsPage assets={assets} hiddenAssets={hiddenAssets} refreshing={false} onRefresh={jest.fn()} onOpenToken={onOpenToken} onBack={jest.fn()} />);

    expect(screen.getByText('Gno.land')).toBeTruthy();
    expect(screen.getByText('Hidden tokens (1)')).toBeTruthy();
    expect(screen.getByText('2.5 BAR')).toBeTruthy();
    expect(screen.queryByText('$9.00')).toBeNull();
    await fireEvent.press(screen.getByText('Bar Token'));
    expect(onOpenToken).toHaveBeenCalledWith('bar');

    await fireEvent.press(screen.getByTestId('assets-hidden-tokens-help'));
    expect(screen.getByText(/tokens you hid from Manage tokens/)).toBeTruthy();
  });

  it('collapses the hidden section and leaves it out without hidden tokens', async () => {
    const { rerender } = await renderPage(<AssetsPage assets={assets} hiddenAssets={hiddenAssets} refreshing={false} onRefresh={jest.fn()} onOpenToken={jest.fn()} onBack={jest.fn()} />);

    await fireEvent.press(screen.getByTestId('assets-hidden-tokens'));
    expect(screen.getByTestId('assets-hidden-tokens').props.accessibilityState).toEqual({ expanded: false });
    expect(screen.queryByText('Bar Token')).toBeNull();

    await rerender(wrapPage(<AssetsPage assets={assets} hiddenAssets={[]} refreshing={false} onRefresh={jest.fn()} onOpenToken={jest.fn()} onBack={jest.fn()} />));
    expect(screen.queryByText(/Hidden tokens \(/)).toBeNull();
  });
});
