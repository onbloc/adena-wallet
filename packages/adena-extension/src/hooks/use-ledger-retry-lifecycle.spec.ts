import { renderHook } from '@testing-library/react';

import { useLedgerRetryLifecycle } from './use-ledger-retry-lifecycle';

describe('useLedgerRetryLifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs a scheduled retry while mounted', () => {
    const { result } = renderHook(() => useLedgerRetryLifecycle());
    const retry = vi.fn();

    result.current.scheduleRetry(retry);
    vi.advanceTimersByTime(1_000);

    expect(result.current.isActive()).toBe(true);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('cancels the pending retry and reports inactive after unmount', () => {
    const { result, unmount } = renderHook(() => useLedgerRetryLifecycle());
    const retry = vi.fn();
    result.current.scheduleRetry(retry);

    unmount();
    vi.advanceTimersByTime(5_000);
    result.current.scheduleRetry(retry);
    vi.advanceTimersByTime(5_000);

    expect(result.current.isActive()).toBe(false);
    expect(retry).not.toHaveBeenCalled();
  });
});
