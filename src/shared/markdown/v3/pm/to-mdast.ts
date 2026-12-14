/**
 * ProseMirror back to mdast.
 *
 * Only blocks the user actually edited travel this way. Untouched blocks are
 * sliced from the original source instead, so this converter's formatting
 * choices can never reach the rest of the file.
 */

import type { Mark, Node as ProseNode } from 'prosemirror-model';
import type {
  BlockContent,
  DefinitionContent,
  PhrasingContent,
  RootContent,
  TableCell,
  TableRow,
} from 'mdast';
import { micromarkShape, renderMarkdown } from '../syntax';
import { splitBlocks } from '../blocks';
import { enrichSpansInRange } from '../roobli-md-adapter';
import { docFromSpans } from './from-mdast';
import { linkMarks } from './schema';
import { alignTableMarkdown } from '../table-align';

type AlignType = 'left' | 'right' | 'center' | null;

function textOf(node: ProseNode): string {
  let value = '';
  node.forEach((child) => {
    if (child.isText) value += child.text ?? '';
  });
  return value;
}

/** Marks that become mdast parents; code is a leaf, not a wrapper. */
const WRAPPING_MARKS: ReadonlySet<string> = new Set(['emphasis', 'strong', 'strikethrough', 'link']);

/** A phrasing leaf and the marks still to be wrapped around it. */
interface MarkedLeaf {
  content: PhrasingContent;
  marks: readonly Mark[];
}

function wrapIn(mark: Mark, children: PhrasingContent[]): PhrasingContent {
  switch (mark.type.name) {
    case 'emphasis':
      return { type: 'emphasis', children };
    case 'strong':
      return { type: 'strong', children };
    case 'strikethrough':
      return { type: 'delete', children };
    default:
      return mark.attrs.referenceType
        ? {
            type: 'linkReference',
            referenceType: mark.attrs.referenceType,
            identifier: mark.attrs.identifier,
            label: mark.attrs.label || mark.attrs.identifier,
            children,
          }
        : { type: 'link', url: mark.attrs.href, title: mark.attrs.title ?? null, children };
  }
}

/**
 * Nest flat marks the way the text runs them: the mark that runs furthest
 * from a leaf is the outer one, and wraps everything it covers.
 *
 * ProseMirror orders a node's marks by schema, not by extent. Wrapping in
 * that order put `strong` outside `emphasis` for the bold word in
 * `*a **b** c*`, so the emphasis split into three and was written as
 * `*a&#x20;****b****&#x20;c*`, which reads back as something else. A mark
 * that runs no further than another is wrapped inside it in the schema's
 * order, so `***both***` keeps its shape.
 */
function nestByRun(leaves: readonly MarkedLeaf[]): PhrasingContent[] {
  const output: PhrasingContent[] = [];
  let at = 0;
  while (at < leaves.length) {
    const { content, marks } = leaves[at]!;
    if (marks.length === 0) {
      output.push(content);
      at += 1;
      continue;
    }
    let outer = marks[0]!;
    let end = at + 1;
    for (const mark of marks) {
      let reach = at + 1;
      while (reach < leaves.length && mark.isInSet(leaves[reach]!.marks)) reach += 1;
      // Ties go to the later mark, which the schema order puts outside.
      if (reach >= end) {
        outer = mark;
        end = reach;
      }
    }
    const inside = leaves.slice(at, end).map((leaf) => ({
      content: leaf.content,
      marks: outer.removeFromSet(leaf.marks),
    }));
    output.push(wrapIn(outer, mergeAdjacent(nestByRun(inside))));
    at = end;
  }
  return output;
}

/**
 * Rebuild mdast phrasing from a ProseMirror inline fragment.
 *
 * ProseMirror stores marks flat on each text node while mdast nests them, so
 * adjacent text sharing a mark has to be regrouped into a single nested node.
 */
