import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { CONNECT_PERMISSIONS, DappRequestPage, DappRequestPageProps, DappRiskSubject } from '../../../../src/components/pages';
import { DappRisk } from '../../../../src/domain/dapp';
import { renderPage, wrapPage } from './render-page';

const props = (overrides: Partial<DappRequestPageProps> = {}): DappRequestPageProps => ({
  title: 'Approve transaction',
  origin: 'https://gnoswap.io',
  network: 'Gno.land Mainnet',
  accountName: 'Account 1',
  risk: { level: DappRisk.UNVERIFIED, subject: DappRiskSubject.CONTRACT },
  messages: [
    { title: 'Call', details: [{ label: 'Function', value: 'Swap' }, { label: 'Package', value: 'gno.land/r/gnoswap/v1/router' }] },
    { title: 'Call', details: [{ label: 'Function', value: 'Approve' }] },
    { title: 'Send', details: [{ label: 'Amount', value: '1 GNOT' }] },
  ],
  fee: '0.001 GNOT',
  memo: 'hello',
  loading: false,
  approveLabel: 'Approve',
  approving: false,
  canApprove: true,
  onApprove: jest.fn(),
  onReject: jest.fn(),
  networkSwitch: { visible: true, networkName: 'Testnet', onConfirm: jest.fn(), onCancel: jest.fn() },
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

describe('DappRequestPage', () => {
  it('lists every fee warning without blocking approval', async () => {
    const feeWarnings = [{ title: 'High network fee', description: 'first' }, { title: 'Network fee not estimated', description: 'second' }];

    await renderPage(<DappRequestPage {...props({ feeWarnings })} />);

    for (const { title, description } of feeWarnings) {
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.getByText(description)).toBeTruthy();
    }

    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('says when the connection goes to the default browser', async () => {
    await renderPage(<DappRequestPage {...props({ browserOnly: true })} />);

    expect(screen.getByText('Send later requests from your default browser.')).toBeTruthy();
    expect(screen.getByText('This connection belongs to that browser. Requests scanned as a QR code are not accepted.')).toBeTruthy();
  });

  it('keeps the return-link warning beside the actions, outside the scrolling details', async () => {
    await renderPage(<DappRequestPage {...props({ callbackWarning: 'Another app could open it.' })} />);

    expect(screen.getByText('Unprotected return link')).toBeTruthy();
    expect(insideScroll(screen.getByTestId('dapp-callback-warning'))).toBe(false);
    expect(insideScroll(screen.getByText('0.001 GNOT'))).toBe(true);
  });

  it('renders a multi-message request and reports every action', async () => {
    const page = props();

    await renderPage(<DappRequestPage {...page} />);

    // The URL bar shows the host only.
    expect(screen.getByTestId('dapp-origin').props.children).toBe('gnoswap.io');
    expect(screen.getByText('Unverified smart contract')).toBeTruthy();
    expect(screen.getByText('Make sure you trust this site before proceeding.')).toBeTruthy();
    expect(screen.getByText('Account 1')).toBeTruthy();
    expect(screen.getAllByText('Call')).toHaveLength(2);
    expect(screen.getByText('Send')).toBeTruthy();
    expect(screen.getByText('hello')).toBeTruthy();
    expect(screen.getByText('0.001 GNOT')).toBeTruthy();
    expect(screen.getByText('Network fee')).toBeTruthy();
    expect(screen.getByText('Network')).toBeTruthy();
    expect(screen.getByText('Gno.land Mainnet')).toBeTruthy();
    expect(screen.getByTestId('dapp-identity-notice')).toBeTruthy();
    expect(screen.queryByText('Address')).toBeNull();
    expect(screen.queryByText('App permissions')).toBeNull();
    expect(screen.getByText('Use Testnet for this action.')).toBeTruthy();

    // Details start collapsed, but the target realm stays visible.
    expect(screen.getByText('gno.land/r/gnoswap/v1/router')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('dapp-details-toggle-0'));
    expect(screen.getAllByText('gno.land/r/gnoswap/v1/router')).toHaveLength(1);

    await fireEvent.press(screen.getByTestId('dapp-reject'));
    await fireEvent.press(screen.getByRole('button', { name: 'Approve' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    await fireEvent.press(screen.getAllByRole('button', { name: 'Cancel' }).find(button => button.props.testID !== 'dapp-reject')!);

    expect(page.onReject).toHaveBeenCalledTimes(1);
    expect(page.onApprove).toHaveBeenCalledTimes(1);
    expect(page.networkSwitch?.onConfirm).toHaveBeenCalledTimes(1);
    expect(page.networkSwitch?.onCancel).toHaveBeenCalledTimes(1);
  });

  it.each(['2.5 GNOT', 'Not estimated'])('shows a storage deposit of %s under the network fee', async (deposit) => {
    await renderPage(<DappRequestPage {...props({ storageDeposit: deposit })} />);

    expect(screen.getByText('Storage deposit')).toBeTruthy();
    expect(screen.getByText(deposit)).toBeTruthy();
  });

  it('shows no storage deposit row without one', async () => {
    await renderPage(<DappRequestPage {...props()} />);

    expect(screen.queryByText('Storage deposit')).toBeNull();
  });

  it('shows the network and wallet rows and only the full app notice for a connect request', async () => {
    await renderPage(
      <DappRequestPage {...props({
        title: 'Connect request',
        risk: { level: DappRisk.UNVERIFIED, subject: DappRiskSubject.APP },
        permissions: CONNECT_PERMISSIONS,
        messages: [],
        fee: undefined,
        memo: undefined,
        networkSwitch: undefined,
      })}
      />,
    );

    expect(screen.getByText('Unverified app')).toBeTruthy();
    expect(screen.queryByTestId('dapp-identity-notice')).toBeNull();
    expect(screen.getByText('View your balance and activity')).toBeTruthy();
    expect(screen.getByText('Network')).toBeTruthy();
    expect(screen.getByText('Wallet')).toBeTruthy();
    expect(screen.queryByText('Network fee')).toBeNull();
    expect(screen.queryByText('Memo')).toBeNull();
  });

  it('shows only the app identity notice for a verified request', async () => {
    await renderPage(<DappRequestPage {...props({ risk: { level: DappRisk.VERIFIED, subject: DappRiskSubject.CONTRACT }, networkSwitch: undefined })} />);

    expect(screen.queryByTestId('dapp-risk-unverified')).toBeNull();
    expect(screen.queryByTestId('dapp-risk-malicious')).toBeNull();
    expect(screen.getByTestId('dapp-identity-notice')).toHaveTextContent(/^Unverified app\./);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('flags a malicious request and reports the risk acknowledgement', async () => {
    const onAcknowledgeRisk = jest.fn();
    const page = props({ risk: { level: DappRisk.MALICIOUS, subject: DappRiskSubject.CONTRACT }, onAcknowledgeRisk, canApprove: false, networkSwitch: undefined });

    const view = await renderPage(<DappRequestPage {...page} />);

    expect(screen.getByText('Malicious request detected')).toBeTruthy();
    expect(screen.getByText('Signing messages or transactions from this app could result in the loss of funds.')).toBeTruthy();
    expect(screen.getByTestId('dapp-message-0')).toHaveStyle({ borderColor: '#B42318' });
    expect(screen.getByTestId('dapp-reject')).toHaveTextContent('Reject');
    expect(screen.getByTestId('dapp-approve')).toBeDisabled();

    const checkbox = screen.getByRole('checkbox', { name: 'I understand the risks' });

    expect(checkbox).not.toBeChecked();
    await fireEvent.press(checkbox);
    expect(onAcknowledgeRisk).toHaveBeenCalledWith(true);

    await view.rerender(wrapPage(<DappRequestPage {...page} riskAcknowledged canApprove />));
    expect(screen.getByRole('checkbox', { name: 'I understand the risks' })).toBeChecked();
    await fireEvent.press(screen.getByTestId('dapp-approve'));
    expect(page.onApprove).toHaveBeenCalledTimes(1);
  });

  it('marks a verified site and drops the identity notice', async () => {
    await renderPage(<DappRequestPage {...props({ originVerified: true, risk: { level: DappRisk.VERIFIED, subject: DappRiskSubject.APP }, networkSwitch: undefined })} />);

    expect(screen.getByTestId('dapp-origin')).toHaveTextContent('gnoswap.io');
    expect(screen.getByTestId('dapp-verified')).toHaveTextContent('Verified');
    expect(screen.queryByTestId('dapp-identity-notice')).toBeNull();
    expect(screen.queryByTestId('dapp-risk-unverified')).toBeNull();
  });

  it('outlines the permissions of a malicious site and collapses them from the header', async () => {
    await renderPage(
      <DappRequestPage {...props({
        title: 'Connect request',
        risk: { level: DappRisk.MALICIOUS, subject: DappRiskSubject.APP },
        permissions: CONNECT_PERMISSIONS,
        messages: [],
        fee: undefined,
        network: undefined,
        canApprove: false,
        networkSwitch: undefined,
      })}
      />,
    );

    // A web origin is called a site.
    expect(screen.getByText('Malicious site detected')).toBeTruthy();
    expect(screen.getByTestId('dapp-permissions')).toHaveStyle({ borderColor: '#B42318' });
    expect(screen.queryByText('Network')).toBeNull();
    await fireEvent.press(screen.getByTestId('dapp-permissions-toggle'));
    expect(screen.queryByText('View your balance and activity')).toBeNull();
    expect(screen.getByTestId('dapp-reject')).toHaveTextContent('Reject');
  });

  it('calls a malicious requester without a web origin an app', async () => {
    await renderPage(
      <DappRequestPage {...props({
        title: 'Connect request',
        origin: 'exampleapp:',
        risk: { level: DappRisk.MALICIOUS, subject: DappRiskSubject.APP },
        permissions: CONNECT_PERMISSIONS,
        messages: [],
        networkSwitch: undefined,
      })}
      />,
    );

    expect(screen.getByText('Malicious app detected')).toBeTruthy();
    expect(screen.queryByText('Malicious site detected')).toBeNull();
  });

  it('shows the message, purpose and site of a message signature', async () => {
    await renderPage(
      <DappRequestPage {...props({
        title: 'Request from app.example.com',
        risk: { level: DappRisk.UNVERIFIED, subject: DappRiskSubject.APP },
        signMessage: { message: 'Sign in to Example', purpose: 'auth/SignIn', origin: 'https://app.example.com', siteDeclared: false },
        messages: [],
        fee: undefined,
        memo: undefined,
        approveLabel: 'Sign',
        networkSwitch: undefined,
      })}
      />,
    );

    expect(screen.getByText('Request from app.example.com')).toBeTruthy();
    expect(screen.getByTestId('dapp-sign-message-text')).toHaveTextContent('Sign in to Example');
    expect(screen.getByTestId('dapp-sign-message-warning')).toHaveTextContent('Be careful: this message may transfer assets');
    expect(screen.getByText('auth/SignIn')).toBeTruthy();
    expect(screen.getByText('app.example.com')).toBeTruthy();
    expect(screen.getByText('Network')).toBeTruthy();
    expect(screen.getByText('Wallet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign' })).toBeTruthy();
    expect(screen.queryByTestId('dapp-sign-message-site-warning')).toBeNull();
  });

  it('warns that the site of a relay message is only declared', async () => {
    await renderPage(
      <DappRequestPage {...props({
        title: 'Signature request',
        signMessage: { message: 'Sign in to Example', purpose: 'auth/SignIn', origin: 'adena-relay://app.example.com', siteDeclared: true },
        messages: [],
        approveLabel: 'Sign',
        networkSwitch: undefined,
      })}
      />,
    );

    expect(screen.getByTestId('dapp-sign-message-site-warning')).toHaveTextContent(/The app says it is app\.example\.com\./);
  });

  it('shows loading and error states and blocks approval', async () => {
    const page = props({ risk: undefined, messages: [], fee: undefined, memo: '', loading: true, error: 'Insufficient balance', canApprove: false, networkSwitch: undefined });

    await renderPage(<DappRequestPage {...page} />);

    expect(screen.getByText('Insufficient balance')).toBeTruthy();
    expect(screen.queryByText('Memo')).toBeNull();
    expect(screen.queryByText('Network fee')).toBeNull();
    expect(screen.queryByText('Switch network?')).toBeNull();
    await fireEvent.press(screen.getByTestId('dapp-approve'));
    expect(page.onApprove).not.toHaveBeenCalled();
  });

  it('disables rejecting while approving', async () => {
    const page = props({ approving: true, networkSwitch: undefined });

    await renderPage(<DappRequestPage {...page} />);
    await fireEvent.press(screen.getByTestId('dapp-reject'));
    await fireEvent.press(screen.getByTestId('dapp-approve'));

    expect(page.onReject).not.toHaveBeenCalled();
    expect(page.onApprove).not.toHaveBeenCalled();
  });
});
