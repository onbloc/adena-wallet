// A token's TokenURI is the image itself, inline JSON metadata, or the address of JSON metadata; the image
// to draw is only named inside the JSON. Every address here is untrusted: only https and image data URIs pass.

// What a metadata address answered: the JSON, or an image when the address was the image itself.
export type MetadataFetchResult = { json: unknown } | { image: true } | null;

export type MetadataFetcher = (url: string) => Promise<MetadataFetchResult>;

const MAX_INLINE_JSON_CHARS = 64 * 1024;
const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp|svg)(\?.*)?$/i;
const IPFS_GATEWAY = 'https://ipfs.io/ipfs/';

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

// ipfs:// becomes a gateway address; anything but https and image data is not drawn.
const toDisplayable = (uri: string): string | null => {
  const trimmed = uri.trim();

  if (/^ipfs:\/\//i.test(trimmed)) {
    const path = trimmed.slice('ipfs://'.length).replace(/^ipfs\//i, '');

    return path ? `${IPFS_GATEWAY}${path}` : null;
  }

  return /^https:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed) ? trimmed : null;
};

// The image a metadata object names: `image`, else inline SVG markup in `image_data`.
export const artworkOfMetadata = (metadata: unknown): string | null => {
  if (typeof metadata !== 'object' || metadata === null) {
    return null;
  }

  const { image, image_data: imageData, imageData: camelImageData } = metadata as Record<string, unknown>;
  const direct = text(image);

  if (direct) {
    return toDisplayable(direct);
  }

  const markup = text(imageData) ?? text(camelImageData);

  return markup?.startsWith('<') ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}` : null;
};

// `data:application/json[;charset=utf-8|;base64],payload`; invalid or oversized payloads read as no metadata.
const parseInlineJson = (uri: string): unknown => {
  const comma = uri.indexOf(',');

  if (comma === -1 || uri.length > MAX_INLINE_JSON_CHARS * 2) {
    return null;
  }

  try {
    const payload = uri.slice(comma + 1);
    const decoded = /;base64/i.test(uri.slice(0, comma)) ? atob(payload) : decodeURIComponent(payload);

    return decoded.length <= MAX_INLINE_JSON_CHARS ? JSON.parse(decoded) : null;
  }
  catch {
    return null;
  }
};

// The address of an image to draw for a TokenURI, or null when there is none.
export const resolveArtwork = async (uri: string, fetchMetadata: MetadataFetcher): Promise<string | null> => {
  const trimmed = uri.trim();

  if (/^data:image\//i.test(trimmed)) {
    return trimmed;
  }

  if (/^data:application\/json/i.test(trimmed)) {
    return artworkOfMetadata(parseInlineJson(trimmed));
  }

  const address = toDisplayable(trimmed);

  if (!address || address.startsWith('data:')) {
    return null;
  }

  // Looks like an image: draw it without a request. Anything else may be metadata naming the image.
  if (IMAGE_EXTENSION.test(address)) {
    return address;
  }

  const fetched = await fetchMetadata(address).catch(() => null);

  if (!fetched) {
    return null;
  }

  return 'image' in fetched ? address : artworkOfMetadata(fetched.json);
};
