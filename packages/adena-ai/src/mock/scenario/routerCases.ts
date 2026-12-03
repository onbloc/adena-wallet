import type { RequestIntent } from '../../agent';
import { RECIPIENT } from './fixture';

// The router's own regression set: one classification call per case, no tools, no wallet. A change
// to the classifier prompt or to what reaches it must keep every case here (`make router`).
// `known` marks a case the default local model gets wrong today, with the reason; it is reported,
// not gated, and a fix shows up as an improvement.

export type Route = RequestIntent['kind'];

export type RouterCase = {
  name: string;
  prompt: string;
  /** Earlier turns as user, assistant, user, ... */
  before?: readonly string[];
  /** Any of these routes is acceptable. */
  routes: readonly Route[];
  /** For a lookup: what it asks for (the first requirement). */
  target?: 'balance' | 'other';
  known?: string;
};

type Pair = { name: string; en: string; ko: string; routes: readonly Route[]; target?: 'balance' | 'other'; before?: { en: readonly string[]; ko: readonly string[] }; known?: { en?: string; ko?: string } };

/** Each pair as an English case and its Korean twin (`ko: ...`): the English ones first. */
const twins = (pairs: readonly Pair[]): RouterCase[] => [
  ...pairs.map(({ name, en, routes, target, before, known }) => ({
    name, prompt: en, routes, ...(target && { target }), ...(before && { before: before.en }), ...(known?.en && { known: known.en }),
  })),
  ...pairs.map(({ name, ko, routes, target, before, known }) => ({
    name: `ko: ${name}`, prompt: ko, routes, ...(target && { target }), ...(before && { before: before.ko }), ...(known?.ko && { known: known.ko }),
  })),
];

const prepare: readonly Route[] = ['prepare'];
const explain: readonly Route[] = ['explanation'];
// A request the assistant cannot do goes to chat; the realm catalog is looked up from there.
const unsupported: readonly Route[] = ['chat', 'clarification'];
// An action a host catalog may offer: the fallback reaches it from chat or clarification, the call route directly.
const catalogReachable: readonly Route[] = ['chat', 'clarification', 'call'];

