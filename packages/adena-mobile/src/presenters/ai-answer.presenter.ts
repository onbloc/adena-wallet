// The assistant's fixed replies (written by adena-ai for lookups that failed, transactions it prepared, and its warnings)
// are plain machine statements. These rules say the same thing the way the app talks: no tool names, no raw data, one
// language per reply. Facts the answer carries (amounts, addresses, a failure's reason) are never rewritten.

interface Rule {
  // Matches the reply in English and in the Korean adena-ai writes; `$1` is a detail worth keeping.
  pattern: RegExp;
  en: string;
  ko: string;
}

export const isKorean = (text: string): boolean => /[\uac00-\ud7a3]/u.test(text);

const ANSWER_RULES: Rule[] = [
  {
    pattern: /^(?:Some lookups could not be verified\. Review the individual tool results\.|일부 조회를 확인하지 못했습니다\. 각 도구 결과를 직접 확인해 주세요\.)$/gm,
    en: 'Some of the information couldn\'t be confirmed. Please try again in a moment.',
    ko: '일부 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
  },
  {
    pattern: /^(?:Unable to complete the requested lookup|요청한 조회를 완료하지 못했습니다):.*$/gm,
    en: 'I couldn\'t complete that request. Please try again, or ask in a different way.',
    ko: '요청을 완료하지 못했어요. 다시 시도하거나 다른 표현으로 물어봐 주세요.',
  },
  {
    pattern: /^(?:The required wallet lookups did not complete successfully\.|필요한 지갑 조회가 정상적으로 완료되지 않았습니다\.)$/gm,
    en: 'I couldn\'t finish checking your wallet. Please try again.',
    ko: '지갑 정보를 끝까지 확인하지 못했어요. 다시 시도해 주세요.',
  },
  {
    pattern: /^(?:No wallet lookup or answer completed\.|완료된 지갑 조회나 답변이 없습니다\.)$/gm,
    en: 'I don\'t have an answer for that yet. Please try again.',
    ko: '아직 답을 드리지 못했어요. 다시 시도해 주세요.',
  },
  {
    pattern: /^(?:The requested explanation did not complete\.|요청한 설명이 완료되지 않았습니다\.)$/gm,
    en: 'I couldn\'t finish the explanation. Please try again.',
    ko: '설명을 끝까지 드리지 못했어요. 다시 시도해 주세요.',
  },
  {
    pattern: /^(?:Tool results did not match the requested action and are not trusted\.|도구 결과가 요청한 작업과 일치하지 않아 신뢰할 수 없습니다\.)$/gm,
    en: 'The result didn\'t match what you asked for, so I didn\'t use it.',
    ko: '결과가 요청과 맞지 않아 사용하지 않았어요.',
  },
  {
    pattern: /^Transaction preparation failed: (.*)$/gm,
    en: 'I couldn\'t prepare the transaction: $1. Nothing was sent.',
    ko: '거래를 준비하지 못했어요: $1. 아무것도 전송되지 않았어요.',
  },
  {
    pattern: /^(?:Transaction preparation was not confirmed\.|거래 준비를 확인하지 못했습니다\.)$/gm,
    en: 'I couldn\'t prepare the transaction. Nothing was sent.',
    ko: '거래를 준비하지 못했어요. 아무것도 전송되지 않았어요.',
  },
  {
    pattern: /(?:Unsigned transaction prepared\. Nothing was sent\.|서명되지 않은 거래가 준비되었습니다\. 아무것도 전송되지 않았습니다\.)/g,
    en: 'I prepared the transaction. Review and confirm it below; nothing has been sent yet.',
    ko: '거래를 준비했어요. 아래에서 확인하고 승인해 주세요. 아직 아무것도 전송되지 않았어요.',
  },
  // The estimate of a prepared transaction is on its review sheet, so a dry run that passed needs no line of its own.
  {
    pattern: / (?:Dry run: it would succeed|사전 시뮬레이션: 성공 예상)(?: \([^)]*\))?\./g,
    en: '',
    ko: '',
  },
  {
    pattern: / (?:Dry run unavailable: the wallet could not simulate it\.|사전 시뮬레이션 불가: 지갑이 시뮬레이션하지 못했습니다\.)/g,
    en: ' I couldn\'t pre-check it, so it may fail when sent.',
    ko: ' 미리 확인하지 못해서 전송할 때 실패할 수 있어요.',
  },
];

const WARNING_RULES: Rule[] = [
  {
    pattern: /^No wallet lookup was performed; this is an unverified model explanation\.$/,
    en: 'This is a general explanation, not based on your wallet data.',
    ko: '지갑 데이터를 조회하지 않은 일반적인 설명이에요.',
  },
  {
    pattern: /^The explanatory text is model-generated; current facts are rendered separately from tool results\.$/,
    en: 'The explanation is written by AI. Balances and other figures come from your wallet data.',
    ko: '설명은 AI가 작성했어요. 잔고 같은 수치는 지갑 데이터에서 가져왔어요.',
  },
  {
    pattern: /^Audit logging failed\. Completed tool results were preserved and further execution was paused\.$/,
    en: 'Activity logging failed, so I paused further actions. The results above are kept.',
    ko: '활동 기록에 실패해서 추가 작업을 멈췄어요. 위 결과는 그대로 유지돼요.',
  },
  {
    pattern: /^Audit logging failed; transaction preparation was stopped\.$/,
    en: 'Activity logging failed, so I stopped preparing the transaction.',
    ko: '활동 기록에 실패해서 거래 준비를 멈췄어요.',
  },
];

const apply = (text: string, rules: Rule[], korean: boolean): string =>
  rules.reduce((current, rule) => current.replace(rule.pattern, korean ? rule.ko : rule.en), text);

// A reply as the chat shows it. Replacements leave blank lines behind when a sentence goes, so those are tidied.
export const polishAnswer = (text: string, korean: boolean): string =>
  apply(text, ANSWER_RULES, korean).replace(/\n{3,}/g, '\n\n').replace(/[ \t]+$/gm, '');

export const polishWarning = (warning: string, korean: boolean): string => apply(warning, WARNING_RULES, korean);
