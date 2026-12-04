import { swapCommands, swapEvidence } from '../swapIntent';

const tokens = ['GNOT', 'GNS'];
const read = (from: string | null, to: string | null, amount: string | null = null) => ({ from, to, amount });

describe('swapCommands', () => {
  it.each([
    'Swap 1 GNOT for GNS', 'please swap 1 GNOT for GNS', 'can you swap 1 GNOT for GNS?', "I'd like to exchange GNOT for GNS",
    '1 GNOT를 GNS로 바꿔줘', 'GNOT를 GNS로 스왑해줘', 'GNOT를 GNS로 스왑하고 싶어', 'swap해줘 GNOT를 GNS로',
  ])('reads a command, a polite ask or a wish as one swap: %s', text => expect(swapCommands(text)).toBe('one'));

  it.each([
    'How do I swap GNOT for GNS?', "Don't swap GNOT for GNS", 'I swapped GNOT for GNS yesterday', 'what is the exchange rate GNOT to GNS',
    'exchange rate of GNOT', 'GNOT를 GNS로 스왑하지 마', '스왑이 뭐야?', 'I want to know how swap works', 'swap GNOT for GNS, never mind',
    'What does swapping mean', 'Hello there',
  ])('reads no swap in a question, a negation, the past, a rate or a retraction: %s', text => expect(swapCommands(text)).toBe('none'));

  it('counts two', () => {
    expect(swapCommands('swap 1 GNOT for GNS and swap 1 GNS for GNOT')).toBe('many');
    expect(swapCommands('GNOT를 GNS로 스왑해줘 그리고 GNS를 GNOT로 스왑해줘')).toBe('many');
  });
});

describe('swapEvidence', () => {
  describe('hands over what is written, in the order it is written', () => {
    it.each([
      ['Swap 1 GNOT for GNS', read('GNOT', 'GNS', '1'), { from: 'GNOT', to: 'GNS', amount: '1' }],
      ['swap 1 gnot for gns please', read('gnot', 'gns', '1'), { from: 'GNOT', to: 'GNS', amount: '1' }],
      ['exchange 2.5 GNOT into GNS', read('GNOT', 'GNS', '2.5'), { from: 'GNOT', to: 'GNS', amount: '2.5' }],
      ['convert GNOT to GNS', read('GNOT', 'GNS'), { from: 'GNOT', to: 'GNS' }],
      ['I want to swap my GNS for GNOT', read('GNS', 'GNOT'), { from: 'GNS', to: 'GNOT' }],
      ['could you swap 10 GNS to GNOT?', read('GNS', 'GNOT', '10'), { from: 'GNS', to: 'GNOT', amount: '10' }],
      ['swap from GNOT to GNS', read('GNOT', 'GNS'), { from: 'GNOT', to: 'GNS' }],
      ['1 GNOT를 GNS로 바꿔줘', read('GNOT', 'GNS', '1'), { from: 'GNOT', to: 'GNS', amount: '1' }],
      ['GNOT 1개를 GNS로 스왑해줘', read('GNOT', 'GNS', '1'), { from: 'GNOT', to: 'GNS', amount: '1' }],
      ['GNS로 GNOT 1개를 바꿔줘', read('GNOT', 'GNS', '1'), { from: 'GNOT', to: 'GNS', amount: '1' }],
      ['GNOT에서 GNS로 교환하고 싶어', read('GNOT', 'GNS'), { from: 'GNOT', to: 'GNS' }],
      ['1 GNOT를 GNS로 swap 해줘', read('GNOT', 'GNS', '1'), { from: 'GNOT', to: 'GNS', amount: '1' }],
      ['GNOT 전부 GNS로 스왑해줘', read('GNOT', 'GNS'), { from: 'GNOT', to: 'GNS' }],
      // The words settle the direction, not the order the model wrote the two in.
      ['swap GNS for GNOT', read('GNOT', 'GNS'), { from: 'GNS', to: 'GNOT' }],
      ['GNS로 GNOT를 바꿔줘', read('GNS', 'GNOT'), { from: 'GNOT', to: 'GNS' }],
      ['swap 5 GNS for GNOT', read('GNOT', 'GNS', '5'), { from: 'GNS', to: 'GNOT', amount: '5' }],
      // An amount the model made up where the words hold no digit is dropped; the screen asks for it.
      ['swap my GNS into GNOT', read('GNS', 'GNOT', '1'), { from: 'GNS', to: 'GNOT' }],
      ['GNS를 GNOT로 스왑해줘', read('GNS', 'GNOT', '1'), { from: 'GNS', to: 'GNOT' }],
    ])('%s', (text, picked, request) => expect(swapEvidence(text, picked, tokens)).toEqual({ kind: 'swap', request }));
  });

  describe('asks when the reading does not match the words', () => {
    it.each([
      ['a reversed reading whose amount belongs to the other token', 'swap 5 GNS for GNOT', read('GNOT', 'GNS', '6'), 'amount'],
      ['no word that says which is given', 'swap GNOT/GNS', read('GNOT', 'GNS'), 'direction'],
      ['one token only', 'swap GNOT', read('GNOT', null), 'direction'],
      ['the same token twice', 'swap GNOT for GNOT', read('GNOT', 'GNOT'), 'same'],
      ['an amount of what is received', 'swap GNOT for 10 GNS', read('GNOT', 'GNS'), 'amount'],
      ['two amounts', 'swap 1 GNOT for 10 GNS', read('GNOT', 'GNS', '1'), 'amount'],
      ['a share, not a number', 'swap 50% of my GNOT for GNS', read('GNOT', 'GNS', '50'), 'amount'],
      ['an amount the user did not write', 'swap 1 GNOT for GNS', read('GNOT', 'GNS', '2'), 'amount'],
    ])('%s', (_name, text, picked, reason) => expect(swapEvidence(text, picked, tokens)).toEqual({ kind: 'ask', reason }));

    it('a token the screen does not list', () => {
      expect(swapEvidence('swap 1 GNOT for XYZ', read('GNOT', 'XYZ', '1'), tokens)).toEqual({ kind: 'ask', reason: { unknown: 'XYZ' } });
    });

    it('a token the model wrote that the user did not', () => {
      expect(swapEvidence('swap 1 GNOT for GNS', read('GNOT', 'USDC', '1'), tokens)).toEqual({ kind: 'ask', reason: 'direction' });
    });
  });

  it('judges no list at all by what is written: any symbol goes on to the screen', () => {
    expect(swapEvidence('swap 1 GNOT for XYZ', read('GNOT', 'XYZ', '1'), [])).toEqual({ kind: 'swap', request: { from: 'GNOT', to: 'XYZ', amount: '1' } });
  });

  it('is no swap when the model read none', () => {
    expect(swapEvidence('swap the order of my contacts', read(null, null), tokens)).toEqual({ kind: 'none' });
  });
});