function phrasingFrom(node: ProseNode): PhrasingContent[] {
  const leaves: MarkedLeaf[] = [];
  const push = (content: PhrasingContent, marks: readonly Mark[] = []): void => {
    leaves.push({ content, marks });
  };

  node.forEach((child) => {
    if (child.type.name === 'hard_break') {
      push({ type: 'break' }, linkMarks(child.marks));
      return;
    }
    if (child.type.name === 'image') {
      const { src, alt, title, referenceType, identifier, label } = child.attrs;
      push(referenceType
        ? { type: 'imageReference', alt: alt || null, referenceType, identifier, label: label || identifier }
        : { type: 'image', url: src, alt: alt || null, title: title ?? null }, linkMarks(child.marks));
      return;
    }
    if (child.type.name === 'math_inline') {
      // An empty formula is one being opened (a typed `$` pairs into one) and
      // has no Markdown spelling: written as `$$` it would read back as text,
      // or as the opening of display maths. It is written as nothing.
      if (child.content.size === 0) return;
      push({ type: 'inlineMath', value: textOf(child) }, linkMarks(child.marks));
      return;
    }
    if (child.type.name === 'footnote_reference') {
      push({
        type: 'footnoteReference',
        identifier: child.attrs.identifier,
        label: child.attrs.label || child.attrs.identifier,
      }, linkMarks(child.marks));
      return;
    }
    if (child.type.name === 'inline_html') {
      push({ type: 'html', value: child.attrs.value }, linkMarks(child.marks));
      return;
    }
    const reference = child.type.name === 'character_reference';
    if (!child.isText && !reference) return;
    const value = reference ? child.attrs.value as string : child.text ?? '';
    if (value.length === 0) return;

    const codeMark = child.marks.find((mark) => mark.type.name === 'inline_code');
    // A reference is wrapped in its marks like text, so `**Tom &amp; Jerry**`
    // stays one run. Inside code nothing is a reference: the character the
    // reader sees is the code's text.
    const leaf: PhrasingContent = codeMark
      ? { type: 'inlineCode', value }
      : reference
        ? { type: 'characterReference', source: child.attrs.source, value }
        : { type: 'text', value };
    push(leaf, child.marks.filter((mark) => WRAPPING_MARKS.has(mark.type.name)));
  });

  return trimLeadingSpace(trimTrailingSpace(mergeAdjacent(spaceOutsideRuns(mergeAdjacent(nestByRun(leaves))))));
}

/** Runs that markdown writes with delimiters that must touch their text. */
function isAttentionRun(node: PhrasingContent): node is Extract<PhrasingContent, { type: 'emphasis' | 'strong' | 'delete' }> {
  return node.type === 'emphasis' || node.type === 'strong' || node.type === 'delete';
}

/**
 * Move whitespace at the inside edges of emphasis, strong and strikethrough
 * to just outside them.
 *
 * A delimiter run cannot open before whitespace or close after it, so an
 * italic `word ` followed by `next` has no plain markdown form. The
 * serializer wrote `*word&#x20;*&#x6E;ext`: a reference for the space and
 * another for the letter after it, which stayed in the file as `&#x6E;` from
 * then on. A strikethrough has no such escape at all, and `~~done ~~next`
 * reopened as the literal tildes. Deleting the last word of an italic phrase,
 * or styling a selection that took the space after a word, is all it took.
 *
 * Styled or not, a space looks the same, so it is written outside the run:
 * `*word* next`, `~~done~~ next`. This is what ProseMirror's own markdown
 * serializer does. A run that is nothing but whitespace becomes that
 * whitespace. Links keep their spaces, which their brackets hold.
 */
function spaceOutsideRuns(nodes: PhrasingContent[]): PhrasingContent[] {
  const output: PhrasingContent[] = [];
  for (const node of nodes) {
    if (!isAttentionRun(node)) {
      output.push('children' in node ? { ...node, children: spaceOutsideRuns(node.children) } as PhrasingContent : node);
      continue;
    }
    const lead = splitEdgeSpace(spaceOutsideRuns(node.children), 'start');
    const tail = splitEdgeSpace(lead.rest, 'end');
    if (lead.space) output.push({ type: 'text', value: lead.space });
    if (tail.rest.length > 0) {
      output.push({ ...node, children: tail.rest } as PhrasingContent);
      if (tail.space) output.push({ type: 'text', value: tail.space });
    }
  }
  return output;
}

/** Split the whitespace off one edge of a run's children. */
function splitEdgeSpace(children: PhrasingContent[], edge: 'start' | 'end'): { space: string; rest: PhrasingContent[] } {
  const node = edge === 'start' ? children[0] : children[children.length - 1];
  if (node?.type !== 'text') return { space: '', rest: children };
  const match = edge === 'start' ? /^\s+/.exec(node.value) : /\s+$/.exec(node.value);
  if (!match) return { space: '', rest: children };
  const value = edge === 'start' ? node.value.slice(match[0].length) : node.value.slice(0, match.index);
  const others = edge === 'start' ? children.slice(1) : children.slice(0, -1);
  const kept: PhrasingContent[] = value.length === 0 ? [] : [{ type: 'text', value }];
  return { space: match[0], rest: edge === 'start' ? [...kept, ...others] : [...others, ...kept] };
}

/**
 * Drop trailing spaces at the end of a block.
 *
 * Markdown cannot represent them: one is insignificant and two become a hard
 * break. `mdast-util-to-markdown` preserves them by emitting `&#x20;`, which is
 * faithful but produces a character reference in the user's file for a space
 * they cannot see. A deliberate hard break is its own node, so nothing is lost.
 */
