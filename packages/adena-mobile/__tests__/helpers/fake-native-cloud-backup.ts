import { Spec } from '../../src/native/NativeAdenaCloudBackup';

// AdenaCloudBackup module over an in-memory cloud. Names in `syncing` are listed (iCloud metadata) but have no
// copy on this device yet, so the native remove has nothing to delete and resolves anyway.
export const createFakeNativeCloudBackup = () => {
  const files = new Map<string, string>();
  const syncing = new Set<string>();
  const native = {
    isAvailable: jest.fn(async () => true),
    signIn: jest.fn(async () => undefined),
    list: jest.fn(async () => [...files.keys()].map(name => ({ name, modifiedAt: 1_700_000_000_000 }))),
    read: jest.fn(async (name: string) => {
      const contents = files.get(name);

      if (contents === undefined) {
        throw Object.assign(new Error('missing'), { code: 'E_NOT_FOUND' });
      }

      return contents;
    }),
    write: jest.fn(async (name: string, contents: string) => {
      files.set(name, contents);
    }),
    remove: jest.fn(async (name: string) => {
      if (!syncing.has(name)) {
        files.delete(name);
      }
    }),
    uploadStatus: jest.fn(async () => 'uploaded'),
    getConstants: jest.fn(),
  } as unknown as jest.Mocked<Spec>;

  return { native, files, syncing };
};
