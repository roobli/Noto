/**
 * What inline source a selection shows, and that nothing changes under a held
 * press.
 *
 * Selecting part of `**qwertyuiop**` with the caret already in it used to
 * hide the `**` on the first move of the drag: the text slid two characters
 * under the pointer, so the selection overshot, and a drag to the left
 * flipped and collapsed. Typora shows the span each end of the selection is
 * in, and changes nothing while the button is held; these pin both rules for
 * bold, code and the rest of the delimited marks, for `==highlight==` and
 * tags, and for wiki links.
 */

import { describe, expect, it } from 'vitest';
import { EditorState, TextSelection, type Plugin } from 'prosemirror-state';
import type { Decoration, DecorationSet } from 'prosemirror-view';
import { splitBlocks } from '../../src/shared/markdown/v3/blocks';
import { docFromSpans } from '../../src/shared/markdown/v3/pm/from-mdast';
import { activeNodeKey, activeNodePlugin, revealedRanges } from '../../src/renderer/editor/noto/active-node-plugin';
import { pointerHoldKey, pointerHoldPlugin, selectionEnds } from '../../src/renderer/editor/noto/pointer-hold';
import { caretAtEdge, markBoundaryKey, wordBeside } from '../../src/renderer/editor/noto/mark-boundary';
import { typoraMarksKey, typoraMarksPlugin } from '../../src/renderer/editor/noto/typora-marks-plugin';
import { wikiLinkKey, wikiLinkPlugin } from '../../src/renderer/editor/noto/wiki-link-plugin';

const plugins: Plugin[] = [pointerHoldPlugin(), typoraMarksPlugin(), activeNodePlugin(), wikiLinkPlugin({ onFollow: () => {} })];

function stateFor(markdown: string): EditorState {
  return EditorState.create({ doc: docFromSpans(splitBlocks(markdown).spans), plugins });
}

/** Position just before `text` (its `nth` occurrence) in the document. */
function at(state: EditorState, text: string, nth = 0): number {
  let found = -1;
  let seen = 0;
  state.doc.descendants((node, position) => {
    if (found >= 0 || !node.isText) return found < 0;
    let index = node.text!.indexOf(text);
    while (index >= 0) {
      if (seen === nth) { found = position + index; return false; }
      seen += 1;
      index = node.text!.indexOf(text, index + 1);
    }
    return true;
  });
  if (found < 0) throw new Error(`no ${text}`);
  return found;
}

const select = (state: EditorState, anchor: number, head = anchor) =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, anchor, head)));
const press = (state: EditorState) => state.apply(state.tr.setMeta(pointerHoldKey, true));
const release = (state: EditorState) => state.apply(state.tr.setMeta(pointerHoldKey, false));

/** The delimiters the active-node plugin draws, as their text. */
function delimiters(state: EditorState): string[] {
  const set = activeNodeKey.getState(state) as DecorationSet;
  return set.find()
    .filter((decoration) => (decoration as Decoration & { spec: { key?: string } }).spec.key?.startsWith('delim:'))
    .map((decoration) => (decoration as Decoration & { spec: { key: string } }).spec.key.split(':').slice(4).join(':'));
}

const classOf = (decoration: Decoration) => (decoration as Decoration & { type: { attrs: { class?: string } } }).type.attrs.class ?? '';

function liveMarks(state: EditorState): string[] {
  return (typoraMarksKey.getState(state) as DecorationSet).find()
    .filter((decoration) => classOf(decoration).includes('noto-source-live'))
    .map((decoration) => state.doc.textBetween(decoration.from, decoration.to));
}

function activeWikis(state: EditorState): string[] {
  return (wikiLinkKey.getState(state) as DecorationSet).find()
    .filter((decoration) => classOf(decoration).includes('noto-wiki-source-active'))
    .map((decoration) => state.doc.textBetween(decoration.from, decoration.to));
}

