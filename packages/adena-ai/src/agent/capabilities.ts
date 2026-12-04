// What the assistant can do, written down once. The list is data for the app's own screen and the
// words of the reply to "what can you do?": no model writes it, so it cannot promise what the host
// has not switched on, nor forget what it has.
import { localized } from './localized';
import type { RealmAction } from './realmCatalog';

/** The same text in both languages the assistant reads: the app shows the one it needs. */
export type Localized<T = string> = { en: T; ko: T };

export type Capability = {
  /** Stable key for the app (icons, analytics). A catalog action is `realm:<its id>`. */
  id: string;
  /** `explain` answers in words; `read` reads data; `prepare` builds an unsigned transaction the user reviews; `handoff` opens the app's own screen. */
  kind: 'explain' | 'read' | 'prepare' | 'handoff';
  title: Localized;
  description: Localized;
  /** Requests that work, as a user would write them. Names and amounts are made up. */
  examples: Localized<readonly string[]>;
};

/** What the host has switched on: the agent works it out from its options and the run's permissions. */
export type CapabilityConfig = {
  /** Transfers, and approvals when the wallet builds them: an unsigned transaction handed to the app. */
  transfer: boolean;
  approve: boolean;
  /** The wallet can list the allowances an account has given. */
  allowances: boolean;
  /** A call to a realm the user names. */
  realmCall: boolean;
  /** The catalog's actions, offered when a request names no realm. */
  catalog: readonly RealmAction[];
  /** A swap screen, and the exchange it is. */
  swap?: { provider: string };
};

const entry = (id: string, kind: Capability['kind'], title: Localized, description: Localized, en: string[], ko: string[]): Capability =>
  ({ id, kind, title, description, examples: { en, ko } });

/** In the order an app shows them: what needs nothing first, then what changes something. */
export function capabilitiesOf(config: CapabilityConfig): Capability[] {
  const list: Capability[] = [
    entry('explain', 'explain', { en: 'Explain', ko: '설명' },
      { en: 'Explains Gno.land, GNOT and tokens in plain words.', ko: 'Gno.land, GNOT, 토큰을 쉬운 말로 설명합니다.' },
      ['What is GNOT?'], ['GNOT가 뭐야?']),
    entry('balance', 'read', { en: 'Balances', ko: '잔고 조회' },
      { en: 'Shows the GNOT and token balances of your wallet, or of an address.', ko: '내 지갑이나 주소의 GNOT와 토큰 잔고를 보여 줍니다.' },
      ["What's my GNS balance?", 'Show all my assets'], ['내 GNS 잔고 알려줘', '내 자산 전부 보여줘']),
    entry('history', 'read', { en: 'Recent transactions', ko: '최근 거래 내역' },
      { en: 'Shows the latest transactions of your wallet, or of an address.', ko: '내 지갑이나 주소의 최근 거래를 보여 줍니다.' },
      ['Show my recent transactions'], ['최근 거래 내역 보여줘']),
    entry('token_info', 'read', { en: 'Token information', ko: '토큰 정보' },
      { en: 'Reads what is on chain about a token: its name, decimals and more.', ko: '토큰의 이름, 소수점 자릿수 등 체인에 있는 정보를 읽어 줍니다.' },
      ['What are the name and decimals of the GNS token?'], ['GNS 토큰의 이름과 소수점 자릿수가 뭐야?']),
    entry('nfts', 'read', { en: 'NFTs', ko: 'NFT 조회' },
      { en: 'Shows the NFTs an account owns.', ko: '계정이 가진 NFT를 보여 줍니다.' },
      ['Show my NFTs'], ['내 NFT 보여줘']),
  ];
  if (config.allowances) {
    list.push(entry('approvals', 'read', { en: 'Approvals given', ko: '승인 내역' },
      { en: 'Lists the spending allowances you have given.', ko: '내가 승인해 준 사용 한도를 보여 줍니다.' },
      ['What are my approvals?'], ['내가 승인해 준 목록 보여줘']));
  }
  if (config.transfer) {
    list.push(entry('transfer', 'prepare', { en: 'Send tokens', ko: '토큰 보내기' },
      { en: 'Prepares a transfer of GNOT or a token. You review it and sign in the wallet.', ko: 'GNOT나 토큰 전송을 준비합니다. 지갑에서 확인하고 직접 서명합니다.' },
      ['Send 1 GNOT to carol'], ['carol에게 1 GNOT 보내줘']));
  }
  if (config.approve) {
    list.push(entry('approve', 'prepare', { en: 'Approve a spender', ko: '사용 승인' },
      { en: 'Prepares an allowance that lets another account spend your token. You review and sign it.', ko: '다른 계정이 내 토큰을 쓸 수 있는 승인을 준비합니다. 확인하고 직접 서명합니다.' },
      ['Approve carol to spend 10 GNS'], ['carol이 GNS 10개 쓸 수 있게 승인해줘']));
  }
  if (config.swap) {
    const { provider } = config.swap;
    list.push(entry('swap', 'handoff', { en: 'Swap tokens', ko: '토큰 스왑' },
      { en: `Opens ${provider}'s swap screen with your tokens filled in; it shows the quote and asks you to confirm.`, ko: `토큰을 채운 ${provider} 스왑 화면을 엽니다. 견적을 보여 주고 직접 확인하게 합니다.` },
      ['Swap 1 GNOT for GNS'], ['1 GNOT를 GNS로 바꿔줘']));
  }
  if (config.realmCall) {
    list.push(entry('realm_call', 'prepare', { en: 'Call a realm function', ko: 'Realm 함수 호출' },
      { en: 'Prepares a call to a function of a realm you name (gno.land/r/...). You review and sign it.', ko: '경로를 말한 realm(gno.land/r/...)의 함수 호출을 준비합니다. 확인하고 직접 서명합니다.' },
      ['Call Vote on gno.land/r/demo/poll with id 3, voter true'], ['gno.land/r/demo/poll의 Vote 함수를 3으로 실행해줘']));
    for (const action of config.catalog) {
      list.push({ id: `realm:${action.id}`, kind: 'prepare', title: { en: action.title, ko: action.title }, description: { en: action.description, ko: action.description },
        examples: { en: action.examples?.en ?? [], ko: action.examples?.ko ?? [] } });
    }
  }
  return list;
}

