// Numbers and amounts, but no part of an address, a path or a name.
// Only one at the very end: more digits may follow, also after a point or a comma.
const LAST_NUMBER = /(?<![A-Za-z0-9_/])(?<![A-Za-z0-9_][.,])[+\-−]?\$?\d+(?:[.,]\d+)*(?=[.,]?\s*$)/;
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
  const match = LAST_NUMBER.exec(value);
  if (!match) return [{ type: 'text', value }];
  const end = match.index + match[0].length;
  return [
    { type: 'text', value: value.slice(0, match.index) },
    bar(match[0].length),
    { type: 'text', value: value.slice(end) },
  ];
};

/** Returns whether the last text was found below the node. */
const maskLast = (node: Node): boolean => {
  const children = node.children ?? [];
  for (let index = children.length - 1; index >= 0; index--) {
    const child = children[index];
    if (child.type === 'text' && child.value?.trim()) {
      children.splice(index, 1, ...split(child.value));
      return true;
    }
    if (maskLast(child)) return true;
  }
  return false;
};

/** A rehype plugin that draws a number still being written as a bar, so that it is not read too early. */
export const rehypeMaskNumbers = () => (tree: unknown): void => {
  maskLast(tree as Node);
};
