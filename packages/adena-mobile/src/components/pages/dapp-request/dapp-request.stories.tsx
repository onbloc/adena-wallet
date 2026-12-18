import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { DappRisk } from '../../../domain/dapp';
import { SAMPLE_ADDRESS, SWAP_MESSAGES } from '../../../stories/fixtures';
import { DappMessageView } from './dapp-message-list';
import { CONNECT_PERMISSIONS } from './dapp-permissions';
import { DappRequestPage } from './dapp-request';
import { DappRiskSubject } from './dapp-risk-notice';

const SEND_GNOT: DappMessageView = {
  title: 'Transfer',
  details: [{ label: 'To', value: SAMPLE_ADDRESS }, { label: 'Amount', value: '2.182 GNOT' }],
  sending: { amount: '2.182 GNOT', usd: '$6,093.12', token: { symbol: 'GNOT', localIcon: 'gnot' } },
  recipient: SAMPLE_ADDRESS,
};

const meta = {
  title: 'Pages/DappRequest',
  component: DappRequestPage,
  parameters: { layout: 'fullscreen' },
  args: {
    title: 'Transaction request',
    origin: 'https://gnoswap.io',
    // Transactions never verify the site; only connect and message signatures can.
    originVerified: false,
    accountName: '123123123',
    risk: { level: DappRisk.VERIFIED, subject: DappRiskSubject.CONTRACT },
    messages: SWAP_MESSAGES,
    fee: '0.134336 GNOT',
    memo: 'Executed through gnoswap.io',
    loading: false,
    approveLabel: 'Confirm',
    approving: false,
    canApprove: true,
    onAcknowledgeRisk: fn(),
    onApprove: fn(),
    onReject: fn(),
  },
} satisfies Meta<typeof DappRequestPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const MultiMessageSwap: Story = {};

export const Connect: Story = {
  args: {
    title: 'Connect request',
    approveLabel: 'Connect',
    risk: { level: DappRisk.UNVERIFIED, subject: DappRiskSubject.APP },
    permissions: CONNECT_PERMISSIONS,
    messages: [],
    fee: undefined,
    memo: undefined,
  },
};

export const ConnectVerified: Story = {
  args: { ...Connect.args, origin: 'https://app.gnoswap.io', originVerified: true, risk: { level: DappRisk.VERIFIED, subject: DappRiskSubject.APP } },
};

export const ConnectMalicious: Story = {
  args: {
    ...Connect.args,
    origin: 'https://malicious.example.com',
    originVerified: false,
    risk: { level: DappRisk.MALICIOUS, subject: DappRiskSubject.APP },
    approveLabel: 'Connect',
    canApprove: false,
  },
};

export const SignMessage: Story = {
  args: {
    title: 'Request from app.gnoswap.io',
    approveLabel: 'Sign',
    origin: 'https://app.gnoswap.io',
    originVerified: true,
    risk: { level: DappRisk.VERIFIED, subject: DappRiskSubject.APP },
    signMessage: { message: 'Sign in to GnoSwap\n\nNonce: 8c1f2a', purpose: 'auth/SignIn', origin: 'https://app.gnoswap.io' },
    network: 'Gno.land Mainnet',
    messages: [],
    fee: undefined,
    memo: undefined,
  },
};

export const Send: Story = { args: { risk: { level: DappRisk.UNVERIFIED, subject: DappRiskSubject.APP }, messages: [SEND_GNOT], memo: undefined } };

export const LongHost: Story = { args: { origin: 'https://gnoswap.io.secure-login-verification-portal.attacker.com', originVerified: false } };

export const UnverifiedContract: Story = {
  args: {
    origin: 'https://unverified.example.com',
    originVerified: false,
    risk: { level: DappRisk.UNVERIFIED, subject: DappRiskSubject.CONTRACT },
    messages: [{ title: 'Call', details: [{ label: 'Function', value: 'Increment' }, { label: 'Package', value: 'gno.land/r/demo/counter' }] }],
    memo: undefined,
  },
};

export const MaliciousRequest: Story = {
  args: {
    origin: 'https://malicious.example.com',
    originVerified: false,
    risk: { level: DappRisk.MALICIOUS, subject: DappRiskSubject.CONTRACT },
    messages: [SEND_GNOT],
    memo: undefined,
    canApprove: false,
  },
};

export const MaliciousAcknowledged: Story = {
  args: { ...MaliciousRequest.args, riskAcknowledged: true, canApprove: true },
};

export const SignOnly: Story = { args: { title: 'Signature request', approveLabel: 'Sign' } };

export const Simulating: Story = { args: { risk: undefined, loading: true, canApprove: false, fee: undefined, messages: [] } };

export const NotConnected: Story = {
  args: { risk: undefined, messages: [], canApprove: false, fee: undefined, error: 'https://gnoswap.io is not connected to this account. Connect the app first.' },
};

export const SimulationFailed: Story = { args: { risk: undefined, messages: [], canApprove: false, error: 'signature is unauthorized' } };

export const NetworkSwitch: Story = {
  args: { networkSwitch: { visible: true, networkName: 'Onyx', onConfirm: fn(), onCancel: fn() }, canApprove: false },
};

export const Approving: Story = { args: { approving: true, canApprove: false } };
