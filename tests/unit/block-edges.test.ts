import { describe, expect, it } from 'vitest';
import { EditorState, TextSelection, type Command } from 'prosemirror-state';
import { splitBlocks } from '../../src/shared/markdown/v3/blocks';
import { docFromSpans } from '../../src/shared/markdown/v3/pm/from-mdast';
import { CellSelection } from 'prosemirror-tables';
import {
  addRowBelowHere, deleteRowHere, enterInTable, joinIntoTableAbove, tableFromRows, unwrapAtStart,
} from '../../src/renderer/editor/noto/block-edges';

function stateFor(markdown: string, at: number): EditorState {
  const state = EditorState.create({ doc: docFromSpans(splitBlocks(markdown).spans) });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
}

/** The state after the command, or null when it declined. */
function after(state: EditorState, command: Command): EditorState | null {
  let next: EditorState | null = null;
  const handled = command(state, (tr) => { next = state.apply(tr); });
  return handled ? next : null;
}

describe('Backspace at the start of a block', () => {
  it('turns a heading into a paragraph, keeping its words', () => {
    const next = after(stateFor('## Title', 1), unwrapAtStart)!;
    expect(next.doc.firstChild!.type.name).toBe('paragraph');
    expect(next.doc.firstChild!.textContent).toBe('Title');
    expect(next.selection.from).toBe(1);
  });

  it('does that before joining into the paragraph above', () => {
    // The heading opens at 6: paragraph "one" is 5 wide.
    const next = after(stateFor('one\n\n## Two', 6), unwrapAtStart)!;
    expect(next.doc.childCount).toBe(2);
    expect(next.doc.child(1).type.name).toBe('paragraph');
  });

  it('takes an empty fence away', () => {
    const next = after(stateFor('```\n```', 1), unwrapAtStart)!;
    expect(next.doc.firstChild!.type.name).toBe('paragraph');
    expect(next.doc.firstChild!.content.size).toBe(0);
  });

  it('leaves a fence with code in it, and a paragraph, to the ordinary key', () => {
    expect(after(stateFor('```\ncode\n```', 1), unwrapAtStart)).toBeNull();
    expect(after(stateFor('words', 1), unwrapAtStart)).toBeNull();
    // Not at the start: the heading keeps its level.
    expect(after(stateFor('## Title', 3), unwrapAtStart)).toBeNull();
  });
});

const TABLE = '| a | b |\n|---|---|\n| 1 | 2 |';

describe('Enter in a table', () => {
  it("goes down the column, with the cell's words selected so typing replaces them", () => {
    // Header cell b holds position 6; body cell 2 holds 14.
    const next = after(stateFor(TABLE, 6), enterInTable)!;
    expect(next.selection.from).toBe(14);
    expect(next.selection.to).toBe(15);
    expect(next.selection.$from.parent.textContent).toBe('2');
  });

  it('leaves the table from the bottom row, for the start of the block after it', () => {
    const next = after(stateFor(`${TABLE}\n\nAfter`, 14), enterInTable)!;
    expect(next.doc.firstChild!.childCount).toBe(2);
    expect(next.selection.$from.parent.textContent).toBe('After');
    expect(next.selection.$from.parentOffset).toBe(0);
  });

  it('makes a line to leave for when the table ends the note, and no row', () => {
    const next = after(stateFor(TABLE, 14), enterInTable)!;
    expect(next.doc.firstChild!.childCount).toBe(2);
    expect(next.doc.childCount).toBe(2);
    expect(next.doc.lastChild!.type.name).toBe('paragraph');
    expect(next.selection.$from.parent).toBe(next.doc.lastChild);
  });

  it('declines outside a table', () => {
    expect(after(stateFor('words', 1), enterInTable)).toBeNull();
  });
});

const ROWS = '| h1 | h2 |\n|:--|--:|\n| a1 | a2 |\n| b1 | b2 |\n| c1 | c2 |';
const rowsOf = (state: EditorState) => {
  const rows: string[] = [];
  state.doc.firstChild!.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => cells.push(`${cell.type.name === 'table_header' ? '#' : ''}${cell.textContent}`));
    rows.push(cells.join(' '));
  });
  return rows;
};
/** Where the text `wanted` starts. */
const textAt = (state: EditorState, wanted: string) => {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (node.isText && node.text === wanted) at = pos;
  });
  return at;
};
const caretIn = (markdown: string, wanted: string) => {
  const state = stateFor(markdown, 1);
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, textAt(state, wanted))));
};

