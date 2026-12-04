/**
 * What reveals its markup, and when.
 *
 * Three scopes, because markdown has three kinds of syntax and they do not
 * behave the same way.
 *
 * Top-level block syntax belongs to the top-level block: a heading's level
 * badge, a fence's language, the frontmatter's fold. There is nothing smaller
 * to reveal, so the block that holds the selection carries `.noto-active-block`
 * and the stylesheet does the rest — and only while the editor itself has
 * focus, so opening a file does not flash syntax for a block nobody is editing.
 *
 * Textblock-scoped source belongs to the caret's own textblock (a paragraph
 * inside a list item, a heading, a quote line). Wiki-link brackets and the
 * muted `target|` path are ordinary characters in the file; they stay hidden
 * until that textblock is the one being edited, which is the Typora rule for
 * "source symbols of the focused block" without lighting up every sibling item
 * in a long list of `[[links]]`.
 *
 * Inline mark syntax belongs to the span. The top-level block class used to
 * drive descendant rules, so putting the caret anywhere in a paragraph revealed
 * the delimiters of every emphasis, every code span and every link in it at
 * once: a list item mentioning eleven directory names turned into eleven pairs
 * of visible backticks because the caret was somewhere in the sentence. Typora
 * reveals the one span you are actually in and leaves the rest of the sentence
 * set as prose. So those delimiters are widgets on the innermost mark range
 * containing the caret, and nothing else in the paragraph changes. Widgets
 * rather than generated content because a widget can be placed at an exact
 * position rather than at the edge of an element, and because it is a
 * decoration either way and so can never reach the saved file.
 *
 * A range reveals the span each of its ends is in, and while the mouse button
 * is held nothing changes at all (`pointer-hold.ts`): the reveal used to drop
 * the moment a drag began, and the text slid under the pointer mid-drag.
 */

import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import type { Mark, Node as ProseNode } from 'prosemirror-model';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { INLINE_DELIMITERS } from '../../../shared/markdown/v3/syntax';
import { pointerHeld, pointerReleased, selectionEnds } from './pointer-hold';

export const activeNodeKey = new PluginKey<DecorationSet>('noto-active-node');

/**
 * The delimiters each mark is written with.
 *
 * Taken from the serializer rather than written out again, so what is revealed
 * is what a save would write. Copying them was how the reveal came to show an
 * underscore for emphasis months after the serializer had moved to a star.
 */
export const DELIMITERS: Record<string, { open: string; close: (mark: Mark) => string }> = {
  emphasis: { open: INLINE_DELIMITERS.emphasis, close: () => INLINE_DELIMITERS.emphasis },
  strong: { open: INLINE_DELIMITERS.strong, close: () => INLINE_DELIMITERS.strong },
  strikethrough: { open: INLINE_DELIMITERS.strikethrough, close: () => INLINE_DELIMITERS.strikethrough },
  inline_code: { open: INLINE_DELIMITERS.inline_code, close: () => INLINE_DELIMITERS.inline_code },
  // A link's closing delimiter carries its destination, which is the part a
  // reader cannot otherwise see and the part they came to edit.
  link: { open: '[', close: (mark) => `](${String(mark.attrs.href ?? '')})` },
};

export interface MarkRange {
  readonly from: number;
  readonly to: number;
  readonly mark: Mark;
}

const markKey = (mark: Mark): string => `${mark.type.name}:${JSON.stringify(mark.attrs)}`;

/**
 * Every mark range in the caret's own text block that contains the caret.
 *
 * Scoped to one block on purpose: this runs on every selection change, and
 * walking the document to find mark boundaries would put the length of the file
 * into the cost of moving the caret.
 */
export function containingMarkRanges(state: EditorState, position: number): MarkRange[] {
  const $position = state.doc.resolve(position);
  const parent = $position.parent;
  if (!parent.isTextblock) return [];

  const ranges: MarkRange[] = [];
  const open = new Map<string, { from: number; mark: Mark }>();
  let offset = $position.start();

  parent.forEach((child) => {
    const childFrom = offset;
    for (const [key, entry] of [...open]) {
      if (!child.marks.some((mark) => markKey(mark) === key)) {
        ranges.push({ from: entry.from, to: childFrom, mark: entry.mark });
        open.delete(key);
      }
    }
    for (const mark of child.marks) {
      const key = markKey(mark);
      if (!open.has(key)) open.set(key, { from: childFrom, mark });
    }
    offset = childFrom + child.nodeSize;
  });

  for (const entry of open.values()) ranges.push({ from: entry.from, to: offset, mark: entry.mark });
  return ranges.filter((range) => position >= range.from && position <= range.to);
}

/**
 * The delimiter itself, which is never part of the document.
 *
 * `contentEditable = 'false'` matters more than it looks. The widget lives
 * inside the editable area, so without it the caret can be placed between the
 * two backticks of a revealed code span and typed characters land in the
 * decoration, where they are neither in the document nor recoverable: the text
 * simply disappears on the next redraw. It is also hidden from assistive
 * technology, because the delimiter is a drawing of syntax rather than content
 * anyone needs read to them.
 */
