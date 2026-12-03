import type { PreparationProposal } from './requestIntent';

type Operation = Exclude<PreparationProposal, { operation: 'clarification' }>['operation'];

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const identifier = String.raw`[\p{L}\p{N}][\p{L}\p{N}._:/-]*`;
const separator = String.raw`(?:,|&|\b(?:and|or|plus)\b|\bas\s+well\s+as\b|이랑|랑|하고|와|과|및|또는|이나|나)`;
const recipientSeparator = String.raw`(?:,\s*(?:and|or)\b|,|&|\b(?:and|or|plus)\b|\bas\s+well\s+as\b)`;
const quantity = String.raw`(?:\d+(?:\.\d+)?%?|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|all)`;
const assetWord = String.raw`[\p{L}][\p{L}\p{N}._:/-]*`;
const assetItem = String.raw`(?:${quantity}\s*(?:of\s+(?:the\s+)?(?:token\s+at\s+)?)?${assetWord}|${assetWord}\s*${quantity}\s*(?:개|개씩)?)`;
const coordinatedAmounts = new RegExp(String.raw`(?<![\p{L}\p{N}_])${assetItem}\s*${separator}\s*${assetItem}(?![a-z0-9._:/-])`, 'iu');
const separatedAmounts = new RegExp(String.raw`(?<![\p{L}\p{N}_])${assetItem}[^!?;\n]{0,160}?${separator}\s*${assetItem}(?![a-z0-9._:/-])`, 'iu');
const nonIdentifier: Record<string, true> = {
  a: true, an: true, and: true, approve: true, but: true, do: true, dont: true, for: true, from: true,
  it: true, just: true, no: true, not: true, or: true, please: true, send: true, then: true, thank: true,
  thanks: true, the: true, to: true, transfer: true, with: true,
};

// Quoted instructions are data, not a request from the account owner.
function withoutQuotations(text: string): string {
  return text.replace(/"[^"\n]*"|“[^”\n]*”|`[^`\n]*`/gu, ' ')
    .replace(/(^|[^\p{L}\p{N}])'[^'\n]*'(?=$|[^\p{L}\p{N}])/gu, '$1 ');
}

export function asksAboutAction(text: string): boolean {
  return /\b(?:how|why|whether|what|when|where|who|if|recommend|recommendation|advice|advise|suggest|explain|hypothetical)\b/i.test(text)
    || /\b(?:should|shall|can|could|would|will|do|may|might)\s+(?:i|we)\b/i.test(text)
    || /\bshould\s+you\b/i.test(text)
    || /(?:어떻게|얼마|방법|좋을까|좋을까요|(?<!(?:주면|줬으면|주었으면)\s*)좋겠|괜찮을까|괜찮을까요|무슨\s*뜻|줘야\s*(?:할까|하나|할까요)|해야\s*(?:할까|하나|할까요)|(?:보낼|전송할|송금할)\s*(?:만큼|수\s*(?:있|없))|(?:보내면|전송하면|송금하면)\s*(?:될까|돼|좋|괜찮))/u.test(text);
}

