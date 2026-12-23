import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { TokenImage } from '../../../../src/components/molecules';
import { clearLoadedSvgsForTest } from '../../../../src/components/molecules/nft-image/remote-svg-cache';
import { FakeSvgServer, installFakeSvgServer } from '../../../helpers/fake-svg-server';

jest.mock('react-native-svg', () => {
  const { View } = jest.requireActual('react-native');
  const SvgAst = ({ override }: { override: object }) => <View testID='svg-uri' {...override} />;
  const { parse } = jest.requireActual('react-native-svg');

  return { __esModule: true, default: View, SvgAst, parse };
});

const settle = async (action: () => void): Promise<void> => {
  await act(async () => {
    action();

    for (let index = 0; index < 5; index++) {
      await Promise.resolve();
    }
  });
};

describe('TokenImage', () => {
  let server: FakeSvgServer;

  beforeEach(() => {
    clearLoadedSvgsForTest();
    server = installFakeSvgServer();
  });

  it('uses the bundled icon first', async () => {
    const { container } = await render(<TokenImage symbol='GNOT' localIcon='gnot' imageUrl='https://x.io/a.png' />);

    expect(container.queryAll(node => node.type === 'Image')).toHaveLength(0);
    expect(screen.queryByText('G')).toBeNull();
  });

  it('falls back to the monogram when a remote SVG fails', async () => {
    await render(<TokenImage symbol='atom' imageUrl='https://x.io/a.svg' size={24} />);
    await settle(() => server.last('https://x.io/a.svg').fail());
    expect(screen.getByText('A')).toBeTruthy();
  });

  it('draws a remote SVG at the requested size', async () => {
    await render(<TokenImage symbol='atom' imageUrl='https://x.io/a.svg' size={24} />);
    await settle(() => server.last('https://x.io/a.svg').respond('<svg/>'));
    expect(screen.getByTestId('svg-uri').props).toMatchObject({ width: 24, height: 24 });
    expect(screen.queryByText('A')).toBeNull();
  });

  it('falls back to the monogram when a raster fails', async () => {
    const { container } = await render(<TokenImage symbol='foo' imageUrl='https://x.io/a.png' />);

    await fireEvent(container.queryAll(node => node.type === 'Image')[0], 'error');
    expect(screen.getByText('F')).toBeTruthy();
  });

  it('shows the unknown token art without a symbol', async () => {
    await render(<TokenImage symbol='' />);
    expect(screen.queryByText(/./)).toBeNull();
  });

  it('tries a new image URL after the previous one failed', async () => {
    const view = await render(<TokenImage symbol='GNS' imageUrl='https://x.io/a.svg' />);

    await settle(() => server.last('https://x.io/a.svg').respond('not an svg'));
    expect(screen.getByText('G')).toBeTruthy();
    await view.rerender(<TokenImage symbol='GNS' imageUrl='https://x.io/b.svg' />);
    await settle(() => server.last('https://x.io/b.svg').respond('<svg/>'));
    expect(screen.getByTestId('svg-uri')).toBeTruthy();
    expect(screen.queryByText('G')).toBeNull();
  });
});
