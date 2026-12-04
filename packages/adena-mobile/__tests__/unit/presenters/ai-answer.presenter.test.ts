import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { isKorean, polishAnswer, polishWarning } from '../../../src/presenters/ai-answer.presenter';

describe('isKorean', () => {
  it('tells the language the user wrote in', () => {
    expect(isKorean('GNS 전송 내역 보여줘')).toBe(true);
    expect(isKorean('show my GNS transfers')).toBe(false);
  });
});

describe('polishAnswer', () => {
  it.each([
    ['Some lookups could not be verified. Review the individual tool results.', '일부 조회를 확인하지 못했습니다. 각 도구 결과를 직접 확인해 주세요.'],
    ['Unable to complete the requested lookup: show GNS transfers', '요청한 조회를 완료하지 못했습니다: GNS 전송 내역'],
    ['The required wallet lookups did not complete successfully.', '필요한 지갑 조회가 정상적으로 완료되지 않았습니다.'],
    ['No wallet lookup or answer completed.', '완료된 지갑 조회나 답변이 없습니다.'],
    ['The requested explanation did not complete.', '요청한 설명이 완료되지 않았습니다.'],
    ['Tool results did not match the requested action and are not trusted.', '도구 결과가 요청한 작업과 일치하지 않아 신뢰할 수 없습니다.'],
  ])('rewords %p the same way whichever language the agent wrote it in', (english, korean) => {
    const asEnglish = polishAnswer(english, false);
    const asKorean = polishAnswer(english, true);

    expect(asEnglish).not.toBe(english);
    expect(asEnglish).not.toMatch(/tool|lookup\b/i);
    expect(polishAnswer(korean, false)).toBe(asEnglish);
    expect(polishAnswer(korean, true)).toBe(asKorean);
    expect(asKorean).toMatch(/[\uac00-\ud7a3]/u);
  });

  it('does not echo the request a failed lookup names', () => {
    expect(polishAnswer('Unable to complete the requested lookup: send me everything', false)).not.toContain('send me everything');
  });

  it('keeps the reason a transaction could not be prepared, since it is the useful part', () => {
    expect(polishAnswer('Transaction preparation failed: Balance is too low (available 1 GNOT)', false))
      .toBe('I couldn\'t prepare the transaction: Balance is too low (available 1 GNOT). Nothing was sent.');
    expect(polishAnswer('Transaction preparation failed: Balance is too low (available 1 GNOT)', true))
      .toBe('거래를 준비하지 못했어요: Balance is too low (available 1 GNOT). 아무것도 전송되지 않았어요.');
    expect(polishAnswer('Transaction preparation was not confirmed.', false)).toBe('I couldn\'t prepare the transaction. Nothing was sent.');
  });

  it('points a prepared transaction to its card and drops the dry run that passed', () => {
    const prepared = 'Unsigned transaction prepared. Nothing was sent. Dry run: it would succeed (gas used 107923502, total cost 118715; amounts in base units).';

    expect(polishAnswer(prepared, false)).toBe('I prepared the transaction. Review and confirm it below; nothing has been sent yet.');
    expect(polishAnswer('서명되지 않은 거래가 준비되었습니다. 아무것도 전송되지 않았습니다. 사전 시뮬레이션: 성공 예상 (가스 사용량 5; 금액은 기본 단위).', true))
      .toBe('거래를 준비했어요. 아래에서 확인하고 승인해 주세요. 아직 아무것도 전송되지 않았어요.');
  });

  it('keeps a dry run that could not be made, since the user should know the transaction was not pre-checked', () => {
    expect(polishAnswer('Unsigned transaction prepared. Nothing was sent. Dry run unavailable: the wallet could not simulate it.', false))
      .toBe('I prepared the transaction. Review and confirm it below; nothing has been sent yet. I couldn\'t pre-check it, so it may fail when sent.');
  });

  it('leaves a reply it does not know, and every other part of the answer, as it is', () => {
    const text = 'You hold 11 GNOT.\n\nSome lookups could not be verified. Review the individual tool results.\n\nMy GNS is fine.';

    expect(polishAnswer(text, false)).toBe('You hold 11 GNOT.\n\nSome of the information couldn\'t be confirmed. Please try again in a moment.\n\nMy GNS is fine.');
    expect(polishAnswer('Please restate the recipient, amount, and asset. No transaction was prepared.', false)).toBe('Please restate the recipient, amount, and asset. No transaction was prepared.');
  });
});

