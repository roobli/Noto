/**
 * Whether the mouse button is down in the note, and where a selection's ends
 * are, for the plugins that reveal inline source.
 *
 * Inline source (the `**` of a bold run, the backticks of code, `==`, a wiki
 * link's brackets) is shown for the span the selection is in, and showing it
 * moves the text after it. While the reader holds the button down and drags,
 * that is text moving under the pointer: a drag that started inside a bold run
 * hid its `**` on the first move, the words slid two characters left, and the
 * selection overshot, or flipped and collapsed when dragged leftward. Typora
 * changes nothing while the button is held and shows the source once it is
 * let go; so does this. The plugins keep what they showed when the press
 * began until `pointerReleased` says the press is over.
 *
 * The rule for what is shown, once nothing is held, is also Typora's: the
 * span each end of the selection sits in, as a caret there would show it. A
 * range that starts inside a bold run keeps its `**` in sight, and one that
 * swallows the run whole from outside shows nothing.
 */

import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

export const pointerHoldKey = new PluginKey<boolean>('noto-pointer-hold');

/** Whether the button is down once this transaction has been applied. */
export function pointerHeld(tr: Transaction, before: EditorState): boolean {
  const meta = tr.getMeta(pointerHoldKey) as boolean | undefined;
  return meta ?? pointerHoldKey.getState(before) ?? false;
}

/** The transaction that says the press is over, after which the reveal is worked out again. */
export function pointerReleased(tr: Transaction): boolean {
  return tr.getMeta(pointerHoldKey) === false;
}

/** The places that reveal source: the caret, or both ends of a range. */
export function selectionEnds(state: EditorState): number[] {
  const { anchor, head } = state.selection;
  return anchor === head ? [head] : [anchor, head];
}

function say(view: EditorView, held: boolean): void {
  if (view.isDestroyed || pointerHoldKey.getState(view.state) === held) return;
  view.dispatch(view.state.tr.setMeta(pointerHoldKey, held).setMeta('addToHistory', false));
}

export function pointerHoldPlugin(): Plugin<boolean> {
  return new Plugin<boolean>({
    key: pointerHoldKey,
    state: {
      init: () => false,
      apply: (tr, held) => (tr.getMeta(pointerHoldKey) as boolean | undefined) ?? held,
    },
    view(view) {
      /*
       * Listened for on the window only while a press is held, so a note at
       * rest costs nothing. The release comes after the editor's own handling
       * of it, which listens on the document. A release the window never saw
       * (the button let go over another application) is caught by the first
       * move with no button down; a press that became a drag of the selected
       * text ends with the drag.
       */
      const detach = () => {
        window.removeEventListener('mouseup', release);
        window.removeEventListener('dragend', release);
        window.removeEventListener('blur', release);
        window.removeEventListener('mousemove', moved);
      };
      const release = () => {
        detach();
        say(view, false);
      };
      const moved = (event: MouseEvent) => { if (event.buttons === 0) release(); };
      const attach = () => {
        window.addEventListener('mouseup', release);
        window.addEventListener('dragend', release);
        window.addEventListener('blur', release);
        window.addEventListener('mousemove', moved);
      };
      const press = (event: MouseEvent) => {
        if (event.button !== 0) return;
        say(view, true);
        attach();
      };
      // Capture, so the press is known before the editor's own handling of it
      // reads the selection the press makes.
      view.dom.addEventListener('mousedown', press, true);
      // The plugins were set up again in the middle of a press (one was added
      // or removed): this press still has to end.
      if (pointerHoldKey.getState(view.state)) attach();
      return {
        destroy() {
          view.dom.removeEventListener('mousedown', press, true);
          detach();
        },
      };
    },
  });
}
