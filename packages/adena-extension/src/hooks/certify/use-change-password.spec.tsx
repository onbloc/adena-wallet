import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ChangeEvent } from 'react';
import type { Mock } from 'vitest';

import { useChangePassword } from './use-change-password';

const goBack = vi.fn();

vi.mock('@hooks/use-context', () => ({ useAdenaContext: vi.fn(), useWalletContext: vi.fn() }));
vi.mock('@hooks/use-app-navigate', () => ({ default: (): unknown => ({ goBack }) }));

const CURRENT = 'Old-password-1';
const NEXT = 'New-password-2';

describe('useChangePassword', () => {
  const changePassword = vi.fn();
  const loadWalletOrLock = vi.fn();
  const initWallet = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    changePassword.mockResolvedValue(true);
    loadWalletOrLock.mockResolvedValue({});
    (useAdenaContext as Mock).mockReturnValue({
      walletService: {
        loadWalletPassword: vi.fn().mockResolvedValue(CURRENT),
        equalsPassword: vi.fn(async (password: string) => password === CURRENT),
        changePassword,
        loadWalletOrLock,
      },
    });
    (useWalletContext as Mock).mockReturnValue({ initWallet });
  });

  const renderFilled = async (): Promise<ReturnType<typeof renderHook<ReturnType<typeof useChangePassword>, void>>> => {
    const view = renderHook(() => useChangePassword());
    const type = (name: string, value: string): void => {
      act(() => view.result.current.currPwdState.onChange({ target: { name, value } } as ChangeEvent<HTMLInputElement>));
    };
    type('currPwd', CURRENT);
    type('newPwd', NEXT);
    type('confirmPwd', NEXT);
    return view;
  };

  // Does not wait for the change itself, so a test can hold it open.
  const save = async (view: Awaited<ReturnType<typeof renderFilled>>): Promise<void> => {
    await act(async () => {
      view.result.current.buttonState.onClick.save();
    });
  };

  it('leaves the screen when the password was changed', async () => {
    const view = await renderFilled();

    await save(view);

    await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
    expect(changePassword).toHaveBeenCalledWith(CURRENT, NEXT);
    expect(view.result.current.errorMessage).toBe('');
  });

  it.each([
    ['returns false', (): unknown => changePassword.mockResolvedValueOnce(false)],
    ['throws', (): unknown => changePassword.mockRejectedValueOnce(new Error('failed'))],
  ])('shows a failure and stays usable when the change %s', async (_, fail) => {
    fail();
    const view = await renderFilled();

    await save(view);

    expect(goBack).not.toHaveBeenCalled();
    expect(view.result.current.errorMessage).toBe('Failed to change password. Please try again.');
    expect(view.result.current.newPwdState.value).toBe(NEXT);
    expect(view.result.current.buttonState.disabled).toBe(false);

    await save(view);

    await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
  });

  it('goes to the lock screen when the wallet no longer opens after a failed change', async () => {
    changePassword.mockResolvedValue(false);
    loadWalletOrLock.mockResolvedValue(null);
    const view = await renderFilled();

    await save(view);

    expect(initWallet).toHaveBeenCalledTimes(1);
    expect(goBack).not.toHaveBeenCalled();
  });

  it('runs one change for a double submit', async () => {
    let finish: (changed: boolean) => void = () => undefined;
    changePassword.mockReturnValue(new Promise<boolean>((resolve) => {
      finish = resolve;
    }));
    const view = await renderFilled();

    await save(view);
    await save(view);
    await act(async () => finish(true));

    expect(changePassword).toHaveBeenCalledTimes(1);
    expect(goBack).toHaveBeenCalledTimes(1);
  });
});