/** The delimiters drawn and still in a page, a handful at most, so the selection can be drawn over them without searching the page. */
const drawn = new Set<HTMLElement>();

function delimiter(text: string, edge: 'open' | 'close', at: number): HTMLElement {
  const element = document.createElement('span');
  drawn.add(element);
  element.className = 'noto-syntax';
  // Which side of the span it stands on, and where, for the caret drawn beside
  // it (`mark-boundary.ts`) and for the selection drawn over it.
  element.dataset.edge = edge;
  element.dataset.at = String(at);
  element.textContent = text;
  element.spellcheck = false;
  element.contentEditable = 'false';
  element.setAttribute('aria-hidden', 'true');
  return element;
}

/**
 * A link whose text is its own address, written without any delimiters.
 *
 * The file holds the URL and nothing else, so revealing `[url](url)` around it
 * would show the reader syntax their file does not contain and offer them an
 * edit that would change it into a different construct.
 */
function isBareLink(state: EditorState, range: MarkRange): boolean {
  if (range.mark.type.name !== 'link') return false;
  const href = String(range.mark.attrs.href ?? '');
  return href !== '' && state.doc.textBetween(range.from, range.to) === href;
}

/** The smallest range, so emphasis inside strong reveals the emphasis alone. */
export function innermostRange(ranges: readonly MarkRange[]): MarkRange | null {
  return ranges.reduce<MarkRange | null>(
    (best, range) => (best === null || range.to - range.from < best.to - best.from ? range : best),
    null,
  );
}

/**
 * The span whose delimiters a collapsed caret at `position` reveals: the
 * innermost mark range holding it, edges included, that is written with
 * delimiters at all. The emphasis inside a strong reveals the emphasis.
 */
export function revealedRange(state: EditorState, position: number): MarkRange | null {
  const ranges = containingMarkRanges(state, position)
    .filter((range) => DELIMITERS[range.mark.type.name] !== undefined);
  const innermost = innermostRange(ranges);
  return innermost && !isBareLink(state, innermost) ? innermost : null;
}

/**
 * The delimited span with an edge of the given kind at `at`: the one a press
 * on a delimiter drawn there means, rather than a neighbour that touches the
 * same position, as `` `x` `` does right after `**bolder**`.
 */
export function delimitedRangeAt(state: EditorState, at: number, edge: 'open' | 'close'): MarkRange | null {
  const ranges = containingMarkRanges(state, at).filter((range) =>
    DELIMITERS[range.mark.type.name] !== undefined && (edge === 'open' ? range.from === at : range.to === at));
  const innermost = innermostRange(ranges);
  return innermost && !isBareLink(state, innermost) ? innermost : null;
}

/**
 * The spans whose delimiters the selection shows: the one each end is in, as a
 * caret there would show it. A range that starts inside a bold run keeps its
 * `**`; one that takes the run whole from outside shows none, as in Typora.
 */
export function revealedRanges(state: EditorState): MarkRange[] {
  const ranges: MarkRange[] = [];
  for (const end of selectionEnds(state)) {
    const range = revealedRange(state, end);
    if (range && !ranges.some((seen) => seen.from === range.from && seen.to === range.to)) ranges.push(range);
  }
  return ranges;
}

/**
 * The `side` of each delimiter, so that delimiters sharing a position are drawn
 * in the order the source writes them. One span alone opens on -1 (the caret
 * at its start stands after the `**`) and closes on 1 (before them). Where two
 * revealed spans meet, `**bold**` right before `` `code` `` or a bold run
 * ending a link, a widget's side is also its place in the row: what closes
 * there comes first, the inner span before the outer, then what opens there,
 * the outer before the inner.
 */
export function delimiterSides(ranges: readonly MarkRange[]): Array<{ open: number; close: number }> {
  const sides = ranges.map(() => ({ open: -1, close: 1 }));
  const size = (index: number) => ranges[index]!.to - ranges[index]!.from;
  const positions = new Set(ranges.flatMap((range) => [range.from, range.to]));
  for (const position of positions) {
    const closes = ranges.flatMap((range, index) => (range.to === position ? [index] : []))
      .sort((a, b) => size(a) - size(b));
    const opens = ranges.flatMap((range, index) => (range.from === position ? [index] : []))
      .sort((a, b) => size(b) - size(a));
    if (closes.length + opens.length < 2) continue;
    if (opens.length === 0) closes.forEach((index, order) => { sides[index]!.close = order + 1; });
    else if (closes.length === 0) opens.forEach((index, order) => { sides[index]!.open = order - opens.length; });
    else {
      closes.forEach((index, order) => { sides[index]!.close = order - closes.length; });
      opens.forEach((index, order) => { sides[index]!.open = order + 1; });
    }
  }
  return sides;
}

