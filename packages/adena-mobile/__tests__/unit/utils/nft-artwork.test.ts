import { artworkOfMetadata, MetadataFetcher, MetadataFetchResult, resolveArtwork } from '../../../src/utils/nft-artwork';

// TokenURIs as the chain returns them for the three kinds of collection.
const SVG = 'data:image/svg+xml;base64,PHN2Zy8+';
const PINATA = 'https://gateway.pinata.cloud/ipfs/bafybeigmtb666tuycv35u4ak3dy6slqj4l42tgunz6boouvouwbg72s47q';
const INLINE_JSON = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify({ name: 'Bazaar Gens #0013', image: PINATA }))}`;
const GUARDIANS_JSON = 'https://guardians-genesis-assets.moonsu0706.workers.dev/release/6e6cda0e2e9de25b/metadata/2804.json';
const GUARDIANS_IMAGE = 'https://guardians-genesis-assets.moonsu0706.workers.dev/release/6e6cda0e2e9de25b/images/2804.png';

const never: MetadataFetcher = async () => {
  throw new Error('no request expected');
};

describe('resolveArtwork', () => {
  it('draws an image TokenURI as it is, without a request', async () => {
    await expect(resolveArtwork(SVG, never)).resolves.toBe(SVG);
    await expect(resolveArtwork('https://img.example/1.png?size=2', never)).resolves.toBe('https://img.example/1.png?size=2');
  });

  it('takes the image named by inline JSON metadata, plain or base64', async () => {
    await expect(resolveArtwork(INLINE_JSON, never)).resolves.toBe(PINATA);

    const base64 = `data:application/json;base64,${btoa(JSON.stringify({ image: 'ipfs://bafy123' }))}`;

    await expect(resolveArtwork(base64, never)).resolves.toBe('https://ipfs.io/ipfs/bafy123');
  });

  it('reads the image from the JSON a TokenURI address points to', async () => {
    const fetchMetadata = jest.fn<Promise<MetadataFetchResult>, [string]>(async () => ({ json: { name: 'Guardians #2804', image: GUARDIANS_IMAGE } }));

    await expect(resolveArtwork(GUARDIANS_JSON, fetchMetadata)).resolves.toBe(GUARDIANS_IMAGE);
    expect(fetchMetadata).toHaveBeenCalledWith(GUARDIANS_JSON);
  });

  it('draws an address with no image extension as the image when it answers with one', async () => {
    const address = 'https://cdn.example/nft/1';

    await expect(resolveArtwork(address, async () => ({ image: true }))).resolves.toBe(address);
  });

  it('returns nothing when the metadata cannot be read or names no usable image', async () => {
    await expect(resolveArtwork(GUARDIANS_JSON, async () => null)).resolves.toBeNull();
    await expect(resolveArtwork(GUARDIANS_JSON, never)).resolves.toBeNull();
    await expect(resolveArtwork(GUARDIANS_JSON, async () => ({ json: { image: 'javascript:alert(1)' } }))).resolves.toBeNull();
    await expect(resolveArtwork('data:application/json,%7Bnot%20json', never)).resolves.toBeNull();
  });

  it('never draws or requests an address that is not https', async () => {
    await expect(resolveArtwork('http://insecure.example/1.json', never)).resolves.toBeNull();
    await expect(resolveArtwork('file:///etc/passwd', never)).resolves.toBeNull();
    await expect(resolveArtwork('data:text/html,<script>1</script>', never)).resolves.toBeNull();
  });
});

describe('artworkOfMetadata', () => {
  it('prefers image and falls back to inline SVG markup in image_data', () => {
    expect(artworkOfMetadata({ image: PINATA, image_data: '<svg/>' })).toBe(PINATA);
    expect(artworkOfMetadata({ image_data: '<svg xmlns="http://www.w3.org/2000/svg"/>' }))
      .toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>')}`);
    expect(artworkOfMetadata({ image_data: 'not markup' })).toBeNull();
    expect(artworkOfMetadata(null)).toBeNull();
  });
});
