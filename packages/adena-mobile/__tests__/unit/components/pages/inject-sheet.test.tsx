import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { DappRiskSubject, InjectSheetPage, InjectSheetPageProps, SheetAuthMode } from '../../../../src/components/pages';
import { DappRisk } from '../../../../src/domain/dapp';
import { renderPage } from './render-page';

const props = (overrides: Partial<InjectSheetPageProps> = {}): InjectSheetPageProps => ({
  title: 'Approve transaction',
  origin: 'https://gnoswap.io',
  network: 'Gno.land Mainnet',
  accountName: 'Account 1',
  risk: { level: DappRisk.UNVERIFIED, subject: DappRiskSubject.CONTRACT },
  messages: [
    { title: 'Call', details: [{ label: 'Function', value: 'Swap' }] },
    { title: 'Call', details: [{ label: 'Package', value: 'gno.land/r/gnoswap/v1/router' }] },
  ],
  fee: '0.001 GNOT',
  loading: false,
  approveLabel: 'Approve',
  approving: false,
  canApprove: true,
  onApprove: jest.fn(),
  onReject: jest.fn(),
  ...overrides,
});

// True when the element is rendered inside a scroll view (and can be scrolled out of sight).
const insideScroll = (element: { type: unknown; parent: unknown }): boolean => {
  for (let node = element.parent as { type: unknown; parent: unknown } | null; node; node = node.parent as typeof node) {
    if (node.type === 'RCTScrollView') {
      return true;
    }
  }

  return false;
};

describe('InjectSheetPage', () => {
  it('lists every fee warning without blocking approval', async () => {
    const feeWarnings = [{ title: 'High network fee', description: 'first' }, { title: 'Network fee not estimated', description: 'second' }];

    await renderPage(<InjectSheetPage {...props({ feeWarnings })} />);

    for (const { title, description } of feeWarnings) {
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.getByText(description)).toBeTruthy();
    }

    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('keeps the return-link warning beside the password and actions, outside the scrolling details', async () => {
    const auth = { mode: SheetAuthMode.PASSWORD, password: '', onChangePassword: jest.fn() };

    await renderPage(<InjectSheetPage {...props({ auth, callbackWarning: 'Another app could open it.' })} />);

    expect(screen.getByText('Unprotected return link')).toBeTruthy();
    expect(insideScroll(screen.getByTestId('dapp-callback-warning'))).toBe(false);
    expect(insideScroll(screen.getByLabelText('Wallet password'))).toBe(false);
    expect(insideScroll(screen.getByText('0.001 GNOT'))).toBe(true);
  });

  it('renders the request with password auth and reports every action', async () => {
    const auth = { mode: SheetAuthMode.PASSWORD, password: '', onChangePassword: jest.fn() };
    const page = props({ auth });

    await renderPage(<InjectSheetPage {...page} />);

    expect(screen.getByText('Approve transaction')).toBeTruthy();
    expect(screen.getAllByText('Call')).toHaveLength(2);
    // Details start collapsed, but the target realm stays visible.
    expect(screen.getByText('gno.land/r/gnoswap/v1/router')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('dapp-details-toggle-1'));
    expect(screen.getAllByText('gno.land/r/gnoswap/v1/router')).toHaveLength(1);
    expect(screen.getByText('0.001 GNOT')).toBeTruthy();
    expect(screen.getByText('Network fee')).toBeTruthy();
    expect(screen.getByText('Gno.land Mainnet')).toBeTruthy();
    expect(screen.getByText('Account 1')).toBeTruthy();
    expect(screen.getByText('gnoswap.io')).toBeTruthy();
    expect(screen.getByTestId('dapp-identity-notice')).toBeTruthy();
    expect(screen.getByText('Unverified smart contract')).toBeTruthy();
    expect(screen.queryByText('App permissions')).toBeNull();

    await fireEvent.changeText(screen.getByLabelText('Wallet password'), 'secret');
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Approve' }));

    expect(auth.onChangePassword).toHaveBeenCalledWith('secret');
    expect(page.onReject).toHaveBeenCalledTimes(1);
    expect(page.onApprove).toHaveBeenCalledTimes(1);
  });

  it('keeps the approve label short and names the biometric method in a hint', async () => {
    await renderPage(<InjectSheetPage {...props({ auth: { mode: SheetAuthMode.BIOMETRIC, biometricLabel: 'Face ID', password: '', onChangePassword: jest.fn() } })} />);

    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Approve with/ })).toBeNull();
    expect(screen.getByText('You will confirm with Face ID.')).toBeTruthy();
    expect(screen.queryByLabelText('Wallet password')).toBeNull();
  });

  it('keeps the plain label when biometrics have no label', async () => {
    await renderPage(<InjectSheetPage {...props({ auth: { mode: SheetAuthMode.BIOMETRIC, password: '', onChangePassword: jest.fn() } })} />);

    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('shows loading and error states and blocks actions', async () => {
    const page = props({ messages: [], fee: undefined, loading: true, error: 'Request expired', canApprove: false, approving: true });

    await renderPage(<InjectSheetPage {...page} />);

    expect(screen.getByText('Request expired')).toBeTruthy();
    expect(screen.queryByText('Network fee')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.press(screen.getByTestId('inject-sheet-approve'));
    expect(page.onReject).not.toHaveBeenCalled();
    expect(page.onApprove).not.toHaveBeenCalled();
  });

  it('only offers to close when unavailable', async () => {
    const page = props({ unavailable: { title: 'Set up Adena first', description: 'Create a wallet to continue.' } });

    await renderPage(<InjectSheetPage {...page} />);

    expect(screen.getByText('Set up Adena first')).toBeTruthy();
    expect(screen.queryByText('Approve transaction')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(page.onReject).toHaveBeenCalledTimes(1);
  });

  it('rejects a malicious request in red and leaves approval to the risk checkbox', async () => {
    const page = props({ risk: { level: DappRisk.MALICIOUS, subject: DappRiskSubject.CONTRACT }, onAcknowledgeRisk: jest.fn(), canApprove: false });

    await renderPage(<InjectSheetPage {...page} />);

    expect(screen.getByText('Malicious request detected')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'I understand the risks' }));
    await fireEvent.press(screen.getByTestId('inject-sheet-reject'));
    expect(page.onAcknowledgeRisk).toHaveBeenCalledWith(true);
    expect(page.onReject).toHaveBeenCalledTimes(1);
  });
});
