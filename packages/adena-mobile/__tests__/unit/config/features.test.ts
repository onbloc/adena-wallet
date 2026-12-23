import { FEATURES } from '../../../src/config/features';

const loadFeatures = (os: 'ios' | 'android'): typeof FEATURES => {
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

  it('turns swap off on iOS only', () => {
    expect(loadFeatures('ios').swap).toBe(false);
    expect(loadFeatures('android').swap).toBe(true);
  });
});
