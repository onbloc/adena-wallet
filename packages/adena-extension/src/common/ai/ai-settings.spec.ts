import { isAiAllowed } from './ai-settings';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

const OWNER = 'g1a';
const DATA = ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'];

describe('isAiAllowed', () => {
  let areas: ReturnType<typeof installFakeChrome>;

  const stubPermissions = (getAll: () => Promise<unknown>): void => {
    vi.stubGlobal('browser', { permissions: { getAll } });
  };

  beforeEach(() => {
    areas = installFakeChrome();
    areas.local.set('ADENA_AI_CONSENTS', [OWNER]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    removeFakeChrome();
  });

  it('allows a consented account where the browser has no such permissions', async () => {
    await expect(isAiAllowed(OWNER)).resolves.toBe(true);
  });

  it.each([
    ['a Firefox without this kind of permission', { permissions: [], origins: [] }],
    ['every data permission granted', { data_collection: DATA }],
  ])('allows a consented account with %s', async (_name, permissions) => {
    stubPermissions(async () => permissions);
    await expect(isAiAllowed(OWNER)).resolves.toBe(true);
  });

  it.each([
    ['all of them are', []],
    ['one of them is', DATA.slice(1)],
  ])('refuses once %s taken back', async (_name, granted) => {
    stubPermissions(async () => ({ data_collection: granted }));
    await expect(isAiAllowed(OWNER)).resolves.toBe(false);
  });

  it('rejects, which is not a yes, when the permissions cannot be read', async () => {
    stubPermissions(async () => {
      throw new Error('no');
    });
    await expect(isAiAllowed(OWNER)).rejects.toThrow('no');
  });

  it('refuses an account without a consent whatever the permissions say', async () => {
    stubPermissions(async () => {
      throw new Error('no');
    });
    await expect(isAiAllowed('g1b')).resolves.toBe(false);
  });
});