function holdsInlineHtml(textblock: ProseNode): boolean {
  let found = false;
  textblock.forEach((child) => { if (child.type.name === 'inline_html') found = true; });
  return found;
}

function activeDecorations(state: EditorState): DecorationSet {
  const { from, to } = state.selection;
  const decorations: Decoration[] = [];

  // Only the blocks the selection actually touches are visited. Scanning every
  // top level child instead would make each keystroke cost a walk of the whole
  // document, which is precisely the cost a long document cannot afford.
  state.doc.nodesBetween(from, to, (node, position, parent) => {
    if (parent !== state.doc) return false;
    decorations.push(Decoration.node(position, position + node.nodeSize, {
      class: 'noto-active-block',
    }));
    return false;
  });

  /*
   * Deeper than the top-level active block.
   *
   * Raw HTML that is shown as a picture shows its source while the caret is
   * in it, at whatever depth it sits. The top-level class above cannot say
   * that: an image tag inside a list item would show its source whenever the
   * caret was anywhere in the list.
   *
   * Every textblock holding the caret also gets `.noto-source-editing`, so
   * wiki-link brackets (and similar in-file source) can reveal for that
   * paragraph alone rather than for every sibling in a list. Inline HTML
   * keeps `.noto-inline-editing` on top of that when the textblock holds any.
   */
  const marked = new Set<number>();
  for (const $pos of [state.selection.$from, state.selection.$to]) {
    for (let depth = $pos.depth; depth >= 1; depth -= 1) {
      const node = $pos.node(depth);
      const start = $pos.before(depth);
      if (marked.has(start)) continue;
      if (node.type.name === 'html_block') {
        marked.add(start);
        decorations.push(Decoration.node(start, $pos.after(depth), { class: 'noto-html-editing' }, { htmlEditing: true }));
      } else if (node.isTextblock) {
        marked.add(start);
        const classes = holdsInlineHtml(node)
          ? 'noto-source-editing noto-inline-editing'
          : 'noto-source-editing';
        decorations.push(Decoration.node(start, $pos.after(depth), { class: classes }));
      }
    }
  }

  // The span each end of the selection is in.
  const revealed = revealedRanges(state);
  const sides = delimiterSides(revealed);
  revealed.forEach((range, index) => {
    const spec = DELIMITERS[range.mark.type.name];
    const side = sides[index]!;
    const open = spec.open;
    const close = spec.close(range.mark);
    decorations.push(
      // `ignoreSelection` keeps the caret out of the widget entirely, so
      // arrow keys step over a delimiter rather than into it. `relaxedSide`
      // lets the browser's selection stand on either side of it: a press just
      // past a closing `**` is the caret's own position on the other side of
      // the widget, and without it the editor put the selection back on its
      // own side mid-press, which ended the drag before it began. The key lets
      // the same delimiter stay the same element while the caret moves in its
      // span, rather than being drawn again on every step; the side is in it
      // because a kept widget keeps the side it was drawn with.
      Decoration.widget(range.from, () => delimiter(open, 'open', range.from),
        { side: side.open, marks: [], ignoreSelection: true, relaxedSide: true, key: `delim:open:${range.from}:${side.open}:${open}` }),
      Decoration.widget(range.to, () => delimiter(close, 'close', range.to),
        { side: side.close, marks: [], ignoreSelection: true, relaxedSide: true, key: `delim:close:${range.to}:${side.close}:${close}` }),
    );
  });

  return DecorationSet.create(state.doc, decorations);
}

/**
 * A delimiter inside the selection is drawn as selected. It is not text, so the
 * browser's own highlight skips it and left a gap in the middle of the run.
 */
function markSelected(view: EditorView): void {
  const { from, to } = view.state.selection;
  for (const element of drawn) {
    if (!element.isConnected) {
      drawn.delete(element);
      continue;
    }
    if (!view.dom.contains(element)) continue;
    const at = Number(element.dataset.at);
    element.classList.toggle('is-selected', from < at && at < to);
  }
}

export function activeNodePlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: activeNodeKey,
    state: {
      init: (_config, state) => activeDecorations(state),
      apply: (transaction, previous, oldState, newState) => {
        if (!transaction.docChanged && !transaction.selectionSet && !pointerReleased(transaction)) return previous;
        // While the button is held, what was shown when the press began stays:
        // source appearing or going mid-drag moves the words under the pointer.
        if (!transaction.docChanged && pointerHeld(transaction, oldState)) return previous;
        return activeDecorations(newState);
      },
    },
    props: {
      decorations: (state) => activeNodeKey.getState(state),
    },
    view(view) {
      markSelected(view);
      return {
        update(next, before) {
          if (next.state.selection.eq(before.selection) && activeNodeKey.getState(next.state) === activeNodeKey.getState(before)) return;
          markSelected(next);
        },
      };
    },
  });
}
