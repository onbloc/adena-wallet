import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SWAP_MESSAGES } from '../../../stories/fixtures';
import { CONNECT_PERMISSIONS } from '../dapp-request';
import { InjectSheetPage } from './inject-sheet';

const meta = {
  title: 'Pages/InjectSheet (Android overlay)',
  component: InjectSheetPage,
  parameters: { layout: 'fullscreen' },
  args: {
    title: 'Transaction request',
    dappName: 'Gnoswap',
    origin: 'https://gnoswap.io',
    rows: [
      { label: 'Network', value: 'Gno.land Onyx' },
      { label: 'Wallet', value: '123123123' },
      { label: 'Address', value: 'g1jg8m...fvsqf5' },
    ],
    messages: SWAP_MESSAGES,
    fee: '0.134336 GNOT',
    loading: false,
    auth: { mode: 'biometric', biometricLabel: 'Fingerprint', password: '', onChangePassword: fn() },
    approveLabel: 'Confirm',
    approving: false,
    canApprove: true,
    onApprove: fn(),
    onReject: fn(),
  },
} satisfies Meta<typeof InjectSheetPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Biometric: Story = {};

export const Connect: Story = {
  args: { title: 'Connect request', approveLabel: 'Connect', permissions: CONNECT_PERMISSIONS, messages: [], fee: undefined },
};

export const Password: Story = { args: { auth: { mode: 'password', password: '', onChangePassword: fn() }, canApprove: false } };

export const Loading: Story = { args: { loading: true, canApprove: false, fee: undefined } };

export const InvalidLink: Story = { args: { unavailable: { title: 'Invalid request', description: 'payload is not valid base64url JSON' } } };

export const NoWallet: Story = {
  args: { unavailable: { title: 'Set up Adena first', description: 'Create or import a wallet in Adena, then try again from the app.' } },
};
