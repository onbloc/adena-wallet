// A short first line or sentence is the answer itself; the rest explains it.
const MAX_LEAD_LENGTH = 100;
// With the marks that close a quote. A small letter goes on with the sentence,
// and so does text right after a quote that closes: 「送金しました。」と表示されます.
const SENTENCE_END = new RegExp([
  /[.!?]+[)"'”’]*(?=\s+[^\sa-z])/,
  /[。！？]+(?=[^\s。！？)"'”’」』）])/,
  /[。！？]+[)"'”’」』）]*(?=\s+\S)/,
].map(({ source }) => source).join('|'), 'g');
const ABBREVIATION = /(?:^|[\s(])(?:(?:[a-z]\.)*[a-z]|approx|vs|etc|no|est|min|max|incl|dr|mr|ms|mrs|inc|ltd|co)\.$/i;
const PAIRS = ['[]', '()', '（）', '「」', '『』', '“”'];
// An underscore inside a name or a path marks nothing.
const EMPHASIS = /(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g;

/** The class of the paragraph that holds the answer itself. */
export const LEAD_CLASS = 'ai-lead';

interface Node {
  type: string;
  value?: string;
  children?: Node[];
  data?: { hProperties?: Record<string, unknown> };
}

/** The visible text. Code counts by its length only, as nothing in it ends a sentence. */
const textOf = ({ type, value, children }: Node): string => {
  if (type === 'text') return value ?? '';
  if (type === 'break') return '\n';
  if (type === 'inlineCode') return 'x'.repeat(value?.length ?? 0);
  return (children ?? []).map(textOf).join('');
};

/** Whether no quote is left open, nor a mark that becomes bold text or a link once more of it is written. */
const isClosed = (text: string): boolean => {
  const count = (mark: string): number => text.split(mark).length - 1;
  return ['**', '*', '`', '~~'].every(mark => count(mark) % 2 === 0)
    && (text.match(EMPHASIS)?.length ?? 0) % 2 === 0
    && PAIRS.every(([open, close]) => count(open) === count(close));
};

/** The nodes before and after a position of their text, or null when it is inside bold text or a link. */
const cut = (nodes: Node[], position: number): [Node[], Node[]] | null => {
  let start = 0;
  for (const [index, node] of nodes.entries()) {
    const { length } = textOf(node);
    const at = position - start;
    if (at === length) return [nodes.slice(0, index + 1), nodes.slice(index + 1)];
    if (at < length) {
      if (node.type !== 'text' || node.value === undefined) return null;
      return [
        [...nodes.slice(0, index), { type: 'text', value: node.value.slice(0, at) }],
        [{ type: 'text', value: node.value.slice(at) }, ...nodes.slice(index + 1)],
      ];
    }
    start += length;
  }
  return null;
};

const paragraph = (children: Node[], isLead: boolean): Node => ({
  type: 'paragraph',
  children,
  ...(isLead ? { data: { hProperties: { className: [LEAD_CLASS] } } } : {}),
});

const splitLead = (nodes: Node[]): Node[] => {
  const text = nodes.map(textOf).join('');
  const [line] = text.split('\n', 1);
  // The first row of a table is a paragraph until its second row is written. A bar later in the
  // line is prose: it must not join what was already split.
  if (!line.startsWith('|')) {
    for (const match of line.matchAll(SENTENCE_END)) {
      const end = match.index + match[0].length;
      if (end > MAX_LEAD_LENGTH) break;
      const sentence = line.slice(0, end);
      // "2026. 12. 28." is one date.
      const inNumber = /\d\.$/.test(sentence) && /^\s*\d/.test(line.slice(end));
      if (inNumber || ABBREVIATION.test(sentence) || !isClosed(sentence)) continue;
      const parts = cut(nodes, end);
      if (!parts) continue;
      const [first, ...rest] = parts[1];
      const next = first.type === 'text' ? { ...first, value: first.value?.trimStart() } : first;
      return [paragraph(parts[0], true), paragraph([next, ...rest], false)];
    }
  }
  return [paragraph(nodes, line.length <= MAX_LEAD_LENGTH)];
};

/**
 * Remark plugin. Gives the first sentence of an answer its own paragraph as soon as the next one
 * starts. The size of the answer then stays while its first line grows, and the same text always
 * looks the same. Only an answer that starts with a paragraph is changed, not a list or code.
 */
export const remarkLead = () => (tree: Node): void => {
  const [first] = tree.children ?? [];
  if (first?.type === 'paragraph') tree.children?.splice(0, 1, ...splitLead(first.children ?? []));
};
