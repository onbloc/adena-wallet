import { act, render, screen } from '@testing-library/react-native';
import React from 'react';

import { NftImage, TokenImage } from '../../../../src/components/molecules';
import { clearLoadedSvgsForTest } from '../../../../src/components/molecules/nft-image/remote-svg-cache';
import { FakeSvgServer, installFakeSvgServer } from '../../../helpers/fake-svg-server';

// Real react-native-svg rendering: what reaches the native image views is what gets fetched.
const URI = 'https://evil.example/art.svg';
const LIMIT = 512 * 1024;
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

type HostNode = { type: string; props: Record<string, unknown> };

const flush = async (): Promise<void> => {
  await act(async () => {
    for (let index = 0; index < 5; index++) {
      await Promise.resolve();
    }
  });
};

const drawn = (container: { queryAll: (predicate: (node: HostNode) => boolean) => HostNode[] }): number =>
  container.queryAll(node => node.type === 'RNSVGSvgView').length;

const imageSources = (container: { queryAll: (predicate: (node: HostNode) => boolean) => HostNode[] }): unknown[] =>
  container.queryAll(node => node.type === 'RNSVGImage' || node.type === 'RNSVGFeImage').map(node => node.props.src ?? node.props.href);

const placeholderShown = (): boolean => screen.queryByText('Art') !== null;

