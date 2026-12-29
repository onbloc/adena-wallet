import { addAiConsent, getAiSettings, keepAiConsents } from './ai-settings';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

describe('AI consent', () => {
  beforeEach(() => {
    installFakeChrome();
  });

  afterEach(removeFakeChrome);

  it('is dropped for every address that is not kept', async () => {
    await addAiConsent('g1a');
    await addAiConsent('g1b');
    await keepAiConsents(async () => ['g1b', 'g1c']);
    expect((await getAiSettings()).consents).toEqual(['g1b']);
  });

  it('loses nothing when an address agrees while another is removed', async () => {
    await addAiConsent('g1a');
    await Promise.all([addAiConsent('g1b'), keepAiConsents(async () => ['g1b']), addAiConsent('g1c')]);
    expect((await getAiSettings()).consents).toEqual(['g1b', 'g1c']);
  });
});
