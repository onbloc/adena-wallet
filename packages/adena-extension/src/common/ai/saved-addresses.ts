import { addressValidationCheck } from '@common/utils/client-utils';
import { Account, isSessionAccount } from 'adena-module';

/** A name on this device for an address. */
export interface SavedAddress {
  name: string;
  address: string;
  source: 'address_book' | 'account';
  /** A Gno.land address the wallet lets this account send to. */
  sendable: boolean;
}

export interface SavedAddressSources {
  addressBookService: { getAddressBook: () => Promise<{ name: string; address: string }[]> };
  accountService: { getAccountNames: () => Promise<Record<string, string>> };
  accounts: readonly Account[];
  /** Addresses of the account that chats, which it does not send to. */
  own: readonly string[];
}

/** `complete` is false when the address book could not be read and only accounts are listed. */
export interface SavedAddressList {
  entries: SavedAddress[];
  complete: boolean;
}

const GNO_PREFIX = 'g';
const isGnoAddress = (address: string): boolean => address.startsWith('g1') && addressValidationCheck(address);

export const loadSavedAddresses = async (
  { addressBookService, accountService, accounts, own }: SavedAddressSources,
): Promise<SavedAddressList> => {
  const [book, names, addresses] = await Promise.all([
    addressBookService.getAddressBook().catch((error) => {
      console.warn(error);
      return null;
    }),
    accountService.getAccountNames(),
    Promise.all(accounts.map(account => account.getAddress(GNO_PREFIX))),
  ]);
  const entries = [
    ...(book ?? []).map(({ name, address }): SavedAddress => ({
      name, address, source: 'address_book', sendable: isGnoAddress(address) && !own.includes(address),
    })),
    ...accounts.map((account, index): SavedAddress => ({
      name: names[account.id] || account.name,
      address: addresses[index],
      source: 'account',
      sendable: !isSessionAccount(account) && isGnoAddress(addresses[index]) && !own.includes(addresses[index]),
    })),
  ];
  return { entries, complete: book !== null };
};

const MAX_NAME_LENGTH = 60;
const MAX_REQUEST_LENGTH = 200;
// Letters that look like Latin ones, after lower case.
const LOOK_ALIKES: Record<string, string> = Object.fromEntries(
  ('аa вb еe кk мm нh оo рp сc тt уy хx іl јj ѕs һh ԁd ԛq ԝw ԍg ӏl αa βb εe ηn ιl κk νv οo ρp τt υu χx ωw γy '
    + 'ıl il 1l |l 0o').split(' ').map(pair => [pair[0], pair[1]]),
);

const fold = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** Equal for names a person can take for each other. */
const skeleton = (name: string): string =>
  Array.from(fold(name).normalize('NFKD').replace(/[^\p{L}\p{N}|]/gu, ''))
    .map(character => LOOK_ALIKES[character] ?? character)
    .join('');

const ASSETS = ['gnot', 'ugnot', 'wugnot', 'gns', 'xgns', 'atone', 'photon', 'usdc', 'usdt'];

// Names that are also words of a request.
const COMMON_WORDS = new Set([
  'me', 'my', 'myself', 'you', 'it', 'him', 'her', 'them', 'us', 'someone', 'anyone', 'everyone', 'all', 'send', 'pay', 'swap', 'transfer', 'address', 'account', 'wallet',
  ...ASSETS,
  '나', '내', '저', '나에게', '누구', '아무나', '모두', '지갑', '계좌', '주소',
]);

