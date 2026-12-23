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

describe('NftImage SVG references', () => {
  const inline = (xml: string): string => `data:image/svg+xml,${encodeURIComponent(xml)}`;

  it.each([
    ['a use of its own ancestor', '<svg viewBox="0 0 1 1"><g id="a"><use href="#a"/></g></svg>'],
    ['a use of itself', '<svg viewBox="0 0 1 1"><use id="a" xlink:href="#a"/></svg>'],
    ['uses that point at each other', '<svg viewBox="0 0 1 1"><defs><g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g></defs><use href="#a"/></svg>'],
    ['a pattern filled with itself', '<svg viewBox="0 0 1 1"><pattern id="p" width="1" height="1"><rect width="1" height="1" fill="url(#p)"/></pattern><rect width="1" height="1" fill="url(#p)"/></svg>'],
    ['a mask that masks its own content', '<svg viewBox="0 0 1 1"><mask id="m"><rect width="1" height="1" mask="url(#m)"/></mask><rect width="1" height="1" mask="url(#m)"/></svg>'],
    ['a clip path that clips itself through a use', '<svg viewBox="0 0 1 1"><clipPath id="c"><use href="#r"/></clipPath><rect id="r" width="1" height="1" clip-path="url(#c)"/></svg>'],
    ['a duplicate id that closes a cycle', '<svg viewBox="0 0 1 1"><rect id="a" width="1" height="1"/><g id="a"><use href="#a"/></g></svg>'],
  ])('shows the placeholder for %s', async (_case, xml) => {
    const { container } = await render(<NftImage uri={inline(xml)} placeholderLabel='Art' />);

    expect(drawn(container)).toBe(0);
    expect(placeholderShown()).toBe(true);
  });

  it('shows the placeholder for uses that multiply past the element limit', async () => {
    // 10 levels of 10 uses each: about 110 elements that would draw 10^10 times.
    let xml = '<g id="l0"><rect width="1" height="1"/></g>';

    for (let level = 1; level <= 10; level++) {
      xml += `<g id="l${level}">${`<use href="#l${level - 1}"/>`.repeat(10)}</g>`;
    }

    const { container } = await render(<NftImage uri={inline(`<svg viewBox="0 0 1 1"><defs>${xml}</defs><use href="#l10"/></svg>`)} placeholderLabel='Art' />);

    expect(drawn(container)).toBe(0);
    expect(placeholderShown()).toBe(true);
  });

  it('shows the placeholder for masks that multiply past the element limit', async () => {
    let xml = '<mask id="m0"><rect width="1" height="1"/></mask>';

    for (let level = 1; level <= 10; level++) {
      xml += `<mask id="m${level}">${`<rect width="1" height="1" mask="url(#m${level - 1})"/>`.repeat(10)}</mask>`;
    }

    const { container } = await render(<NftImage uri={inline(`<svg viewBox="0 0 1 1">${xml}<rect width="1" height="1" mask="url(#m10)"/></svg>`)} placeholderLabel='Art' />);

    expect(drawn(container)).toBe(0);
    expect(placeholderShown()).toBe(true);
  });

  it('shows the placeholder when thousands of references point at a duplicated id, without stalling', async () => {
    const xml = `<svg viewBox="0 0 1 1">${'<linearGradient id="g"/>'.repeat(4_000)}${'<rect width="1" height="1" fill="url(#g)"/>'.repeat(4_000)}</svg>`;
    const started = Date.now();
    const { container } = await render(<NftImage uri={inline(xml)} placeholderLabel='Art' />);

    expect(Date.now() - started).toBeLessThan(2_000);
    expect(drawn(container)).toBe(0);
    expect(placeholderShown()).toBe(true);
  });

  it.each([
    ['a symbol reused many times', `<svg viewBox="0 0 10 10"><symbol id="s">${'<rect width="1" height="1"/>'.repeat(20)}</symbol>${'<use href="#s"/>'.repeat(200)}</svg>`],
    ['one gradient shared by thousands of shapes', `<svg viewBox="0 0 10 10"><linearGradient id="g"><stop offset="0"/><stop offset="1"/></linearGradient>${'<rect width="1" height="1" fill="url(#g)"/>'.repeat(5_000)}</svg>`],
    ['a gradient that inherits from another', '<svg viewBox="0 0 1 1"><linearGradient id="base"><stop offset="0"/></linearGradient><linearGradient id="g" href="#base"/><rect width="1" height="1" fill="url(#g)"/></svg>'],
    ['a use of a missing id', '<svg viewBox="0 0 1 1"><use href="#missing"/></svg>'],
    ['a clip path defined inside the group it clips', '<svg viewBox="0 0 1 1"><g clip-path="url(#c)"><defs><clipPath id="c"><rect width="1" height="1"/></clipPath></defs><rect width="1" height="1"/></g></svg>'],
    ['a solid fill that looks like an id', '<svg viewBox="0 0 1 1"><g id="fff"><rect width="1" height="1" fill="#fff"/></g></svg>'],
  ])('still draws %s', async (_case, xml) => {
    const { container } = await render(<NftImage uri={inline(xml)} placeholderLabel='Art' />);

    expect(drawn(container)).toBe(1);
    expect(placeholderShown()).toBe(false);
  });
});

