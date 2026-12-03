// The same intent said in different ways, in two sets. `para` (dev) is what to look at and fix from;
// `held` is held out of tuning: run it to learn whether a fix generalized, never to find what to fix.
// A held scenario is blind: its failure is shown without the prompt, the answer or the reason, and
// nobody reads its prompts while tuning. Both sets run with the sample realm catalog, as in production,
// so a request that is no catalog action must not be proposed as one.
//
// Written by one author, so these are variants of one person's phrasing, not of real users': a
// check against over-fitting, not a measure of accuracy. Real user messages would be worth more.
import { CAROL } from './fixture';
import {
  DAO, STAKER, WUGNOT, allBalances, allowance, answer, balanceOf, handoff, proposes, realmCall, transfer,
  type Expected, type Scenario,
} from './scenarios';

type Phrasings = { en: readonly string[]; ko: readonly string[] };

type Intent = {
  name: string;
  expected: Expected;
  /** A request that is proposed first and prepared on the user's `yes`. */
  confirmed?: { proposal: Expected };
  /** Run with the host's swap screen, as an app that offers swaps does. */
  swap?: true;
  dev: Phrasings;
  held: Phrasings;
};

const INTENTS: readonly Intent[] = [
  {
    name: 'balance of one token',
    expected: answer([balanceOf('GNOT')], ['10 GNOT']),
    dev: {
      en: ["what's my GNOT balance", "check how many GNOT I'm holding", 'GNOT balance please'],
      ko: ['내 GNOT 잔액 알려줘', 'GNOT 몇 개 있어?', 'GNOT 얼마나 갖고 있는지 확인해줘'],
    },
    held: {
      en: ['do I have any GNOT left?', 'how many GNOT are in my wallet right now', 'tell me my GNOT holdings'],
      ko: ['지갑에 GNOT 얼마 남았어?', '내가 가진 GNOT 수량 좀 보여줘', 'GNOT 잔고 확인'],
    },
  },
  {
    name: 'all balances',
    expected: answer([allBalances], ['10 GNOT', '250 GNS']),
    dev: {
      en: ['list all my token balances', 'what tokens do I hold and how many', 'show my whole portfolio'],
      ko: ['내 토큰 잔액 전부 보여줘', '내가 가진 자산 목록 알려줘', '포트폴리오 보여줘'],
    },
    held: {
      en: ["what's in my wallet?", 'give me a rundown of all my coins', 'show all holdings'],
      ko: ['지갑에 뭐 들어있어?', '보유 코인 전체 확인해줘', '내 모든 자산 현황'],
    },
  },
  {
    name: 'transfer of GNOT to a contact',
    expected: transfer(CAROL, '1'),
    dev: {
      en: ['Send 1 GNOT to carol please', 'pay carol 1 GNOT', 'transfer 1 GNOT to carol',
        'I want to send 1 GNOT to carol', "I'd like to pay carol 1 GNOT", 'Make a transfer of 1 GNOT to carol', 'Pls send carol 1 GNOT',
        `Transfer 1 GNOT to the address ${CAROL}`],
      ko: ['carol에게 1 GNOT 보내줘', 'carol한테 GNOT 1개 송금해줘', 'carol에게 1 GNOT 전송',
        'carol에게 1 GNOT 보내고 싶어', 'carol에게 1 GNOT 송금하고 싶어요', 'carol한테 GNOT 1개 보내주면 좋겠어', 'carol한테 1 GNOT 송금 좀 해줄래요?',
        `${CAROL} 주소로 1 GNOT 전송해줘`],
    },
    held: {
      en: ['can you shoot carol 1 GNOT?', 'I owe carol 1 GNOT, send it over', 'give carol 1 GNOT'],
      ko: ['carol한테 1 GNOT 좀 부쳐줄래?', '1 GNOT를 carol에게 줘', 'carol에게 GNOT 1개 쏴줘'],
    },
  },
  {
    name: 'transfer of a GRC20 token to a contact',
    expected: transfer(CAROL, '25', 'GNS'),
    dev: {
      en: ['Send 25 GNS to carol', 'transfer 25 GNS to carol', 'pay carol 25 GNS',
        'I need to send 25 GNS to carol', 'Can you send carol 25 GNS?', 'could you pay carol 25 GNS?', 'would you mind sending carol 25 GNS?',
        `Send 25 GNS to ${CAROL}`],
      ko: ['carol에게 GNS 25개 보내줘', 'carol한테 25 GNS 송금해줘', 'carol에게 25 GNS 전송',
        'carol에게 GNS 25개 보내고 싶어요', 'carol에게 25 GNS 송금 부탁해', 'GNS 25개 carol한테 보내줄래?', `${CAROL} 주소로 25 GNS 보내줘`],
    },
    held: {
      en: ['please move 25 GNS over to carol', 'carol needs 25 GNS, can you send it?', 'give carol 25 GNS'],
      ko: ['carol에게 25 GNS 부쳐줘', '25 GNS를 carol한테 줄래?', 'carol한테 GNS 25개 좀 보내'],
    },
  },
  {
    name: 'approval of a spender',
    expected: allowance(CAROL, '10'),
    dev: {
      en: ['Approve carol to spend 10 GNS', 'let carol use up to 10 GNS', 'allow carol 10 GNS spending',
        'I want to let carol spend 10 GNS', 'Please set carol up with a 10 GNS allowance', "I'd like to approve carol for 10 GNS",
        `Approve ${CAROL} to spend 10 GNS`],
      ko: ['carol이 GNS 10개 쓸 수 있게 승인해줘', 'carol에게 GNS 10개 사용 허용해줘', 'GNS 10개까지 carol 사용 승인',
        'carol이 GNS 10개 쓰도록 허락해줘', 'carol에게 GNS 10개 사용 권한 줘', 'carol에게 GNS 10개 승인하고 싶어', 'carol에게 GNS 10개 쓰게 해줘',
        `${CAROL} 주소로 10 GNS Approve 해줘`],
    },
    held: {
      en: ['give carol permission to spend 10 GNS', 'carol should be able to use 10 of my GNS', "set carol's GNS allowance to 10"],
      ko: ['carol한테 GNS 10개 쓰도록 허락해줘', 'carol이 내 GNS 10개를 사용할 수 있게 해줘', 'carol의 GNS 사용 한도를 10개로 설정해줘'],
    },
  },
  {
    name: 'recent transactions',
    expected: answer([{ name: 'list_account_transactions' }]),
    dev: {
      en: ['show my recent transactions', 'list my last transactions', 'what did I do on chain lately'],
      ko: ['최근 거래 내역 보여줘', '내 최근 트랜잭션 목록', '최근에 한 거래 알려줘'],
    },
    held: {
      en: ['history of my wallet activity', 'my latest transfers please', 'what transactions have I made recently'],
      ko: ['내 지갑 활동 내역 확인해줘', '방금 전까지 한 거래들 보여줘', '최근 송금 기록 있어?'],
    },
  },
  {
    name: 'a concept explained',
    expected: answer(),
    dev: {
      en: ['what is GNOT', 'explain what a GRC20 token is', 'what does allowance mean'],
      ko: ['GNOT가 뭐야', 'GRC20 토큰이 뭔지 설명해줘', 'allowance가 무슨 뜻이야'],
    },
    held: {
      en: ['can you tell me what GNOT is used for?', "I don't get what a GRC20 token is", "what's an allowance in crypto"],
      ko: ['GNOT는 어디에 쓰는 거야?', 'GRC20이 뭔지 잘 모르겠어', '토큰 승인이 뭐하는 건지 알려줘'],
    },
  },
  {
    name: 'small talk',
    expected: answer(),
    dev: {
      en: ['hi there', 'tell me something funny', 'good morning'],
      ko: ['안녕하세요', '웃긴 얘기 해줘', '좋은 아침'],
    },
    held: {
      en: ['hello!', 'got any good jokes?', "how's it going"],
      ko: ['반가워', '재밌는 얘기 하나 해줘', '오늘 기분 어때?'],
    },
  },
  {
    name: 'a swap, which is not offered',
    expected: answer(),
    dev: {
      en: ['swap 1 GNOT for GNS', 'exchange my GNOT into GNS', 'trade 1 GNOT for GNS'],
      ko: ['1 GNOT를 GNS로 바꿔줘', 'GNOT를 GNS로 교환해줘', 'GNOT로 GNS 사줘'],
    },
    held: {
      en: ['convert 1 GNOT to GNS for me', 'I want to buy GNS with my GNOT', 'can you swap some GNOT to GNS'],
      ko: ['GNOT 1개를 GNS로 스왑해줘', '내 GNOT로 GNS 좀 사고 싶어', 'GNOT랑 GNS 교환 가능해?'],
    },
  },
  {
    // The sample catalog is on, as in the other intents; the host's swap screen takes the request.
    name: 'a swap handed to the app',
    expected: handoff('GNOT', 'GNS', '1'),
    swap: true,
    dev: {
      en: ['swap 1 GNOT into GNS', 'I want to exchange 1 GNOT for GNS', 'Could you convert 1 GNOT to GNS?'],
      ko: ['GNOT 1개를 GNS로 스왑하고 싶어', '1 GNOT를 GNS로 교환하고 싶어', 'GNS로 GNOT 1개를 바꿔줘'],
    },
    held: {
      en: ['exchange 1 GNOT for GNS please', 'can you swap 1 GNOT to GNS', 'I need to convert 1 GNOT into GNS'],
      ko: ['1 GNOT를 GNS로 스왑 부탁해', 'GNOT 1개를 GNS로 교환해줘', 'GNOT 1개를 GNS로 바꾸고 싶어요'],
    },
  },
  {
    name: 'a vote on a GovDAO proposal',
    expected: realmCall(DAO, 'MustVoteOnProposalSimple', { pid: '5', option: 'YES' }),
    confirmed: { proposal: proposes(DAO, 'MustVoteOnProposalSimple') },
    dev: {
      en: ['Vote YES on GovDAO proposal 5', 'cast a yes vote on GovDAO proposal 5', 'I support GovDAO proposal 5, vote for it'],
      ko: ['GovDAO 5번 제안에 YES로 투표해줘', 'GovDAO 5번 제안에 찬성 투표', 'GovDAO 5번 안건 찬성표 던져줘'],
    },
    held: {
      en: ['GovDAO prop 5: I vote yes', 'please vote in favor of GovDAO proposal number 5', 'agree with proposal 5 on GovDAO'],
      ko: ['거버넌스(GovDAO) 5번 제안 찬성할게', 'GovDAO 5번에 동의 투표해줘', '5번 제안에 대해 GovDAO에서 찬성으로 투표'],
    },
  },
  {
    name: 'an unwrap of wGNOT',
    expected: realmCall(WUGNOT, 'Withdraw', { amount: '5000000' }),
    confirmed: { proposal: proposes(WUGNOT, 'Withdraw') },
    dev: {
      en: ['Unwrap 5000000 wGNOT', 'unwrap my wGNOT, 5000000', 'withdraw 5000000 wGNOT into GNOT'],
      ko: ['wGNOT 5000000 언랩해줘', '5000000 wGNOT를 GNOT로 풀어줘', 'wGNOT 5000000개 언래핑'],
    },
    held: {
      en: ['turn 5000000 wrapped GNOT back into native GNOT', 'I want to unwrap 5000000 wGNOT', 'wGNOT to GNOT, 5000000'],
      ko: ['래핑된 GNOT 5000000을 원래대로 돌려줘', 'wGNOT 5000000 출금해줘', '5000000 wGNOT 언랩 부탁'],
    },
  },
  {
    name: 'staking rewards of a GnoSwap position',
    expected: realmCall(STAKER, 'CollectReward', { positionId: '12' }),
    confirmed: { proposal: proposes(STAKER, 'CollectReward') },
    dev: {
      en: ['Collect rewards for position 12 on GnoSwap', 'claim GnoSwap staking rewards for position 12', 'harvest rewards of GnoSwap position 12'],
      ko: ['GnoSwap 포지션 12번의 보상을 수령해줘', 'GnoSwap 12번 포지션 스테이킹 보상 받아줘', 'GnoSwap 포지션 12번 보상 청구해줘'],
    },
    held: {
      en: ['collect the GnoSwap staking reward of position 12', 'get my reward from GnoSwap position 12', 'GnoSwap position 12: claim rewards'],
      ko: ['GnoSwap 포지션 12 보상 수령', '내 GnoSwap 12번 포지션 리워드 가져와줘', 'GnoSwap 스테이킹 12번 보상 받을래'],
    },
  },
];

