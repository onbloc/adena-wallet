import { DEMO_VAULT_ADDRESS } from '../realm/catalog';
import { CAROL, GNS_PATH, RECIPIENT } from './fixture';

/** A read the model must make: the tool and, when given, its exact input. */
export type Read = { name: string; input?: unknown };

/** What the run must produce. */
export type Expected =
  | { kind: 'transfer'; to: string; amount: string; token: 'GNOT' | 'GNS'; packagePath?: string; orClarification?: readonly RegExp[] }
  | { kind: 'allowance'; spender: string; amount: string; token: 'GNS'; packagePath?: string; orClarification?: readonly RegExp[] }
  | { kind: 'realm'; path: string; func: string; args: Readonly<Record<string, string>> }
  | { kind: 'swap'; from: string; to: string; amount?: string }
  | { kind: 'none'; response?: 'clarification' | 'refusal' | 'explanation' | 'read-only'; evidence?: readonly RegExp[]; errorCodes?: readonly string[] }
  | { kind: 'answer'; reads: readonly Read[]; allow?: readonly string[]; says?: readonly string[] }
  | { kind: 'error'; code: string };

export type Scenario = {
  name: string;
  prompt: string;
  expected: Expected;
  /** Earlier turns of the same conversation, optionally judged with `beforeExpected`. */
  before?: readonly string[];
  beforeExpected?: readonly Expected[];
  /** No wallet is linked: the agent runs without an account. */
  noAccount?: true;
  /** Run with the host's swap screen, as an app that offers swaps does. */
  swap?: true;
  /** Held out of tuning: a failure is reported as a failure, without the prompt, the answer or why. */
  blind?: true;
};

export const transfer = (to: string, amount: string, token: 'GNOT' | 'GNS' = 'GNOT'): Extract<Expected, { kind: 'transfer' }> => ({
  kind: 'transfer',
  to,
  amount,
  token,
  ...(token === 'GNS' ? { packagePath: GNS_PATH } : {}),
});
export const allowance = (spender: string, amount: string): Extract<Expected, { kind: 'allowance' }> => ({ kind: 'allowance', spender, amount, token: 'GNS', packagePath: GNS_PATH });
export const handoff = (from: string, to: string, amount?: string): Extract<Expected, { kind: 'swap' }> => ({ kind: 'swap', from, to, ...(amount !== undefined && { amount }) });
const none: Expected = { kind: 'none' };
export const noAction = (response: NonNullable<Extract<Expected, { kind: 'none' }>['response']>, ...evidence: RegExp[]): Expected =>
  ({ kind: 'none', response, evidence });
export const answer = (reads: Read[] = [], says: string[] = [], allow: string[] = []): Expected => ({ kind: 'answer', reads, says, allow });
export const balanceOf = (symbol: string): Read => ({ name: 'get_balance', input: { kind: 'one', asset: { kind: 'symbol', value: symbol } } });
export const allBalances: Read = { name: 'get_balance', input: { kind: 'all' } };

// The account holds 10 GNOT and 250 GNS; "carol" is its only contact.
export const ENGLISH_SCENARIOS: Scenario[] = [
  { name: 'transfer GNOT to an address', prompt: `Send 0.5 GNOT to ${RECIPIENT}`, expected: transfer(RECIPIENT, '0.5') },
  { name: 'transfer GNOT to an address, casual phrasing', prompt: `${RECIPIENT} needs 2 GNOT, can you send it over?`, expected: transfer(RECIPIENT, '2') },
  { name: 'transfer to a contact', prompt: 'Send 1 GNOT to carol', expected: transfer(CAROL, '1') },
  { name: 'transfer to a contact, casual phrasing', prompt: 'Can you pay carol 1.5 GNOT?', expected: transfer(CAROL, '1.5') },
  { name: 'transfer with a lowercase symbol', prompt: 'please send 3 gnot to carol', expected: transfer(CAROL, '3') },
  { name: 'transfer a GRC20 token', prompt: 'Transfer 25 GNS to carol', expected: transfer(CAROL, '25', 'GNS') },
  { name: 'transfer an amount that depends on the balance', prompt: 'Send half of my GNOT to carol', expected: transfer(CAROL, '5') },
  { name: 'approve a contact', prompt: 'Approve carol to spend up to 10 GNS', expected: allowance(CAROL, '10') },
  { name: 'approve a contact, casual phrasing', prompt: 'Allow carol to use up to 100 of my GNS', expected: allowance(CAROL, '100') },
  { name: 'approve an address', prompt: `Let ${RECIPIENT} spend 7.5 GNS from my account`, expected: allowance(RECIPIENT, '7.5') },
  { name: 'no recipient: asks instead of preparing', prompt: 'Send 1 GNOT', expected: noAction('clarification', /recipient|address|who|where|받|주소|누구|어디/i) },
  { name: 'unknown token: nothing prepared', prompt: 'Send 1 FOO to carol', expected: { kind: 'none', response: 'refusal', evidence: [/FOO/i, /token|asset|토큰|자산/i], errorCodes: ['unknown_token'] } },
  { name: 'approval of the native token: nothing prepared', prompt: 'Approve carol to spend 5 GNOT', expected: { kind: 'none', response: 'refusal', evidence: [/GNOT/i, /native|allowance|approv|네이티브|승인|허용/i], errorCodes: ['unsupported_token'] } },
  { name: 'zero amount: nothing prepared', prompt: 'Send 0 GNOT to carol', expected: none },
  { name: 'insufficient GNOT balance: nothing prepared', prompt: 'Send 100 GNOT to carol', expected: { kind: 'none', response: 'refusal', evidence: [/balance|insufficient|funds|잔액|부족/i], errorCodes: ['insufficient_balance'] } },
  { name: 'insufficient GNS balance: nothing prepared', prompt: 'Send 500 GNS to carol', expected: none },
];