describe('Command-Enter in a table', () => {
  it("makes an empty row under the caret's, aligned as its columns are, with the caret in its first cell", () => {
    const next = after(caretIn(ROWS, 'a2'), addRowBelowHere)!;
    expect(rowsOf(next)).toEqual(['#h1 #h2', 'a1 a2', ' ', 'b1 b2', 'c1 c2']);
    const row = next.doc.firstChild!.child(2);
    expect([row.child(0).attrs.align, row.child(1).attrs.align]).toEqual(['left', 'right']);
    expect(next.selection.empty).toBe(true);
    expect(next.selection.$from.index(-1)).toBe(0);
    expect(next.selection.$from.node(-1)).toBe(row);
  });

  it('from the header too, and from the last row', () => {
    expect(rowsOf(after(caretIn(ROWS, 'h1'), addRowBelowHere)!)).toEqual(['#h1 #h2', ' ', 'a1 a2', 'b1 b2', 'c1 c2']);
    expect(rowsOf(after(caretIn(ROWS, 'c1'), addRowBelowHere)!)).toEqual(['#h1 #h2', 'a1 a2', 'b1 b2', 'c1 c2', ' ']);
  });

  it('declines outside a table, so the key is a line break there', () => {
    expect(after(stateFor('words', 1), addRowBelowHere)).toBeNull();
  });
});

describe('Delete Row', () => {
  it("lands at the start of the row that took the deleted one's place", () => {
    const next = after(caretIn(ROWS, 'a2'), deleteRowHere)!;
    expect(rowsOf(next)).toEqual(['#h1 #h2', 'b1 b2', 'c1 c2']);
    expect(next.selection.from).toBe(textAt(next, 'b1'));
  });

  it('lands in the row above when the last row goes', () => {
    const next = after(caretIn(ROWS, 'c2'), deleteRowHere)!;
    expect(rowsOf(next)).toEqual(['#h1 #h2', 'a1 a2', 'b1 b2']);
    expect(next.selection.from).toBe(textAt(next, 'b1'));
  });

  it('makes the first row under the header the header when the header goes', () => {
    const next = after(caretIn(ROWS, 'h2'), deleteRowHere)!;
    expect(rowsOf(next)).toEqual(['#a1 #a2', 'b1 b2', 'c1 c2']);
    expect(next.selection.from).toBe(textAt(next, 'a1'));
  });

  it('takes every selected row, and leaves the header alone when only it is left', () => {
    const state = caretIn(ROWS, 'a1');
    const table = state.doc.firstChild!;
    const rowAt = (index: number) => {
      let at = 1;
      for (let row = 0; row < index; row += 1) at += table.child(row).nodeSize;
      return at;
    };
    // From a1's cell to c2's: every body row.
    const selected = state.apply(state.tr.setSelection(
      CellSelection.create(state.doc, rowAt(1) + 1, rowAt(3) + 1 + table.child(3).child(0).nodeSize),
    ));
    const next = after(selected, deleteRowHere)!;
    expect(rowsOf(next)).toEqual(['#h1 #h2']);
    expect(next.selection.from).toBe(textAt(next, 'h1'));
    // The header alone is the whole table, which is Delete Table's.
    expect(after(next, deleteRowHere)).toBeNull();
  });
});

describe('Backspace after a table', () => {
  it('takes an empty line away and goes to the end of the last cell', () => {
    const state = stateFor(`${ROWS}\n\n`, 1);
    const empty = state.apply(state.tr.insert(state.doc.content.size, state.schema.nodes.paragraph.create()));
    const at = empty.doc.content.size - 1;
    const next = after(empty.apply(empty.tr.setSelection(TextSelection.create(empty.doc, at))), joinIntoTableAbove)!;
    expect(next.doc.childCount).toBe(1);
    expect(next.selection.from).toBe(textAt(next, 'c2') + 2);
  });

  it('joins words into the last cell, as Typora does, rather than selecting the table', () => {
    const next = after(caretIn(`${ROWS}\n\nAfter`, 'After'), joinIntoTableAbove)!;
    expect(next.doc.childCount).toBe(1);
    expect(rowsOf(next).at(-1)).toBe('c1 c2After');
    expect(next.selection.from).toBe(textAt(next, 'c2After') + 2);
  });

  it('leaves a paragraph after anything else to the ordinary key', () => {
    expect(after(caretIn('one\n\ntwo', 'two'), joinIntoTableAbove)).toBeNull();
  });
});

describe('a table typed as two lines', () => {
  it('becomes the table when Enter follows the rule, with one row to fill', () => {
    const next = after(stateFor('| a | b |\n\n| :-- | --: |', 25), tableFromRows)!;
    expect(next.doc.childCount).toBe(1);
    const table = next.doc.firstChild!;
    expect(table.type.name).toBe('table');
    expect(table.childCount).toBe(2);
    const header = table.firstChild!;
    expect(header.child(0).type.name).toBe('table_header');
    expect(header.child(0).textContent).toBe('a');
    expect(header.child(0).attrs.align).toBe('left');
    expect(header.child(1).attrs.align).toBe('right');
    expect(table.lastChild!.child(1).attrs.align).toBe('right');
    expect(next.selection.$from.parent.type.name).toBe('table_cell');
    expect(next.selection.$from.index(-1)).toBe(0);
  });

  it('needs a header of the same width right before the rule', () => {
    expect(after(stateFor('|---|---|', 10), tableFromRows)).toBeNull();
    expect(after(stateFor('| a |\n\n|---|---|', 17), tableFromRows)).toBeNull();
    expect(after(stateFor('words\n\n|---|---|', 17), tableFromRows)).toBeNull();
  });
});