// "What can you do?", "what do you support", "지원하는 기능", "뭘 할 수 있어?": a question about the assistant itself.
// "the functions" alone is not it: that is a question about a realm ("show the functions of gno.land/r/...").
const ENGLISH_QUESTION = new RegExp([
  String.raw`\bwhat\s+(?:can|could|do|does)\s+(?:you|this\s+(?:assistant|bot|app))\s+(?:do|support|offer|handle|know)`,
  String.raw`\bwhat\s+(?:are|is)\s+(?:your|the\s+supported)\s+(?:supported\s+)?(?:capabilit|feature|tool|function|abilit|command)`,
  String.raw`\bwhat\s+(?:tools|features|actions|commands)\s+(?:do\s+you|are\s+(?:supported|available)|can\s+you)`,
  String.raw`\bwhat\s+functions\s+(?:do\s+you|can\s+you)`,
  String.raw`\bhow\s+can\s+you\s+help`,
  String.raw`\bwhat\s+(?:else\s+)?can\s+i\s+(?:ask|say|do\s+here|use\s+you\s+for)`,
  String.raw`\b(?:list|show|tell\s+me)\s+(?:me\s+)?(?:all\s+)?(?:of\s+)?(?:your|the\s+supported)\s+(?:supported\s+)?(?:tools|features|capabilities|commands|functions)`,
  String.raw`\b(?:list|show|tell\s+me)\s+(?:me\s+)?(?:all\s+)?(?:of\s+)?(?:the\s+)?(?:tools|features|capabilities|commands)\s+(?:you\s+(?:have|support|offer)|(?:are\s+)?(?:supported|available))`,
].join('|'), 'iu');
// Korean "뭘 할 수 있어" asks about the assistant only without another subject ("이 토큰으로 뭘 할 수 있어" is about a token).
const KOREAN_QUESTION = new RegExp([
  String.raw`^\s*(?:너(?:는|가)?|넌|여기서|이\s*(?:앱|봇|어시스턴트)(?:은|는|이|가)?|지금)?\s*(?:뭘|뭐를?|무엇을)\s*할\s*수\s*있`,
  String.raw`(?:뭘|뭐를?|무엇을|어떤\s*(?:걸|것을|일|작업))\s*(?:도와|지원)`,
  String.raw`(?:어떤|무슨)\s*(?:기능|도구|명령어?)`,
  String.raw`지원\s*(?:하는|되는|가능한)\s*(?:기능|도구|명령|작업)`,
  String.raw`(?:기능|도구|명령어)\s*(?:목록|뭐|알려|보여)`,
  String.raw`^\s*(?:너\s*)?할\s*수\s*있는\s*(?:게|것|일|기능)`,
  String.raw`뭐\s*시킬\s*수`,
].join('|'), 'u');

export const capabilitiesQuestion = (text: string) => ENGLISH_QUESTION.test(text) || KOREAN_QUESTION.test(text);

/** The reply to such a question: the list in the user's language, with one example each. */
export function renderCapabilities(text: string, list: readonly Capability[]): string {
  const korean = localized(text, 'en', 'ko') as 'en' | 'ko';
  const lines = list.map(item => {
    const example = item.examples[korean][0];
    return `- ${item.title[korean]}: ${item.description[korean]}${example === undefined ? '' : localized(text, ` (e.g. “${example}”)`, ` (예: “${example}”)`)}`;
  });
  return [
    localized(text, 'Here is what I can do:', '제가 할 수 있는 일은 다음과 같습니다.'),
    ...lines,
    localized(text, 'I only prepare transactions for you to review and sign; I never sign or send anything.',
      '거래는 준비만 해 드리고, 확인과 서명은 직접 하십니다. 저는 서명하거나 전송하지 않습니다.'),
  ].join('\n');
}
