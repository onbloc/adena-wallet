import { Account } from 'adena-module';

import { addAiConsent, getAiSettings, keepAiConsents } from './ai-settings';
import { aiTokenStore } from './ai-token-store';
import { pruneAiConsents } from './prune-ai-consents';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

describe('AI consent', () => {
  let areas: ReturnType<typeof installFakeChrome>;

  beforeEach(() => {
    areas = installFakeChrome();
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

  it('takes the sign-in of a removed account with it', async () => {
    const token = { accessToken: 'token', expiresAt: 1 };
    areas.session.set('ENCRYPTED_PASSWORD', 'x');
    await addAiConsent('g1a');
    await addAiConsent('g1b');
    await aiTokenStore.set('onyx-1|g1a|g1a', token);
    await aiTokenStore.set('staging|g1a|g1a', token);
    await aiTokenStore.set('onyx-1|g1b|g1b', token);

    await pruneAiConsents([{ type: 'HD_WALLET', getAddress: async () => 'g1b' } as unknown as Account], 'g');

    expect([...areas.session.keys()].sort()).toEqual(['ADENA_AI_TOKEN:onyx-1|g1b|g1b', 'ENCRYPTED_PASSWORD']);
  });
});