describe('NftImage remote SVG limits', () => {
  let server: FakeSvgServer;

  beforeEach(() => {
    clearLoadedSvgsForTest();
    server = installFakeSvgServer();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('gives up on a download that never finishes, aborts it, and shows the placeholder', async () => {
    jest.useFakeTimers();
    await render(<NftImage uri={URI} placeholderLabel='Art' />);

    await act(async () => {
      server.last(URI).head(200);
      server.last(URI).chunk('<svg viewBox="0 0 1 1"><rect width="1" height="1"/>');
    });
    expect(placeholderShown()).toBe(false);

    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();

    expect(server.last(URI).aborted).toBe(true);
    expect(placeholderShown()).toBe(true);
  });

  it('falls back in every copy sharing a timed out download, and ignores data arriving after it', async () => {
    jest.useFakeTimers();
    const { container } = await render(
      <>
        <NftImage uri={URI} placeholderLabel='Art' />
        <NftImage uri={URI} placeholderLabel='Art' />
      </>,
    );

    expect(server.count(URI)).toBe(1);
    await act(async () => server.last(URI).head(200));
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();
    await act(async () => {
      server.last(URI).chunk('<svg viewBox="0 0 1 1"/>');
      server.last(URI).end();
    });
    await flush();

    expect(screen.getAllByText('Art')).toHaveLength(2);
    expect(drawn(container)).toBe(0);
  });

  it('keeps a finished download drawn after the deadline passes', async () => {
    jest.useFakeTimers();
    const { container } = await render(<NftImage uri={URI} placeholderLabel='Art' />);

    await act(async () => server.last(URI).respond('<svg viewBox="0 0 1 1"/>'));
    await flush();
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();

    expect(server.last(URI).aborted).toBe(false);
    expect(drawn(container)).toBe(1);
    expect(placeholderShown()).toBe(false);
  });

  it('retries a timed out download when the retry key changes', async () => {
    jest.useFakeTimers();
    const view = await render(<NftImage uri={URI} retryKey={0} placeholderLabel='Art' />);

    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();
    expect(placeholderShown()).toBe(true);

    await view.rerender(<NftImage uri={URI} retryKey={1} placeholderLabel='Art' />);
    expect(server.count(URI)).toBe(2);
    await act(async () => server.last(URI).respond('<svg viewBox="0 0 1 1"/>'));
    await flush();

    expect(drawn(view.container)).toBe(1);
  });

  it('aborts a body that streams past the size limit without a Content-Length, before it ends', async () => {
    const { container } = await render(<NftImage uri={URI} placeholderLabel='Art' />);
    const request = server.last(URI);
    const filler = `<!--${'x'.repeat(64 * 1024)}-->`;

    await act(async () => {
      request.head(200);
      request.chunk('<svg viewBox="0 0 1 1">');

      for (let index = 0; index < 10 && !request.aborted; index++) {
        request.chunk(filler);
      }
    });
    expect(request.aborted).toBe(true);

    await act(async () => {
      request.chunk('</svg>');
      request.end();
    });
    await flush();

    expect(drawn(container)).toBe(0);
    expect(placeholderShown()).toBe(true);
  });

  it('rejects a body larger than a lying Content-Length', async () => {
    const { container } = await render(<NftImage uri={URI} placeholderLabel='Art' />);
    const body = `<svg viewBox="0 0 1 1"><!--${'x'.repeat(LIMIT)}--></svg>`;

    await act(async () => server.last(URI).respond(body, 200, { 'Content-Length': '100' }));
    await flush();

    expect(drawn(container)).toBe(0);
    expect(placeholderShown()).toBe(true);
  });

  it('counts multi-byte characters by their encoded size', async () => {
    const { container } = await render(<NftImage uri={URI} placeholderLabel='Art' />);
    // Under the limit in characters, over it in bytes.
    const body = `<svg viewBox="0 0 1 1"><!--${'한'.repeat(LIMIT / 2)}--></svg>`;

    await act(async () => server.last(URI).respond(body));
    await flush();

    expect(drawn(container)).toBe(0);
    expect(placeholderShown()).toBe(true);
  });

  it('aborts as soon as the declared Content-Length is over the limit', async () => {
    const { container } = await render(<NftImage uri={URI} placeholderLabel='Art' />);

    await act(async () => server.last(URI).head(200, { 'Content-Length': String(LIMIT + 1) }));
    await flush();

    expect(server.last(URI).aborted).toBe(true);
    expect(drawn(container)).toBe(0);
    expect(placeholderShown()).toBe(true);
  });

  it('still draws an SVG just under the limit', async () => {
    const { container } = await render(<NftImage uri={URI} placeholderLabel='Art' />);
    const head = '<svg viewBox="0 0 1 1"><!--';
    const tail = '--></svg>';
    const body = `${head}${'x'.repeat(LIMIT - head.length - tail.length)}${tail}`;

    await act(async () => server.last(URI).respond(body, 200, { 'Content-Length': String(LIMIT) }));
    await flush();

    expect(drawn(container)).toBe(1);
    expect(placeholderShown()).toBe(false);
  });

  it('falls back on a non-2xx status and on a network failure', async () => {
    const other = 'https://evil.example/other.svg';

    await render(
      <>
        <NftImage uri={URI} placeholderLabel='Art' />
        <NftImage uri={other} placeholderLabel='Art' />
      </>,
    );
    await act(async () => server.last(URI).respond('<svg/>', 500));
    await act(async () => server.last(other).fail());
    await flush();

    expect(screen.getAllByText('Art')).toHaveLength(2);
  });

  it.each([
    ['href', '<image href="https://tracker.example/pixel.png" width="1" height="1"/>'],
    ['xlink:href', '<image xlink:href="https://tracker.example/pixel.png" width="1" height="1"/>'],
    ['a file URL', '<image href="file:///etc/hosts" width="1" height="1"/>'],
    ['a filter image', '<filter id="f"><feImage href="https://tracker.example/pixel.png"/></filter><rect filter="url(#f)" width="1" height="1"/>'],
  ])('does not load an external image referenced by %s inside a remote SVG', async (_case, inner) => {
    const { container } = await render(<NftImage uri={URI} placeholderLabel='Art' />);

    await act(async () => server.last(URI).respond(`<svg viewBox="0 0 1 1" xmlns:xlink="http://www.w3.org/1999/xlink">${inner}</svg>`));
    await flush();

    expect(drawn(container)).toBe(1);
    expect(JSON.stringify(imageSources(container))).not.toMatch(/tracker\.example|file:/);
  });

  it('keeps an embedded raster data image', async () => {
    const { container } = await render(<NftImage uri={URI} placeholderLabel='Art' />);

    await act(async () => server.last(URI).respond(`<svg viewBox="0 0 1 1"><image href="${PNG}" width="1" height="1"/></svg>`));
    await flush();

    expect(JSON.stringify(imageSources(container))).toContain(PNG);
  });

  it('does not load an external image inside an inline data: SVG', async () => {
    const xml = '<svg viewBox="0 0 1 1"><image href="https://tracker.example/pixel.png" width="1" height="1"/></svg>';
    const { container } = await render(<NftImage uri={`data:image/svg+xml,${encodeURIComponent(xml)}`} placeholderLabel='Art' />);

    expect(drawn(container)).toBe(1);
    expect(JSON.stringify(imageSources(container))).not.toMatch(/tracker\.example/);
  });

  it.each([
    ['inside a group', '<svg viewBox="0 0 1 1"><g>stray</g></svg>'],
    ['under the root', '<svg viewBox="0 0 1 1">stray</svg>'],
    ['inside a foreign object', '<svg viewBox="0 0 1 1"><foreignObject>stray</foreignObject></svg>'],
  ])('draws an SVG with stray text %s instead of crashing the screen', async (_case, xml) => {
    const { container } = await render(<NftImage uri={`data:image/svg+xml,${encodeURIComponent(xml)}`} placeholderLabel='Art' />);

    expect(drawn(container)).toBe(1);
  });

  it('keeps text inside text elements', async () => {
    const xml = '<svg viewBox="0 0 10 10"><text x="1" y="5">Hello<tspan>World</tspan></text></svg>';
    const { container } = await render(<NftImage uri={`data:image/svg+xml,${encodeURIComponent(xml)}`} />);

    expect(container.queryAll(node => node.props.content === 'Hello' || node.props.content === 'World')).toHaveLength(2);
  });

  it('shows the placeholder for an SVG nested too deeply', async () => {
    const depth = 2_000;
    const xml = `<svg viewBox="0 0 1 1">${'<g>'.repeat(depth)}<rect width="1" height="1"/>${'</g>'.repeat(depth)}</svg>`;

    await render(<NftImage uri={`data:image/svg+xml,${encodeURIComponent(xml)}`} placeholderLabel='Art' />);

    expect(placeholderShown()).toBe(true);
  });

  it('shows the placeholder for a remote SVG with too many elements', async () => {
    const { container } = await render(<NftImage uri={URI} placeholderLabel='Art' />);

    await act(async () => server.last(URI).respond(`<svg viewBox="0 0 1 1">${'<g/>'.repeat(30_000)}</svg>`));
    await flush();

    expect(drawn(container)).toBe(0);
    expect(placeholderShown()).toBe(true);
  });

  it('still draws a detailed SVG within the element limit', async () => {
    const { container } = await render(<NftImage uri={URI} placeholderLabel='Art' />);

    await act(async () => server.last(URI).respond(`<svg viewBox="0 0 64 64">${'<rect width="1" height="1"/>'.repeat(4_096)}</svg>`));
    await flush();

    expect(drawn(container)).toBe(1);
  });
});

describe('TokenImage remote SVG limits', () => {
  let server: FakeSvgServer;

  beforeEach(() => {
    clearLoadedSvgsForTest();
    server = installFakeSvgServer();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('falls back to the monogram when a remote SVG is too large', async () => {
    const { container } = await render(<TokenImage symbol='atom' imageUrl={URI} size={24} />);

    await act(async () => server.last(URI).respond(`<svg viewBox="0 0 1 1"><!--${'x'.repeat(LIMIT)}--></svg>`));
    await flush();

    expect(drawn(container)).toBe(0);
    expect(screen.getByText('A')).toBeTruthy();
  });

  it('falls back to the monogram when a remote SVG never finishes', async () => {
    jest.useFakeTimers();
    await render(<TokenImage symbol='atom' imageUrl={URI} size={24} />);

    await act(async () => server.last(URI).head(200));
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();

    expect(screen.getByText('A')).toBeTruthy();
  });

  it('does not load an external image inside a remote SVG logo', async () => {
    const { container } = await render(<TokenImage symbol='atom' imageUrl={URI} size={24} />);

    await act(async () => server.last(URI).respond('<svg viewBox="0 0 1 1"><image href="https://tracker.example/pixel.png" width="1" height="1"/></svg>'));
    await flush();

    expect(drawn(container)).toBe(1);
    expect(JSON.stringify(imageSources(container))).not.toMatch(/tracker\.example/);
  });

  it('draws a valid remote SVG logo at the requested size', async () => {
    const { container } = await render(<TokenImage symbol='atom' imageUrl={URI} size={24} />);

    await act(async () => server.last(URI).respond('<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'));
    await flush();

    const [svg] = container.queryAll(node => node.type === 'RNSVGSvgView');

    expect(svg).toBeTruthy();
    expect(screen.queryByText('A')).toBeNull();
  });
});
