import { JsxAST, parse, XmlAST } from 'react-native-svg';

// Upper bounds for third-party SVG artwork (NFT token URIs, token logos).
export const MAX_SVG_BYTES = 512 * 1024;
export const MAX_SVG_ELEMENTS = 10_000;
export const MAX_SVG_DEPTH = 100;

// The parser accepts a document cut off before its closing tags, and draws it
// empty. A closing tag that matches no open element throws, so one appended
// after the document fails exactly when the <svg> root was left open.
const END_CHECK = '</adena-end-check>';

// Only these draw strings; anywhere else a string child makes React Native throw.
const TEXT_TAGS = new Set(['text', 'tspan', 'textPath']);
// Elements the renderer loads a URL for; only self-contained raster data may stay.
const IMAGE_TAGS = new Set(['image', 'feImage']);
const RASTER_DATA_URI = /^\s*data:image\/(png|jpe?g|gif|webp);base64,/i;

const loadsExternalResource = (node: XmlAST): boolean => IMAGE_TAGS.has(node.tag)
  && Object.entries(node.props).some(([name, value]) => /href$/i.test(name) && !(typeof value === 'string' && RASTER_DATA_URI.test(value)));

// Walks without recursion, so a deeply nested document cannot overflow the stack here.
const sanitize = (root: XmlAST): XmlAST => {
  const pending: [XmlAST, number][] = [[root, 1]];
  let elements = 0;

  while (pending.length > 0) {
    const [node, depth] = pending.pop() as [XmlAST, number];

    elements += 1;

    if (elements > MAX_SVG_ELEMENTS || depth > MAX_SVG_DEPTH) {
      throw new Error('SVG is too complex');
    }

    const keepText = TEXT_TAGS.has(node.tag);

    node.children = node.children.filter(child => (typeof child === 'string' ? keepText : !loadsExternalResource(child)));
    node.children.forEach((child) => {
      if (typeof child !== 'string') {
        pending.push([child, depth + 1]);
      }
    });
  }

  return root;
};

// Parses untrusted SVG markup into a drawable tree, or null when it is not a whole
// <svg> document or exceeds the limits. External image references are dropped.
export const parseSafeSvg = (xml: string): JsxAST | null => {
  if (xml.length > MAX_SVG_BYTES) {
    return null;
  }

  try {
    const ast = parse(`${xml}${END_CHECK}`, sanitize);

    return ast?.tag === 'svg' ? ast : null;
  }
  catch {
    return null;
  }
};