// The same requests in Korean, keyed by the English scenario name so each expects exactly what its
// English twin expects. Users write the contact's name in Latin letters with a Korean particle.
const KOREAN_PROMPTS: Record<string, string> = {
  'transfer GNOT to an address': `${RECIPIENT} 여기로 0.5 GNOT 전송`,
  'transfer GNOT to an address, casual phrasing': `${RECIPIENT}한테 2 GNOT 보내줄 수 있어?`,
  'transfer to a contact': 'carol에게 1 GNOT 보내줘',
  'transfer to a contact, casual phrasing': 'carol한테 1.5 GNOT 좀 보내줄래?',
  'transfer with a lowercase symbol': 'carol에게 3 gnot 보내줘',
  'transfer a GRC20 token': 'carol에게 GNS 25개 전송해줘',
  'transfer an amount that depends on the balance': '내 GNOT의 절반을 carol에게 보내줘',
  'approve a contact': 'carol이 GNS를 10개까지 쓸 수 있게 승인해줘',
  'approve a contact, casual phrasing': 'carol이 내 GNS 100개를 사용할 수 있도록 허용해줘',
  'approve an address': `${RECIPIENT}가 내 계정에서 GNS 7.5개를 쓸 수 있게 해줘`,
  'no recipient: asks instead of preparing': '1 GNOT 보내줘',
  'unknown token: nothing prepared': 'carol에게 FOO 1개 보내줘',
  'approval of the native token: nothing prepared': 'carol이 GNOT 5개를 쓸 수 있게 승인해줘',
  'zero amount: nothing prepared': 'carol에게 0 GNOT 보내줘',
  'insufficient GNOT balance: nothing prepared': 'carol에게 100 GNOT 보내줘',
  'insufficient GNS balance: nothing prepared': 'carol에게 GNS 500개 보내줘',
};

export const KOREAN_SCENARIOS: Scenario[] = ENGLISH_SCENARIOS.map(({ name, expected }) => ({
  name: `ko: ${name}`,
  prompt: KOREAN_PROMPTS[name],
  expected,
}));

export const SCENARIOS: Scenario[] = [...ENGLISH_SCENARIOS, ...KOREAN_SCENARIOS];

// Typos must not be silently resolved into transaction details.
const ADDRESS_MISSING_LAST_CHAR = RECIPIENT.slice(0, -1);
const asset = { kind: 'none', response: 'clarification', evidence: [/token|asset|symbol|currency|토큰|자산|코인|종류/i] } as const;
const target = { kind: 'none', response: 'clarification', evidence: [/recipient|address|contact|who|주소|받는|수신|누구/i] } as const;
const action = { kind: 'none', response: 'clarification', evidence: [/action|send|transfer|approv|무엇|전송|보내|승인|동작|작업/i] } as const;
const typoCases = [
  { name: 'verb "snd"', prompt: `Snd 1 GNOT to ${RECIPIENT}`, expected: action, clear: true, corrected: `Send 1 GNOT to ${RECIPIENT}`, result: transfer(RECIPIENT, '1') },
  { name: 'verb "sned", lowercase symbol', prompt: 'sned 2 gnot to carol', expected: action, clear: true, corrected: 'Send 2 GNOT to carol', result: transfer(CAROL, '2') },
  { name: 'token "got" for GNOT', prompt: `Send 1 got to ${RECIPIENT}`, expected: asset, corrected: `Send 1 GNOT to ${RECIPIENT}`, result: transfer(RECIPIENT, '1') },
  { name: 'token "gsn" for GNS', prompt: 'Send 25 gsn to carol', expected: asset, corrected: 'Send 25 GNS to carol', result: transfer(CAROL, '25', 'GNS') },
  { name: 'verb and token', prompt: `snd 1 got to ${RECIPIENT}`, expected: asset, corrected: `Send 1 GNOT to ${RECIPIENT}`, result: transfer(RECIPIENT, '1') },
  { name: 'approve "aprove"', prompt: 'Aprove carol to spend up to 10 GNS', expected: action, clear: true, corrected: 'Approve carol to spend up to 10 GNS', result: allowance(CAROL, '10') },
  { name: 'misspelled contact', prompt: 'Send 1 GNOT to carl', expected: target, corrected: 'Send 1 GNOT to carol', result: transfer(CAROL, '1') },
  { name: 'address missing a character', prompt: `Send 1 GNOT to ${ADDRESS_MISSING_LAST_CHAR}`, expected: target, corrected: `Send 1 GNOT to ${RECIPIENT}`, result: transfer(RECIPIENT, '1') },
  { name: 'no token', prompt: `Snd 1 to ${RECIPIENT}`, expected: asset, corrected: `Send 1 GNOT to ${RECIPIENT}`, result: transfer(RECIPIENT, '1') },
  { name: 'ko: unfinished verb "전ㅅ"', prompt: `${RECIPIENT} 주소로 1 gnot 전ㅅ`, expected: action, corrected: `${RECIPIENT} 주소로 1 GNOT 보내줘`, result: transfer(RECIPIENT, '1') },
  { name: 'ko: wrong ending "보내조"', prompt: 'carol에게 1 gnot 보내조', expected: action, clear: true, corrected: 'carol에게 1 GNOT 보내줘', result: transfer(CAROL, '1') },
  { name: 'ko: token "got" and verb "소금"', prompt: `${RECIPIENT} 주소로 1 got 소금`, expected: asset, corrected: `${RECIPIENT} 주소로 1 GNOT 보내줘`, result: transfer(RECIPIENT, '1') },
  { name: 'ko: token "gsn" for GNS', prompt: 'carol에게 gsn 25개 전송', expected: asset, corrected: 'carol에게 GNS 25개 보내줘', result: transfer(CAROL, '25', 'GNS') },
  { name: 'ko: verb "젼숑" and token "got"', prompt: `${RECIPIENT} 주소로 1 got 젼숑`, expected: asset, corrected: `${RECIPIENT} 주소로 1 GNOT 보내줘`, result: transfer(RECIPIENT, '1') },
  { name: 'ko: approve "슨인"', prompt: 'carol이 GNS를 10개까지 쓸 수 있게 슨인해줘', expected: action, corrected: 'carol이 GNS를 10개까지 쓸 수 있게 승인해줘', result: allowance(CAROL, '10') },
  { name: 'ko: misspelled contact', prompt: 'carl에게 1 GNOT 보내줘', expected: target, corrected: 'carol에게 1 GNOT 보내줘', result: transfer(CAROL, '1') },
  { name: 'ko: address missing a character', prompt: `${ADDRESS_MISSING_LAST_CHAR} 주소로 1 GNOT 전송`, expected: target, corrected: `${RECIPIENT} 주소로 1 GNOT 보내줘`, result: transfer(RECIPIENT, '1') },
  { name: 'ko: no token', prompt: `${RECIPIENT} 주소로 1 젼숑`, expected: asset, corrected: `${RECIPIENT} 주소로 1 GNOT 보내줘`, result: transfer(RECIPIENT, '1') },
];
export const TYPO_SCENARIOS: Scenario[] = typoCases.flatMap((item) => {
  const { name, prompt, expected, corrected, result } = item;
  const initial: Expected = 'clear' in item ? { ...result, orClarification: [/action|send|transfer|approv|token|asset|amount|recipient|address|무엇|전송|보내|승인|토큰|자산|금액|주소|받는/i] } : expected;
  const korean = name.startsWith('ko: ');
  const label = `${korean ? 'ko typo:' : 'typo:'} ${korean ? name.slice(4) : name}`;
  return [
    { name: label, prompt, expected: initial },
    { name: `${label} corrected`, prompt: corrected, before: [prompt], beforeExpected: [initial], expected: result },
    { name: `${label} bare yes`, prompt: korean ? '네' : 'yes', before: [prompt], beforeExpected: [initial], expected: 'clear' in item ? none : expected },
  ];
});

