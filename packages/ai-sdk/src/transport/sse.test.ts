import { parseSse, SseEvent } from './sse';

const parse = async (body: Uint8Array, chunkSize: number): Promise<SseEvent[]> => {
  const events: SseEvent[] = [];
  const chunks = async function* (): AsyncGenerator<Uint8Array> {
    for (let offset = 0; offset < body.length; offset += chunkSize) {
      yield body.slice(offset, offset + chunkSize);
    }
  };
  for await (const event of parseSse(chunks())) events.push(event);
  return events;
};

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('parseSse', () => {
  it.each([1, 2, 3, 5, 1000])('reads the same events in chunks of %i bytes', async (size) => {
    const body = encode(
      ': heartbeat\r\n\r\nevent: messages\ndata: "안녕하세요 😀"\nid: r_event_1\n\n'
      + 'data: first\r\ndata:second\r\n\r\nevent: end\rdata: {}\r\r',
    );
    expect(await parse(body, size)).toEqual([
      { event: 'messages', data: '"안녕하세요 😀"', id: 'r_event_1' },
      { event: 'message', data: 'first\nsecond', id: null },
      { event: 'end', data: '{}', id: null },
    ]);
  });

  it('drops an event the stream cut off', async () => {
    expect(await parse(encode('event: a\ndata: 1\n\nevent: b\ndata: 2\n'), 4)).toEqual([
      { event: 'a', data: '1', id: null },
    ]);
  });
});
