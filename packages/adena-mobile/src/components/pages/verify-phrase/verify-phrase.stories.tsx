import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { VerifyPhrasePage } from './verify-phrase';

const meta = {
  title: 'Pages/Onboarding/VerifyPhrase',
  component: VerifyPhrasePage,
  parameters: { layout: 'fullscreen' },
  args: {
    words: [{ position: 3, value: '' }, { position: 8, value: '' }],
    onChangeWord: fn(),
    onContinue: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof VerifyPhrasePage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

export const Filled: Story = { args: { words: [{ position: 3, value: 'able' }, { position: 8, value: 'abstract' }] } };

export const Incorrect: Story = { args: { words: [{ position: 3, value: 'able' }, { position: 8, value: 'absorb', incorrect: true }] } };
