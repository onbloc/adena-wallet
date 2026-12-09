import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { DappRisk } from '../../../domain/dapp';
import { SWAP_MESSAGES } from '../../../stories/fixtures';
import { CONNECT_PERMISSIONS, DappRiskSubject } from '../dapp-request';
import { InjectSheetPage } from './inject-sheet';

const meta = {
  title: 'Pages/InjectSheet (Android overlay)',
  component: InjectSheetPage,
  parameters: { layout: 'fullscreen' },
  args: {
    title: 'Transaction request',
    origin: 'https://gnoswap.io',
    network: 'Gno.land Mainnet',
    accountName: '123123123',
    risk: { level: DappRisk.VERIFIED, subject: DappRiskSubject.CONTRACT },
    messages: SWAP_MESSAGES,
    fee: '0.134336 GNOT',
    loading: false,
    auth: { mode: 'biometric', biometricLabel: 'Fingerprint', password: '', onChangePassword: fn() },
    approveLabel: 'Confirm',
    approving: false,
    canApprove: true,
    onAcknowledgeRisk: fn(),
    onApprove: fn(),
    onReject: fn(),
  },
} satisfies Meta<typeof InjectSheetPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Biometric: Story = {};

export const Connect: Story = {
  args: {
    title: 'Connect request',
    approveLabel: 'Connect',
    risk: { level: DappRisk.UNVERIFIED, subject: DappRiskSubject.APP },
    permissions: CONNECT_PERMISSIONS,
    messages: [],
    fee: undefined,
  },
};

export const Malicious: Story = { args: { risk: { level: DappRisk.MALICIOUS, subject: DappRiskSubject.CONTRACT }, canApprove: false } };

export const Password: Story = { args: { auth: { mode: 'password', password: '', onChangePassword: fn() }, canApprove: false } };

export const Loading: Story = { args: { risk: undefined, messages: [], loading: true, canApprove: false, fee: undefined } };

export const InvalidLink: Story = { args: { unavailable: { title: 'Invalid request', description: 'payload is not valid base64url JSON' } } };

export const NoWallet: Story = {
  args: { unavailable: { title: 'Set up Adena first', description: 'Create or import a wallet in Adena, then try again from the app.' } },
};