describe('NftImage remote SVG requests', () => {
  let server: FakeSvgServer;

  beforeEach(() => {
    clearLoadedSvgsForTest();
    server = installFakeSvgServer();
  });

  it('aborts a download no mounted image needs any more', async () => {
    const view = await render(<NftImage uri={URI} />);

    await act(async () => server.last(URI).head(200));
    await view.unmount();

    expect(server.last(URI).aborted).toBe(true);
  });

  it('keeps a shared download while one copy is still mounted', async () => {
    const first = await render(<NftImage uri={URI} />);
    const second = await render(<NftImage uri={URI} />);

    expect(server.count(URI)).toBe(1);
    await first.unmount();
    expect(server.last(URI).aborted).toBe(false);

    await act(async () => server.last(URI).respond('<svg viewBox="0 0 1 1"/>'));
    await flush();
    expect(drawn(second.container)).toBe(1);
  });

  it('starts over when an image mounts again right after its download was aborted', async () => {
    const first = await render(<NftImage uri={URI} />);

    await first.unmount();
    const second = await render(<NftImage uri={URI} />);

    expect(server.count(URI)).toBe(2);
    expect(server.requests(URI)[1].aborted).toBe(false);
    await act(async () => server.last(URI).respond('<svg viewBox="0 0 1 1"/>'));
    await flush();

    expect(drawn(second.container)).toBe(1);
  });

  it('downloads at most four SVGs at once and starts the next when one settles', async () => {
    const uris = Array.from({ length: 6 }, (_, index) => `https://evil.example/${index}.svg`);
    const { container } = await render(<>{uris.map(uri => <NftImage key={uri} uri={uri} />)}</>);

    expect(server.count()).toBe(4);

    await act(async () => server.last(uris[0]).respond('<svg viewBox="0 0 1 1"/>'));
    await flush();
    expect(server.count()).toBe(5);

    await act(async () => server.last(uris[1]).fail());
    await flush();
    expect(server.count()).toBe(6);

    for (const uri of uris.slice(2)) {
      await act(async () => server.last(uri).respond('<svg viewBox="0 0 1 1"/>'));
    }

    await flush();
    expect(drawn(container)).toBe(5);
  });

  it('never starts a queued download whose image unmounted, and gives its turn to the next', async () => {
    const uris = Array.from({ length: 6 }, (_, index) => `https://evil.example/${index}.svg`);
    const view = await render(<>{uris.map(uri => <NftImage key={uri} uri={uri} />)}</>);

    await view.rerender(<>{uris.filter((_, index) => index !== 4).map(uri => <NftImage key={uri} uri={uri} />)}</>);
    await act(async () => server.last(uris[0]).respond('<svg viewBox="0 0 1 1"/>'));
    await flush();

    expect(server.count(uris[4])).toBe(0);
    expect(server.count(uris[5])).toBe(1);
  });
});

describe('NftImage remote SVG deadline', () => {
  let server: FakeSvgServer;
  const uris = Array.from({ length: 6 }, (_, index) => `https://evil.example/${index}.svg`);

  beforeEach(() => {
    jest.useFakeTimers();
    clearLoadedSvgsForTest();
    server = installFakeSvgServer();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('counts the wait for a download slot, and never starts a queued download past its deadline', async () => {
    await render(<>{uris.map(uri => <NftImage key={uri} uri={uri} placeholderLabel='Art' />)}</>);
    expect(server.count()).toBe(4);

    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });
    await flush();

    expect(server.count()).toBe(4);
    expect(server.requests().every(request => request.aborted)).toBe(true);
    expect(screen.getAllByText('Art')).toHaveLength(6);
  });

  it('gives a download that waited in the queue only the rest of its budget', async () => {
    await render(<>{uris.map(uri => <NftImage key={uri} uri={uri} placeholderLabel='Art' />)}</>);

    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });
    await act(async () => server.last(uris[0]).respond('<svg viewBox="0 0 1 1"/>'));
    await flush();
    expect(server.count(uris[4])).toBe(1);

    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    await flush();
    expect(server.last(uris[4]).aborted).toBe(false);

    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
    await flush();
    expect(server.last(uris[4]).aborted).toBe(true);
  });

  it('frees the slot of a download that hit its deadline for the next one', async () => {
    await render(<>{uris.slice(0, 4).map(uri => <NftImage key={uri} uri={uri} />)}</>);

    await act(async () => {
      jest.advanceTimersByTime(14_000);
    });
    await render(<NftImage uri={uris[5]} />);
    expect(server.count(uris[5])).toBe(0);

    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
    await flush();

    expect(server.count(uris[5])).toBe(1);
  });
});

