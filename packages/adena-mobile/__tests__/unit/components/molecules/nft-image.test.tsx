import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { NftImage, PopoverMenu } from '../../../../src/components/molecules';
import { clearLoadedSvgsForTest, loadSvg } from '../../../../src/components/molecules/nft-image/remote-svg-cache';
import { FakeSvgServer, installFakeSvgServer } from '../../../helpers/fake-svg-server';
import { anchorPopovers } from '../../../helpers/popover';

jest.mock('react-native-svg', () => {
  const { View } = jest.requireActual('react-native');
  // Exposes the drawn document's root id; the real parser runs, so the checks match what draws.
  const SvgAst = ({ ast }: { ast: { props: { id?: string } } }) => <View testID='svg-xml' svgId={ast.props.id} />;
  const { parse } = jest.requireActual('react-native-svg');

  return { __esModule: true, default: View, SvgAst, parse };
});

type Deferred = { resolve: (xml: string) => void; reject: () => void };

// Remote SVGs are fetched by NftImage itself; each request waits until the test settles it.
const pendingRequests = (server: FakeSvgServer) => ({
  get: (uri: string): Deferred[] => server.requests(uri).map(request => ({ resolve: (xml: string) => request.respond(xml), reject: () => request.fail() })),
});

const settle = async (action: () => void): Promise<void> => {
  await act(async () => {
    action();

    for (let index = 0; index < 5; index++) {
      await Promise.resolve();
    }
  });
};

