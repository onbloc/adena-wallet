export interface SseEvent {
  event: string;
  data: string;
  /** Id carried by this event itself, or null. */
  id: string | null;
}

/** Splits decoded text into lines ended by LF, CRLF or CR, also when split across chunks. */
const createLineSplitter = (): ((chunk: string) => string[]) => {
  let pending: string[] = [];
  let skipLineFeed = false;

  return (chunk) => {
    const lines: string[] = [];
    let start = 0;
    if (skipLineFeed && chunk.length > 0) {
      if (chunk[0] === '\n') start = 1;
      skipLineFeed = false;
    }
    for (let index = start; index < chunk.length; index++) {
      const char = chunk[index];
      if (char !== '\n' && char !== '\r') continue;
      pending.push(chunk.slice(start, index));
      lines.push(pending.join(''));
      pending = [];
      if (char === '\r') {
        if (index + 1 === chunk.length) skipLineFeed = true;
        else if (chunk[index + 1] === '\n') index++;
      }
      start = index + 1;
    }
    if (start < chunk.length) pending.push(chunk.slice(start));
    return lines;
  };
};

/**
 * Parses a Server-Sent Events body. An event cut off by the end of the stream
 * is dropped, as the specification requires.
 */
export async function* parseSse(
  chunks: AsyncIterable<Uint8Array>,
): AsyncGenerator<SseEvent, void, undefined> {
  const decoder = new TextDecoder();
  const split = createLineSplitter();
  let event = '';
  let data: string[] = [];
  let id: string | null = null;

  for await (const chunk of chunks) {
    for (const line of split(decoder.decode(chunk, { stream: true }))) {
      if (line === '') {
        if (data.length > 0) yield { event: event || 'message', data: data.join('\n'), id };
        event = '';
        data = [];
        id = null;
        continue;
      }
      const colon = line.indexOf(':');
      if (colon === 0) continue;
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
      else if (field === 'id' && !value.includes('\0')) id = value;
    }
  }
}
