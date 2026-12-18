import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { KeyValueRow } from '../../../../src/components/molecules';

describe('KeyValueRow', () => {
  it('right-aligns single-line values', async () => {
    await render(<KeyValueRow label='Fee' value='0.1 GNOT' />);
    expect(screen.getByText('0.1 GNOT')).toHaveStyle({ textAlign: 'right' });
  });

  it('stacks multiline emphasized values', async () => {
    const value = 'g1'.repeat(100);

    await render(<KeyValueRow label='Address' value={value} multiline emphasis />);
    expect(screen.getByText(value)).toHaveStyle({ textAlign: 'left' });
  });

  it('offers a copy action for truncated values', async () => {
    const onCopy = jest.fn();

    await render(<KeyValueRow label='Transaction hash' value='A1B2C3...DDEEFF' onCopy={onCopy} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Copy transaction hash' }));
    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it('offers an open action, named by default after the label', async () => {
    const onOpen = jest.fn();
    const { rerender } = await render(<KeyValueRow label='Transaction' value='A1B2C3...DDEEFF' onOpen={onOpen} openLabel='View on Gnoscan' />);

    await fireEvent.press(screen.getByRole('button', { name: 'View on Gnoscan' }));
    await rerender(<KeyValueRow label='Transaction' value='A1B2C3...DDEEFF' onOpen={onOpen} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open transaction' }));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});