const NOTE = 'Plain words **qwertyuiop** more and `qwertyuiop` code and ==bright== and [[target]] end.';

describe('the source a selection shows', () => {
  it('is the span a caret is in, or the span each end of a range is in', () => {
    let state = stateFor(NOTE);
    const bold = at(state, 'qwertyuiop');
    state = select(state, bold + 7);
    expect(delimiters(state)).toEqual(['**', '**']);
    // Selected part of the bold run from inside it: the `**` stay.
    state = select(state, bold + 3, bold + 6);
    expect(delimiters(state)).toEqual(['**', '**']);
    // From inside out to the plain words after it, either way round.
    state = select(state, bold + 7, at(state, 'and'));
    expect(delimiters(state)).toEqual(['**', '**']);
    state = select(state, at(state, 'and'), bold + 3);
    expect(delimiters(state)).toEqual(['**', '**']);
    // From the bold run into the code span: both show.
    state = select(state, bold + 3, at(state, 'qwertyuiop', 1) + 2);
    expect(delimiters(state)).toEqual(['**', '**', '`', '`']);
    // The bold run taken whole from outside: nothing shows, as in Typora.
    state = select(state, at(state, 'words'), at(state, 'more') + 2);
    expect(delimiters(state)).toEqual([]);
  });

  it('counts a caret at the edge of a span as in it, so a range from just after `**` keeps them', () => {
    let state = stateFor(NOTE);
    const end = at(state, 'qwertyuiop') + 'qwertyuiop'.length;
    state = select(state, end);
    expect(revealedRanges(state)).toHaveLength(1);
    state = select(state, end, end - 4);
    expect(delimiters(state)).toEqual(['**', '**']);
  });

  it('reads both ends of a range, and the one place of a caret', () => {
    let state = stateFor(NOTE);
    state = select(state, 5);
    expect(selectionEnds(state)).toEqual([5]);
    state = select(state, 9, 3);
    expect(selectionEnds(state)).toEqual([9, 3]);
  });

  it('shows `==` and a wiki link\'s brackets by the same rule', () => {
    let state = stateFor(NOTE);
    state = select(state, at(state, 'bright') + 2, at(state, ' end'));
    expect(liveMarks(state)).toEqual(['==', '==']);
    state = select(state, at(state, 'target') + 2, at(state, ' end'));
    expect(activeWikis(state)).toEqual(['[[', ']]']);
    state = select(state, at(state, 'Plain'), at(state, ' end'));
    expect(liveMarks(state)).toEqual([]);
    expect(activeWikis(state)).toEqual([]);
  });
});

describe('a held press', () => {
  it('changes no source until it is let go', () => {
    let state = stateFor(NOTE);
    const bold = at(state, 'qwertyuiop');
    state = select(state, bold + 7);
    expect(delimiters(state)).toEqual(['**', '**']);

    // Pressed inside the bold run and dragged out across plain words to the code span.
    state = press(state);
    state = select(state, bold + 7, at(state, 'more') + 2);
    expect(delimiters(state)).toEqual(['**', '**']);
    state = select(state, at(state, 'more') + 2);
    expect(delimiters(state)).toEqual(['**', '**']);
    // Let go in plain text: the bold run's `**` go only now.
    state = release(state);
    expect(delimiters(state)).toEqual([]);

    // Pressed in plain text and dragged into the bold run: nothing appears under the pointer,
    // and the `**` come once the press ends with an end inside the run.
    state = press(state);
    state = select(state, at(state, 'more') + 2, bold + 3);
    expect(delimiters(state)).toEqual([]);
    state = release(state);
    expect(delimiters(state)).toEqual(['**', '**']);
  });

  it('holds `==` and wiki brackets too, and lets them go on release', () => {
    let state = stateFor(NOTE);
    state = select(state, at(state, 'bright') + 2);
    expect(liveMarks(state)).toEqual(['==', '==']);
    state = press(state);
    state = select(state, at(state, 'target') + 2);
    expect(liveMarks(state)).toEqual(['==', '==']);
    expect(activeWikis(state)).toEqual([]);
    state = release(state);
    expect(liveMarks(state)).toEqual([]);
    expect(activeWikis(state)).toEqual(['[[', ']]']);
  });

  it('still follows an edit made while it is held', () => {
    let state = stateFor(NOTE);
    state = select(state, at(state, 'qwertyuiop') + 3);
    state = press(state);
    // A drop of dragged text, say: an edit before the bold run moves it.
    state = state.apply(state.tr.insertText('xyz', 1));
    expect(pointerHoldKey.getState(state)).toBe(true);
    const bold = at(state, 'qwertyuiop');
    const widgets = (activeNodeKey.getState(state) as DecorationSet).find()
      .filter((decoration) => (decoration as Decoration & { spec: { key?: string } }).spec.key?.startsWith('delim:'))
      .map((decoration) => decoration.from);
    expect(widgets).toEqual([bold, bold + 'qwertyuiop'.length]);
  });
});

