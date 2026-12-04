/**
 * Which side of a revealed delimiter the caret is on.
 *
 * With the caret in a bold run its `**` are drawn as widgets around it, so
 * `**abc**` at the head of a line shows a place before the `**` and a place
 * after it. Both are one position in the document: there is nothing between
 * them but syntax. ProseMirror gives that position the marks of the text
 * after it at a line's start and of the text before it elsewhere, so only one
 * of the two places could ever be reached: at the head of a line the caret
 * could not get in front of the `**`, and typing there always went into the
 * bold; in mid-line it could not get behind it.
 *
 * Typora treats them as two places, and so does this. At either edge of the
 * span being shown the caret is `outside` or `inside`. The left arrow from
 * inside the opening `**` steps to outside without moving through the text,
 * the right arrow back again, and the same at the closing edge; Home and End
 * land outside, which is where Typora puts them, and so does a click at the
 * head of a line; any other click keeps what the place means. What the side means is said twice: in the stored marks, so a
 * character typed outside is plain and one typed inside takes the mark, and
 * in where the caret is drawn (`caret-plugin.ts`), before or after the
 * delimiter. The file never changes: delimiters are decorations.
 */

import type { Mark } from 'prosemirror-model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { delimitedRangeAt, revealedRange, type MarkRange } from './active-node-plugin';

export type BoundarySide = 'outside' | 'inside';

export interface Boundary {
  readonly at: number;
  /** The opening edge of the span or its closing one. */
  readonly edge: 'open' | 'close';
  readonly side: BoundarySide;
}

export const markBoundaryKey = new PluginKey<Boundary | null>('noto-mark-boundary');

/** The edge of a revealed span a collapsed caret sits on, or null. */
export function edgeAt(state: EditorState): { range: MarkRange; edge: 'open' | 'close' } | null {
  const { empty, head } = state.selection;
  if (!empty) return null;
  const range = revealedRange(state, head);
  if (!range) return null;
  if (head === range.from) return { range, edge: 'open' };
  if (head === range.to) return { range, edge: 'close' };
  return null;
}

/** The marks a character typed at the caret should carry on this side. */
export function marksFor(state: EditorState, mark: Mark, side: BoundarySide): readonly Mark[] {
  const base = state.storedMarks ?? state.selection.$head.marks();
  return side === 'inside' ? mark.addToSet(base) : mark.removeFromSet(base);
}

/**
 * The side the caret is on already: inside if a character typed now would
 * take the mark. Stored marks first, which is where an input rule that has
 * just closed `*斜体*` says the next character is plain.
 */
function naturalSide(state: EditorState, mark: Mark): BoundarySide {
  return mark.isInSet(state.storedMarks ?? state.selection.$head.marks()) ? 'inside' : 'outside';
}

/**
 * Record the side, and say it in the stored marks only when it differs from
 * what typing would already do, so a side the editor chose for itself, by an
 * input rule or an edit, is never overridden.
 */
function placed(tr: Transaction, state: EditorState, boundary: Boundary, mark: Mark): Transaction {
  tr.setMeta(markBoundaryKey, boundary).setMeta('addToHistory', false);
  if (naturalSide(state, mark) !== boundary.side) tr.setStoredMarks(marksFor(state, mark, boundary.side));
  return tr;
}

/**
 * A caret put at a delimited span's edge on a given side: a press on one half
 * of a drawn delimiter. The left half of a closing `**` is inside the run, its
 * right half outside, and the mirror at the opening edge. Null when no span
 * has that edge at `at`.
 */
export function caretAtEdge(state: EditorState, at: number, edge: 'open' | 'close', side: BoundarySide): Transaction | null {
  const range = delimitedRangeAt(state, at, edge);
  if (!range) return null;
  const tr = state.tr.setSelection(TextSelection.create(state.doc, at));
  const base = state.doc.resolve(at).marks();
  const natural = range.mark.isInSet(base) ? 'inside' : 'outside';
  tr.setMeta(markBoundaryKey, { at, edge, side } satisfies Boundary).setMeta('pointer', true);
  if (natural !== side) tr.setStoredMarks(side === 'inside' ? range.mark.addToSet(base) : range.mark.removeFromSet(base));
  return tr;
}

