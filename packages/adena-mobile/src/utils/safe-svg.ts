import { JsxAST, parse, XmlAST } from 'react-native-svg';

import { isValidPathData } from './svg-path-data';

// Upper bounds for third-party SVG artwork (NFT token URIs, token logos).
export const MAX_SVG_BYTES = 512 * 1024;
export const MAX_SVG_ELEMENTS = 10_000;
export const MAX_SVG_DEPTH = 100;
const MAX_SVG_REFERENCES = 4 * MAX_SVG_ELEMENTS;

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

// The parser turns numeric-looking values into numbers and valueless attributes into `true`,
// but the renderer calls string methods (match, trim, split) on these props and would throw.
const STRING_PROPS = new Set([
  'fill', 'stroke', 'href', 'xlinkHref', 'clipPath', 'mask', 'filter', 'marker', 'markerStart', 'markerMid', 'markerEnd',
  'viewBox', 'preserveAspectRatio', 'points', 'stdDeviation', 'd', 'transform',
]);

// Same rewrite as react-native-svg's extractPolyPoints, which builds the path of polygons and polylines.
const polyPointsToPath = (points: string): string => `M${points.replace(/[^eE]-/, ' -').split(/(?:\s+|\s*,\s*)/g).join(' ')}`;

// The path data that reaches the native path parser: a path's own, or the one generated from a polygon's or polyline's points.
const hasValidPathData = (tag: string, props: Record<string, unknown>): boolean => {
  if (tag === 'path') {
    return typeof props.d !== 'string' || isValidPathData(props.d);
  }

  if ((tag === 'polygon' || tag === 'polyline') && typeof props.points === 'string' && props.points !== '') {
    return isValidPathData(`${polyPointsToPath(props.points)}${tag === 'polygon' ? 'z' : ''}`);
  }

  return true;
};

const normalizeProps = (node: XmlAST): void => {
  const props = node.props as Record<string, unknown>;

  Object.keys(props).forEach((name) => {
    const value = props[name];

    if (typeof value === 'boolean') {
      delete props[name];
    }
    else if (typeof value === 'number' && STRING_PROPS.has(name)) {
      props[name] = String(value);
    }
  });

  // react-native-svg spreads a polygon's or polyline's own props after the path it generates from
  // `points`, so an explicit `d` would replace the path validated below.
  if (node.tag === 'polygon' || node.tag === 'polyline') {
    delete props.d;
  }

  if (!hasValidPathData(node.tag, props)) {
    throw new Error('SVG has malformed path data');
  }
};

// How react-native-svg resolves `#id` references: brushes need `url(#id)`, the rest take the id after `#`.
const ID_REFERENCE = /#([^)]+)'?\)?$/;
const PAINT_REFERENCE = /^url\(#(.+)\)$/;
const PAINT_PROPS = ['fill', 'stroke'];
const ID_PROPS = ['href', 'xlinkHref', 'clipPath', 'mask', 'filter', 'marker', 'markerStart', 'markerMid', 'markerEnd'];
// Looked up for their stops only; every other target is drawn again at each reference.
const LOOKUP_ONLY_TAGS = new Set(['linearGradient', 'radialGradient']);

const referencedIds = (node: XmlAST): string[] => {
  const ids: string[] = [];
  const style = node.props.style;

  [node.props, typeof style === 'object' ? style : {}].forEach((source) => {
    [...PAINT_PROPS, ...ID_PROPS].forEach((name) => {
      const value = (source as Record<string, unknown>)[name];
      const match = typeof value === 'string' ? (PAINT_PROPS.includes(name) ? PAINT_REFERENCE : ID_REFERENCE).exec(value.trim()) : null;

      if (match) {
        ids.push(match[1]);
      }
    });
  });

  return ids;
};

// The native renderers follow references (use, clip paths, masks, patterns, markers) with
// no cycle check, so a cycle would recurse until the app crashes, and nested references
// multiply the drawn elements. Rejects any cycle, and counts each referenced subtree once
// per reference against the element limit (duplicate ids count every candidate).
const checkReferences = (root: XmlAST, nodes: XmlAST[]): void => {
  const byId = new Map<string, XmlAST[]>();

  nodes.forEach((node) => {
    const id = node.props.id;

    if (typeof id === 'string') {
      const sameId = byId.get(id);

      if (sameId) {
        sameId.push(node);
      }
      else {
        byId.set(id, [node]);
      }
    }
  });

  const drawn = new Map<XmlAST, number>();
  // Bounds the work spent here when many references point at a duplicated id.
  let referenceBudget = MAX_SVG_REFERENCES;
  const open = new Set<XmlAST>();
  const frames: { node: XmlAST; edges: XmlAST[]; weights: number[]; next: number }[] = [];

  const enter = (node: XmlAST): void => {
    const children = node.children.filter((child): child is XmlAST => typeof child !== 'string');
    const targets = referencedIds(node).flatMap(id => byId.get(id) ?? []);

    referenceBudget -= targets.length;

    if (referenceBudget < 0) {
      throw new Error('SVG is too complex');
    }

    open.add(node);
    frames.push({
      node,
      edges: [...children, ...targets],
      weights: [...children.map(() => 1), ...targets.map(target => (LOOKUP_ONLY_TAGS.has(target.tag) ? 0 : 1))],
      next: 0,
    });
  };

  enter(root);

  while (frames.length > 0) {
    const frame = frames[frames.length - 1];

    if (frame.next < frame.edges.length) {
      const edge = frame.edges[frame.next];

      frame.next += 1;

      if (open.has(edge)) {
        throw new Error('SVG references itself');
      }

      if (!drawn.has(edge)) {
        enter(edge);
      }

      continue;
    }

    frames.pop();
    open.delete(frame.node);

    const total = frame.edges.reduce((sum, edge, index) => sum + frame.weights[index] * (drawn.get(edge) as number), 1);

    if (total > MAX_SVG_ELEMENTS) {
      throw new Error('SVG is too complex');
    }

    drawn.set(frame.node, total);
  }
};

// Walks without recursion, so a deeply nested document cannot overflow the stack here.
const sanitize = (root: XmlAST): XmlAST => {
  const pending: [XmlAST, number][] = [[root, 1]];
  const nodes: XmlAST[] = [];

  while (pending.length > 0) {
    const [node, depth] = pending.pop() as [XmlAST, number];

    nodes.push(node);

    if (nodes.length > MAX_SVG_ELEMENTS || depth > MAX_SVG_DEPTH) {
      throw new Error('SVG is too complex');
    }

    normalizeProps(node);

    const keepText = TEXT_TAGS.has(node.tag);

    node.children = node.children.filter(child => (typeof child === 'string' ? keepText : !loadsExternalResource(child)));
    node.children.forEach((child) => {
      if (typeof child !== 'string') {
        pending.push([child, depth + 1]);
      }
    });
  }

  checkReferences(root, nodes);

  return root;
};

// Parses untrusted SVG markup into a drawable tree, or null when it is not a whole
// <svg> document, exceeds the limits or references itself. External image references are dropped.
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
