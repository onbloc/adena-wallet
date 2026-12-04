import { screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';

import { SettingsGroup, SettingsRow } from '../../../../src/components/pages/settings/settings-group';
import { renderPage } from './render-page';

const topBorder = (testID: string): number | undefined => {
  const wrapper = screen.getByTestId(testID).parent;

  return StyleSheet.flatten(wrapper?.props.style)?.borderTopWidth as number | undefined;
};

const hiddenRow = false as boolean;

describe('SettingsGroup', () => {
  it('draws hairlines only between rows, skipping rows that are not rendered', async () => {
    await renderPage(
      <SettingsGroup title='Preferences'>
        <SettingsRow label='First' onPress={jest.fn()} testID='first' />
        {hiddenRow && <SettingsRow label='Hidden' onPress={jest.fn()} testID='hidden' />}
        <SettingsRow label='Last' onPress={jest.fn()} testID='last' />
      </SettingsGroup>,
    );

    expect(topBorder('first')).toBeFalsy();
    expect(topBorder('last')).toBe(StyleSheet.hairlineWidth);
  });
});