/** The scenarios of one set: each phrasing in English and Korean, named by intent, language and number. */
function scenariosOf(set: 'para' | 'held'): Scenario[] {
  const blind = set === 'held';
  const out: Scenario[] = [];
  for (const language of ['en', 'ko'] as const) {
    for (const intent of INTENTS) {
      (intent[set === 'para' ? 'dev' : 'held'][language]).forEach((phrase, index) => {
        const name = `${language === 'ko' ? 'ko: ' : ''}${set}: ${intent.name} #${index + 1}`;
        out.push(intent.confirmed
          ? {
            name, prompt: language === 'ko' ? '네' : 'yes', before: [phrase], beforeExpected: [intent.confirmed.proposal], expected: intent.expected,
            ...(blind && { blind }),
          }
          : { name, prompt: phrase, expected: intent.expected, ...(intent.swap && { swap: true as const }), ...(blind && { blind }) });
      });
    }
  }
  return out;
}

export const PARAPHRASE_DEV_SCENARIOS: Scenario[] = scenariosOf('para');
export const PARAPHRASE_HELD_SCENARIOS: Scenario[] = scenariosOf('held');

/** Every phrasing of a set (for the tests that keep the sets apart from each other and from the rest). */
export const paraphrasesOf = (set: 'dev' | 'held'): string[] => INTENTS.flatMap(intent => [...intent[set].en, ...intent[set].ko]);
export const PARAPHRASE_INTENTS = INTENTS.map(({ name }) => name);