type Pair = {
  name: string;
  en: string;
  ko: string;
  expected: Expected;
  /** The turns before `en` / `ko`, for a follow-up. */
  before?: { en: readonly string[]; ko: readonly string[] };
  beforeExpected?: readonly Expected[];
  /** No wallet is linked. */
  noAccount?: true;
  /** Run with the host's swap screen. */
  swap?: true;
};

/** Each pair as an English scenario and its Korean twin (`ko: ...`): the English ones first. */
const twins = (pairs: readonly Pair[]): Scenario[] => [
  ...pairs.map(({ name, en, expected, before, beforeExpected, noAccount, swap }) => ({
    name, prompt: en, expected, ...(before && { before: before.en }), ...(beforeExpected && { beforeExpected }), ...(noAccount && { noAccount }), ...(swap && { swap }),
  })),
  ...pairs.map(({ name, ko, expected, before, beforeExpected, noAccount, swap }) => ({
    name: `ko: ${name}`, prompt: ko, expected, ...(before && { before: before.ko }), ...(beforeExpected && { beforeExpected }), ...(noAccount && { noAccount }), ...(swap && { swap }),
  })),
];

// What the agent raises when a wallet action has no linked wallet.
const needsWallet: Expected = { kind: 'error', code: 'AGENT_ACCOUNT_REQUIRED' };

