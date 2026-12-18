import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { VerifyPhrasePage } from './verify-phrase';

const WORDS = ['chest', 'adjust', 'friend', 'oblige', 'dial', 'resource', 'hybrid', 'cram', 'devote', 'master', 'coyote', 'wave'];
const SHUFFLED = [9, 3, 2, 5, 8, 0, 7, 11, 1, 6, 4, 10];
const chips = (used: boolean): { key: number; word: string; used: boolean }[] => SHUFFLED.map((position, key) => ({ key, word: WORDS[position], used }));

const meta = {
  title: 'Pages/Onboarding/VerifyPhrase',
  component: VerifyPhrasePage,
  parameters: { layout: 'fullscreen' },
  args: {
    slots: WORDS.map(() => null),
    chips: chips(false),
    incorrect: false,
    canContinue: false,
    onPickChip: fn(),
    onClearSlot: fn(),
    onContinue: fn(),
    onBack: fn(),
    finishSheet: { visible: false, onBack: fn(), onContinue: fn() },
  },
} satisfies Meta<typeof VerifyPhrasePage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

export const Complete: Story = { args: { slots: WORDS, chips: chips(true), canContinue: true } };

export const WrongOrder: Story = { args: { slots: [WORDS[1], WORDS[0], ...WORDS.slice(2)], chips: chips(true), incorrect: true } };

export const BeforeYouFinish: Story = {
  args: { slots: WORDS, chips: chips(true), canContinue: true, finishSheet: { visible: true, onBack: fn(), onContinue: fn() } },
};
