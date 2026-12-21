import { isValidPathData } from '../../../src/utils/svg-path-data';

describe('isValidPathData', () => {
  it.each([
    '',
    'M0 0',
    'M0,0L10,10 20,20Z',
    'm 1 2 3 4 z m 5 6',
    'M10-20.5.5e-3 1E+2',
    'M0 0h5v5H0V0zM1 1',
    'M0 0C1 1 2 2 3 3 4 4 5 5 6 6S1 1 2 2Q1 1 2 2T3 3',
    'M0 0a1 1 0 00 5 5A2 2 0 1,1 4 4',
    '  M0 0\n\tL1 1  ',
  ])('accepts %j', (data) => {
    expect(isValidPathData(data)).toBe(true);
  });

  it.each([
    'L0 0',
    '0 0',
    'M',
    'M0',
    'M0 0 L',
    'M0 0 L1',
    'M0 0 z 1 1',
    'M0 0 X1 1',
    'M. 0',
    'M+ 0',
    'M1e 0',
    'M1e999 0',
    'M0 0 1e39 0',
    'M0 0 a1 1 0 2 0 1 1',
    'M0 0 a1 1 0 1',
    'M0 0 a1 1 0 0 0 1',
    'M0 0 a1 1 0 1 ,1 5 5',
    'M0 0 a1 1 0 1 1 ,5 5',
    'M0 0 a1 1 0 1 , 1 5 5',
    'M0 0 H1 2 V',
    'M0 0 L,1 1',
    'M0 0 1,,1',
    'M0 0 \u00a01 1',
  ])('rejects %j', (data) => {
    expect(isValidPathData(data)).toBe(false);
  });
});