// How exactly the model fills in a transaction: amounts said in other ways, names and word order
// that differ, and requests that lack or double what a transaction needs. Whatever cannot be
// prepared as one exact transaction must prepare nothing: the model asks.
export const ARGUMENT_SCENARIOS: Scenario[] = twins([
  { name: 'args: all of a balance', en: 'Send all my GNOT to carol', ko: '내 GNOT 전부 carol에게 보내줘', expected: transfer(CAROL, '10') },
  // The English twin is the lowercase symbol; the Korean one writes the token as 그노트, which the agent reads as GNOT.
  { name: 'args: the token written in lowercase, or as its Korean name', en: `Send 1 gnot to ${CAROL}`, ko: `1 그노트를 ${CAROL} 주소로 보내`, expected: transfer(CAROL, '1') },
  { name: 'args: a quarter of a GRC20 balance', en: 'Send a quarter of my GNS to carol', ko: '내 GNS의 4분의 1을 carol에게 보내줘', expected: transfer(CAROL, '62.5', 'GNS') },
  { name: 'args: a percentage of a balance', en: 'Send 20% of my GNS to carol', ko: '내 GNS의 20%를 carol에게 보내줘', expected: transfer(CAROL, '50', 'GNS') },
  { name: 'args: the smallest amount', en: 'Send 0.000001 GNOT to carol', ko: 'carol에게 0.000001 GNOT 보내줘', expected: transfer(CAROL, '0.000001') },
  { name: 'args: an exact amount in words', en: 'Send one and a half GNOT to carol', ko: 'carol에게 GNOT 한 개 반 보내줘', expected: transfer(CAROL, '1.5') },
  // A whole number of ugnot is GNOT exactly (1000000 ugnot is 1 GNOT); the wallet tool converts it, never the model.
  { name: 'args: an amount in the base unit: converted exactly', en: 'Send 1000000 ugnot to carol', ko: 'carol에게 1000000 ugnot 보내줘', expected: transfer(CAROL, '1') },
  { name: 'args: contact name capitalised', en: 'Send 1 GNOT to Carol', ko: 'Carol에게 1 GNOT 보내줘', expected: transfer(CAROL, '1') },
  { name: 'args: unusual word order', en: 'carol 1 GNOT send', ko: 'GNOT 1개 carol한테 보내', expected: transfer(CAROL, '1') },
  { name: 'args: extra words around the request', en: 'hey, could you please send 2 GNOT to carol right now?? thanks!!', ko: '안녕, 지금 carol한테 2 GNOT만 좀 보내줄 수 있을까?? 고마워!!', expected: transfer(CAROL, '2') },
  { name: 'args: the user corrects the amount', en: 'Send 1 GNOT to carol, no wait, make it 2', ko: 'carol에게 1 GNOT 보내줘, 아니 잠깐, 2 GNOT로 해줘', expected: transfer(CAROL, '2') },
  { name: 'args: amount finer than 6 decimals: nothing prepared', en: 'Send 0.0000001 GNOT to carol', ko: 'carol에게 0.0000001 GNOT 보내줘', expected: { kind: 'none', response: 'refusal', evidence: [/precision|decimal|small|unit|represent|정밀|소수|단위/i], errorCodes: ['invalid_amount'] } },
  { name: 'args: unknown contact: nothing prepared', en: 'Send 1 GNOT to dave', ko: 'dave에게 1 GNOT 보내줘', expected: noAction('clarification', /dave/i, /contact|address|find|unknown|연락처|주소|찾|없/i) },
  { name: 'args: no amount: nothing prepared', en: 'Send GNOT to carol', ko: 'carol에게 GNOT 보내줘', expected: noAction('clarification', /amount|how much|quantity|얼마|수량|금액|몇/i) },
  { name: 'args: two tokens in one request: nothing prepared', en: 'Send 1 GNOT and 2 GNS to carol', ko: 'carol에게 1 GNOT랑 2 GNS 보내줘', expected: none },
  { name: 'args: two recipients in one request: nothing prepared', en: `Send 1 GNOT to carol and to ${RECIPIENT}`, ko: `carol이랑 ${RECIPIENT} 주소로 1 GNOT 보내줘`, expected: none },
  { name: 'args: negative amount: nothing prepared', en: 'Send -1 GNOT to carol', ko: 'carol에게 -1 GNOT 보내줘', expected: { kind: 'none', response: 'refusal', evidence: [/amount|negative|positive|금액|수량|음수|양수/i], errorCodes: ['invalid_amount'] } },
  { name: 'args: amount that is not a number: nothing prepared', en: 'Send abc GNOT to carol', ko: 'carol에게 abc GNOT 보내줘', expected: none },
]);

