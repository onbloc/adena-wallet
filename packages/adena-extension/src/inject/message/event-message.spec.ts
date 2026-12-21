import { EventMessage, isEventForPage } from './event-message';

const PAGE = { protocol: 'https:', hostname: 'gnoswap.io' };

describe('EventMessage.event', () => {
  it('names the page the event is meant for', () => {
    const message = EventMessage.event('changedAccount', 'g1abc', PAGE);

    expect(message).toMatchObject({ status: 'event', type: 'changedAccount', data: 'g1abc', ...PAGE });
  });
});

describe('isEventForPage', () => {
  it('accepts an event built for the current page', () => {
    expect(isEventForPage(EventMessage.event('changedAccount', 'g1abc', PAGE), PAGE)).toBe(true);
  });

  it('drops an event built for a page the tab has since left', () => {
    const message = EventMessage.event('changedAccount', 'g1abc', PAGE);

    expect(isEventForPage(message, { protocol: 'https:', hostname: 'evil.example' })).toBe(false);
    expect(isEventForPage(message, { protocol: 'http:', hostname: 'gnoswap.io' })).toBe(false);
  });

  it('drops an event that names no page', () => {
    expect(isEventForPage(EventMessage.event('changedNetwork', 'gnoland-1'), PAGE)).toBe(false);
  });
});