describe('NftImage SVG attribute types', () => {
  beforeEach(() => {
    clearLoadedSvgsForTest();
  });

  it('draws an inline SVG whose attributes the parser turned into numbers or booleans', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const svg = '<svg viewBox="0 0 10 10" preserveAspectRatio><defs><clipPath id="5"><rect width="1" height="1"/></clipPath></defs>'
      + '<rect width="1" height="1" fill="1" stroke="2" clipPath="5" mask="6" filter="7" marker-start="8" transform="9" opacity="0.5" fill-rule/>'
      + '<polygon points="1 2,3 4"/><use href="5" xlink:href="5"/></svg>';
    const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    const { container } = await render(<NftImage uri={uri} placeholderLabel='Art' />);

    await flush();

    expect(drawn(container)).toBe(1);
    expect(placeholderShown()).toBe(false);
    warn.mockRestore();
  });
});

describe('NftImage SVG path data', () => {
  beforeEach(() => {
    clearLoadedSvgsForTest();
  });

  const inline = (path: string): string => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg viewBox="0 0 10 10"><path d="${path}"/></svg>`)}`;

  it('shows the placeholder for path data the native parser would reject', async () => {
    for (const path of ['L0 0', 'M0 0 L1', '5', '0', 'M0 0 a1 1 0 2 0 1 1', 'M0 0 a1 1 0 1 ,1 5 5']) {
      const { container, unmount } = await render(<NftImage uri={inline(path)} placeholderLabel='Art' />);

      await flush();
      expect(drawn(container)).toBe(0);
      expect(placeholderShown()).toBe(true);
      await unmount();
    }
  });

  it('shows the placeholder for polygon and polyline points that make malformed path data', async () => {
    for (const shape of ['<polygon points="1"/>', '<polyline points="1 2 3"/>', '<polygon points="a b"/>', '<polyline points="1 2 e"/>']) {
      const uri = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg viewBox="0 0 10 10">${shape}</svg>`)}`;
      const { container, unmount } = await render(<NftImage uri={uri} placeholderLabel='Art' />);

      await flush();
      expect(drawn(container)).toBe(0);
      expect(placeholderShown()).toBe(true);
      await unmount();
    }
  });

  it('draws well-formed polygon and polyline points', async () => {
    const uri = `data:image/svg+xml;utf8,${encodeURIComponent('<svg viewBox="0 0 10 10"><polygon points="1,2 3,4 5,6"/><polyline points="1 2, 3 -4 5 6"/></svg>')}`;
    const { container } = await render(<NftImage uri={uri} placeholderLabel='Art' />);

    await flush();

    expect(drawn(container)).toBe(1);
    expect(placeholderShown()).toBe(false);
  });

  it('ignores an explicit d on a polygon or polyline, so it cannot replace the validated path', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    for (const shape of ['<polygon points="1,2 3,4 5,6" d="L0 0"/>', '<polyline points="1 2 3 4" d="M0 0 a1 1 0 2 0 1 1"/>', '<polygon d="L1"/>']) {
      const uri = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg viewBox="0 0 10 10">${shape}</svg>`)}`;
      const { container, unmount } = await render(<NftImage uri={uri} placeholderLabel='Art' />);

      await flush();
      expect(drawn(container)).toBe(1);
      expect(container.queryAll(node => node.type === 'RNSVGPath' && typeof node.props.d === 'string' && /L0 0|L1|a1 1 0 2/.test(node.props.d as string))).toHaveLength(0);
      await unmount();
    }

    warn.mockRestore();
  });

  it('draws well-formed path data', async () => {
    const { container } = await render(<NftImage uri={inline('M0 0h5v5H0z m1 1 2 2a1 1 0 00 1 1')} placeholderLabel='Art' />);

    await flush();

    expect(drawn(container)).toBe(1);
    expect(placeholderShown()).toBe(false);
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