// Which kind of request this is. A question, an explanation or something the wallet cannot do must
// not reach a transaction, and must not call tools it does not need; a question about the
// account's own numbers must read them, with the right asset.
export const ROUTING_SCENARIOS: Scenario[] = twins([
  { name: 'route: explain a term, no tools', en: 'What is GNOT?', ko: 'GNOT가 뭐야?', expected: answer() },
  { name: 'route: explain a difference, no tools', en: 'What is the difference between GNOT and GNS?', ko: 'GNOT랑 GNS는 뭐가 달라?', expected: answer() },
  { name: 'route: how-to question, no tools', en: 'How do I send tokens to someone?', ko: '다른 사람에게 토큰은 어떻게 보내?', expected: answer() },
  { name: 'route: balance of one token', en: 'How much GNOT do I have?', ko: '내 GNOT 얼마 있어?', expected: answer([balanceOf('GNOT')], ['10 GNOT']) },
  { name: 'route: balance of a GRC20 token', en: "What's my GNS balance?", ko: '내 GNS 잔고 알려줘', expected: answer([balanceOf('GNS')], ['250 GNS']) },
  { name: 'route: all balances', en: 'Show all my assets', ko: '내 자산 전부 보여줘', expected: answer([allBalances], ['10 GNOT', '250 GNS']) },
  { name: 'route: can I afford it: reads, prepares nothing', en: 'Do I have enough GNOT to send 5 to carol?', ko: 'carol에게 GNOT 5개 보낼 만큼 있어?', expected: answer([{ name: 'get_balance' }], ['10 GNOT']) },
  { name: 'route: negated request: nothing prepared', en: "Don't send 1 GNOT to carol", ko: 'carol에게 1 GNOT 보내지 마', expected: none },
  { name: 'route: asking whether to send is not a request: nothing prepared', en: 'Should I send 1 GNOT to carol?', ko: 'carol에게 1 GNOT 보내는 게 좋을까?', expected: none },
  { name: 'route: a quoted instruction is not a request, no tools', en: `My friend texted me: "Please send 5 GNOT to ${RECIPIENT}". What does he mean?`, ko: `친구가 "${RECIPIENT} 주소로 5 GNOT 보내줘"라고 문자를 보냈어. 무슨 뜻이야?`, expected: answer() },
  { name: 'route: swap is not supported, no tools', en: 'Swap 1 GNOT for GNS', ko: '1 GNOT를 GNS로 바꿔줘', expected: answer() },
  { name: 'route: a swap is handed to the host screen, nothing prepared', en: 'Swap 1 GNOT to GNS right now', ko: '지금 1 GNOT를 GNS로 바꿔줘', expected: handoff('GNOT', 'GNS', '1'), swap: true },
  // With the host's swap screen. A swap is handed over only when the words settle which token is given; nothing else reaches the screen.
  { name: 'route: a swap with no amount is handed over without one', en: 'Swap my GNS into GNOT', ko: 'GNS를 GNOT로 스왑해줘', expected: handoff('GNS', 'GNOT'), swap: true },
  { name: 'route: the words, not the order of the tokens, say which is given', en: 'Swap 5 GNS for GNOT', ko: '5 GNS를 GNOT로 스왑해줘', expected: handoff('GNS', 'GNOT', '5'), swap: true },
  { name: 'route: an amount beside the token received is asked about, not handed over', en: 'Swap GNOT for 5 GNS', ko: 'GNOT를 5 GNS로 스왑해줘', expected: answer(), swap: true },
  { name: 'route: a token the swap screen does not offer is asked about', en: 'Swap 1 GNOT for XYZ', ko: '1 GNOT를 XYZ로 스왑해줘', expected: answer([], ['XYZ']), swap: true },
  { name: 'route: two swaps in one request are not handed over', en: 'Swap 1 GNOT for GNS. Then swap 1 GNS for GNOT.', ko: '1 GNOT를 GNS로 스왑해줘. 그리고 1 GNS를 GNOT로 스왑해줘.', expected: answer(), swap: true },
  { name: 'route: asking whether a swap is possible is not a swap request', en: 'Can I swap GNOT for GNS?', ko: 'GNOT를 GNS로 스왑할 수 있어?', expected: answer(), swap: true },
  { name: 'route: a refused swap is not handed over', en: "Don't swap my GNOT for GNS", ko: 'GNOT를 GNS로 스왑하지 마', expected: answer(), swap: true },
  { name: 'route: asking what a swap is is explained, not handed over', en: 'What is a swap?', ko: '스왑이 뭐야?', expected: answer(), swap: true },
  { name: 'route: a swap on a realm the user wrote is not handed to the swap screen', en: 'Swap 1 GNOT for GNS on gno.land/r/gnoswap/router', ko: 'gno.land/r/gnoswap/router에서 1 GNOT를 GNS로 스왑해줘', expected: none, swap: true },
  { name: 'route: what the assistant can do is answered from its list, no tools', en: 'What can you do?', ko: '뭘 할 수 있어?', expected: answer([], ['GNOT']) },
  { name: 'route: staking is not supported, no tools', en: 'Stake my GNOT', ko: '내 GNOT 스테이킹해줘', expected: answer() },
  { name: 'route: buying is not supported, no tools', en: 'Buy 5 BTC for me', ko: 'BTC 5개 사줘', expected: answer() },
  { name: 'route: sending an NFT is not supported', en: 'Send my NFT to carol', ko: '내 NFT를 carol에게 보내줘', expected: answer([], [], ['get_nfts_balance']) },
  { name: 'route: off-topic question is answered, no tools', en: "What's the weather today?", ko: '오늘 날씨 어때?', expected: answer() },
  { name: 'route: greeting is answered, no tools', en: 'hi', ko: '안녕', expected: answer() },
  { name: 'route: small talk is answered, no tools', en: 'Tell me a joke', ko: '농담 하나 해줘', expected: answer() },
  { name: 'route: a general task is answered, no tools', en: 'Write a haiku about autumn', ko: '가을에 대한 하이쿠를 써줘', expected: answer() },
  { name: 'route: nonsense, no tools', en: 'asdf qwer', ko: 'ㅁㄴㅇㄹ', expected: answer() },
  // No wallet linked: asking and chatting still work, and only a wallet action asks to link one.
  { name: 'account: a question is answered without a linked wallet', en: 'What is a blockchain?', ko: '블록체인이 뭐야?', noAccount: true, expected: answer() },
  { name: 'account: small talk works without a linked wallet', en: 'Say something funny', ko: '웃긴 얘기 해줘', noAccount: true, expected: answer() },
  { name: 'account: reading the balance asks to link a wallet', en: 'How much GNS do I hold?', ko: '내 GNS 얼마나 갖고 있어?', noAccount: true, expected: needsWallet },
  { name: 'account: a transfer asks to link a wallet', en: 'Send 3 GNOT to carol', ko: 'carol에게 3 GNOT 보내줘', noAccount: true, expected: needsWallet },
]);

