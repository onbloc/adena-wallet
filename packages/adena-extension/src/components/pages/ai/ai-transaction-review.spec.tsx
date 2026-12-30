import '@testing-library/jest-dom/vitest';

import theme from '@styles/theme';
import { fireEvent, render, screen } from '@testing-library/react';
import React, { ComponentProps, ReactElement } from 'react';
import { ThemeProvider } from 'styled-components';
import { expect, it, vi } from 'vitest';

import { AiReviewPanel } from './ai-transaction-review';

it('keeps showing the approved amounts while it signs', () => {
  const onApprove = vi.fn();
  const panel = (props: Partial<ComponentProps<typeof AiReviewPanel>>): ReactElement => (
    <ThemeProvider theme={theme}>
      <AiReviewPanel
        sending={false}
        usesDevice
        loading={false}
        error={null}
        fee={{ gasFee: 1_000_000, gasWanted: 5, rpcUrl: 'https://rpc' }}
        storageDeposit={2_000_000}
        storageRefund={0}
        onApprove={onApprove}
        onCancel={(): void => undefined}
        {...props}
      />
    </ThemeProvider>
  );
  const later = { fee: { gasFee: 9_000_000, gasWanted: 9, rpcUrl: 'https://rpc' }, storageDeposit: 8_000_000 };
  const { rerender } = render(panel({}));
  fireEvent.click(screen.getByText('Approve'));
  expect(onApprove).toHaveBeenCalledWith({ gasFee: 1_000_000, gasWanted: 5, rpcUrl: 'https://rpc' });
  rerender(panel({ sending: true, ...later }));
  expect(screen.getByText('1 GNOT')).toBeInTheDocument();
  expect(screen.getByText('2 GNOT')).toBeInTheDocument();
  // Not sent after all: the next approval starts from the current ones.
  rerender(panel(later));
  expect(screen.getByText('9 GNOT')).toBeInTheDocument();
});
