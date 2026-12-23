import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { WelcomePage } from '../../../../src/components/pages';
import { renderPage } from './render-page';

describe('WelcomePage', () => {
  it('renders the logo and reports both onboarding choices', async () => {
    const onCreateWallet = jest.fn();
    const onImportWallet = jest.fn();

    await renderPage(<WelcomePage onCreateWallet={onCreateWallet} onImportWallet={onImportWallet} />);

    expect(screen.getByRole('image', { name: 'Adena' })).toBeTruthy();
    expect(screen.queryByText('Welcome to Adena')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Create a wallet' }));
    expect(onCreateWallet).toHaveBeenCalledTimes(1);
    expect(onImportWallet).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Add an existing wallet' }));
    expect(onImportWallet).toHaveBeenCalledTimes(1);
  });

  it('links the terms and the privacy policy', async () => {
    const onOpenTerms = jest.fn();
    const onOpenPrivacy = jest.fn();

    await renderPage(<WelcomePage onCreateWallet={jest.fn()} onImportWallet={jest.fn()} onOpenTerms={onOpenTerms} onOpenPrivacy={onOpenPrivacy} />);

    expect(screen.getByTestId('welcome-terms')).toHaveTextContent('By continuing, I agree to the Terms of Service and consent to the Privacy Policy.');
    await fireEvent.press(screen.getByText('Terms of Service'));
    expect(onOpenTerms).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('Privacy Policy'));
    expect(onOpenPrivacy).toHaveBeenCalledTimes(1);
  });

  it('has no cloud restore button of its own', async () => {
    await renderPage(<WelcomePage onCreateWallet={jest.fn()} onImportWallet={jest.fn()} />);
    expect(screen.queryByTestId('welcome-restore')).toBeNull();
  });
});
