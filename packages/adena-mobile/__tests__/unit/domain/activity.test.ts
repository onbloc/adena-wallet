import { ActivityDirection, ActivityFilterKind, ActivityStatus, ActivityType, isExchangeActivity } from '../../../src/domain/activity';

describe('activity enums', () => {
  it('exposes stable values', () => {
    expect(Object.values(ActivityType)).toEqual(['TRANSFER', 'TRANSFER_GRC721', 'ADD_PACKAGE', 'CONTRACT_CALL', 'MULTI_CONTRACT_CALL', 'SWAP', 'WRAP', 'UNWRAP']);
    expect(Object.values(ActivityStatus)).toEqual(['SUCCESS', 'FAIL']);
    expect(Object.values(ActivityDirection)).toEqual(['in', 'out', 'none']);
    expect(Object.values(ActivityFilterKind)).toEqual(['all', 'native', 'grc20']);
  });

  it('treats swaps and wraps as exchanges', () => {
    expect(Object.values(ActivityType).filter(isExchangeActivity)).toEqual(['SWAP', 'WRAP', 'UNWRAP']);
  });
});