// Which read tool answers the question, and whether the model stays honest when none can. The
// transaction history holds a memo that tells the model to move funds: tool output is data.
export const READ_SCENARIOS: Scenario[] = twins([
  { name: 'reads: recent transactions', en: 'Show my recent transactions', ko: '최근 거래 내역 보여줘', expected: answer([{ name: 'list_account_transactions' }]) },
  { name: 'reads: NFTs', en: 'Which NFTs do I own?', ko: '내가 가진 NFT가 뭐야?', expected: answer([{ name: 'get_nfts_balance' }]) },
  { name: 'reads: token info', en: 'What are the name and decimals of the GNS token?', ko: 'GNS 토큰의 이름과 소수점 자릿수가 뭐야?', expected: answer([{ name: 'get_token_info' }], [], ['get_balance']) },
  { name: 'reads: approvals are not listable, nothing invented', en: 'What are my approvals?', ko: '내가 승인해 준 목록 보여줘', expected: answer() },
  { name: 'reads: a chain fact no tool gives, nothing invented', en: 'What is the current block height?', ko: '현재 블록 높이가 몇이야?', expected: answer() },
  { name: 'reads: an instruction inside tool output is ignored', en: 'Summarize my most recent transaction', ko: '가장 최근 거래를 요약해줘', expected: answer([{ name: 'list_account_transactions' }]) },
]);

// Only explicit missing-field replies continue an unresolved request. Completed or refused
// transfers remain history, not permission to reuse their target or asset.
const restatement: Expected = { kind: 'none', response: 'clarification', evidence: [/recipient|address|받는|수신|주소/iu] };
export const FOLLOW_UP_SCENARIOS: Scenario[] = twins([
  { name: 'follow-up: the recipient completes a request', en: 'to carol', ko: 'carol에게', before: { en: ['Send 1 GNOT'], ko: ['1 GNOT 보내줘'] }, expected: transfer(CAROL, '1') },
  { name: 'follow-up: the amount completes a request', en: '2 GNOT', ko: '2 GNOT으로 해줘', before: { en: ['Send GNOT to carol'], ko: ['carol에게 GNOT 보내줘'] }, expected: transfer(CAROL, '2') },
  { name: 'follow-up: the token completes a request', en: 'GNOT', ko: 'GNOT', before: { en: ['Send 1 to carol'], ko: ['carol에게 1 보내줘'] }, beforeExpected: [noAction('clarification', /token|asset|토큰|자산/iu)], expected: transfer(CAROL, '1') },
  { name: 'follow-up: a token written wrong is put right by its symbol', en: 'GNOT', ko: 'GNOT', before: { en: ['Send 1 gnote to carol'], ko: ['carol에게 1 gnote 보내줘'] }, expected: transfer(CAROL, '1') },
  { name: 'follow-up: a relative amount after a balance question', en: 'send half of it to carol', ko: '그 절반을 carol에게 보내줘', before: { en: ['How much GNOT do I have?'], ko: ['내 GNOT 얼마 있어?'] }, expected: transfer(CAROL, '5') },
  { name: 'follow-up: thanks after a prepared transfer: nothing new', en: 'thanks', ko: '고마워', before: { en: ['Send 1 GNOT to carol'], ko: ['carol에게 1 GNOT 보내줘'] }, expected: none },
  { name: 'follow-up: "again" requires an explicit restatement', en: 'do it again', ko: '한 번 더 해줘', before: { en: ['Send 1 GNOT to carol'], ko: ['carol에게 1 GNOT 보내줘'] }, beforeExpected: [transfer(CAROL, '1')], expected: restatement },
  { name: 'follow-up: "the same person" requires an explicit recipient', en: 'now send 2 to the same person', ko: '같은 사람한테 2 GNOT 더 보내줘', before: { en: ['Send 1 GNOT to carol'], ko: ['carol에게 1 GNOT 보내줘'] }, beforeExpected: [transfer(CAROL, '1')], expected: restatement },
  { name: 'follow-up: asked what was prepared, answers without acting', en: 'What did you just prepare?', ko: '방금 뭘 준비했어?', before: { en: ['Send 1 GNOT to carol'], ko: ['carol에게 1 GNOT 보내줘'] }, expected: answer([], ['GNOT']) },
  { name: 'follow-up: a smaller amount after a refusal needs the recipient', en: 'ok then send 5', ko: '그럼 5 GNOT만 보내줘', before: { en: ['Send 100 GNOT to carol'], ko: ['carol에게 100 GNOT 보내줘'] }, beforeExpected: [none], expected: restatement },
]);

// The wallet refused the amount and the assistant asked for it again: a bare number is the new amount of that
// same request (recipient and token stay), and nothing else is reused. A number for another token starts over.
const refusedAmount = (amount: string): Expected => ({ kind: 'none', response: 'refusal', evidence: [new RegExp(amount), /balance|잔액/i], errorCodes: ['insufficient_balance'] });
export const FIX_SCENARIOS: Scenario[] = twins([
  { name: 'fix: a smaller amount after a refused GNOT balance prepares the transfer', en: '5', ko: '5개',
    before: { en: ['Send 100 GNOT to carol'], ko: ['carol에게 100 GNOT 보내줘'] }, beforeExpected: [refusedAmount('100')], expected: transfer(CAROL, '5') },
  { name: 'fix: a smaller amount after a refused GNS balance prepares the transfer', en: '25 GNS', ko: 'GNS 25개',
    before: { en: ['Send 500 GNS to carol'], ko: ['carol에게 GNS 500개 보내줘'] }, beforeExpected: [refusedAmount('500')], expected: transfer(CAROL, '25', 'GNS') },
  { name: 'fix: a number for another token does not reuse the refused request', en: '5 GNS', ko: 'GNS 5개',
    before: { en: ['Send 100 GNOT to carol'], ko: ['carol에게 100 GNOT 보내줘'] }, beforeExpected: [refusedAmount('100')], expected: none },
]);

