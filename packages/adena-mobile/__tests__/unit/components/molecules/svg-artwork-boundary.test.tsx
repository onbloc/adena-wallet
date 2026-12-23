import { act, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { NftImage } from '../../../../src/components/molecules';
import { clearLoadedSvgsForTest } from '../../../../src/components/molecules/nft-image/remote-svg-cache';
import { installFakeSvgServer } from '../../../helpers/fake-svg-server';

let mockRenderFails = true;

// A render error inside the untrusted drawing must stay in the artwork, as the placeholder.
jest.mock('react-native-svg', () => {
  const actual = jest.requireActual('react-native-svg');
  const ReactModule = jest.requireActual('react');

  return {
    ...actual,
    SvgAst: (props: object) => {
      if (mockRenderFails) {
        throw new Error('renderer failed');
      }

      return ReactModule.createElement(actual.SvgAst, props);
    },
  };
});

const SVG = '<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';

describe('NftImage SVG render errors', () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    mockRenderFails = true;
    clearLoadedSvgsForTest();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('shows the placeholder and leaves the rest of the screen alone', async () => {
    const uri = `data:image/svg+xml;utf8,${encodeURIComponent(SVG)}`;

    await render(
      <>
        <Text>Screen</Text>
        <NftImage uri={uri} placeholderLabel='Art' />
      </>,
    );

    expect(screen.getByText('Screen')).toBeTruthy();
    expect(screen.getByText('Art')).toBeTruthy();
  });

  it('fetches a remote SVG again on retry after it failed to draw', async () => {
    const server = installFakeSvgServer();
    const uri = 'https://host.example/art.svg';
    const view = await render(<NftImage uri={uri} retryKey={1} placeholderLabel='Art' />);

    await act(async () => server.last(uri).respond(SVG));
    expect(screen.getByText('Art')).toBeTruthy();
    expect(server.count(uri)).toBe(1);

    mockRenderFails = false;
    await view.rerender(<NftImage uri={uri} retryKey={2} placeholderLabel='Art' />);
    expect(server.count(uri)).toBe(2);

    await act(async () => server.last(uri).respond(SVG));
    expect(screen.queryByText('Art')).toBeNull();
    expect(view.container.queryAll(node => node.type === 'RNSVGSvgView')).toHaveLength(1);
  });
});