/**
 * The word beside `at` on one side, in the words the browser's own double
 * click picks (so a run of Chinese splits into its words), or null when a
 * space or punctuation is there instead.
 */
export function wordBeside(state: EditorState, at: number, leftward: boolean): { from: number; to: number } | null {
  const $at = state.doc.resolve(at);
  const start = $at.start();
  // A placeholder for each position an inline node takes (inline math takes
  // its text and two more), so an offset here is a position there.
  let text = '';
  $at.parent.forEach((child) => { text += child.isText ? child.text! : '\ufffc'.repeat(child.nodeSize); });
  const offset = at - start;
  for (const piece of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)) {
    const end = piece.index + piece.segment.length;
    if (leftward ? end === offset : piece.index === offset) {
      return piece.isWordLike ? { from: start + piece.index, to: start + end } : null;
    }
  }
  return null;
}

/** How far a press moves before it is a drag rather than a click, in pixels. */
const DRAG_AFTER = 4;

/**
 * A press on a drawn delimiter.
 *
 * The delimiter is a decoration, not text, so the browser starts no selection
 * from it: a press on the `**` just past a bold run and a drag back into the
 * run selected nothing, where in Typora, whose delimiters are text, it selects
 * from there. So the press is taken here. Its half says the side, as
 * `caretAtEdge` reads it; a drag selects from that edge to the pointer, and
 * Shift extends the selection to the edge. Taken here, the press never
 * reaches the editor's own count of clicks, so the second and third clicks of
 * a run are answered here too: the word on that half's side, then the
 * paragraph, as they would be anywhere in the line.
 *
 * yagni: the drag from a delimiter does not scroll the page at its edges, as
 * the browser's own drag does; it is a few characters' reach in practice. Add
 * an edge scroll here if a drag from a delimiter ever needs to run off screen.
 */
function pressDelimiter(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey) return false;
  const widget = event.target instanceof Element ? event.target.closest<HTMLElement>('.noto-syntax[data-at]') : null;
  if (!widget || !view.dom.contains(widget) || !view.editable) return false;
  const at = Number(widget.dataset.at);
  if (!Number.isInteger(at) || at < 0 || at > view.state.doc.content.size) return false;
  event.preventDefault();
  view.focus();
  const state = view.state;
  if (event.shiftKey) {
    view.dispatch(state.tr.setSelection(TextSelection.between(state.selection.$anchor, state.doc.resolve(at))).setMeta('pointer', true));
    return true;
  }
  const box = widget.getBoundingClientRect();
  const leftHalf = event.clientX < box.left + box.width / 2;
  const edge = widget.dataset.edge === 'open' ? 'open' : 'close';
  const side: BoundarySide = (edge === 'open') === leftHalf ? 'outside' : 'inside';
  if (event.detail >= 3) {
    const $at = state.doc.resolve(at);
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, $at.start(), $at.end())).setMeta('pointer', true));
    return true;
  }
  if (event.detail === 2) {
    const word = wordBeside(state, at, leftHalf);
    if (word) view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, word.from, word.to)).setMeta('pointer', true));
    return true;
  }
  view.dispatch(caretAtEdge(state, at, edge, side)
    ?? state.tr.setSelection(TextSelection.create(state.doc, at)).setMeta('pointer', true));
  // The drag's anchor is a position in this document. Should the document
  // change under the drag (a note swapped in from disk), the drag ends rather
  // than going on from a place that now means other text.
  const doc = view.state.doc;

  const startX = event.clientX;
  const startY = event.clientY;
  let dragging = false;
  const stop = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', stop);
  };
  const move = (moved: MouseEvent) => {
    if (moved.buttons === 0 || view.isDestroyed || view.state.doc !== doc) { stop(); return; }
    if (!dragging && Math.abs(moved.clientX - startX) + Math.abs(moved.clientY - startY) < DRAG_AFTER) return;
    dragging = true;
    const found = view.posAtCoords({ left: moved.clientX, top: moved.clientY });
    if (!found) return;
    const now = view.state;
    const anchor = now.doc.resolve(at);
    const selection = TextSelection.between(anchor, now.doc.resolve(found.pos));
    if (!selection.eq(now.selection)) view.dispatch(now.tr.setSelection(selection).setMeta('pointer', true));
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', stop);
  return true;
}

