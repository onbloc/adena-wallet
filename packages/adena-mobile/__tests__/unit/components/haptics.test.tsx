import { fireEvent, render, screen } from '@testing-library/react-native';
import React, { ReactElement } from 'react';

import { Checkbox, Chip, Radio, Switch } from '../../../src/components/atoms';
import { ActionGrid, BottomNavigation, NftCard, NumericKeypad, RangeSelector, Tabs } from '../../../src/components/molecules';
import { HapticKind } from '../../../src/domain/haptics';
import { HapticsContext } from '../../../src/hooks/use-haptics';

const renderWithHaptics = (element: ReactElement) => {
  const play = jest.fn();

  return { play, rendered: render(<HapticsContext value={play}>{element}</HapticsContext>) };
};

describe('interactive controls play haptics', () => {
  it('ticks on switch toggles', async () => {
    const onValueChange = jest.fn();
    const { play, rendered } = renderWithHaptics(<Switch value={false} accessibilityLabel='Haptic touch' onValueChange={onValueChange} />);

    await rendered;
    await fireEvent.press(screen.getByRole('switch', { name: 'Haptic touch' }));
    expect(play).toHaveBeenCalledWith(HapticKind.SELECTION);
    expect(onValueChange).toHaveBeenCalledWith(true);
  });

  it('ticks on tab changes', async () => {
    const onSelect = jest.fn();
    const { play, rendered } = renderWithHaptics(<Tabs items={[{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }]} selected='a' onSelect={onSelect} />);

    await rendered;
    await fireEvent.press(screen.getByRole('tab', { name: 'B' }));
    expect(play).toHaveBeenCalledWith(HapticKind.SELECTION);
    expect(onSelect).toHaveBeenCalledWith('b');
  });

  it('taps on keypad keys', async () => {
    const onKeyPress = jest.fn();
    const { play, rendered } = renderWithHaptics(<NumericKeypad onKeyPress={onKeyPress} />);

    await rendered;
    await fireEvent.press(screen.getByLabelText('7'));
    expect(play).toHaveBeenCalledWith(HapticKind.IMPACT);
    expect(onKeyPress).toHaveBeenCalledWith('7');
  });

  it('ticks on navigation destinations and taps on the primary action', async () => {
    const onSelect = jest.fn();
    const onPress = jest.fn();
    const { play, rendered } = renderWithHaptics(
      <BottomNavigation items={[{ key: 'a', icon: 'home', label: 'Home' }]} selected='a' onSelect={onSelect} primaryAction={{ icon: 'globe', label: 'Explore', onPress }} />,
    );

    await rendered;
    await fireEvent.press(screen.getByRole('button', { name: 'Home' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Explore' }));
    expect(play.mock.calls).toEqual([[HapticKind.SELECTION], [HapticKind.IMPACT]]);
    expect(onSelect).toHaveBeenCalledWith('a');
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('ticks when a chip, radio or range option changes, not when re-pressing the selected one', async () => {
    const { play, rendered } = renderWithHaptics(
      <>
        <Chip label='Fast' onPress={jest.fn()} />
        <Chip label='Average' selected onPress={jest.fn()} />
        <Radio label='Light' selected={false} onSelect={jest.fn()} />
        <Radio label='Dark' selected onSelect={jest.fn()} />
        <RangeSelector options={['1D', '1W']} selected='1D' onSelect={jest.fn()} />
      </>,
    );

    await rendered;
    await fireEvent.press(screen.getByRole('button', { name: 'Average' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Dark' }));
    await fireEvent.press(screen.getByRole('tab', { name: '1D' }));
    expect(play).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Fast' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Light' }));
    await fireEvent.press(screen.getByRole('tab', { name: '1W' }));
    expect(play.mock.calls).toEqual([[HapticKind.SELECTION], [HapticKind.SELECTION], [HapticKind.SELECTION]]);
  });

  it('ticks on checkbox toggles', async () => {
    const onChange = jest.fn();
    const { play, rendered } = renderWithHaptics(<Checkbox label='Agree' value='off' onChange={onChange} />);

    await rendered;
    await fireEvent.press(screen.getByRole('checkbox'));
    expect(play).toHaveBeenCalledWith(HapticKind.SELECTION);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('taps on enabled action tiles only', async () => {
    const onSend = jest.fn();
    const { play, rendered } = renderWithHaptics(<ActionGrid items={[{ key: 'buy', label: 'Buy', icon: 'plus' }, { key: 'send', label: 'Send', icon: 'send', onPress: onSend }]} />);

    await rendered;
    await fireEvent.press(screen.getByRole('button', { name: 'Buy' }));
    expect(play).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(play).toHaveBeenCalledWith(HapticKind.IMPACT);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('taps when a long press opens the NFT menu', async () => {
    const onLongPress = jest.fn();
    const { play, rendered } = renderWithHaptics(<NftCard title='Gnome #1' onPress={jest.fn()} onLongPress={onLongPress} />);

    await rendered;
    await fireEvent.press(screen.getByRole('button', { name: 'Gnome #1' }));
    expect(play).not.toHaveBeenCalled();
    await fireEvent(screen.getByRole('button', { name: 'Gnome #1' }), 'longPress');
    expect(play).toHaveBeenCalledWith(HapticKind.IMPACT);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('stays silent without a provider', async () => {
    const onValueChange = jest.fn();

    await render(<Switch value accessibilityLabel='Haptic touch' onValueChange={onValueChange} />);
    await fireEvent.press(screen.getByRole('switch', { name: 'Haptic touch' }));
    expect(onValueChange).toHaveBeenCalledWith(false);
  });
});
