import { MetadataFetcher, MetadataFetchResult } from '../../utils/nft-artwork';

const MAX_METADATA_CHARS = 256 * 1024;
const TIMEOUT_MS = 8_000;

// Reads token metadata from an address chosen by a token's issuer: bounded in time and size, JSON only.
// An image answer stops after the headers; the caller draws that address as is.
export const fetchNftMetadata: MetadataFetcher = async (url): Promise<MetadataFetchResult> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json, image/*;q=0.5' },
      signal: controller.signal as unknown as RequestInit['signal'],
    });

    if (!response.ok) {
      return null;
    }

    if (/^image\//i.test(response.headers.get('content-type') ?? '')) {
      controller.abort();
      return { image: true };
    }

    // A header that already exceeds the bound saves reading the body; the body is checked as well.
    if (Number(response.headers.get('content-length')) > MAX_METADATA_CHARS) {
      return null;
    }

    const body = await response.text();

    return body.length <= MAX_METADATA_CHARS ? { json: JSON.parse(body) } : null;
  }
  catch {
    return null;
  }
  finally {
    clearTimeout(timer);
  }
};
