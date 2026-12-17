import { screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';

import { SettingsGroup, SettingsRow } from '../../../../src/components/pages/settings/settings-group';
import { renderPage } from './render-page';

const styleOf = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style);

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

    expect(styleOf('first').borderBottomColor).not.toBe('transparent');
    expect(styleOf('last').borderBottomColor).toBe('transparent');
  });

  it('gives each row a 44pt touch target with the hairline inside it, without hit slop', async () => {
    await renderPage(
      <SettingsGroup title='Preferences'>
        <SettingsRow label='First' onPress={jest.fn()} testID='first' />
        <SettingsRow label='Last' onPress={jest.fn()} testID='last' />
      </SettingsGroup>,
    );

    for (const testID of ['first', 'last']) {
      const style = styleOf(testID);
      // Top and bottom padding, the 22pt label line and the 1pt hairline.
      const height = Number(style.paddingTop) + 22 + Number(style.paddingBottom) + Number(style.borderBottomWidth);

      expect(height).toBeGreaterThanOrEqual(44);
      expect(screen.getByTestId(testID).props.hitSlop).toBeUndefined();
    }
  });
});
