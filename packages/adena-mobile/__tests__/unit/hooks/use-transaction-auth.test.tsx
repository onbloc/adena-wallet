import { act, renderHook } from '@testing-library/react-native';
import React, { PropsWithChildren } from 'react';

import { AppError, AppErrorCode } from '../../../src/core/errors';
import { AppContainer } from '../../../src/di/container';
import { ContainerProvider } from '../../../src/di/container-provider';
import { TRANSACTION_AUTH_PROMPT, useTransactionAuth } from '../../../src/hooks/use-transaction-auth';
import { useToastStore } from '../../../src/stores/toast.store';

const REVIEW = { id: 'review' };

const setup = async (confirmTransactionBiometrics: jest.Mock, confirmation: unknown = REVIEW) => {
  const container = { walletService: { confirmTransactionBiometrics } } as unknown as AppContainer;
  const wrapper = ({ children }: PropsWithChildren) => <ContainerProvider container={container}>{children}</ContainerProvider>;

  return renderHook(({ current }: { current: unknown }) => useTransactionAuth(current), { wrapper, initialProps: { current: confirmation } });
};

// A biometric prompt the test settles by hand.
const deferredPrompt = () => {
  let pass: () => void = () => undefined;
  const confirm = jest.fn(() => new Promise<void>((resolve) => {
    pass = resolve;
  }));

  return { confirm, pass: () => pass() };
};

describe('useTransactionAuth', () => {
  beforeEach(() => useToastStore.setState({ toast: null }));

  it('runs the action once the check passes', async () => {
    const confirm = jest.fn().mockResolvedValue(undefined);
    const run = jest.fn().mockResolvedValue('sent');
    const { result } = await setup(confirm);

    await act(async () => {
      await expect(result.current(run)).resolves.toBe('sent');
    });
    expect(confirm).toHaveBeenCalledWith(TRANSACTION_AUTH_PROMPT);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('never runs the action after a cancel, quietly', async () => {
    const cancel = new AppError(AppErrorCode.BIOMETRICS_CANCELED, 'Authentication was canceled');
    const run = jest.fn();
    const { result } = await setup(jest.fn().mockRejectedValue(cancel));

    await act(async () => {
      await expect(result.current(run)).rejects.toBe(cancel);
    });
    expect(run).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast).toBeNull();
  });

  it('shows other failures at the top and does not run the action', async () => {
    const run = jest.fn();
    const { result } = await setup(jest.fn().mockRejectedValue(new AppError(AppErrorCode.BIOMETRICS_INVALIDATED, 'Biometrics changed')));

    await act(async () => {
      await expect(result.current(run)).rejects.toThrow('Biometrics changed');
    });
    expect(run).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast).toMatchObject({ message: 'Biometrics changed', tone: 'error', placement: 'top' });
  });

  it('refuses a second confirm while the prompt is up', async () => {
    let pass: () => void = () => undefined;
    const confirm = jest.fn(() => new Promise<void>((resolve) => {
      pass = resolve;
    }));
    const run = jest.fn().mockResolvedValue('sent');
    const { result } = await setup(confirm);
    let first: Promise<unknown> = Promise.resolve();

    await act(async () => {
      first = result.current(run);
      await expect(result.current(run)).rejects.toMatchObject({ code: AppErrorCode.REQUEST_IN_PROGRESS });
      pass();
      await first;
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs nothing without a confirmation on screen', async () => {
    const confirm = jest.fn();
    const run = jest.fn();
    const { result } = await setup(confirm, null);

    await act(async () => {
      await expect(result.current(run)).rejects.toMatchObject({ code: AppErrorCode.USER_REJECTED });
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ['closed', null],
    ['replaced by another', { id: 'other review' }],
  ])('drops a passed check when the confirmation was %s during the prompt', async (_name, next) => {
    const prompt = deferredPrompt();
    const run = jest.fn().mockResolvedValue('sent');
    const { result, rerender } = await setup(prompt.confirm);
    let pending: Promise<unknown> = Promise.resolve();

    await act(async () => {
      pending = result.current(run).catch((error: unknown) => error);
    });
    await rerender({ current: next });
    await act(async () => {
      prompt.pass();
      expect(await pending).toMatchObject({ code: AppErrorCode.USER_REJECTED });
    });
    expect(run).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast).toBeNull();
  });

  it('runs when the screen re-renders with the same confirmation during the prompt', async () => {
    const prompt = deferredPrompt();
    const run = jest.fn().mockResolvedValue('sent');
    const { result, rerender } = await setup(prompt.confirm);
    let pending: Promise<unknown> = Promise.resolve();

    await act(async () => {
      pending = result.current(run);
    });
    await rerender({ current: REVIEW });
    await act(async () => {
      prompt.pass();
      await expect(pending).resolves.toBe('sent');
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('drops a passed check when the screen unmounted during the prompt', async () => {
    const prompt = deferredPrompt();
    const run = jest.fn();
    const { result, unmount } = await setup(prompt.confirm);
    let pending: Promise<unknown> = Promise.resolve();

    await act(async () => {
      pending = result.current(run).catch((error: unknown) => error);
    });
    await unmount();
    prompt.pass();
    expect(await pending).toMatchObject({ code: AppErrorCode.USER_REJECTED });
    expect(run).not.toHaveBeenCalled();
  });
});
