import { preparationEvidence } from '../preparationEvidence';
import type { PreparationProposal } from '../requestIntent';

type Proposal = Exclude<PreparationProposal, { operation: 'clarification' }>;
const transfer = { operation: 'transfer', recipient: 'carol', asset: { value: 'GNOT' }, amount: { kind: 'exact', value: '1' } } as Proposal;
const approve = { operation: 'approve', recipient: 'carol', asset: { value: 'GNS' }, amount: { kind: 'exact', value: '10' } } as Proposal;

describe('preparationEvidence', () => {
  describe('accepts a request worded as a wish, a polite ask or a noun phrase', () => {
    it.each([
      'I want to send 1 GNOT to carol', "I'd like to send carol 1 GNOT", 'I need to pay carol 1 GNOT',
      'I wanna send carol 1 GNOT', 'Let me send carol 1 GNOT', 'yo send carol 1 GNOT real quick',
      'Make a transfer of 1 GNOT to carol', 'Give carol 1 GNOT', 'Could you send 1 GNOT to carol?',
      'carol에게 1 GNOT 보내고 싶어', 'carol에게 1 GNOT 보내주면 좋겠어', 'carol에게 1 GNOT 송금하고 싶어요',
      'carol에게 1 GNOT 송금 부탁해', 'Pls send carol 1 GNOT', 'would you mind sending carol 1 GNOT?',
      'carol한테 1 GNOT 송금 좀 해줄래요?', 'carol에게 1 GNOT 좀 부쳐줘',
      'carol 주소로 1 GNOT Send 해주세요', 'carol에게 1 GNOT send해줘',
      'wire carol 1 GNOT', 'forward 1 GNOT to carol', 'move 1 GNOT to carol', 'shoot carol 1 GNOT',
      'I want carol to get 1 GNOT', "I'd like carol to receive 1 GNOT", 'Send carol, 1 GNOT',
      'carol에게 1 GNOT 쏴줘', 'carol에게 1 GNOT 넘겨줘', 'carol에게 1 GNOT 건네줘', 'carol에게 1 GNOT 보내주라',
    ])('transfer: %s', text => expect(preparationEvidence(text, transfer)).toBeUndefined());

    it.each([
      'I want to let carol spend 10 GNS', "I'd like to approve carol for 10 GNS", 'Give carol permission to spend 10 GNS',
      'Please set carol up with a 10 GNS allowance', 'carol이 GNS 10개 쓰도록 허락해줘',
      'carol에게 GNS 10개 사용 권한 줘', 'carol에게 GNS 10개 승인하고 싶어', 'GNS 10개 carol 승인 부탁', 'carol에게 GNS 10개 쓰게 해줘',
      'carol 주소로 10 GNS Approve 해줘', 'Approve 해줘 carol 10 GNS', 'carol에게 10 GNS approve해줘',
      'I want carol to be able to spend 10 GNS', 'Approve carol, 10 GNS', 'carol에게 10 GNS 어프루브 해줘',
    ])('approval: %s', text => expect(preparationEvidence(text, approve)).toBeUndefined());
  });

  describe('still refuses what is not a request to act now', () => {
    it.each([
      'How do I send 1 GNOT to carol?', 'I want to know how to send 1 GNOT to carol', 'Should I send 1 GNOT to carol?',
      "I don't want to send 1 GNOT to carol", 'I do not want to send carol 1 GNOT', "Don't send 1 GNOT to carol",
      'carol에게 1 GNOT 보내고 싶지 않아', 'carol에게 1 GNOT 어떻게 보내고 싶어?', '얼마를 보내주면 좋겠어?',
      'carol한테 1 GNOT 보내려고 해', 'Give me a summary of what to send to carol', 'I am sending carol 1 GNOT now',
      'I was sending carol 1 GNOT when it failed', "I don't mind sending carol 1 GNOT",
      'carol 주소로 1 GNOT Send 하지 마', 'carol 주소로 1 GNOT Send 안 해줘', 'carol 주소로 1 GNOT Send 해야 할까?',
      'carol 주소로 1 GNOT Send 했어', 'Sendnow carol 1 GNOT',
      'carol에게 1 GNOT 보내줘, 아니 취소', 'carol에게 1 GNOT 보내줘 없던 걸로 해줘', 'carol에게 1 GNOT 보내줘. 아 됐어 그만할래',
      'carol should get 1 GNOT', "I don't want carol to get 1 GNOT", "Don't move 1 GNOT to carol", 'how do I wire carol 1 GNOT',
      'I want carol to get 1 GNOT, never mind', 'Does carol get 1 GNOT?',
      'carol에게 1 GNOT 안 쏴줘', 'carol에게 1 GNOT 넘겨주지 마', 'carol에게 1 GNOT 건네줘야 할까?',
    ])('transfer: %s', text => expect(preparationEvidence(text, transfer)).toBe('action'));

    it.each([
      'What does it mean to give carol permission to spend 10 GNS?', 'I want to approve carol, never mind',
      'carol에게 GNS 10개 승인하고 싶지 않아', 'I do not want carol to be able to spend 10 GNS', 'carol에게 10 GNS 어프루브 하지 마',
    ])('approval: %s', text => expect(preparationEvidence(text, approve)).toBe('action'));

    it('a wish naming two actions is more than one', () => {
      expect(preparationEvidence('I want to send 1 GNOT to carol and approve dave for 10 GNS', transfer)).toBe('multiple');
      expect(preparationEvidence('I want to send 1 GNOT to carol and dave', transfer)).toBe('multiple');
      expect(preparationEvidence('carol에게 1 GNOT 보내고 dave에게 보내고 싶어', transfer)).toBe('multiple');
      expect(preparationEvidence('carol 주소로 1 GNOT Send 해줘 그리고 dave에게 Send 해줘', transfer)).toBe('multiple');
      expect(preparationEvidence('Send carol 1 GNOT and 2 GNS', transfer)).toBe('multiple');
      expect(preparationEvidence('Send carol 1 GNOT, dave 2 GNOT', transfer)).toBe('multiple');
    });

    it('a transfer wish is no evidence for an approval', () => {
      expect(preparationEvidence('I want to send 1 GNOT to carol', approve)).toBe('action');
    });
  });
});
