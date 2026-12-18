import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { MnemonicGrid } from '../../../../src/components/molecules';

describe('MnemonicGrid', () => {
  it('numbers each word, including duplicates', async () => {
    await render(<MnemonicGrid words={['abandon', 'abandon', 'about']} />);
    expect(screen.getAllByText('abandon')).toHaveLength(2);
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('masks every word while hidden', async () => {
    await render(<MnemonicGrid words={['abandon', 'about']} masked />);
    expect(screen.getByLabelText('Recovery phrase hidden')).toBeTruthy();
    expect(screen.getAllByText('••••••')).toHaveLength(2);
    expect(screen.queryByText('abandon')).toBeNull();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('shows the first 14 of a long phrase until Show more is pressed', async () => {
    const words = Array.from({ length: 24 }, (_, index) => `word${index + 1}`);

    await render(<MnemonicGrid words={words} masked variant='plain' collapsible />);
    expect(screen.getAllByText('••••••')).toHaveLength(14);
    expect(screen.getByText('14')).toBeTruthy();
    expect(screen.queryByText('15')).toBeNull();

    await fireEvent.press(screen.getByTestId('mnemonic-show-more'));
    expect(screen.getAllByText('••••••')).toHaveLength(24);
    expect(screen.queryByTestId('mnemonic-show-more')).toBeNull();
  });

  it('shows every word of a phrase that fits', async () => {
    const words = Array.from({ length: 12 }, (_, index) => `word${index + 1}`);

    await render(<MnemonicGrid words={words} variant='plain' collapsible />);
    expect(screen.getByText('word12')).toBeTruthy();
    expect(screen.queryByTestId('mnemonic-show-more')).toBeNull();
  });

  it('renders an empty grid', async () => {
    await render(<MnemonicGrid words={[]} />);
    expect(screen.getByLabelText('Recovery phrase')).toBeTruthy();
  });
});
