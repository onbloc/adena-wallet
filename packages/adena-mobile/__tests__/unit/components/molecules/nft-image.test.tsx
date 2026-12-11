import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { NftImage, PopoverMenu } from '../../../../src/components/molecules';
import { clearLoadedSvgsForTest, loadSvg } from '../../../../src/components/molecules/nft-image/remote-svg-cache';
import { anchorPopovers } from '../../../helpers/popover';

jest.mock('react-native-svg', () => {
  const { View } = jest.requireActual('react-native');
  const SvgUri = (props: object) => <View testID='svg-uri' {...props} />;
  const SvgXml = (props: object) => <View testID='svg-xml' {...props} />;
  // Like the real parser: no root yields null, broken markup throws.
  const parse = (xml: string) => {
    const source = xml.trim();

    if (!source) {
      return null;
    }

    if (!source.endsWith('>')) {
      throw new Error('Unclosed tag');
    }

    return { tag: /^<([a-zA-Z]+)/.exec(source)?.[1] ?? null };
  };

  return { __esModule: true, default: View, SvgUri, SvgXml, parse };
});

type Deferred = { resolve: (xml: string) => void; reject: () => void };

// Remote SVGs are fetched by NftImage itself; each call waits until the test settles it.
const mockFetch = (): Map<string, Deferred[]> => {
  const requests = new Map<string, Deferred[]>();

  global.fetch = jest.fn((uri: string) => new Promise((resolve, reject) => {
    const deferred = {
      resolve: (xml: string) => resolve({ ok: true, status: 200, text: async () => xml }),
      reject: () => reject(new Error('network')),
    };

    requests.set(uri, [...(requests.get(uri) ?? []), deferred]);
  })) as unknown as typeof fetch;

  return requests;
};

const settle = async (action: () => void): Promise<void> => {
  await act(async () => {
    action();
    await Promise.resolve();
  });
};