/** Whether a name can be read as one name and nothing else. */
const isPlainName = (name: string): boolean => {
  const text = fold(name);
  return name.length <= MAX_NAME_LENGTH
    && /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._'’-]*$/u.test(text)
    && /\p{L}/u.test(text)
    && !/^[a-z]$/.test(text)
    && !/g1[0-9a-z]{6}/.test(text)
    && !(/\p{Script=Latin}/u.test(text) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(text))
    && !COMMON_WORDS.has(text);
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');

// Requests are matched as a whole, so a word that changes the meaning is never passed over.
const TOKEN = String.raw`[a-z][a-z0-9]{1,11}`;
// Any other word can mean something else without a quantity, or be a part of the name beside it.
const KNOWN_TOKEN = `(?:${ASSETS.join('|')})`;
const QUANTITY = String.raw`\d[\d,]*(?:\.\d+)?`;
const KOREAN_FIRST = String.raw`(?:(?:지금|바로|다시|그럼|그리고)\s+)*`;
const koreanAmount = (token: string): string => String.raw`(?:(?:내\s+)?${KNOWN_TOKEN}(?:[을를])?(?:\s+(?:전부|모두|다|절반|반)(?:[을를])?(?:만)?)?`
  + String.raw`|(?:내\s+)?${token}(?:[을를])?\s+${QUANTITY}\s*개?(?:[을를])?(?:만)?`
  + String.raw`|${QUANTITY}\s*${token}(?:[을를])?(?:만)?)`;
const KOREAN_TO = String.raw`\s*(?:님|씨)?\s*(?:(?:한테|에게|께)(?:로|만)?|(?:의\s*)?(?:주소|계좌|계정|지갑)(?:으로|로|에))`;
const KOREAN_SEND = String.raw`(?:지금\s+|바로\s+)?(?:보내(?:기|자|라|요)?|(?:전송|송금|이체)(?:을|를)?(?:\s*(?:해|하자|하기|할래|할게))?|쏴)`
  + String.raw`(?:\s*(?:줘|줘요|줄래|줄래요|주세요|주라|주십시오|주시겠어요|줄\s*수\s*있어|줄\s*수\s*있어요|고\s*싶어|고\s*싶어요|부탁해|부탁해요|부탁드려요|부탁드립니다))?`;
const ENGLISH_FIRST = String.raw`(?:(?:please|now|(?:can|could|would|will)\s+you|i\s+want\s+to|i\s+need\s+to|i(?:['’]d|\s+would)\s+like\s+to|let['’]s),?\s+)*`;
const englishAmount = (token: string): string => String.raw`(?:${QUANTITY}\s*${token}|(?:(?:all|half)\s+)?(?:of\s+)?(?:my\s+|some\s+)?${KNOWN_TOKEN})`;
const ENGLISH_LAST = String.raw`(?:,?\s+(?:please|now|thanks|thank\s+you))*`;
const END = String.raw`\s*[.!?~]*$`;

const requestPatterns = (name: string): RegExp[] => {
  const to = `(${escapeRegExp(fold(name))})`;
  const korean = `${to}${KOREAN_TO}`;
  return [
    `^${KOREAN_FIRST}${korean}\\s*(?:${koreanAmount(TOKEN)}\\s+)?${KOREAN_SEND}${END}`,
    `^${KOREAN_FIRST}${koreanAmount(KNOWN_TOKEN)}\\s+${korean}\\s*${KOREAN_SEND}${END}`,
    `^${ENGLISH_FIRST}(?:send|pay|give|tip|transfer)\\s+(?:${englishAmount(TOKEN)}\\s+)?to\\s+${to}(?:['’]s\\s+(?:address|wallet|account))?${ENGLISH_LAST}${END}`,
    `^${ENGLISH_FIRST}(?:send|pay|give|tip)\\s+${to}\\s+${englishAmount(KNOWN_TOKEN)}${ENGLISH_LAST}${END}`,
  ].map(pattern => new RegExp(pattern, 'iu'));
};

/**
 * The saved address a plain request to send names exactly. Null unless it is the only
 * reading: other names, look-alikes and other sentences are left for the user to answer.
 */
export const findRecipient = (
  request: string,
  saved: readonly SavedAddress[],
): { typed: string; address: string } | null => {
  if (request.length > MAX_REQUEST_LENGTH) return null;
  const text = request.normalize('NFKC').trim();
  if (/[\n\r]/.test(text)) return null;
  const found = saved.flatMap((entry) => {
    if (!isPlainName(entry.name)) return [];
    return requestPatterns(entry.name).flatMap((pattern) => {
      const typed = pattern.exec(text)?.[1];
      return typed ? [{ entry, typed: typed.replace(/\s+/g, ' ') }] : [];
    });
  });
  const [first] = found;
  if (!first || found.some(({ entry }) => entry.address !== first.entry.address)) return null;
  const { entry, typed } = first;
  if (!entry.sendable) return null;
  const key = skeleton(typed);
  const whole = skeleton(text);
  // Every other entry counts, also one whose name is never matched by itself.
  const isUnclear = saved.some(({ name, address }) => {
    const other = skeleton(name);
    return address !== entry.address && (other === key || (other.includes(key) && whole.includes(other)));
  });
  return isUnclear ? null : { typed, address: entry.address };
};

const RECIPIENT_LINE = /\n+Recipient: [^\n]{1,60} \(g1[0-9a-z]{38}\)(?=\n|$)/g;

/** Only the name the user typed and its address are added; no other saved name leaves the device. */
export const withRecipient = (request: string, saved: readonly SavedAddress[]): string => {
  const recipient = findRecipient(request, saved);
  return recipient ? `${request}\n\nRecipient: ${recipient.typed} (${recipient.address})` : request;
};

/** To name a request on screen. What is sent again keeps a line that the user may have typed. */
export const withoutRecipient = (request: string): string => request.replace(RECIPIENT_LINE, '');

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

/** A name as it can be shown beside an address: nothing in it is hidden or changes the direction. */
export const displayName = (name: string): string => {
  const characters = Array.from(name.replace(HIDDEN, '\ufffd').trim());
  return characters.length > MAX_NAME_LENGTH ? `${characters.slice(0, MAX_NAME_LENGTH - 1).join('')}…` : characters.join('');
};

/** Differ by at most one typed character. */
const isNear = (a: string, b: string): boolean => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return Math.max(a.length, b.length) - start - end <= 1;
};

/** Saved addresses to offer for a request, with the names closest to its words first. */
export const suggestAddresses = (
  request: string,
  saved: readonly SavedAddress[],
): { likely: SavedAddress[]; others: SavedAddress[] } => {
  const words = request.split(/[\s,.!?:;"']+/).map(skeleton).filter(word => word.length > 2);
  const whole = skeleton(request);
  const isLikely = ({ name }: SavedAddress): boolean => {
    const key = skeleton(name);
    if (key.length < 2) return false;
    return whole.includes(key) || (key.length > 2 && words.some(word =>
      key.startsWith(word) || isNear(key, word) || isNear(key, word.slice(0, key.length))));
  };
  const seen = new Set<string>();
  const offered = saved.filter(({ sendable, name, address }) => {
    const key = `${name}|${address}`;
    if (!sendable || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { likely: offered.filter(isLikely), others: offered.filter(entry => !isLikely(entry)) };
};