describe('NftImage', () => {
  let server: FakeSvgServer;
  let requests: ReturnType<typeof pendingRequests>;

  beforeEach(() => {
    clearLoadedSvgsForTest();
    server = installFakeSvgServer();
    requests = pendingRequests(server);
  });

  it('shows a skeleton while loading', async () => {
    await render(<NftImage uri='https://x.io/a.png' loading size={100} />);
    expect(screen.getByLabelText('Loading')).toBeTruthy();
  });

  it('draws an inline SVG, and falls back to the placeholder when it cannot be drawn', async () => {
    const view = await render(<NftImage uri={`data:image/svg+xml,${encodeURIComponent('<svg id="inline"/>')}`} placeholderLabel='Art' />);

    expect(screen.getByTestId('svg-xml').props.svgId).toBe('inline');

    await view.rerender(<NftImage uri={`data:image/svg+xml,${encodeURIComponent('<svg><g>')}`} placeholderLabel='Art' />);
    expect(screen.queryByTestId('svg-xml')).toBeNull();
    expect(screen.getByText('Art')).toBeTruthy();
  });

  it('draws a remote SVG once it is loaded', async () => {
    await render(<NftImage uri='https://x.io/a.svg' />);
    expect(screen.queryByTestId('svg-xml')).toBeNull();

    await settle(() => requests.get('https://x.io/a.svg')?.[0].resolve('<svg id="a"/>'));

    expect(screen.getByTestId('svg-xml').props.svgId).toBe('a');
  });

  it('falls back when a remote SVG fails to load', async () => {
    const { container } = await render(<NftImage uri='https://x.io/a.svg' placeholderLabel='Art' />);

    await settle(() => requests.get('https://x.io/a.svg')?.[0].reject());

    expect(screen.queryByTestId('svg-xml')).toBeNull();
    expect(container.queryAll(node => node.props.children === 'Art').length).toBeGreaterThan(0);
  });

  it('falls back when a loaded remote SVG is too complex to draw, and fetches it again on refresh', async () => {
    const uri = 'https://x.io/a.svg';
    const view = await render(<NftImage uri={uri} retryKey={0} />);

    await settle(() => requests.get(uri)?.[0].resolve(`<svg>${'<g/>'.repeat(20_000)}</svg>`));
    expect(screen.queryByTestId('svg-xml')).toBeNull();

    await view.rerender(<NftImage uri={uri} retryKey={1} />);
    expect(server.count()).toBe(2);
    await settle(() => requests.get(uri)?.[1].resolve('<svg id="fixed"/>'));

    expect(screen.getByTestId('svg-xml').props.svgId).toBe('fixed');
  });

  it('draws an already loaded remote SVG at once when mounted again, without fetching it again', async () => {
    const first = await render(<NftImage uri='https://x.io/a.svg' />);

    await settle(() => requests.get('https://x.io/a.svg')?.[0].resolve('<svg id="a"/>'));
    await first.unmount();

    await render(<NftImage uri='https://x.io/a.svg' />);

    expect(screen.getByTestId('svg-xml').props.svgId).toBe('a');
    expect(server.count()).toBe(1);
  });

  it.each([
    ['a blank body', '  \n '],
    ['markup without an svg root', '<html><body>Not found</body></html>'],
    ['broken markup', '<svg'],
    ['a truncated document', '<svg width="100" height="100">'],
    ['a document cut off inside a nested svg', '<svg><svg></svg>'],
    ['a document cut off in its text', '<svg><text>hel'],
  ])('treats a 200 with %s as a failed load and fetches it again on refresh', async (_case, body) => {
    const uri = 'https://x.io/a.svg';
    const { container, rerender } = await render(<NftImage uri={uri} retryKey={0} placeholderLabel='Art' />);

    await settle(() => requests.get(uri)?.[0].resolve(body));
    expect(screen.queryByTestId('svg-xml')).toBeNull();
    expect(container.queryAll(node => node.props.children === 'Art').length).toBeGreaterThan(0);

    await rerender(<NftImage uri={uri} retryKey={1} placeholderLabel='Art' />);
    expect(server.count()).toBe(2);
    await settle(() => requests.get(uri)?.[1].resolve('<svg id="fixed"/>'));

    expect(screen.getByTestId('svg-xml').props.svgId).toBe('fixed');
  });

  it('keeps the artwork of a shown image cached while many others load', async () => {
    await render(<NftImage uri='https://x.io/shown.svg' />);
    await settle(() => requests.get('https://x.io/shown.svg')?.[0].resolve('<svg id="shown"/>'));

    // Far more than the cache keeps for images no longer on screen.
    server.autoRespond('<svg/>');
    await act(async () => {
      await Promise.all(Array.from({ length: 50 }, (_, index) => loadSvg(`https://x.io/other-${index}.svg`)));
    });

    await render(<NftImage uri='https://x.io/shown.svg' />);

    expect(screen.getByTestId('svg-xml').props.svgId).toBe('shown');
    expect(server.count('https://x.io/shown.svg')).toBe(1);
  });

  it('lifts a long-pressed card with its artwork after many other SVGs loaded, without fetching it again', async () => {
    anchorPopovers();
    const { Pressable } = jest.requireActual('react-native');

    await render(
      <PopoverMenu
        items={[{ key: 'hide', label: 'Hide', onPress: jest.fn() }]}
        renderTrigger={open => (
          <Pressable testID='card' onLongPress={open}>
            <NftImage uri='https://x.io/card.svg' />
          </Pressable>
        )}
      />,
    );
    await settle(() => requests.get('https://x.io/card.svg')?.[0].resolve('<svg id="card"/>'));
    server.autoRespond('<svg/>');
    await act(async () => {
      await Promise.all(Array.from({ length: 50 }, (_, index) => loadSvg(`https://x.io/other-${index}.svg`)));
    });

    await fireEvent(screen.getByTestId('card'), 'longPress');

    const drawn = screen.getAllByTestId('svg-xml', { includeHiddenElements: true }).map(node => node.props.svgId);

    expect(drawn.filter(id => id === 'card')).toHaveLength(2);
    expect(server.count('https://x.io/card.svg')).toBe(1);
  });

  it('shares one request between copies mounted while it loads', async () => {
    await render(
      <>
        <NftImage uri='https://x.io/a.svg' />
        <NftImage uri='https://x.io/a.svg' />
      </>,
    );

    await settle(() => requests.get('https://x.io/a.svg')?.[0].resolve('<svg id="a"/>'));

    expect(server.count()).toBe(1);
    expect(screen.getAllByTestId('svg-xml')).toHaveLength(2);
  });

  it('falls back when a raster image fails', async () => {
    const { container } = await render(<NftImage uri='https://x.io/a.png' />);
    const images = () => container.queryAll(node => node.type === 'Image');

    expect(images()).toHaveLength(1);
    await fireEvent(images()[0], 'error');
    expect(images()).toHaveLength(0);
  });

  it('renders the placeholder for unsupported URIs', async () => {
    await render(<NftImage uri='ipfs://abc' />);
    await render(<NftImage />);
    expect(screen.queryByTestId('svg-xml')).toBeNull();
    expect(server.count()).toBe(0);
  });

  it('tries a new source after a failure, and a late result from the old source cannot affect it', async () => {
    const view = await render(<NftImage uri='https://x.io/a.svg' />);

    await view.rerender(<NftImage uri='https://x.io/b.svg' placeholderLabel='Art' />);
    await settle(() => requests.get('https://x.io/a.svg')?.[0].reject());
    expect(screen.queryByText('Art')).toBeNull();
    await settle(() => requests.get('https://x.io/b.svg')?.[0].resolve('<svg id="b"/>'));
    expect(screen.getByTestId('svg-xml').props.svgId).toBe('b');

    await view.rerender(<NftImage uri='https://x.io/broken.svg' placeholderLabel='Art' />);
    await settle(() => requests.get('https://x.io/broken.svg')?.[0].reject());
    expect(screen.queryByTestId('svg-xml')).toBeNull();
    expect(screen.getByText('Art')).toBeTruthy();
    await view.rerender(<NftImage uri='https://x.io/c.svg' />);
    await settle(() => requests.get('https://x.io/c.svg')?.[0].resolve('<svg id="c"/>'));
    expect(screen.getByTestId('svg-xml').props.svgId).toBe('c');
  });

  it('retries a failed source when the retry key changes', async () => {
    const uri = 'https://x.io/a.svg';
    const view = await render(<NftImage uri={uri} retryKey={0} />);

    await settle(() => requests.get(uri)?.[0].reject());
    expect(screen.queryByTestId('svg-xml')).toBeNull();
    await view.rerender(<NftImage uri={uri} retryKey={0} />);
    expect(server.count()).toBe(1);
    await view.rerender(<NftImage uri={uri} retryKey={1} />);
    await settle(() => requests.get(uri)?.[1].resolve('<svg id="a"/>'));
    expect(screen.getByTestId('svg-xml').props.svgId).toBe('a');
  });
});
