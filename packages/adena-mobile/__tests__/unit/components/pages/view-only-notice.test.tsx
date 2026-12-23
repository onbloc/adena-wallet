import { screen } from '@testing-library/react-native';
import React from 'react';

import { ViewOnlyNoticePage } from '../../../../src/components/pages';
import { FEATURES } from '../../../../src/config/features';
import { renderPage } from './render-page';

describe('ViewOnlyNoticePage', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    [true, 'You can’t send, swap or buy with it. Switch to a wallet you own to continue.'],
    [false, 'You can’t send with it. Switch to a wallet you own to continue.'],
  ])('names the unavailable actions with swap set to %s', async (swap, message) => {
    jest.replaceProperty(FEATURES, 'swap', swap);
    await renderPage(<ViewOnlyNoticePage onSwitchWallet={jest.fn()} onBack={jest.fn()} />);

    expect(screen.getByText(message)).toBeTruthy();
  });
});