describe('polishWarning', () => {
  it('rewords the warnings adena-ai raises, in either language', () => {
    expect(polishWarning('No wallet lookup was performed; this is an unverified model explanation.', false)).toBe('This is a general explanation, not based on your wallet data.');
    expect(polishWarning('The explanatory text is model-generated; current facts are rendered separately from tool results.', true))
      .toBe('설명은 AI가 작성했어요. 잔고 같은 수치는 지갑 데이터에서 가져왔어요.');
    expect(polishWarning('Audit logging failed. Completed tool results were preserved and further execution was paused.', false))
      .toBe('Activity logging failed, so I paused further actions. The results above are kept.');
  });

  it('leaves a warning it does not know as it is', () => {
    expect(polishWarning('This address has never received funds from you.', true)).toBe('This address has never received funds from you.');
  });
});

describe('polishAnswer on a whole answer', () => {
  it('rewords every fixed reply of a failed answer and leaves no stray blank line or trailing space', () => {
    const failed = [
      'Some lookups could not be verified. Review the individual tool results.',
      'Unable to complete the requested lookup: GNS transfers',
      'The required wallet lookups did not complete successfully.',
    ].join('\n\n');
    const text = polishAnswer(failed, true);

    expect(text.split('\n\n')).toEqual([
      '일부 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
      '요청을 완료하지 못했어요. 다시 시도하거나 다른 표현으로 물어봐 주세요.',
      '지갑 정보를 끝까지 확인하지 못했어요. 다시 시도해 주세요.',
    ]);
    expect(text).not.toMatch(/[ \t]$/m);
  });

  it('is stable: a reply that was already reworded is not reworded again', () => {
    const once = polishAnswer('Unsigned transaction prepared. Nothing was sent. Dry run unavailable: the wallet could not simulate it.', false);

    expect(polishAnswer(once, false)).toBe(once);
    expect(polishAnswer(polishAnswer('Some lookups could not be verified. Review the individual tool results.', true), true))
      .toBe('일부 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
  });

  it('only touches a fixed reply that stands as its own line, never the same words inside an answer', () => {
    const text = 'The model said: Some lookups could not be verified. Review the individual tool results.';

    expect(polishAnswer(text, false)).toBe(text);
  });
});

// The replies above are matched by their exact wording, which adena-ai owns and a subtree sync can change. If this
// fails after a sync, update the rules in ai-answer.presenter.ts to the new wording.
describe('the wording adena-ai writes', () => {
  const source = ['agent.ts', 'answerGuard.ts']
    .map(file => readFileSync(join(__dirname, '../../../../adena-ai/src/agent', file), 'utf8'))
    .join('\n');

  it.each([
    'Some lookups could not be verified. Review the individual tool results.',
    '일부 조회를 확인하지 못했습니다. 각 도구 결과를 직접 확인해 주세요.',
    'Unable to complete the requested lookup',
    '요청한 조회를 완료하지 못했습니다',
    'The required wallet lookups did not complete successfully.',
    '필요한 지갑 조회가 정상적으로 완료되지 않았습니다.',
    'No wallet lookup or answer completed.',
    '완료된 지갑 조회나 답변이 없습니다.',
    'The requested explanation did not complete.',
    '요청한 설명이 완료되지 않았습니다.',
    'Tool results did not match the requested action and are not trusted.',
    '도구 결과가 요청한 작업과 일치하지 않아 신뢰할 수 없습니다.',
    'Transaction preparation failed:',
    'Transaction preparation was not confirmed.',
    '거래 준비를 확인하지 못했습니다.',
    'Unsigned transaction prepared. Nothing was sent.',
    '서명되지 않은 거래가 준비되었습니다. 아무것도 전송되지 않았습니다.',
    'Dry run: it would succeed',
    '사전 시뮬레이션: 성공 예상',
    'Dry run unavailable: the wallet could not simulate it.',
    '사전 시뮬레이션 불가: 지갑이 시뮬레이션하지 못했습니다.',
    'No wallet lookup was performed; this is an unverified model explanation.',
    'The explanatory text is model-generated; current facts are rendered separately from tool results.',
    'Audit logging failed. Completed tool results were preserved and further execution was paused.',
    'Audit logging failed; transaction preparation was stopped.',
  ])('still writes %p', (phrase) => {
    expect(source).toContain(phrase);
  });
});
