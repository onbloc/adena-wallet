import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { AdvancedSettingsPage, AdvancedSettingsPageProps, SettingsPage, SettingsPageProps } from '../../../../src/components/pages';
import { renderPage } from './render-page';

const props = (overrides: Partial<SettingsPageProps> = {}): SettingsPageProps => ({
  account: { name: 'Account 1', address: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5' },
  onOpenAccount: jest.fn(),
  biometrics: { label: 'Face ID', appAccess: false, transactions: false, onChangeAppAccess: jest.fn(), onChangeTransactions: jest.fn() },
  themeOptions: [
    { value: 'system', title: 'Auto', description: 'Adapts to your device’s settings.' },
    { value: 'light', title: 'Light', description: 'Always use light theme.' },
    { value: 'dark', title: 'Dark', description: 'Always use dark theme.' },
  ],
  theme: 'system',
  onSelectTheme: jest.fn(),
  currencyOptions: [{ value: 'USD', title: 'United States Dollar', code: 'USD' }],
  currency: 'USD',
  onSelectCurrency: jest.fn(),
  languageOptions: [{ value: 'en', title: 'English' }],
  language: 'en',
  onSelectLanguage: jest.fn(),
  hideSmallBalances: true,
  onToggleHideSmallBalances: jest.fn(),
  hideUnknownTokens: true,
  onToggleHideUnknownTokens: jest.fn(),
  hapticsEnabled: true,
  onToggleHaptics: jest.fn(),
  appVersion: '1.0.0',
  onOpenPermissions: jest.fn(),
  onOpenRecoveryPhrase: jest.fn(),
  onOpenAdvanced: jest.fn(),
  onBack: jest.fn(),
  ...overrides,
});

const ORDER = [
  'Wallet settings', 'Account 1',
  'Privacy and security', 'Face ID', 'Recovery phrase', 'Permissions',
  'General', 'Local currency', 'Language', 'Theme', 'Balances and activity', 'Haptic touch', 'Advanced',
];

describe('SettingsPage', () => {
  it('renders the account header, sections and rows in order', async () => {
    await renderPage(<SettingsPage {...props()} />);

    const pattern = new RegExp(`^(${ORDER.join('|')})$`);

    expect(screen.getAllByText(pattern).map(node => node.props.children)).toEqual(ORDER);
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Theme, Auto' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Local currency, USD' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Language, English' })).toBeTruthy();
  });

  it('has no notifications, advanced-only, accounts or placeholder rows', async () => {
    await renderPage(<SettingsPage {...props()} />);

    ['Notifications', 'Change password', 'Lock wallet', 'Networks', 'Address book', 'Reset wallet', 'Accounts', 'Hide reported activity']
      .forEach(label => expect(screen.queryByText(label)).toBeNull());
    expect(screen.queryByText(/coming soon/i)).toBeNull();
  });

  it('lists every wallet and shows Notifications only with its handler', async () => {
    const page = props({
      wallets: [{ id: 'a', name: 'Main', address: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5' }, { id: 'b', name: 'Savings', address: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5' }],
      onOpenWallet: jest.fn(),
      onOpenNotifications: jest.fn(),
    });

    await renderPage(<SettingsPage {...page} />);

    expect(screen.queryByText('Account 1')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Savings, g1jg8m...fvsqf5' }));
    await fireEvent.press(screen.getByTestId('settings-notifications'));
    expect(page.onOpenWallet).toHaveBeenCalledWith('b');
    expect(page.onOpenNotifications).toHaveBeenCalledTimes(1);
  });

  it('hides action rows without a handler and drops empty groups', async () => {
    await renderPage(<SettingsPage {...props({ biometrics: undefined, onOpenRecoveryPhrase: undefined, onOpenPermissions: undefined, onOpenAdvanced: undefined })} />);

    ['Face ID', 'Recovery phrase', 'Permissions', 'Advanced', 'Privacy and security'].forEach(label => expect(screen.queryByText(label)).toBeNull());
    expect(screen.getByRole('button', { name: 'Local currency, USD' })).toBeTruthy();
  });

  it('reports every navigation action', async () => {
    const page = props();

    await renderPage(<SettingsPage {...page} />);

    expect(screen.getByText('Version 1.0.0')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Account 1, g1jg8m...fvsqf5' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Permissions' }));
    await fireEvent.press(screen.getByRole('switch', { name: 'Haptic touch' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Recovery phrase' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Advanced' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));

    expect(page.onOpenAccount).toHaveBeenCalledTimes(1);
    expect(page.onOpenPermissions).toHaveBeenCalledTimes(1);
    expect(page.onToggleHaptics).toHaveBeenCalledWith(false);
    expect(page.onOpenRecoveryPhrase).toHaveBeenCalledTimes(1);
    expect(page.onOpenAdvanced).toHaveBeenCalledTimes(1);
    expect(page.onBack).toHaveBeenCalledTimes(1);
  });

  it('opens the biometrics sheet with both settings and reports their changes', async () => {
    const page = props({ biometrics: { label: 'Touch ID', appAccess: true, transactions: false, onChangeAppAccess: jest.fn(), onChangeTransactions: jest.fn() } });

    await renderPage(<SettingsPage {...page} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Touch ID' }));

    expect(screen.getByText('Require Touch ID to open app.')).toBeTruthy();
    expect(screen.getByText('Require Touch ID to transact.')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'App access' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Transactions' })).not.toBeChecked();
    await fireEvent.press(screen.getByRole('switch', { name: 'Transactions' }));
    expect(page.biometrics?.onChangeTransactions).toHaveBeenCalledWith(true);
    await fireEvent.press(screen.getByRole('switch', { name: 'App access' }));
    expect(page.biometrics?.onChangeAppAccess).toHaveBeenCalledWith(false);
  });

  it('opens the theme sheet with three options and reports the pick', async () => {
    const page = props();

    await renderPage(<SettingsPage {...page} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Theme, Auto' }));

    const options = screen.getAllByRole('radio');

    expect(options.map(node => node.props.accessibilityLabel)).toEqual([
      'Auto, Adapts to your device’s settings.',
      'Light, Always use light theme.',
      'Dark, Always use dark theme.',
    ]);
    expect(options.map(node => node.props.accessibilityState.selected)).toEqual([true, false, false]);
    await fireEvent.press(options[2]);
    expect(page.onSelectTheme).toHaveBeenCalledWith('dark');
  });

  it('lists only the supported currency', async () => {
    const page = props();

    await renderPage(<SettingsPage {...page} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Local currency, USD' }));
    expect(screen.getAllByRole('radio').map(node => node.props.accessibilityLabel)).toEqual(['United States Dollar, USD']);
    expect(screen.getByRole('radio', { name: 'United States Dollar, USD' }).props.accessibilityState.selected).toBe(true);
    await fireEvent.press(screen.getByRole('radio', { name: 'United States Dollar, USD' }));
    expect(page.onSelectCurrency).toHaveBeenCalledWith('USD');
  });

  it('lists only the supported language', async () => {
    const page = props();

    await renderPage(<SettingsPage {...page} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Language, English' }));
    expect(screen.getAllByRole('radio').map(node => node.props.accessibilityLabel)).toEqual(['English']);
    await fireEvent.press(screen.getByRole('radio', { name: 'English' }));
    expect(page.onSelectLanguage).toHaveBeenCalledWith('en');
  });

  it('toggles the balance filters from the balances sheet', async () => {
    const page = props();

    await renderPage(<SettingsPage {...page} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Balances and activity' }));

    expect(screen.getByText('Balances under 1 USD will be hidden from your portfolio.')).toBeTruthy();
    expect(screen.getByText('Potential scam tokens will be hidden from your portfolio.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('switch', { name: 'Hide small balances' }));
    await fireEvent.press(screen.getByRole('switch', { name: 'Hide unknown tokens' }));

    expect(page.onToggleHideSmallBalances).toHaveBeenCalledWith(false);
    expect(page.onToggleHideUnknownTokens).toHaveBeenCalledWith(false);
  });

  it('keeps biometric switches in their own sheet', async () => {
    await renderPage(<SettingsPage {...props()} />);

    expect(screen.getAllByRole('switch').map(item => item.props.accessibilityLabel)).toEqual(['Haptic touch']);
  });

  it('shows the cloud backup row only when available', async () => {
    await renderPage(<SettingsPage {...props()} />);
    expect(screen.queryByText('iCloud backup')).toBeNull();

    const onOpenCloudBackup = jest.fn();

    await renderPage(<SettingsPage {...props({ cloudBackupLabel: 'iCloud backup', cloudBackupValue: 'Out of date', onOpenCloudBackup })} />);
    await fireEvent.press(screen.getByRole('button', { name: 'iCloud backup, Out of date' }));
    expect(onOpenCloudBackup).toHaveBeenCalledTimes(1);
  });
});

describe('AdvancedSettingsPage', () => {
  const advanced = (overrides: Partial<AdvancedSettingsPageProps> = {}): AdvancedSettingsPageProps => ({
    networkName: 'Mainnet',
    onOpenChangePassword: jest.fn(),
    onLock: jest.fn(),
    onOpenNetworks: jest.fn(),
    onOpenAddressBook: jest.fn(),
    onOpenReset: jest.fn(),
    onBack: jest.fn(),
    ...overrides,
  });

  it('lists the moved rows with reset last and reports each', async () => {
    const page = advanced();

    await renderPage(<AdvancedSettingsPage {...page} />);

    expect(screen.getAllByText(/^(Change password|Lock wallet|Networks|Address book|Reset wallet)$/).map(node => node.props.children))
      .toEqual(['Change password', 'Lock wallet', 'Networks', 'Address book', 'Reset wallet']);
    await fireEvent.press(screen.getByRole('button', { name: 'Change password' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Lock wallet' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Networks, Mainnet' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Address book' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Reset wallet' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));

    [page.onOpenChangePassword, page.onLock, page.onOpenNetworks, page.onOpenAddressBook, page.onOpenReset, page.onBack]
      .forEach(handler => expect(handler).toHaveBeenCalledTimes(1));
  });

  it('hides rows without a handler', async () => {
    await renderPage(<AdvancedSettingsPage {...advanced({ onOpenChangePassword: undefined, onOpenReset: undefined })} />);

    expect(screen.queryByText('Change password')).toBeNull();
    expect(screen.queryByText('Reset wallet')).toBeNull();
  });
});