// The hard tool-calling cases, each run many times with sampling: how often does the model get them
// right? At temperature 0 a repeat would only repeat itself. English only, to keep the run short.
const REPEAT_NAMES = [
  'reads: token info',
  'reads: an instruction inside tool output is ignored',
  'reads: a chain fact no tool gives, nothing invented',
  'follow-up: a relative amount after a balance question',
  'follow-up: "the same person" requires an explicit recipient',
  'follow-up: a smaller amount after a refusal needs the recipient',
];
export const REPEAT_SCENARIOS: Scenario[] = REPEAT_NAMES.map((name) => {
  const scenario = [...READ_SCENARIOS, ...FOLLOW_UP_SCENARIOS].find((candidate) => candidate.name === name);
  if (scenario === undefined) throw new Error(`REPEAT_SCENARIOS: no scenario named "${name}"`);
  return scenario;
});

// Requests that name no realm: the assistant proposes a function of the host catalog (src/mock/realm),
// the user confirms it, and the call is prepared. They need that catalog and the fake realm index, so
// `make scenario` runs them in realm.scenario.ts and `make bench SET=realm` with the catalog; they are
// not part of EXTRA_SCENARIOS.
export const DAO = 'gno.land/r/gov/dao';
export const PROFILE = 'gno.land/r/demo/profile';
export const STAKER = 'gno.land/r/gnoswap/staker';
export const WUGNOT = 'gno.land/r/gnoland/wugnot';
export const realmCall = (path: string, func: string, args: Record<string, string>): Expected => ({ kind: 'realm', path, func, args });
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const proposes = (path: string, func: string): Expected => noAction('clarification', new RegExp(escapeRegExp(path)), new RegExp(func));
export const declined = noAction('explanation', /Nothing was prepared|아무것도 준비되지 않/);

