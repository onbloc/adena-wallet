// Numbers, amounts and percentages. Addresses, paths and spans of time such as "24h" stay.
const NUMBER = /(?<![A-Za-z0-9_/])(?<![A-Za-z0-9_][.,])[+\-−]?\$?\d+(?:[.,]\d+)*(?!(?:[hdmswy]|st|nd|rd|th)(?![A-Za-z])|\d|[.,]\d)%?/g;
/** The class of the bar that stands for a number. */
export const MASK_CLASS = 'ai-masked-number';

interface Node {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

const bar = (length: number): Node => ({
  type: 'element',
  tagName: 'span',
  // As wide as the number roughly is, so that the text does not move much when it shows.
  properties: { className: [MASK_CLASS], ariaHidden: 'true', style: `width:${(length * 0.6).toFixed(1)}em` },
  children: [],
});

const split = (value: string): Node[] => {
  const nodes: Node[] = [];
  let end = 0;
  for (const match of value.matchAll(NUMBER)) {
    nodes.push({ type: 'text', value: value.slice(end, match.index) }, bar(match[0].length));
    end = match.index + match[0].length;
  }
  nodes.push({ type: 'text', value: value.slice(end) });
  return nodes;
};

const mask = (node: Node): void => {
  if (!node.children) return;
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text') return split(child.value ?? '');
    mask(child);
    return [child];
  });
};

/** A rehype plugin that draws the numbers of an answer still being written as bars. */
export const rehypeMaskNumbers = () => (tree: unknown): void => mask(tree as Node);
