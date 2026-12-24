import '@testing-library/jest-dom/vitest';

import theme from '@styles/theme';
import { fireEvent, render, screen } from '@testing-library/react';
import BigNumber from 'bignumber.js';
import React, { ReactElement } from 'react';
import { ThemeProvider } from 'styled-components';

import { AiSendMax } from './ai-send-max';

const mocks = vi.hoisted(() => ({
  state: {} as { fee: unknown; balance: number | null; storageDeposit: number; error: string | null },
  locked: null as unknown,
  initialized: true as boolean | null,
}));
vi.mock('@hooks/use-current-account', () => ({ useCurrentAccount: (): unknown => ({ currentAddress: 'g1owner' }) }));
vi.mock('@hooks/wallet/use-get-account-info', () => ({
  useIsInitializedAccount: (): boolean | null => mocks.initialized,
}));
vi.mock('@hooks/ai/use-ai-transaction-fee', () => ({ smallestSend: vi.fn(), useAiTransactionFee: (): unknown => mocks.state }));
vi.mock('@hooks/wallet/use-vesting-locked', () => ({
  useVestingLocked: (): unknown => ({ lockedAmount: mocks.locked, isLoading: false }),
}));

const TO = `g1${'p'.repeat(38)}`;
const onAsk = vi.fn();
const button = (): ReactElement => (
  <ThemeProvider theme={theme}>
    <AiSendMax chainId='onyx-1' owner={`g1${'q'.repeat(38)}`} recipient={TO} disabled={false} onAsk={onAsk} />
  </ThemeProvider>
);
const click = (): void => {
  render(button());
  fireEvent.click(screen.getByRole('button', { name: 'Send max instead' }));
};

describe('send max instead', () => {
  beforeEach(() => {
    onAsk.mockReset();
    mocks.locked = null;
    mocks.initialized = true;
    mocks.state = { fee: { gasFee: 1_000 }, balance: 10_000_000, storageDeposit: 0, error: null };
  });

  it('asks for the balance less the fee with its margin, and only asks', () => {
    click();
    expect(onAsk.mock.calls).toEqual([[`Send 9.9988 GNOT to ${TO}`]]);
  });

  it('leaves out what a vesting grant locks, and writes three decimals so they are not read as thousands', () => {
    mocks.locked = BigNumber('8.7648');
    click();
    expect(onAsk).toHaveBeenCalledWith(`Send 1.2340 GNOT to ${TO}`);
  });

  it('says so when nothing is left', () => {
    mocks.state = { ...mocks.state, balance: 1_000 };
    click();
    expect(screen.getByText('Nothing is left to send after the network fee.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send max instead' })).toBeEnabled();
    expect(onAsk).not.toHaveBeenCalled();
  });

  it('is not offered to an account whose estimate would sign', () => {
    mocks.initialized = false;
    render(button());
    expect(screen.queryByRole('button', { name: 'Send max instead' })).toBeNull();
  });

  it('waits until it knows whether the account has sent anything', () => {
    mocks.initialized = null;
    render(button());
    expect(screen.getByRole('button', { name: 'Send max instead' })).toBeDisabled();
  });

  it('can be tried again after a failed estimate', () => {
    mocks.state = { ...mocks.state, fee: null, error: 'offline' };
    click();
    expect(screen.getByRole('alert')).toHaveTextContent('offline');
    expect(screen.getByRole('button', { name: 'Send max instead' })).toBeEnabled();
    expect(onAsk).not.toHaveBeenCalled();
  });
});
