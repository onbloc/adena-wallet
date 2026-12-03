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
    examples: { en: ['Vote YES on GovDAO proposal 5'], ko: ['GovDAO 5번 제안에 YES로 투표해줘'] },
  },
  {
    id: 'profile_set_text', title: 'Set a text field of your profile', description: 'Sets one text field of your on-chain profile, such as a nickname or bio.',
    path: 'gno.land/r/demo/profile', func: 'SetStringField',
    params: [{ name: 'field', type: 'string', hint: 'the field name, e.g. nickname' }, { name: 'value', type: 'string', hint: 'the new text' }],
    keywords: ['profile', 'nickname', 'bio', '프로필', '닉네임'],
    examples: { en: ['Set my profile field nickname to alice'], ko: ['내 프로필의 nickname 필드를 alice로 바꿔줘'] },
  },
  {
    id: 'staker_collect_reward', title: 'Collect GnoSwap staking rewards', description: 'Collects the staking rewards of one of your GnoSwap positions.',
    path: 'gno.land/r/gnoswap/staker', func: 'CollectReward',
    params: [{ name: 'positionId', type: 'uint64', hint: 'the position number' }],
    keywords: ['reward', 'staking', 'stake', 'position', 'gnoswap', '보상', '스테이킹', '포지션'],
    examples: { en: ['Collect rewards for position 12 on GnoSwap'], ko: ['GnoSwap 포지션 12번의 보상을 수령해줘'] },
  },
  {
    id: 'wugnot_withdraw', title: 'Unwrap wGNOT into GNOT', description: 'Turns wrapped GNOT (wGNOT) back into GNOT.',
    path: 'gno.land/r/gnoland/wugnot', func: 'Withdraw',
    params: [{ name: 'amount', type: 'int64', hint: 'the amount in ugnot (6 decimals)' }],
    keywords: ['unwrap', 'wgnot', 'wrapped', 'withdraw', '언랩', '래핑'],
    examples: { en: ['Unwrap 5000000 wGNOT'], ko: ['wGNOT 5000000 언랩해줘'] },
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
  'gno.land/r/gnoswap/gns': [
    { name: 'Approve', signature: 'func Approve(cur realm, spender address, amount int64)' },
    { name: 'Transfer', signature: 'func Transfer(cur realm, to address, amount int64)' },
  ],
  'gno.land/r/demo/gnsvault': [
    { name: 'Deposit', signature: 'func Deposit(cur realm, amount int64)' },
  ],
  // The live staker lists 370 functions (about 45,000 characters): the fake serves a crowd of that size too.
  'gno.land/r/gnoswap/staker': [
    ...Array.from({ length: 369 }, (_, i) => ({ name: `Func${i}`, signature: `func Func${i}(cur realm, value int64)` })),
    { name: 'CollectReward', signature: 'func CollectReward(cur realm, positionId uint64) (string, string, map[string]int64, map[string]int64)' },
  ],
  'gno.land/r/gnoland/wugnot': [
    { name: 'Withdraw', signature: 'func Withdraw(cur realm, amount int64)' },
    { name: 'Deposit', signature: 'func Deposit(cur realm)' },
  ],
};

// A chain for the scenarios and the tests: an approval, then the call that needs it. The vault is a
// stand-in that does not exist on chain, so this catalog is never offered to the chat; only the
// approving function (the GNS realm's Approve) is the live one.
export const DEMO_VAULT_ADDRESS = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

export const MOCK_CHAIN_ACTIONS: readonly RealmAction[] = [
  {
    id: 'vault_allow', title: 'Allow the demo vault to use your GNS', description: 'Lets the demo vault take GNS from you; the first step of a deposit.',
    path: 'gno.land/r/gnoswap/gns', func: 'Approve',
    params: [{ name: 'spender', type: 'address', preset: DEMO_VAULT_ADDRESS }, { name: 'amount', type: 'int64', hint: 'the amount in base units' }],
    keywords: ['vault', 'deposit', 'allow', '금고', '예치'],
  },
  {
    id: 'vault_deposit', title: 'Deposit GNS into the demo vault', description: 'Moves the allowed GNS into the demo vault.',
    path: 'gno.land/r/demo/gnsvault', func: 'Deposit',
    params: [{ name: 'amount', type: 'int64', hint: 'the amount in base units' }],
    keywords: ['vault', 'deposit', '금고', '예치'],
    needs: 'vault_allow',
  },
];

export const MOCK_CHAIN_CATALOG = createRealmCatalog(MOCK_CHAIN_ACTIONS);
