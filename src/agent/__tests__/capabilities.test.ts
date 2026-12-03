import { capabilitiesOf, capabilitiesQuestion, renderCapabilities, type CapabilityConfig } from '../capabilities';
import type { RealmAction } from '../realmCatalog';

const off: CapabilityConfig = { transfer: false, approve: false, allowances: false, realmCall: false, catalog: [] };
const ids = (config: Partial<CapabilityConfig>) => capabilitiesOf({ ...off, ...config }).map(({ id }) => id);
const vote: RealmAction = { id: 'vote', title: 'Vote on a GovDAO proposal', description: 'Casts your vote.', path: 'gno.land/r/gov/dao', func: 'Vote',
  examples: { en: ['Vote YES on GovDAO proposal 5'], ko: ['GovDAO 5번 제안에 YES로 투표해줘'] } };

describe('capabilitiesOf', () => {
  it('lists only what needs no permission when the host switched nothing on', () => {
    expect(ids({})).toEqual(['explain', 'balance', 'history', 'token_info', 'nfts']);
  });

  it('adds each thing the host switched on, and no other', () => {
    expect(ids({ transfer: true })).toContain('transfer');
    expect(ids({ transfer: true })).not.toContain('approve');
    expect(ids({ approve: true })).toEqual([...ids({}), 'approve']);
    expect(ids({ allowances: true })).toContain('approvals');
    expect(ids({ swap: { provider: 'GnoSwap' } })).toContain('swap');
    expect(ids({ realmCall: true })).toContain('realm_call');
  });

  it('lists a catalog action only with realm calls, under its own id, in the host words with its examples', () => {
    expect(ids({ catalog: [vote] })).not.toContain('realm:vote');
    const list = capabilitiesOf({ ...off, realmCall: true, catalog: [vote] });
    expect(list.at(-1)).toEqual({
      id: 'realm:vote', kind: 'prepare', title: { en: vote.title, ko: vote.title }, description: { en: vote.description, ko: vote.description },
      examples: { en: ['Vote YES on GovDAO proposal 5'], ko: ['GovDAO 5번 제안에 YES로 투표해줘'] },
    });
  });

  it('names the exchange of the swap screen in both languages', () => {
    const swap = capabilitiesOf({ ...off, swap: { provider: 'GnoSwap' } }).find(({ id }) => id === 'swap')!;
    expect(swap.description.en).toContain("GnoSwap's swap screen");
    expect(swap.description.ko).toContain('GnoSwap 스왑 화면');
  });

  it('gives every capability a title, a description and an example in both languages', () => {
    const everything = capabilitiesOf({ transfer: true, approve: true, allowances: true, realmCall: true, catalog: [], swap: { provider: 'GnoSwap' } });
    for (const item of everything) {
      for (const language of ['en', 'ko'] as const) {
        expect(item.title[language].trim()).not.toBe('');
        expect(item.description[language].trim()).not.toBe('');
        expect(item.examples[language].length).toBeGreaterThan(0);
      }
      // Korean examples are Korean and English ones are not.
      expect(item.examples.ko.every(example => /[가-힣]/u.test(example))).toBe(true);
      expect(item.examples.en.some(example => /[가-힣]/u.test(example))).toBe(false);
    }
  });
});

describe('capabilitiesQuestion', () => {
  it.each([
    'What can you do?', 'what can you do for me', 'What do you support?', 'what can this assistant do', 'What are your features?',
    'what tools are available', 'How can you help me?', 'What can I ask you?', 'list your capabilities', 'Show me all the supported commands',
    '뭘 할 수 있어?', '무엇을 도와줄 수 있어?', '어떤 기능이 있어?', '어떤 걸 지원해?', '지원하는 기능 알려줘', '지원되는 도구 목록 보여줘',
    '할 수 있는 게 뭐야', '너 뭐 시킬 수 있어?', '기능 목록 보여줘', '너 뭘 할 수 있어?',
    'Show the tools you support', 'what functions can you do', 'List your supported tools',
  ])('is a question about the assistant: %s', text => expect(capabilitiesQuestion(text)).toBe(true));

  it.each([
    'What is GNOT?', 'Send 1 GNOT to carol', 'Swap 1 GNOT for GNS', "What's my GNS balance?", 'What can I do with my GNOT?',
    'What do you think about GNS?', 'Show my recent transactions', 'GNOT가 뭐야?', '내 잔고 알려줘', 'carol에게 1 GNOT 보내줘',
    '이 토큰으로 뭘 할 수 있어?', 'How do I swap?', 'hello',
    // Questions about a realm are lookups, not about the assistant.
    'Show the functions of gno.land/r/gov/dao', 'what functions does the staker have?', 'What are the functions of this realm?',
    'what functions are available in the staker?', 'List the functions of gno.land/r/gnoswap/staker',
  ])('is not: %s', text => expect(capabilitiesQuestion(text)).toBe(false));
});

describe('renderCapabilities', () => {
  const list = capabilitiesOf({ ...off, transfer: true });

  it('answers in English, with one example each, unless the text has Hangul', () => {
    const text = renderCapabilities('What can you do?', list);
    expect(text).toContain('Here is what I can do:');
    expect(text).toContain('- Send tokens: Prepares a transfer');
    expect(text).toContain('(e.g. “Send 1 GNOT to carol”)');
    expect(text).toContain('I never sign or send anything');
    expect(text).not.toMatch(/[가-힣]/u);
  });

  it('answers in Korean when the text has Hangul', () => {
    const text = renderCapabilities('뭘 할 수 있어?', list);
    expect(text).toContain('제가 할 수 있는 일은 다음과 같습니다.');
    expect(text).toContain('- 토큰 보내기:');
    expect(text).toContain('(예: “carol에게 1 GNOT 보내줘”)');
  });

  it('leaves out the example of an entry that has none', () => {
    const text = renderCapabilities('What can you do?', capabilitiesOf({ ...off, realmCall: true, catalog: [{ ...vote, examples: undefined }] }));
    expect(text).toContain('- Vote on a GovDAO proposal: Casts your vote.\n');
  });
});