describe('NftImage', () => {
  let requests: Map<string, Deferred[]>;

  beforeEach(() => {
    clearLoadedSvgsForTest();
    requests = mockFetch();
  });

  it('shows a skeleton while loading', async () => {
    await render(<NftImage uri='https://x.io/a.png' loading size={100} />);
    expect(screen.getByLabelText('Loading')).toBeTruthy();
  });

  it('falls back to the placeholder when an inline SVG fails', async () => {
    await render(<NftImage uri={`data:image/svg+xml,${encodeURIComponent('<svg/>')}`} />);
    await fireEvent(screen.getByTestId('svg-xml'), 'error');
    expect(screen.queryByTestId('svg-xml')).toBeNull();
  });

  it('draws a remote SVG once it is loaded', async () => {
    await render(<NftImage uri='https://x.io/a.svg' />);
    expect(screen.queryByTestId('svg-xml')).toBeNull();

    await settle(() => requests.get('https://x.io/a.svg')?.[0].resolve('<svg id="a"/>'));

    expect(screen.getByTestId('svg-xml').props.xml).toBe('<svg id="a"/>');
  });

  it('falls back when a remote SVG fails to load', async () => {
    const { container } = await render(<NftImage uri='https://x.io/a.svg' placeholderLabel='Art' />);

    await settle(() => requests.get('https://x.io/a.svg')?.[0].reject());

    expect(screen.queryByTestId('svg-xml')).toBeNull();
    expect(container.queryAll(node => node.props.children === 'Art').length).toBeGreaterThan(0);
  });

  it('falls back when a loaded remote SVG cannot be drawn', async () => {
    await render(<NftImage uri='https://x.io/a.svg' />);
    await settle(() => requests.get('https://x.io/a.svg')?.[0].resolve('<svg id="undrawable"/>'));

    await fireEvent(screen.getByTestId('svg-xml'), 'error');

    expect(screen.queryByTestId('svg-xml')).toBeNull();
  });

  it('draws an already loaded remote SVG at once when mounted again, without fetching it again', async () => {
    const first = await render(<NftImage uri='https://x.io/a.svg' />);

    await settle(() => requests.get('https://x.io/a.svg')?.[0].resolve('<svg id="a"/>'));
    await first.unmount();

    await render(<NftImage uri='https://x.io/a.svg' />);

    expect(screen.getByTestId('svg-xml').props.xml).toBe('<svg id="a"/>');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('fetches a payload that could not be drawn again on refresh', async () => {
    const uri = 'https://x.io/a.svg';
    const view = await render(<NftImage uri={uri} retryKey={0} />);

    await settle(() => requests.get(uri)?.[0].resolve('<svg id="undrawable"/>'));
    await fireEvent(screen.getByTestId('svg-xml'), 'error');
    expect(screen.queryByTestId('svg-xml')).toBeNull();

    await view.rerender(<NftImage uri={uri} retryKey={1} />);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await settle(() => requests.get(uri)?.[1].resolve('<svg id="fixed"/>'));

    expect(screen.getByTestId('svg-xml').props.xml).toBe('<svg id="fixed"/>');
  });

  it.each([
    ['a blank body', '  \n '],
    ['markup without an svg root', '<html><body>Not found</body></html>'],
    ['broken markup', '<svg'],
  ])('treats a 200 with %s as a failed load and fetches it again on refresh', async (_case, body) => {
    const uri = 'https://x.io/a.svg';
    const { container, rerender } = await render(<NftImage uri={uri} retryKey={0} placeholderLabel='Art' />);

    await settle(() => requests.get(uri)?.[0].resolve(body));
    expect(screen.queryByTestId('svg-xml')).toBeNull();
    expect(container.queryAll(node => node.props.children === 'Art').length).toBeGreaterThan(0);

    await rerender(<NftImage uri={uri} retryKey={1} placeholderLabel='Art' />);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await settle(() => requests.get(uri)?.[1].resolve('<svg id="fixed"/>'));

    expect(screen.getByTestId('svg-xml').props.xml).toBe('<svg id="fixed"/>');
  });

  it('keeps the artwork of a shown image cached while many others load', async () => {
    await render(<NftImage uri='https://x.io/shown.svg' />);
    await settle(() => requests.get('https://x.io/shown.svg')?.[0].resolve('<svg id="shown"/>'));

    // Far more than the cache keeps for images no longer on screen.
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, text: async () => '<svg/>' })) as unknown as typeof fetch;
    await act(async () => {
      await Promise.all(Array.from({ length: 50 }, (_, index) => loadSvg(`https://x.io/other-${index}.svg`)));
    });

    await render(<NftImage uri='https://x.io/shown.svg' />);

    expect(screen.getByTestId('svg-xml').props.xml).toBe('<svg id="shown"/>');
    expect(global.fetch).not.toHaveBeenCalledWith('https://x.io/shown.svg');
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
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, text: async () => '<svg/>' })) as unknown as typeof fetch;
    await act(async () => {
      await Promise.all(Array.from({ length: 50 }, (_, index) => loadSvg(`https://x.io/other-${index}.svg`)));
    });

    await fireEvent(screen.getByTestId('card'), 'longPress');

    const drawn = screen.getAllByTestId('svg-xml', { includeHiddenElements: true }).map(node => node.props.xml);

    expect(drawn.filter(xml => xml === '<svg id="card"/>')).toHaveLength(2);
    expect(global.fetch).not.toHaveBeenCalledWith('https://x.io/card.svg');
  });

  it('shares one request between copies mounted while it loads', async () => {
    await render(
      <>
        <NftImage uri='https://x.io/a.svg' />
        <NftImage uri='https://x.io/a.svg' />
      </>,
    );

    await settle(() => requests.get('https://x.io/a.svg')?.[0].resolve('<svg id="a"/>'));

    expect(global.fetch).toHaveBeenCalledTimes(1);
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
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('tries a new source after a failure, and a late result from the old source cannot affect it', async () => {
    const view = await render(<NftImage uri='https://x.io/a.svg' />);

    await view.rerender(<NftImage uri='https://x.io/b.svg' />);
    await settle(() => requests.get('https://x.io/a.svg')?.[0].reject());
    await settle(() => requests.get('https://x.io/b.svg')?.[0].resolve('<svg id="b"/>'));
    expect(screen.getByTestId('svg-xml').props.xml).toBe('<svg id="b"/>');

    await fireEvent(screen.getByTestId('svg-xml'), 'error');
    expect(screen.queryByTestId('svg-xml')).toBeNull();
    await view.rerender(<NftImage uri='https://x.io/c.svg' />);
    await settle(() => requests.get('https://x.io/c.svg')?.[0].resolve('<svg id="c"/>'));
    expect(screen.getByTestId('svg-xml').props.xml).toBe('<svg id="c"/>');
  });

  it('retries a failed source when the retry key changes', async () => {
    const uri = 'https://x.io/a.svg';
    const view = await render(<NftImage uri={uri} retryKey={0} />);

    await settle(() => requests.get(uri)?.[0].reject());
    expect(screen.queryByTestId('svg-xml')).toBeNull();
    await view.rerender(<NftImage uri={uri} retryKey={0} />);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await view.rerender(<NftImage uri={uri} retryKey={1} />);
    await settle(() => requests.get(uri)?.[1].resolve('<svg id="a"/>'));
    expect(screen.getByTestId('svg-xml').props.xml).toBe('<svg id="a"/>');
  });
});