/** The delimiters drawn at `position`, in the order the editor draws them: by side, then as made. */
function drawnAt(state: EditorState, position: number): string[] {
  type Widget = Decoration & { spec: { key?: string; side: number } };
  return ((activeNodeKey.getState(state) as DecorationSet).find(position, position) as Widget[])
    .filter((decoration) => decoration.from === position && decoration.spec.key?.startsWith('delim:'))
    .map((decoration, made) => ({ side: decoration.spec.side, made, text: decoration.spec.key!.split(':').slice(4).join(':') }))
    .sort((a, b) => a.side - b.side || a.made - b.made)
    .map((widget) => widget.text);
}

describe('where two revealed spans meet', () => {
  it('draws what closes there before what opens there, whichever way the selection runs', () => {
    const state = stateFor('x **bold**`code` y\n');
    const meet = at(state, 'code');
    expect(drawnAt(select(state, at(state, 'bold') + 1, meet + 2), meet)).toEqual(['**', '`']);
    expect(drawnAt(select(state, meet + 2, at(state, 'bold') + 1), meet)).toEqual(['**', '`']);
  });

  it('closes the inner span before the outer one at an end they share', () => {
    const state = stateFor('[aaa **bbb**](https://a.example) after\n');
    const end = at(state, 'bbb') + 3;
    for (const [anchor, head] of [[at(state, 'aaa') + 1, at(state, 'bbb') + 1], [at(state, 'bbb') + 1, at(state, 'aaa') + 1]]) {
      expect(drawnAt(select(state, anchor!, head!), end)).toEqual(['**', '](https://a.example)']);
    }
  });
});

describe('a press on a drawn delimiter', () => {
  it('acts on the span whose delimiter it is, not the one beside it', () => {
    let state = stateFor('**bolder**`x` after\n');
    const meet = at(state, 'x');
    state = select(state, meet - 2);
    const tr = caretAtEdge(state, meet, 'close', 'inside')!;
    expect(tr.getMeta(markBoundaryKey)).toMatchObject({ at: meet, edge: 'close', side: 'inside' });
    const typed = state.apply(tr);
    const marks = (typed.storedMarks ?? typed.doc.resolve(meet).marks()).map((mark) => mark.type.name);
    expect(marks).toContain('strong');
    expect(marks).not.toContain('code');
  });

  it('finds the word beside it after inline math', () => {
    const state = stateFor('Let $x$ be **bold** here\n');
    const end = at(state, 'bold') + 4;
    const word = wordBeside(state, end, true)!;
    expect(state.doc.textBetween(word.from, word.to)).toBe('bold');
    const after = wordBeside(state, end, false);
    expect(after).toBeNull();
    const next = wordBeside(state, end + 1, false)!;
    expect(state.doc.textBetween(next.from, next.to)).toBe('here');
  });
});
