import { addAiConsent, getAiSettings, removeAiConsent } from './ai-settings';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

describe('AI consent', () => {
  beforeEach(() => {
    installFakeChrome();
  });

  afterEach(removeFakeChrome);

  it('is removed for one address only', async () => {
    await addAiConsent('g1a');
    await addAiConsent('g1b');
    await removeAiConsent('g1a');
    expect((await getAiSettings()).consents).toEqual(['g1b']);
  });

  it('loses nothing when an address agrees while another is removed', async () => {
    await addAiConsent('g1a');
    await Promise.all([addAiConsent('g1b'), removeAiConsent('g1a'), addAiConsent('g1c')]);
    expect((await getAiSettings()).consents).toEqual(['g1b', 'g1c']);
  });
});
