import { Random } from './random';

describe('Random.getBytes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the requested number of bytes', () => {
    expect(Random.getBytes(32)).toHaveLength(32);
    expect(Random.getBytes(32)).not.toEqual(Random.getBytes(32));
  });

  it('throws instead of falling back when Web Crypto is unavailable', () => {
    vi.stubGlobal('crypto', undefined);
    expect(() => Random.getBytes(32)).toThrow();
  });
});
