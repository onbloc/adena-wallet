import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { AddWatchAccountPage, AddWatchAccountPageProps } from '../../../../src/components/pages';
import { FEATURES } from '../../../../src/config/features';
import { renderPage, wrapPage } from './render-page';

const props = (overrides: Partial<AddWatchAccountPageProps> = {}): AddWatchAccountPageProps => ({
  value: '',
  onChangeValue: jest.fn(),
  onPaste: jest.fn(),
  onSubmit: jest.fn(),
  onBack: jest.fn(),
  ...overrides,
});

describe('AddWatchAccountPage', () => {
  afterEach(() => jest.restoreAllMocks());

  it('mentions swapping only while the feature is on', async () => {
    jest.replaceProperty(FEATURES, 'swap', false);
    await renderPage(<AddWatchAccountPage {...props()} />);
    expect(screen.getByText(/You will not be able to send funds\./)).toBeTruthy();
  });

  it('keeps Continue disabled until something is entered', async () => {
    jest.replaceProperty(FEATURES, 'swap', true);
    const page = props();

    await renderPage(<AddWatchAccountPage {...page} />);

    expect(screen.getByText('Enter a wallet address')).toBeTruthy();
    expect(screen.getByPlaceholderText('Address or username')).toBeTruthy();
    expect(screen.getByText(/You will not be able to swap or send funds\./)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('watch-submit'));
    expect(page.onSubmit).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByTestId('watch-input'), 'moul');
    await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(page.onChangeValue).toHaveBeenCalledWith('moul');
    expect(page.onPaste).toHaveBeenCalledTimes(1);
    expect(page.onBack).toHaveBeenCalledTimes(1);
  });

  it('submits from the button and the keyboard, and shows the inline error', async () => {
    const page = props({ value: 'moul', error: 'No user named moul on Mainnet' });

    await renderPage(<AddWatchAccountPage {...page} />);

    expect(screen.getByTestId('watch-error')).toHaveTextContent('No user named moul on Mainnet');
    await fireEvent.press(screen.getByTestId('watch-submit'));
    await fireEvent(screen.getByTestId('watch-input'), 'submitEditing');
    expect(page.onSubmit).toHaveBeenCalledTimes(2);
  });

  it('does not submit twice while checking', async () => {
    const page = props({ value: 'moul', submitting: true });

    await renderPage(<AddWatchAccountPage {...page} />);

    expect(screen.getByText('Checking…')).toBeTruthy();
    await fireEvent(screen.getByTestId('watch-input'), 'submitEditing');
    expect(page.onSubmit).not.toHaveBeenCalled();
  });

  it('drops Paste for a valid entry unless it has an error', async () => {
    const { rerender } = await renderPage(<AddWatchAccountPage {...props({ value: 'g1valid', valid: true })} />);

    expect(screen.queryByTestId('watch-paste')).toBeNull();

    await rerender(wrapPage(<AddWatchAccountPage {...props({ value: 'g1valid', valid: true, error: 'This wallet is already added' })} />));
    expect(screen.getByTestId('watch-paste')).toBeTruthy();
  });
});