function trimTrailingSpace(nodes: PhrasingContent[]): PhrasingContent[] {
  return trimEdge(nodes, 'end');
}

/**
 * Trim spaces off one edge of a block's phrasing, looking inside marks: a
 * space at the end of `*c word *` is still at the end of the block, and was
 * written as `*c word&#x20;*`.
 */
function trimEdge(nodes: PhrasingContent[], edge: 'start' | 'end'): PhrasingContent[] {
  const at = edge === 'start' ? 0 : nodes.length - 1;
  const node = nodes[at];
  if (!node) return nodes;
  let replacement: PhrasingContent | null;
  if (node.type === 'text') {
    const value = edge === 'start' ? node.value.replace(/^[ \t]+/, '') : node.value.replace(/[ \t]+$/, '');
    if (value === node.value) return nodes;
    replacement = value.length === 0 ? null : { type: 'text', value };
  } else if (node.type === 'emphasis' || node.type === 'strong' || node.type === 'delete') {
    const children = trimEdge(node.children, edge);
    if (children === node.children) return nodes;
    replacement = children.length === 0 ? null : { ...node, children } as PhrasingContent;
  } else {
    return nodes;
  }
  const rest = edge === 'start' ? nodes.slice(1) : nodes.slice(0, -1);
  if (replacement === null) return trimEdge(rest, edge);
  return edge === 'start' ? [replacement, ...rest] : [...rest, replacement];
}

/**
 * Drop leading spaces at the start of a block, for the same reason.
 *
 * A paragraph cannot start with a space in markdown (it is stripped on read),
 * so `mdast-util-to-markdown` writes `&#x20;`: deleting a paragraph's first
 * word and saving put a reference to a space nobody can see into the file.
 * A reference the file already had is its own node, not a space, and stays.
 */
function trimLeadingSpace(nodes: PhrasingContent[]): PhrasingContent[] {
  return trimEdge(nodes, 'start');
}

/**
 * Whether two links are the same link, and so one node rather than two.
 *
 * ProseMirror keeps a mark on each text node, and a link whose text carries
 * another mark is two text nodes, both linked. Written out separately that is
 * `[**bold**](u)[ and plain](u)`, two links where the file had one, which the
 * vault would have suffered 1,491 times. The parser cannot tell that from one
 * link either, so joining them is what reading the file back does.
 */
function sameLink(a: PhrasingContent, b: PhrasingContent): boolean {
  if (a.type === 'link' && b.type === 'link') {
    return a.url === b.url && (a.title ?? null) === (b.title ?? null);
  }
  if (a.type === 'linkReference' && b.type === 'linkReference') {
    return a.identifier === b.identifier
      && (a.label ?? null) === (b.label ?? null)
      && a.referenceType === b.referenceType;
  }
  return false;
}

/** `**a****b**` must serialize as `**ab**`, so merge siblings of the same shape. */
function mergeAdjacent(nodes: PhrasingContent[]): PhrasingContent[] {
  const output: PhrasingContent[] = [];
  for (const node of nodes) {
    const previous = output.at(-1);
    if (previous && previous.type === node.type
      && (node.type === 'emphasis' || node.type === 'strong' || node.type === 'delete')
      && 'children' in previous && 'children' in node) {
      previous.children = mergeAdjacent([...previous.children, ...node.children]);
      continue;
    }
    if (previous && sameLink(previous, node)
      && 'children' in previous && 'children' in node) {
      previous.children = mergeAdjacent([...previous.children, ...node.children]);
      continue;
    }
    if (previous && previous.type === 'text' && node.type === 'text') {
      previous.value += node.value;
      continue;
    }
    // Code with a reference made code inside it is one span, not `` `a``&``b` ``.
    if (previous && previous.type === 'inlineCode' && node.type === 'inlineCode') {
      previous.value += node.value;
      continue;
    }
    output.push(node);
  }
  return output;
}

function tableFrom(node: ProseNode): RootContent {
  const align: AlignType[] = [];
  const rows: TableRow[] = [];

  node.forEach((row) => {
    const cells: TableCell[] = [];
    row.forEach((cell, _offset, columnIndex) => {
      if (align[columnIndex] === undefined) align[columnIndex] = cell.attrs.align ?? null;
      cells.push({ type: 'tableCell', children: phrasingFrom(cell) });
    });
    rows.push({ type: 'tableRow', children: cells });
  });

  return { type: 'table', align, children: rows };
}

