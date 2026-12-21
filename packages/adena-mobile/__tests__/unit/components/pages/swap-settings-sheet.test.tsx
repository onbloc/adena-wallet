import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SwapSettingsSheet, SwapSettingsSheetProps } from '../../../../src/components/pages';
import { ColorScheme } from '../../../../src/domain/preferences';
import { themeColors } from '../../../../src/theme';
import { withScheme } from '../../../helpers/theme';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

const props = (overrides: Partial<SwapSettingsSheetProps> = {}): SwapSettingsSheetProps => ({
  visible: true,
  autoSlippage: true,
  autoSlippageLabel: '0.5%',
  slippageValueLabel: 'Auto · 0.5%',
  slippageText: '',
  onSelectAuto: jest.fn(),
  onSelectCustom: jest.fn(),
  onChangeSlippage: jest.fn(),
  onCommitSlippage: jest.fn(),
  onClose: jest.fn(),
  ...overrides,
});

const renderSheet = (overrides: Partial<SwapSettingsSheetProps> = {}, scheme: ColorScheme = 'light') =>
  render(withScheme(scheme, <SafeAreaProvider initialMetrics={metrics}><SwapSettingsSheet {...props(overrides)} /></SafeAreaProvider>));

describe('SwapSettingsSheet', () => {
  it('shows only the max slippage row with its saved value, and Close instead of Save or a deadline', async () => {
    const onClose = jest.fn();

    await renderSheet({ onClose });
    expect(screen.getByText('Swap settings')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Max slippage, Auto · 0.5%' })).toBeTruthy();
    ['Swap deadline', 'Save', 'Swap protection'].forEach(label => expect(screen.queryByText(label)).toBeNull());
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await renderSheet({ autoSlippage: false, slippageValueLabel: '1%' });
    expect(screen.getByRole('button', { name: 'Max slippage, 1%' })).toBeTruthy();
  });

  it('goes back to the rows from the editor and returns to them on reopen', async () => {
    const view = await renderSheet();

    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    expect(screen.getByText('Slippage Settings')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('swap-settings-back'));
    expect(screen.getByText('Swap settings')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    await view.rerender(withScheme('light', <SafeAreaProvider initialMetrics={metrics}><SwapSettingsSheet {...props({ visible: false })} /></SafeAreaProvider>));
    await view.rerender(withScheme('light', <SafeAreaProvider initialMetrics={metrics}><SwapSettingsSheet {...props()} /></SafeAreaProvider>));
    expect(screen.getByText('Swap settings')).toBeTruthy();
  });

  it('opens the slippage stepper with a decimal keyboard and the receive-at-least preview', async () => {
    await renderSheet({ autoSlippage: false, slippageText: '1', receiveAtLeastLabel: 'Receive at least 4.1 GNS' });

    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    expect(screen.getByText('Slippage Settings')).toBeTruthy();
    expect(screen.getByLabelText('Slippage (%)').props.keyboardType).toBe('decimal-pad');
    expect(screen.getByText('Receive at least 4.1 GNS')).toBeTruthy();
  });

  it('steps a custom value by 0.1 and starts from Auto when Auto is on', async () => {
    const onChangeSlippage = jest.fn();
    const onSelectCustom = jest.fn();

    await renderSheet({ onChangeSlippage, onSelectCustom });
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-increase'));
    expect(onSelectCustom).toHaveBeenCalledTimes(1);
    expect(onChangeSlippage).toHaveBeenLastCalledWith('0.6');

    await renderSheet({ autoSlippage: false, slippageText: '1', onChangeSlippage, onSelectCustom });
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-decrease'));
    expect(onChangeSlippage).toHaveBeenLastCalledWith('0.9');
    expect(onSelectCustom).toHaveBeenCalledTimes(1);
  });

  const pressStep = async (testID: string, slippageText: string, slippagePlaceholder?: string): Promise<jest.Mock> => {
    const onChangeSlippage = jest.fn();

    await renderSheet({ autoSlippage: false, slippageText, slippagePlaceholder, onChangeSlippage, initialView: 'slippage' });
    await fireEvent.press(screen.getByTestId(testID));

    return onChangeSlippage;
  };

  it.each([
    ['0.05', undefined, '0.01'],
    ['0.1', undefined, '0.01'],
    ['0.11', undefined, '0.01'],
    ['0.15', undefined, '0.05'],
    ['0.3', undefined, '0.2'],
    ['0.01', undefined, '0.01'],
    ['', '0.05', '0.01'],
    ['50', undefined, '49.9'],
    ['99', undefined, '50'],
  ])('decreases %p (placeholder %p) to %p, never above the current value', async (text, placeholder, expected) => {
    const onChangeSlippage = await pressStep('swap-settings-slippage-decrease', text, placeholder);

    expect(onChangeSlippage).toHaveBeenCalledTimes(1);
    expect(onChangeSlippage).toHaveBeenLastCalledWith(expected);
  });

  it.each(['0', '0.00', '0.005'])('leaves %p alone on decrease instead of raising it to the minimum', async (text) => {
    const onChangeSlippage = await pressStep('swap-settings-slippage-decrease', text);

    expect(onChangeSlippage).not.toHaveBeenCalled();
  });

  it.each([
    ['0', '0.1'],
    ['0.01', '0.11'],
    ['0.05', '0.15'],
    ['0.2', '0.3'],
    ['49.95', '50'],
    ['50', '50'],
  ])('increases %p to %p', async (text, expected) => {
    const onChangeSlippage = await pressStep('swap-settings-slippage-increase', text);

    expect(onChangeSlippage).toHaveBeenLastCalledWith(expected);
  });

  it.each(['50.5', '99'])('leaves %p alone on increase instead of lowering it to the maximum', async (text) => {
    const onChangeSlippage = await pressStep('swap-settings-slippage-increase', text);

    expect(onChangeSlippage).not.toHaveBeenCalled();
  });

  it('closes the whole sheet from the slippage editor', async () => {
    const onClose = jest.fn();

    await renderSheet({ receiveAtLeastLabel: 'Receive at least 4.1 GNS', onClose });
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    expect(screen.queryByText('Done')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stores the edited value when the editor is left by back, blur or submit, with the in-effect value as placeholder', async () => {
    const onCommitSlippage = jest.fn();

    await renderSheet({ onCommitSlippage, autoSlippage: false, slippageText: '', slippagePlaceholder: '1.00' });
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    expect(screen.getByLabelText('Slippage (%)').props.placeholder).toBe('1.00');
    await fireEvent(screen.getByLabelText('Slippage (%)'), 'blur');
    expect(onCommitSlippage).toHaveBeenCalledTimes(1);
    await fireEvent(screen.getByLabelText('Slippage (%)'), 'submitEditing');
    expect(onCommitSlippage).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Swap settings')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    await fireEvent.press(screen.getByTestId('swap-settings-back'));
    expect(onCommitSlippage).toHaveBeenCalledTimes(3);
  });

  it('keeps a high-slippage warning on the rows', async () => {
    await renderSheet({ autoSlippage: false, slippageValueLabel: '10%', slippageWarning: 'High slippage: your swap may be front-run and fill at a worse price.' });

    expect(screen.getByText(/may be front-run/)).toBeTruthy();
  });

  it('shows Auto in the stepper as plain text, without the accent pill', async () => {
    await renderSheet({ initialView: 'slippage' });

    expect(StyleSheet.flatten(screen.getByTestId('swap-settings-auto').props.style).backgroundColor).toBeUndefined();
    expect(screen.getByText('Auto')).toHaveStyle({ color: themeColors.light.text.primary });
    expect(screen.getByLabelText('Slippage (%)')).toHaveStyle({ fontSize: 56 });
  });

  it('turns Auto back on from the stepper', async () => {
    const onSelectAuto = jest.fn();

    await renderSheet({ autoSlippage: false, slippageText: '1', onSelectAuto });
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    await fireEvent.press(screen.getByTestId('swap-settings-auto'));
    expect(onSelectAuto).toHaveBeenCalledTimes(1);
  });
});
