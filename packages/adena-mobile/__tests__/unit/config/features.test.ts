import { FEATURES } from '../../../src/config/features';

const loadFeatures = (os: 'ios' | 'android' | 'web'): typeof FEATURES => {
  let features = FEATURES;

  jest.isolateModules(() => {
    jest.doMock('react-native', () => ({ Platform: { OS: os } }));
    features = jest.requireActual<typeof import('../../../src/config/features')>('../../../src/config/features').FEATURES;
  });
  jest.dontMock('react-native');
  return features;
};

describe('FEATURES', () => {
  it('keeps atomone hidden by default', () => {
    expect(FEATURES.atomone).toBe(false);
  });

  it('turns swap on for Android only', () => {
    expect(loadFeatures('ios').swap).toBe(false);
    expect(loadFeatures('web').swap).toBe(false);
    expect(loadFeatures('android').swap).toBe(true);
  });
});
