import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { ViewOnlyNoticePage } from './view-only-notice';

const meta = {
  title: 'Pages/ViewOnlyNotice',
  component: ViewOnlyNoticePage,
  parameters: { layout: 'fullscreen' },
  args: { onSwitchWallet: fn(), onBack: fn() },
} satisfies Meta<typeof ViewOnlyNoticePage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};