// Only a command or a request addressed to the assistant is evidence of an English action.
function englishActions(text: string, proposal: Exclude<PreparationProposal, { operation: 'clarification' }>): Operation[] {
  const result: Operation[] = [];
  const verbs = /(?<![\p{L}\p{N}_/.-])(?:send|transfer|pay|remit|wire|forward|shoot|move|approve|allow|authorize|permit|let|grant|give|set|sending|paying|transferring|approving|allowing|authorizing|(?:make|do|initiate)\s+(?:an?\s+)?(?:transfer|payment|approval|allowance))(?!(?!\p{Script=Hangul})[\p{L}\p{N}_/-])/giu;
  for (const match of text.matchAll(verbs)) {
    const verb = match[0].toLowerCase();
    const before = text.slice(0, match.index);
    const sentence = before.split(/[.!?;\n]/u).at(-1) ?? '';
    const clause = (sentence.split(/,|\b(?:and|or|but|then)\b/iu).at(-1) ?? '').trim();
    if (/\b(?:do\s+not|don't|never|without|not)\b[^,;.!?]*\b(?:and|or)\s*$/iu.test(sentence)
      && !/\bbut\b/iu.test(sentence)) continue;
    const trailingTransfer = proposal.operation === 'transfer' && proposal.amount.kind === 'exact'
      && /^(?:send|transfer|pay|remit)$/u.test(verb)
      && /^[\s.!?]*$/u.test(text.slice(match.index + match[0].length))
      && new RegExp(String.raw`^\s*${escapeRegex(proposal.recipient)}\s+${escapeRegex(proposal.amount.value)}\s+${escapeRegex(proposal.asset.value)}\s*$`, 'iu').test(before);
    const rest = text.slice(match.index + match[0].length);
    // An English verb with a Korean ending ("Approve 해줘") is a command wherever it stands.
    const koreanCommand = /^\s*(?:해(?:\s*(?:줘|주세요|줄래요?|주실래요?))?|하세요|하자)(?![가-힣])/u.test(rest);
    if (!koreanCommand
      && !/^(?:(?:hey|hi|yo|yeah|yep|so|alright|cool|oh|okay|ok|well|please|pls|plz|kindly|just|now|also|additionally|next)\s*)*$/iu.test(clause)
      && !/\b(?:(?:can|could|will|would)\s+you(?:\s+(?:please|pls|plz|kindly|just))?|(?:would|could|do)\s+you\s+mind|you\s+to(?:\s+(?:please|kindly))?|let['’]s|let\s+(?:me|us)|(?:i|we)(?:['’]d)?(?:\s+(?:would|really|just|do))*\s+(?:want|need|wanna|like)(?:\s+you)?(?:\s+to)?)\s*$/iu.test(clause)
      && !/^(?:(?:please|kindly|just)\s+)*(?:prepare|draft|create)(?:\s+an?)?$/iu.test(clause)
      && !trailingTransfer) continue;
    const approvalNoun = /\b(?:allowance|approval|permission|access)\b/iu.test(rest);
    if (verb === 'let' && /^(?:['’]s\b|\s+(?:me|us)\b)/iu.test(rest)) continue;
    if (/^(?:grant|set)$/u.test(verb) && !approvalNoun) continue;
    // "-ing" is a request only right after "would you mind".
    if (/ing$/u.test(verb) && !/\b(?:would|could|do)\s+you\s+mind\s*$/iu.test(clause)) continue;
    const transfer = /^(?:send|transfer|pay|remit|wire|forward|shoot|move)/u.test(verb) || /^(?:give|(?:make|do|initiate)\s+(?:an?\s+)?(?:transfer|payment))$/u.test(verb.replace(/\s+/gu, ' '));
    result.push(transfer && !(verb === 'give' && approvalNoun) ? 'transfer' : 'approve');
  }
  // "I want carol to get 1 GNOT" / "I want carol to be able to spend 10 GNS": the wish names the recipient, not a verb.
  const wish = /\b(?:i|we)(?:['’]d)?(?:\s+(?:would|really|just|do))*\s+(?:want|need|wanna|like)\s+[^\s,.!?;]+\s+to\s+(?:(get|receive|have)|be\s+able\s+to\s+(?:spend|use))\b/iu.exec(text);
  if (wish && !/\b(?:do\s+not|don['’]t|never|not|without)\b/iu.test(text.slice(0, wish.index + wish[0].length))) result.push(wish[1] ? 'transfer' : 'approve');
  return result;
}

function koreanActions(text: string): Operation[] {
  const result: Operation[] = [];
  const expressions: [Operation, RegExp][] = [
    ['transfer', /(?:보내\s*(?:줘|주세요|주시겠|주실래|주실\s*수|줄|라|주라|세요|요(?=$|[.!?])|자(?=$|[.!?])|(?=$|[.!?])|(?:주면|줬으면|주었으면)\s*좋겠|고\s*싶)|(?:부쳐|쏴|넘겨|건네)\s*(?:줘|주세요|줄|주실|주라)|(?:송금|전송|이체)\s*(?:(?:좀|한번)\s*)?(?:해|하(?:세요|여|라)|부탁|하고\s*싶|(?=$|[.!?])))/gu],
    ['approve', /(?:(?:승인|허용|허락|허가|어프루브)\s*(?:(?:좀|한번)\s*)?(?:해|하(?:세요|여|라)|부탁|하고\s*싶|(?=$|[.!?]))|권한\s*(?:을\s*)?(?:줘|주세요|부여)|(?:쓸|사용할|쓰도록|사용하도록|쓰게|사용하게)\s*(?:수\s*(?:있게|있도록)\s*)?(?:해줘|해주세요|해줄|해\s*(?=$|[.!?])))/gu],
  ];
  for (const [operation, expression] of expressions) {
    for (const match of text.matchAll(expression)) {
      const before = text.slice(0, match.index);
      const after = text.slice(match.index + match[0].length);
      if (/(?:안|못)\s*$/u.test(before) || /^(?:주|드리|하|해|줄)?지\s*(?:마|말|않|못)|^(?:서는|면|도)?\s*안\s*(?:돼|되)/u.test(after)) continue;
      result.push(operation);
    }
  }
  // A connective action before a requested action is a second task, not merely context.
  if (result.length) {
    if (/보내고(?!\s*싶)|(?:송금|전송|이체)하고(?!\s*싶)/u.test(text)) result.push('transfer');
    if (/(?:승인|허용|허락)하고(?!\s*싶)/u.test(text)) result.push('approve');
  }
  return result;
}
function negatesAction(text: string, operation: Operation): boolean {
  if (operation === 'transfer') {
    return /\b(?:do\s+not|don't|never|without|not\s+to)\s+(?:(?:ever|actually|please)\s+)*(?:send|sending|transfer|transferring|pay|paying|remit|wire|forward|shoot|move)\b/iu.test(text)
      || /(?:안|못)\s*(?:보내|송금|전송|이체)|(?:보내|송금|전송|이체).{0,8}(?:지\s*(?:마|말|않)|하지\s*(?:마|말|않))/u.test(text);
  }
  return /\b(?:do\s+not|don't|never|without|not\s+to)\s+(?:(?:ever|actually|please)\s+)*(?:approve|approving|allow|allowing|authorize|permit|grant)\b/iu.test(text)
    || /(?:안|못)\s*(?:승인|허용)|(?:승인|허용).{0,8}(?:지\s*(?:마|말|않)|하지\s*(?:마|말|않))/u.test(text);
}

// A later retraction or condition withdraws an otherwise explicit request.
export function retractsAction(text: string): boolean {
  return /\bnever\s*mind\b|\bunless\b|\bactually,?\s*(?:don['’]?t|do\s+not|cancel|forget|stop)|\b(?:cancel|forget|scratch|ignore)\s+(?:that|it|this)\b/iu.test(text)
    || /취소|없던\s*걸로|됐어|그만\s*(?:할래|해|둘래|둬)|말고\s*(?:취소|됐)/u.test(text);
}


function coordinatedAssets(text: string, asset: string, recipient: string): boolean {
  if (coordinatedAmounts.test(text) || separatedAmounts.test(text)) return true;
  const named = escapeRegex(asset);
  // The recipient beside the amount ("Approve carol, 10 GNS") is not a second asset.
  const another = (word: string) => !Object.hasOwn(nonIdentifier, word.toLowerCase()) && word.toLowerCase() !== recipient.toLowerCase();
  const after = new RegExp(String.raw`(?<![\p{L}\p{N}_/.-])${named}\s*${separator}\s*(?:${quantity}\s*)?(${assetWord})`, 'iu').exec(text);
  if (after && another(after[1])
    && !/^(?:can|could|will|would)\s+you\b/iu.test(text.slice(after.index + after[0].length - after[1].length))) return true;
  const before = new RegExp(String.raw`(?<![\p{L}\p{N}_/.-])(${assetWord})\s*${separator}\s*(?:${quantity}\s*)?${named}(?![a-z0-9._:/-])`, 'iu').exec(text);
  return !!before && another(before[1]);
}

function coordinatedRecipients(text: string, recipient: string): boolean {
  const name = escapeRegex(recipient);
  const expressions = [
    new RegExp(String.raw`(?<![\p{L}\p{N}_])${name}\s*${recipientSeparator}\s*(?:to\s+)?(${identifier})`, 'iu'),
    new RegExp(String.raw`(?<![\p{L}\p{N}_])(${identifier})\s*${recipientSeparator}\s*(?:to\s+)?${name}(?![\p{L}\p{N}_])`, 'iu'),
    new RegExp(String.raw`(?<![\p{L}\p{N}_])${name}(?:이랑|랑|하고|와|과)\s*(${identifier})(?:에게|한테|께|\s*(?:주소)?로)`, 'iu'),
    new RegExp(String.raw`(?<![\p{L}\p{N}_])(${identifier})(?:이랑|랑|하고|와|과)\s*${name}(?:에게|한테|께|\s*(?:주소)?로)`, 'iu'),
    new RegExp(String.raw`(?<![\p{L}\p{N}_])${name}(?:에게|한테|께)\s*(?:및|그리고|또는)\s*(${identifier})(?:에게|한테|께)`, 'iu'),
    new RegExp(String.raw`(?<![\p{L}\p{N}_])(${identifier})(?:에게|한테|께)\s*(?:및|그리고|또는)\s*${name}(?:에게|한테|께)`, 'iu'),
  ];
  return expressions.some(expression => {
    const other = expression.exec(text)?.[1]?.toLowerCase();
    return other !== undefined && other !== recipient.toLowerCase() && !Object.hasOwn(nonIdentifier, other) && !/^\d+(?:\.\d+)?$/u.test(other);
  });
}

/** Model output is a proposal: verify that one matching action is requested in the current turn. */
export function preparationEvidence(text: string, proposal: Exclude<PreparationProposal, { operation: 'clarification' }>): 'action' | 'multiple' | undefined {
  const request = withoutQuotations(text);
  if (asksAboutAction(request)) return 'action';
  const actions = [...englishActions(request, proposal), ...koreanActions(request)];
  if (!actions.includes(proposal.operation) || negatesAction(request, proposal.operation) || retractsAction(request)) return 'action';
  // Quoted identifiers can still name additional recipients/assets, even though quoted
  // instructions alone are never evidence that an action was requested.
  let identifiers = text.replace(/["'“”‘’`]/gu, '')
    .replace(/\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+and\s+a\s+half\b/giu, '0');
  if (!/["'“”‘’`]/u.test(text)) {
    const asset = escapeRegex(proposal.asset.value);
    const correction = new RegExp(String.raw`(\d+(?:\.\d+)?)(\s+${asset}\s+[^,;!?]*),\s*아니\s*(?:잠깐)?\s*,?\s*(\d+(?:\.\d+)?\s+${asset})(?=$|[^\p{L}\p{N}_/]|\p{Script=Hangul})`, 'iu');
    identifiers = identifiers.replace(correction, ' $2 $3');
  }
  if (actions.length !== 1 || coordinatedAssets(identifiers, proposal.asset.value, proposal.recipient) || coordinatedRecipients(identifiers, proposal.recipient)) return 'multiple';
  return undefined;
}
