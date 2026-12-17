import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { RecoveryPhrasePage, RecoveryPhrasePageProps } from '../../../../src/components/pages';
import { renderPage, wrapPage } from './render-page';

type SheetOverrides = Partial<RecoveryPhrasePageProps['passwordSheet']>;

const props = (overrides: Partial<RecoveryPhrasePageProps> = {}, sheet: SheetOverrides = {}): RecoveryPhrasePageProps => ({
  onOpenPasswordSheet: jest.fn(),
  passwordSheet: {
    visible: false,
    password: 'secret',
    onChangePassword: jest.fn(),
    submitting: false,
    onConfirm: jest.fn(),
    onClose: jest.fn(),
    ...sheet,
  },
  onCopy: jest.fn(),
  onBack: jest.fn(),
  ...overrides,
});

describe('RecoveryPhrasePage', () => {
  it('masks the phrase and opens the password sheet', async () => {
    const page = props();

    await renderPage(<RecoveryPhrasePage {...page} />);

    expect(screen.getByLabelText('Recovery phrase hidden')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    // 24 hidden words, 14 shown until Show more.
    expect(screen.getAllByText('••••••')).toHaveLength(14);
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));

    expect(page.onOpenPasswordSheet).toHaveBeenCalledTimes(1);
    expect(page.onBack).toHaveBeenCalledTimes(1);
  });

  it('asks for the password in the sheet and reports every action', async () => {
    const page = props({}, { visible: true, error: 'Incorrect password' });

    await renderPage(<RecoveryPhrasePage {...page} />);

    expect(screen.getByText('Incorrect password')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Password'), 'next');
    await fireEvent.press(screen.getByRole('button', { name: 'Reveal phrase' }));
    await fireEvent(screen.getByLabelText('Password'), 'accessibilityEscape');

    expect(page.passwordSheet.onChangePassword).toHaveBeenCalledWith('next');
    expect(page.passwordSheet.onConfirm).toHaveBeenCalledTimes(1);
    expect(page.passwordSheet.onClose).toHaveBeenCalledTimes(1);
  });

  it('disables reveal without a password and shows verifying', async () => {
    const page = props({}, { visible: true, password: '' });
    const { rerender } = await renderPage(<RecoveryPhrasePage {...page} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Reveal phrase' }));
    expect(page.passwordSheet.onConfirm).not.toHaveBeenCalled();

    await rerender(wrapPage(<RecoveryPhrasePage {...props({}, { visible: true, submitting: true })} />));
    expect(screen.getByText('Verifying…')).toBeTruthy();
  });

  it('shows the phrase with its word count once revealed', async () => {
    const page = props({ words: ['alpha', 'beta', 'gamma'] }, { visible: true });

    await renderPage(<RecoveryPhrasePage {...page} />);

    expect(screen.getByText('You\'ll need to enter all 3 of these secret words to recover your wallet.')).toBeTruthy();
    expect(screen.getByText('alpha')).toBeTruthy();
    expect(screen.getByText('gamma')).toBeTruthy();
    expect(screen.queryByText('••••••')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reveal' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Copy' }));
    expect(page.onCopy).toHaveBeenCalledTimes(1);
  });

  it('asks to view the phrase in private before the password', async () => {
    const privacySheet = { visible: true, onClose: jest.fn(), onView: jest.fn() };

    await renderPage(<RecoveryPhrasePage {...props({ privacySheet })} />);

    expect(screen.getByText('View this in a private place')).toBeTruthy();
    expect(screen.getByText('Anyone who knows your recovery phrase can access your wallet and funds.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'View' }));
    await fireEvent.press(screen.getByTestId('recovery-privacy-close'));
    expect(privacySheet.onView).toHaveBeenCalledTimes(1);
    expect(privacySheet.onClose).toHaveBeenCalledTimes(1);
  });

  it('continues the backup flow only once the words were shown', async () => {
    const onContinue = jest.fn();
    const { rerender } = await renderPage(<RecoveryPhrasePage {...props({ onContinue })} />);

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await rerender(wrapPage(<RecoveryPhrasePage {...props({ onContinue, words: ['alpha', 'beta'] })} />));
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});
