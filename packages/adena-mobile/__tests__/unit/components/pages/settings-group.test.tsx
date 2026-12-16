import { screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';

import { SettingsGroup, SettingsRow } from '../../../../src/components/pages/settings/settings-group';
import { renderPage } from './render-page';

const bottomBorder = (testID: string): number | undefined => {
  const wrapper = screen.getByTestId(testID).parent;

  return StyleSheet.flatten(wrapper?.props.style)?.borderBottomWidth as number | undefined;
};

const hiddenRow = false as boolean;

describe('SettingsGroup', () => {
  it('draws a hairline under every row but the last, skipping rows that are not rendered', async () => {
    await renderPage(
      <SettingsGroup title='Preferences'>
        <SettingsRow label='First' onPress={jest.fn()} testID='first' />
        <SettingsRow label='Last' onPress={jest.fn()} testID='last' />
        {hiddenRow && <SettingsRow label='Hidden' onPress={jest.fn()} testID='hidden' />}
      </SettingsGroup>,
    );

    expect(bottomBorder('first')).toBe(1);
    expect(bottomBorder('last')).toBeFalsy();
  });
});
