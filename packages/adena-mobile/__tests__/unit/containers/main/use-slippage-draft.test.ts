import { act, renderHook } from '@testing-library/react-native';

import { parseSlippageText, slippageWarningOf, useSlippageDraft } from '../../../../src/containers/main/swap-screen/use-slippage-draft';

describe('useSlippageDraft', () => {
  it('stores only a valid draft on commit and reloads the saved value otherwise', async () => {
    const apply = jest.fn();
    const { result } = await renderHook(() => useSlippageDraft(1, apply));

    await act(async () => result.current.load());
    expect(result.current).toMatchObject({ auto: false, text: '1', shown: 1 });

    await act(async () => result.current.setText('100'));
    expect(result.current.error).toBeTruthy();
    // An invalid draft leaves the saved value in effect.
    expect(result.current.shown).toBe(1);
    await act(async () => result.current.commit());
    expect(apply).not.toHaveBeenCalled();
    expect(result.current.text).toBe('1');

    await act(async () => result.current.setText('10'));
    expect(result.current.warning).toMatch(/front-run/);
    await act(async () => result.current.commit());
    expect(apply).toHaveBeenLastCalledWith(10);

    await act(async () => result.current.selectAuto());
    expect(result.current.shown).toBeNull();
    await act(async () => result.current.commit());
    expect(apply).toHaveBeenLastCalledWith(null);
  });

  it('parses comma decimals and flags very low or high values', () => {
    expect(parseSlippageText(' 0,75 ')).toBe(0.75);
    expect(parseSlippageText('2.')).toBeNull();
    expect(parseSlippageText('1.234')).toBeNull();
    expect(slippageWarningOf(0.01)).toMatch(/may fail/);
    expect(slippageWarningOf(5.5)).toMatch(/front-run/);
    expect(slippageWarningOf(1)).toBeUndefined();
    expect(slippageWarningOf(null)).toBeUndefined();
  });
});
