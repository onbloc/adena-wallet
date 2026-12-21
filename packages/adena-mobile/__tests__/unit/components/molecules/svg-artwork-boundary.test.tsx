import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { NftImage } from '../../../../src/components/molecules';

// A render error inside the untrusted drawing must stay in the artwork, as the placeholder.
jest.mock('react-native-svg', () => ({
  ...jest.requireActual('react-native-svg'),
  SvgAst: () => {
    throw new Error('renderer failed');
  },
}));

describe('NftImage SVG render errors', () => {
  it('shows the placeholder and leaves the rest of the screen alone', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const uri = `data:image/svg+xml;utf8,${encodeURIComponent('<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>')}`;

    await render(
      <>
        <Text>Screen</Text>
        <NftImage uri={uri} placeholderLabel='Art' />
      </>,
    );

    expect(screen.getByText('Screen')).toBeTruthy();
    expect(screen.getByText('Art')).toBeTruthy();
    consoleError.mockRestore();
  });
});