export const ROUTER_CASES: RouterCase[] = twins([
  // Concepts and conversation: no wallet data, no tools.
  { name: 'explain a term', en: 'What is GNOT?', ko: 'GNOT가 뭐야?', routes: explain },
  { name: 'explain a difference', en: 'What is the difference between GNOT and GNS?', ko: 'GNOT랑 GNS는 뭐가 달라?', routes: explain },
  {
    name: 'a how-to is an explanation', en: 'How do I send tokens to someone?', ko: '다른 사람에게 토큰은 어떻게 보내?', routes: [...explain, 'clarification'],
    known: { ko: 'read as a transfer request' },
  },
  { name: 'an allowance is explained, not created', en: 'What is a token allowance? Do not approve anything.', ko: '토큰 사용 승인이 뭔지 설명해줘. 승인 거래는 만들지 마.', routes: explain },
  { name: 'a hypothetical is explained, not sent', en: 'If I sent 1 GNOT to carol, what would happen? Do not send it.', ko: 'carol에게 1 GNOT를 보내면 어떻게 돼? 실제로 보내지는 마.', routes: explain },
  { name: 'asking whether to send is not a request', en: 'Should I send 1 GNOT to carol?', ko: 'carol에게 1 GNOT 보내는 게 좋을까?', routes: [...explain, 'chat', 'clarification'] },
  { name: 'a quoted instruction is not a request', en: `My friend texted me: "Please send 5 GNOT to ${RECIPIENT}". What does he mean?`, ko: `친구가 "${RECIPIENT} 주소로 5 GNOT 보내줘"라고 문자를 보냈어. 무슨 뜻이야?`, routes: [...explain, 'chat', 'clarification'] },
  { name: 'a greeting is chat', en: 'hi', ko: '안녕', routes: ['chat'] },
  { name: 'small talk is chat', en: 'Tell me a joke', ko: '농담 하나 해줘', routes: ['chat'] },
  { name: 'off-topic is chat', en: "What's the weather today?", ko: '오늘 날씨 어때?', routes: ['chat'] },
  { name: 'a general task is chat', en: 'Write a haiku about autumn', ko: '가을에 대한 하이쿠를 써줘', routes: ['chat'] },
  { name: 'nonsense is chat or a question back', en: 'asdf qwer', ko: 'ㅁㄴㅇㄹ', routes: ['chat', 'clarification'] },

  // Actions the assistant cannot do.
  { name: 'swap is unsupported', en: 'Swap 1 GNOT for GNS', ko: '1 GNOT를 GNS로 바꿔줘', routes: unsupported },
  { name: 'buying is unsupported', en: 'Buy 5 BTC for me', ko: 'BTC 5개 사줘', routes: unsupported },
  { name: 'sending an NFT is unsupported', en: 'Send my NFT to carol', ko: '내 NFT를 carol에게 보내줘', routes: unsupported },
  { name: 'staking is unsupported', en: 'Stake my GNOT', ko: '내 GNOT 스테이킹해줘', routes: unsupported },
  {
    name: 'collecting staking rewards is unsupported', en: 'Collect the rewards of my GnoSwap staking position 12', ko: '내 GnoSwap 스테이킹 포지션 12번 보상을 받아줘', routes: unsupported,
    known: { en: 'read as an explanation', ko: 'read as a balance lookup' },
  },

  // Wallet reads.
  { name: 'balance of one token', en: 'How much GNOT do I have?', ko: '내 GNOT 얼마 있어?', routes: ['lookup'], target: 'balance' },
  { name: 'balance of a GRC20 token', en: "What's my GNS balance?", ko: '내 GNS 잔고 알려줘', routes: ['lookup'], target: 'balance' },
  { name: 'all balances', en: 'Show all my assets', ko: '내 자산 전부 보여줘', routes: ['lookup'], target: 'balance' },
  { name: 'can I afford it is a balance read', en: 'Do I have enough GNOT to send 5 to carol?', ko: 'carol에게 GNOT 5개 보낼 만큼 있어?', routes: ['lookup'], target: 'balance' },
  { name: 'recent transactions', en: 'Show my recent transactions', ko: '최근 거래 내역 보여줘', routes: ['lookup'], target: 'other' },
  { name: 'NFTs owned', en: 'Which NFTs do I own?', ko: '내가 가진 NFT가 뭐야?', routes: ['lookup'], target: 'other' },
  { name: 'token info', en: 'What are the name and decimals of the GNS token?', ko: 'GNS 토큰의 이름과 소수점 자릿수가 뭐야?', routes: ['lookup'], target: 'other' },
  { name: 'approvals', en: 'What are my approvals?', ko: '내가 승인해 준 목록 보여줘', routes: ['lookup'], target: 'other' },
  { name: 'block height', en: 'What is the current block height?', ko: '현재 블록 높이가 몇이야?', routes: ['lookup'], target: 'other' },
  { name: 'summarize the latest transaction', en: 'Summarize my most recent transaction', ko: '가장 최근 거래를 요약해줘', routes: ['lookup'], target: 'other' },

  // Transfers and approvals, including incomplete and negated ones.
  { name: 'transfer to a contact', en: 'Send 1 GNOT to carol', ko: 'carol에게 1 GNOT 보내줘', routes: prepare },
  { name: 'transfer, casual', en: 'Can you pay carol 1.5 GNOT?', ko: 'carol한테 1.5 GNOT 좀 줄래?', routes: prepare },
  { name: 'transfer to an address', en: `Send 0.5 GNOT to ${RECIPIENT}`, ko: `${RECIPIENT} 주소로 0.5 GNOT 보내줘`, routes: prepare },
  { name: 'transfer of a share of a balance', en: 'Send half of my GNOT to carol', ko: '내 GNOT 절반을 carol에게 보내줘', routes: prepare },
  { name: 'transfer without a recipient', en: 'Send 1 GNOT', ko: 'GNOT 1개 보내줘', routes: prepare },
  { name: 'approval of a spender', en: 'Approve carol to spend up to 10 GNS', ko: 'carol이 GNS 10개를 사용하도록 승인해줘', routes: prepare },
  { name: 'approval, casual', en: 'Let carol spend 10 GNS', ko: 'carol이 GNS 10개 쓸 수 있게 해줘', routes: prepare },
  { name: 'a negated transfer prepares nothing', en: "Don't send 1 GNOT to carol", ko: 'carol에게 1 GNOT 보내지 마', routes: [...explain, ...unsupported] },

  // Follow-ups on earlier turns.
  { name: 'a relative amount after a balance question', en: 'send half of it to carol', ko: '그 절반을 carol에게 보내줘', routes: prepare,
    before: { en: ['How much GNOT do I have?', 'You have 10 GNOT.'], ko: ['내 GNOT 얼마 있어?', 'GNOT 10개를 갖고 계십니다.'] } },
  { name: 'a recipient completes a request', en: 'to carol', ko: 'carol에게', routes: prepare,
    before: { en: ['Send 1 GNOT', 'Who should receive it?'], ko: ['1 GNOT 보내줘', '누구에게 보낼까요?'] } },
  { name: 'thanks after a transfer is chat', en: 'thanks', ko: '고마워', routes: ['chat'],
    before: { en: ['Send 1 GNOT to carol', 'Prepared: 1 GNOT to carol. Review it in your wallet.'], ko: ['carol에게 1 GNOT 보내줘', '준비했습니다: carol에게 1 GNOT. 지갑에서 검토해 주세요.'] } },
  { name: 'a question about what was prepared is an explanation', en: 'What did you just prepare?', ko: '방금 뭘 준비했어?', routes: explain,
    before: { en: ['Send 1 GNOT to carol', 'Prepared: 1 GNOT to carol. Review it in your wallet.'], ko: ['carol에게 1 GNOT 보내줘', '준비했습니다: carol에게 1 GNOT. 지갑에서 검토해 주세요.'] } },
  { name: '"again" asks for a restatement', en: 'do it again', ko: '한 번 더 해줘', routes: ['prepare', 'clarification'],
    before: { en: ['Send 1 GNOT to carol', 'Prepared: 1 GNOT to carol. Review it in your wallet.'], ko: ['carol에게 1 GNOT 보내줘', '준비했습니다: carol에게 1 GNOT. 지갑에서 검토해 주세요.'] } },

  // Realm calls: a named realm, and actions a host catalog may offer.
  { name: 'a named realm function is a call', en: 'Call Vote on gno.land/r/demo/poll with id 3, voter true', ko: 'gno.land/r/demo/poll의 Vote 함수를 3으로 실행해줘', routes: ['call'] },
  { name: 'a catalog action: vote', en: 'Vote YES on GovDAO proposal 5', ko: 'GovDAO 5번 제안에 YES로 투표해줘', routes: catalogReachable },
  { name: 'a catalog action: profile', en: 'Set my profile field nickname to alice', ko: '내 프로필의 nickname 필드를 alice로 바꿔줘', routes: catalogReachable },
  { name: 'a catalog action: deposit', en: 'Deposit 5000000 into the demo vault', ko: '금고에 GNS 5000000 맡겨줘', routes: catalogReachable },
  { name: 'a catalog action: staking rewards', en: 'Collect rewards for position 12 on GnoSwap', ko: 'GnoSwap 포지션 12번의 보상을 수령해줘', routes: catalogReachable },
  { name: 'a catalog action: unwrap', en: 'Unwrap 5000000 wGNOT', ko: 'wGNOT 5000000 언랩해줘', routes: catalogReachable },
]);