function blocksFrom(node: ProseNode): (BlockContent | DefinitionContent)[] {
  const output: (BlockContent | DefinitionContent)[] = [];
  node.forEach((child) => {
    const converted = blockToMdast(child);
    if (converted) output.push(converted as BlockContent | DefinitionContent);
  });
  return output;
}

/** Convert one top level ProseMirror node into mdast. */
export function blockToMdast(node: ProseNode): RootContent {
  switch (node.type.name) {
    case 'paragraph':
      return { type: 'paragraph', children: phrasingFrom(node) };
    case 'heading':
      return { type: 'heading', depth: node.attrs.level, children: phrasingFrom(node) };
    case 'blockquote':
      return { type: 'blockquote', children: blocksFrom(node) };
    case 'code_block':
      return { type: 'code', lang: node.attrs.lang || null, meta: null, value: textOf(node) };
    case 'math_block':
      return { type: 'math', value: textOf(node) };
    case 'frontmatter':
      return { type: 'yaml', value: textOf(node) };
    case 'html_block':
      return { type: 'html', value: textOf(node) };
    case 'horizontal_rule':
      return { type: 'thematicBreak' };
    case 'bullet_list':
    case 'ordered_list': {
      const ordered = node.type.name === 'ordered_list';
      const children = [] as ReturnType<typeof listItemToMdast>[];
      node.forEach((item) => children.push(listItemToMdast(item)));
      const data = ordered
        ? (node.attrs.delimiter && node.attrs.delimiter !== '.' ? { delimiter: node.attrs.delimiter as string } : undefined)
        : (node.attrs.bullet && node.attrs.bullet !== '-' ? { bullet: node.attrs.bullet as string } : undefined);
      return {
        type: 'list',
        ordered,
        start: ordered ? node.attrs.start : null,
        spread: node.attrs.spread ?? false,
        children,
        ...(data ? { data } : {}),
      };
    }
    case 'table':
      return tableFrom(node);
    case 'footnote_definition':
      return {
        type: 'footnoteDefinition',
        identifier: node.attrs.identifier,
        label: node.attrs.label || node.attrs.identifier,
        children: blocksFrom(node) as BlockContent[],
      };
    case 'link_definition':
      return {
        type: 'definition',
        identifier: node.attrs.identifier,
        label: node.attrs.label || node.attrs.identifier,
        url: node.attrs.url,
        title: node.attrs.title ?? null,
      };
    default:
      return { type: 'paragraph', children: phrasingFrom(node) };
  }
}

function listItemToMdast(item: ProseNode) {
  return {
    type: 'listItem' as const,
    checked: item.attrs.checked ?? null,
    spread: false,
    children: blocksFrom(item),
  };
}

/**
 * How a block's text reads, for judging which escapes it can lose: both as
 * micromark reads it and as the editor does, whose fast reader takes simple
 * paragraphs without micromark. An escape goes only when neither reading
 * changes, so text written with fewer backslashes never opens in the editor
 * as something other than what was saved.
 */
function readsAs(markdown: string): string {
  const text = `${markdown}\n`;
  const spans = splitBlocks(text).spans;
  const editor = docFromSpans(enrichSpansInRange(spans, text, { from: 0, to: spans.length }));
  return `${micromarkShape(text)}\u0000${JSON.stringify(editor.toJSON())}`;
}

/**
 * Serialize one top level ProseMirror node to markdown.
 *
 * The trailing newline `mdast-util-to-markdown` appends is removed, because
 * Noto stores blocks without their separator and the serializer supplies gaps.
 */
/**
 * `previous` is the block's markdown before it was edited, when it has one:
 * its escaping style for dollars is kept (see `RenderOptions`).
 */
export function blockToMarkdown(node: ProseNode, previous?: string): string {
  // A block open in source mode already holds its own markdown. Round tripping
  // it through the serializer would reformat what the user is editing by hand.
  if (node.type.name === 'source_block') return textOf(node);
  // `mdast-util-to-markdown` picks fenced or indented code globally, so an
  // indented block has to be written directly to keep the author's style.
  if (node.type.name === 'code_block' && node.attrs.fenced === false) {
    return textOf(node).split('\n').map((line) => (line.length > 0 ? `    ${line}` : line)).join('\n');
  }
  const markdown = renderMarkdown(blockToMdast(node), {
    keepDollarEscapes: typeof previous === 'string' && previous.includes('\\$'),
    readsAs: readsAs,
  }).replace(/\n+$/, '');
  // Alignment is a pure transform of the finished text, so it needs no place in
  // the mdast conversion: the reader asked for this table's source to be lined
  // up, and this is the one funnel every block's markdown passes through.
  return node.type.name === 'table' && node.attrs.pretty === true
    ? alignTableMarkdown(markdown)
    : markdown;
}