export function markBoundaryPlugin(mac: boolean): Plugin<Boundary | null> {
  /*
   * Set by Home or End, read by the selection change that follows it. The
   * key may move nothing (Home at the head of the line already), and then no
   * change follows, so the flag holds for one key only: the state it was
   * pressed in, and only until the next key or press of the mouse. A later
   * change from any other state is not the key's.
   */
  let lineEdge: EditorState | null = null;
  return new Plugin<Boundary | null>({
    key: markBoundaryKey,
    state: {
      init: () => null,
      apply(tr, value) {
        const meta = tr.getMeta(markBoundaryKey) as Boundary | null | undefined;
        if (meta !== undefined) return meta;
        return tr.selectionSet || tr.docChanged ? null : value;
      },
    },
    appendTransaction(transactions, oldState, newState) {
      if (markBoundaryKey.getState(newState) !== null) return null;
      if (!transactions.some((tr) => tr.selectionSet || tr.docChanged)) return null;
      const found = edgeAt(newState);
      const fromLineEdge = lineEdge === oldState;
      lineEdge = null;
      if (!found) return null;
      const { range, edge } = found;
      let side: BoundarySide;
      if (fromLineEdge) {
        side = 'outside';
      } else if (transactions.some((tr) => tr.getMeta('pointer') === true)) {
        // A click at the head of a line is a click before the line's first
        // delimiter, as Home is; anywhere else it keeps what the place means.
        const atLineStart = edge === 'open' && newState.selection.$head.parentOffset === 0;
        side = atLineStart ? 'outside' : naturalSide(newState, range.mark);
      } else if (transactions.some((tr) => tr.docChanged)) {
        side = naturalSide(newState, range.mark);
      } else {
        // Arrived by a key: inside if it came from within the span, outside
        // if it came from beyond this edge, as the caret walks in Typora.
        const was = oldState.selection.head;
        const fromWithin = was > range.from && was < range.to;
        side = fromWithin ? 'inside' : 'outside';
      }
      return placed(newState.tr, newState, { at: newState.selection.head, edge, side }, range.mark);
    },
    props: {
      handleDOMEvents: {
        mousedown(view, event) {
          lineEdge = null;
          return pressDelimiter(view, event);
        },
      },
      handleKeyDown(view: EditorView, event: KeyboardEvent) {
        lineEdge = null;
        if (event.altKey || event.shiftKey) return false;
        const lineKey = event.key === 'Home' || event.key === 'End'
          || (mac && event.metaKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight'))
          || (mac && event.ctrlKey && (event.key === 'a' || event.key === 'e'));
        if (lineKey) {
          lineEdge = view.state;
          return false;
        }
        if (event.metaKey || event.ctrlKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return false;
        const state = view.state;
        const boundary = markBoundaryKey.getState(state);
        const found = edgeAt(state);
        if (!boundary || !found || boundary.at !== state.selection.head) return false;
        const left = event.key === 'ArrowLeft';
        // The one step that crosses the delimiter: from inside the opening
        // edge leftward, from outside it rightward, and the mirror at the
        // closing edge. Any other press moves the caret as usual.
        const crossing = found.edge === 'open'
          ? (left ? boundary.side === 'inside' : boundary.side === 'outside')
          : (left ? boundary.side === 'outside' : boundary.side === 'inside');
        if (!crossing) return false;
        const side: BoundarySide = boundary.side === 'inside' ? 'outside' : 'inside';
        view.dispatch(placed(state.tr, state, { ...boundary, side }, found.range.mark));
        return true;
      },
    },
  });
}
