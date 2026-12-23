import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SAMPLE_ASSETS, SAMPLE_HIDDEN_ASSETS } from '../../../stories/fixtures';
import { AssetsPage } from './assets';

const meta = {
  title: 'Pages/Assets',
  component: AssetsPage,
  parameters: { layout: 'fullscreen' },
  args: {
    assets: SAMPLE_ASSETS,
    hiddenAssets: SAMPLE_HIDDEN_ASSETS,
    refreshing: false,
    onRefresh: fn(),
    onOpenToken: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof AssetsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Loading: Story = { args: { assetsLoading: true } };

export const NoHiddenTokens: Story = { args: { hiddenAssets: [] } };
