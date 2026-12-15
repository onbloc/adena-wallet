const mocks = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock('@components/molecules/transaction-result', () => ({
  default: ({ onClickClose, onClickViewHistory }: { onClickClose: () => void; onClickViewHistory: () => void }): React.ReactElement => (
    <>
      <button onClick={onClickClose}>Close</button>
      <button onClick={onClickViewHistory}>View History</button>
    </>
  ),
}));
vi.mock('@hooks/use-app-navigate', () => ({ default: (): unknown => ({ navigate: mocks.navigate }) }));
vi.mock('@hooks/use-link', () => ({ default: (): unknown => ({ openScannerLink: vi.fn() }) }));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';

import ApproveTransactionResult from '.';

const response = { key: 'k1', status: 'success', type: 'TRANSACTION_SUCCESS', data: { hash: 'h' } };

const renderResult = (): void => {
  render(
    <MemoryRouter initialEntries={[{ pathname: '/approve/wallet/transaction/result', state: { response } }]}>
      <ApproveTransactionResult />
    </MemoryRouter>,
  );
};

describe('Approve transaction result', () => {
  const sendMessage = vi.fn(async () => undefined);

  beforeEach(() => {
    window.sessionStorage.clear();
    sendMessage.mockClear();
    mocks.navigate.mockClear();
    window.close = vi.fn();
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage } };
  });

  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('answers the dApp as soon as the result shows, keeping the screen open', () => {
    renderResult();

    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ ...response, keepApprovalOpen: true });
    expect(window.close).not.toHaveBeenCalled();
  });

  it('only closes on Close, without answering again', async () => {
    renderResult();
    fireEvent.click(screen.getByText('Close'));

    await waitFor(() => expect(window.close).toHaveBeenCalled());
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('closes only after the answer sent on showing has been delivered', async () => {
    let deliver: () => void = () => undefined;
    sendMessage.mockImplementationOnce(() => new Promise<undefined>((resolve) => {
      deliver = (): void => resolve(undefined);
    }));
    renderResult();

    fireEvent.click(screen.getByText('Close'));
    await act(async () => undefined);
    expect(window.close).not.toHaveBeenCalled();

    await act(async () => deliver());
    expect(window.close).toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('opens the history without answering again', () => {
    renderResult();
    fireEvent.click(screen.getByText('View History'));

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith('/history');
  });

  const renderEntry = (key: string, answer = response): (() => void) => render(
    <MemoryRouter initialEntries={[{ pathname: '/approve/wallet/transaction/result', state: { response: answer }, key }]}>
      <ApproveTransactionResult />
    </MemoryRouter>,
  ).unmount;

  it('does not answer again when the same result entry is reached again (back from History, reload)', () => {
    renderEntry('entry-1')();
    renderEntry('entry-1');

    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('answers a later request that reuses the key from its own result entry', () => {
    renderEntry('entry-1')();
    renderEntry('entry-2');

    expect(sendMessage).toHaveBeenCalledTimes(2);
  });
});
