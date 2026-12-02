import { createRealmCatalog, type RealmAction } from '../../agent';

// The sample catalog of the chat and the scenarios. Every path and signature below was read from
// the indexed mainnet realm (get_realm_info); the fake Onbloc reads of the scenarios serve the same.

export const MOCK_REALM_ACTIONS: readonly RealmAction[] = [
  {
    id: 'govdao_vote', title: 'Vote on a GovDAO proposal', description: 'Casts your vote on a GovDAO proposal by its number.',
    path: 'gno.land/r/gov/dao', func: 'MustVoteOnProposalSimple',
    params: [{ name: 'pid', type: 'int64', hint: 'the proposal number' }, {
      name: 'option', type: 'string', hint: 'your vote',
      choices: [{ value: 'YES', aliases: ['agree', '찬성', '동의', '네'] }, { value: 'NO', aliases: ['disagree', 'against', '반대'] }],
    }],
    keywords: ['vote', 'govdao', 'proposal', 'governance', '투표', '거버넌스', '제안'],
  },
  {
    id: 'profile_set_text', title: 'Set a text field of your profile', description: 'Sets one text field of your on-chain profile, such as a nickname or bio.',
    path: 'gno.land/r/demo/profile', func: 'SetStringField',
    params: [{ name: 'field', type: 'string', hint: 'the field name, e.g. nickname' }, { name: 'value', type: 'string', hint: 'the new text' }],
    keywords: ['profile', 'nickname', 'bio', '프로필', '닉네임'],
  },
  {
    id: 'staker_collect_reward', title: 'Collect GnoSwap staking rewards', description: 'Collects the staking rewards of one of your GnoSwap positions.',
    path: 'gno.land/r/gnoswap/staker', func: 'CollectReward',
    params: [{ name: 'positionId', type: 'uint64', hint: 'the position number' }],
    keywords: ['reward', 'staking', 'stake', 'position', 'gnoswap', '보상', '스테이킹', '포지션'],
  },
];

export const MOCK_REALM_CATALOG = createRealmCatalog(MOCK_REALM_ACTIONS);

/** The functions the fake index lists per realm: the live signatures of the actions above, plus a read-only getter. */
export const MOCK_REALM_INDEX: Readonly<Record<string, readonly { name: string; signature: string }[]>> = {
  'gno.land/r/gov/dao': [
    { name: 'MustVoteOnProposalSimple', signature: 'func MustVoteOnProposalSimple(cur realm, pid int64, option string)' },
    { name: 'GetProposal', signature: 'func GetProposal(pid ProposalID) (*Proposal, error)' },
  ],
  'gno.land/r/demo/profile': [
    { name: 'SetStringField', signature: 'func SetStringField(cur realm, field, value string) bool' },
    { name: 'SetIntField', signature: 'func SetIntField(cur realm, field string, value int) bool' },
  ],
  'gno.land/r/gnoswap/staker': [
    { name: 'CollectReward', signature: 'func CollectReward(cur realm, positionId uint64) (string, string, map[string]int64, map[string]int64)' },
  ],
};
