import { activityResultLines } from './activity-result-line';
import type { AiActivity } from './ai-activity';

const at = new Date(2026, 11, 24, 14, 14).getTime();
const send = { kind: 'send' as const, to: 'g1to', amount: '1ugnot' };
const call = (realm: string, func: string) => ({ kind: 'call' as const, realm, func, amount: '' });
const activity = (patch: Partial<AiActivity>): AiActivity => ({
  id: 'a',
  proposalId: 'p',
  chainId: 'onyx-1',
  owner: 'g1owner',
  state: 'confirmed',
  items: [send],
  expiresAt: at,
  createdAt: at,
  updatedAt: at,
  threadId: 't1',
  ...patch,
});
const lineOf = (...activities: AiActivity[]) => activityResultLines(activities).get('t1');

describe('activityResultLines', () => {
  it.each<[string, Partial<AiActivity>, string]>([
    ['a send', {}, 'Sent · confirmed 2:14 PM'],
    ['a swap on GnoSwap', {
      items: [call('gno.land/r/gnoland/wugnot', 'Approve'), call('gno.land/r/gnoswap/v1/router', 'ExactInSwapRoute')],
    }, 'Swapped on GnoSwap · confirmed'],
    ['another call', { items: [call('gno.land/r/demo/counter', 'Increase')] }, 'Called Increase · confirmed'],
  ])('says %s was carried out', (_name, patch, text) => {
    expect(lineOf(activity(patch))).toEqual({ text, executed: true });
  });

  it.each<[AiActivity['state'], string]>([
    ['submitted', 'Sent, waiting for the result'],
    ['failed', 'Failed'],
    ['rejected', 'Not sent'],
    ['unknown', 'Result not found. It may have been sent.'],
  ])('does not call a %s transaction carried out', (state, text) => {
    expect(lineOf(activity({ state }))).toEqual({ text, executed: false });
  });

  it('takes the latest one, and a declined one only when there is nothing else', () => {
    const sent = activity({ id: 'sent', updatedAt: at });
    const failed = activity({ id: 'failed', state: 'failed', updatedAt: at + 1 });
    const declined = activity({ id: 'declined', state: 'rejected', updatedAt: at + 2 });
    expect(lineOf(sent, failed)?.text).toBe('Failed');
    expect(lineOf(failed, sent)?.text).toBe('Failed');
    expect(lineOf(sent, declined)?.executed).toBe(true);
    expect(lineOf(declined, sent)?.executed).toBe(true);
  });

  it('says nothing of a chat that only shows a review, or of records without a chat', () => {
    expect(activityResultLines([activity({ state: 'reviewing' }), activity({ threadId: undefined })]).size).toBe(0);
  });
});
