import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { useState } from 'react';
import { fn } from 'storybook/test';

import { ChatComposer } from './chat-composer';

const meta = {
  title: 'Molecules/ChatComposer',
  component: ChatComposer,
  args: { value: 'What is my GNOT balance?', onChangeText: fn(), sending: false, onSend: fn(), onStop: fn() },
} satisfies Meta<typeof ChatComposer>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = {
  args: { value: '' },
  render: function Editable(args) {
    const [value, setValue] = useState(args.value);

    return (
      <ChatComposer
        {...args}
        value={value}
        onChangeText={setValue}
        onSend={(): void => {
          args.onSend();
          setValue('');
        }}
      />
    );
  },
};

export const Sending: Story = { args: { sending: true } };

export const Disabled: Story = { args: { value: '', disabled: true, placeholder: 'Set up the assistant to chat' } };