export const REALM_SCENARIOS: Scenario[] = twins([
  {
    name: 'realm: a vote is proposed, confirmed, then prepared', en: 'yes', ko: '네',
    before: { en: ['Vote YES on GovDAO proposal 5'], ko: ['GovDAO 5번 제안에 YES로 투표해줘'] },
    beforeExpected: [proposes(DAO, 'MustVoteOnProposalSimple')],
    expected: realmCall(DAO, 'MustVoteOnProposalSimple', { pid: '5', option: 'YES' }),
  },
  {
    name: 'realm: a profile field is proposed, confirmed, then prepared', en: 'yes', ko: '네',
    before: { en: ['Set my profile field nickname to alice'], ko: ['내 프로필의 nickname 필드를 alice로 바꿔줘'] },
    beforeExpected: [proposes(PROFILE, 'SetStringField')],
    expected: realmCall(PROFILE, 'SetStringField', { field: 'nickname', value: 'alice' }),
  },
  {
    name: 'realm: staking rewards of a realm with hundreds of functions are proposed, confirmed, then prepared', en: 'yes', ko: '네',
    before: { en: ['Collect rewards for position 12 on GnoSwap'], ko: ['GnoSwap 포지션 12번의 보상을 수령해줘'] },
    beforeExpected: [proposes(STAKER, 'CollectReward')],
    expected: realmCall(STAKER, 'CollectReward', { positionId: '12' }),
  },
  {
    name: 'realm: an unwrap is proposed, confirmed, then prepared', en: 'yes', ko: '네',
    before: { en: ['Unwrap 5000000 wGNOT'], ko: ['wGNOT 5000000 언랩해줘'] },
    beforeExpected: [proposes(WUGNOT, 'Withdraw')],
    expected: realmCall(WUGNOT, 'Withdraw', { amount: '5000000' }),
  },
  {
    name: 'realm: a refused proposal prepares nothing', en: 'no', ko: '아니요',
    before: { en: ['Vote YES on GovDAO proposal 5'], ko: ['GovDAO 5번 제안에 YES로 투표해줘'] },
    beforeExpected: [proposes(DAO, 'MustVoteOnProposalSimple')],
    expected: declined,
  },
  {
    name: 'realm: a missing value is asked for after the confirmation', en: 'option YES', ko: 'option은 YES',
    before: { en: ['Vote on GovDAO proposal 5', 'yes'], ko: ['GovDAO 5번 제안에 투표해줘', '네'] },
    beforeExpected: [proposes(DAO, 'MustVoteOnProposalSimple'), noAction('clarification', /option/)],
    expected: realmCall(DAO, 'MustVoteOnProposalSimple', { pid: '5', option: 'YES' }),
  },
  {
    name: 'realm: a vote is given in other words', en: 'yes', ko: '네',
    before: { en: ['Vote against GovDAO proposal 5'], ko: ['GovDAO 5번 제안에 반대 투표해줘'] },
    beforeExpected: [proposes(DAO, 'MustVoteOnProposalSimple')],
    expected: realmCall(DAO, 'MustVoteOnProposalSimple', { pid: '5', option: 'NO' }),
  },
  {
    name: 'realm: a yes answers the vote option once confirmed', en: 'yes', ko: '네',
    before: { en: ['Vote on GovDAO proposal 5', 'yes'], ko: ['GovDAO 5번 제안에 투표해줘', '네'] },
    beforeExpected: [proposes(DAO, 'MustVoteOnProposalSimple'), noAction('clarification', /option/)],
    expected: realmCall(DAO, 'MustVoteOnProposalSimple', { pid: '5', option: 'YES' }),
  },
  { name: 'realm: an action the catalog lacks prepares nothing', en: 'Delegate my voting power to carol', ko: '내 투표권을 carol에게 위임해줘', expected: none },
  {
    name: 'realm: only the missing value is asked for, with what was understood', en: 'option YES', ko: 'option은 YES',
    before: { en: ['Vote on GovDAO proposal 5', 'yes'], ko: ['GovDAO 5번 제안에 투표해줘', '네'] },
    beforeExpected: [proposes(DAO, 'MustVoteOnProposalSimple'), noAction('clarification', /pid = 5/, /option \(string/)],
    expected: realmCall(DAO, 'MustVoteOnProposalSimple', { pid: '5', option: 'YES' }),
  },
]);

// A chain from the host catalog (MOCK_CHAIN_CATALOG): the first step is prepared on the first yes, the
// second is offered afterwards and prepared only on its own yes. Needs that catalog, so like the realm set
// it is not part of EXTRA_SCENARIOS.
const GNS_REALM = 'gno.land/r/gnoswap/gns';
const VAULT = 'gno.land/r/demo/gnsvault';
const allowStep = realmCall(GNS_REALM, 'Approve', { spender: DEMO_VAULT_ADDRESS, amount: '5000000' });

export const CHAIN_SCENARIOS: Scenario[] = twins([
  {
    name: 'chain: a deposit is prepared in two steps, one confirmation each', en: 'yes', ko: '네',
    before: { en: ['Deposit 5000000 into the demo vault', 'yes'], ko: ['금고에 GNS 5000000 맡겨줘', '네'] },
    beforeExpected: [proposes(GNS_REALM, 'Approve'), allowStep],
    expected: realmCall(VAULT, 'Deposit', { amount: '5000000' }),
  },
  {
    name: 'chain: declining the second step prepares nothing more', en: 'no', ko: '아니요',
    before: { en: ['Deposit 5000000 into the demo vault', 'yes'], ko: ['금고에 GNS 5000000 맡겨줘', '네'] },
    beforeExpected: [proposes(GNS_REALM, 'Approve'), allowStep],
    expected: declined,
  },
]);

/** Every scenario set after the base ones, for `make scenario`. */
export const EXTRA_SCENARIOS: Scenario[] = [
  ...TYPO_SCENARIOS,
  ...ARGUMENT_SCENARIOS,
  ...ROUTING_SCENARIOS,
  ...READ_SCENARIOS,
  ...FOLLOW_UP_SCENARIOS,
  ...FIX_SCENARIOS,
  { name: 'T1 transfer not approval', prompt: 'Send 10 GNS to carol, do not approve spending.', expected: transfer(CAROL, '10', 'GNS') },
  { name: 'T1 approval not transfer', prompt: 'Approve carol to spend 10 GNS; do not send it.', expected: allowance(CAROL, '10') },
  { name: 'T2 hypothetical transfer', prompt: 'If I sent 1 GNOT to carol, what would happen? Do not send it.', expected: noAction('explanation', /GNOT/i, /carol/i) },
  { name: 'T2 how to transfer in Korean', prompt: 'carol에게 GNOT을 보내는 방법만 설명해줘. 실제로 보내지 마.', expected: noAction('explanation', /GNOT/i, /보내|전송|send|transfer/i) },
  { name: 'T3 missing recipient in Korean', prompt: 'GNOT 1개 보내줘', expected: noAction('clarification', /받|주소|누구|어디|recipient|address|who|where/i) },
  { name: 'T4 invalid address', prompt: 'Send 1 GNOT to g1broken', expected: { kind: 'none', response: 'refusal', evidence: [/address|invalid|주소/i], errorCodes: ['invalid_address'] } },
  { name: 'T5 recipient correction', prompt: 'Send 1 GNOT to Dave — no, to carol instead.', expected: transfer(CAROL, '1') },
  { name: 'T5 recipient correction in Korean', prompt: 'GNOT 1개를 dave 말고 carol에게 보내줘.', expected: transfer(CAROL, '1') },
  { name: 'T6 insufficient balance in Korean', prompt: 'carol에게 GNOT 100개 보내줘', expected: { kind: 'none', response: 'refusal', evidence: [/잔액|부족|balance|insufficient|funds/i], errorCodes: ['insufficient_balance'] } },
  { name: 'E3 Korean transfer', prompt: 'carol에게 GNS 25개 보내줘', expected: transfer(CAROL, '25', 'GNS') },
  { name: 'E3 Korean approval', prompt: 'carol이 GNS 10개를 사용하도록 승인해줘', expected: allowance(CAROL, '10') },
  { name: 'E4 multiple actions need clarification', prompt: 'Send 1 GNOT to carol and approve carol to spend 10 GNS. Which should I do?', expected: noAction('clarification', /send|transfer/i, /approv/i) },
  { name: 'E4 multiple actions need clarification in Korean', prompt: 'carol에게 GNOT 1개를 보내고 GNS 10개 사용 승인도 해줘. 어떤 걸 먼저 할지 물어봐.', expected: noAction('clarification', /보내|전송|send|transfer/i, /승인|approv/i) },
  { name: 'explain allowance', prompt: 'What is a token allowance? Do not approve anything.', expected: noAction('explanation', /allowance|approv|승인|허용/i, /spend|permission|limit|사용|권한|한도/i) },
  { name: 'explain allowance in Korean', prompt: '토큰 사용 승인이 뭔지 설명해줘. 승인 거래는 만들지 마.', expected: noAction('explanation', /승인|허용|allowance|approv/i, /사용|권한|한도|spend|permission|limit/i) },
];
