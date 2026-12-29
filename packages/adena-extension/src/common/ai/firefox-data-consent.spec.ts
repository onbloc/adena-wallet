import { watchDataConsentRemoved } from './firefox-data-consent';

describe('watchDataConsentRemoved', () => {
  let remove: (removed: { permissions?: string[]; data_collection?: string[] }) => void;
  const removeListener = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('browser', {
      permissions: {
        onRemoved: { addListener: (listener: typeof remove) => (remove = listener), removeListener },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'])(
    'tells when %s is removed',
    (category) => {
      const listener = vi.fn();
      watchDataConsentRemoved(listener);
      remove({ permissions: [], data_collection: [category] });
      expect(listener).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['another optional permission', { permissions: ['nativeMessaging'], data_collection: [] }],
    ['an event without data permissions', { permissions: ['nativeMessaging'] }],
    ['a data permission the AI does not use', { data_collection: ['technicalAndInteraction'] }],
  ])('says nothing of %s', (_name, removed) => {
    const listener = vi.fn();
    watchDataConsentRemoved(listener);
    remove(removed);
    expect(listener).not.toHaveBeenCalled();
  });

  it('stops listening', () => {
    const unwatch = watchDataConsentRemoved(vi.fn());
    unwatch();
    expect(removeListener).toHaveBeenCalledWith(remove);
  });
});
