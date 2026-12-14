/**
 * Keyboard bindings.
 *
 * Deliberately matches Typora where Typora has an established binding, so
 * muscle memory carries over. `Mod` resolves to Command on macOS and Control
 * elsewhere, which is why the platform is passed in rather than sniffed: the
 * main process already knows it and guessing from the user agent is unreliable.
 */

import { keymap } from 'prosemirror-keymap';
import {
  baseKeymap,
  chainCommands,
  createParagraphNear,
  exitCode,
  liftEmptyBlock,
  newlineInCode,
  setBlockType,
  splitBlock,
  toggleMark,
  wrapIn,
} from 'prosemirror-commands';
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import { redo, undo } from 'prosemirror-history';
import {
  addColumnAfter,
  addColumnBefore,
  addRowBefore,
  deleteColumn,
  deleteTable,
  goToNextCell,
  selectionCell,
  TableMap,
  isInTable,
} from 'prosemirror-tables';
import { findWrapping } from 'prosemirror-transform';
import type { Node as ProseNode, ResolvedPos } from 'prosemirror-model';
import { moveBlock, moveColumn, moveRow } from './move-block';
import { indentInCodeBlock } from './code-indent';
import {
  addRowBelowHere, deleteRowHere, deleteSelectedRowsOrColumns, enterInTable, exitAtEdge, joinIntoTableAbove,
  moveCellVertically, tableFromRows, unwrapAtStart,
} from './block-edges';
import { linkOver, openLinkEditor } from './link-plugin';
import { fenceOnEnter, frontmatterOnEnter, undoSubstitution } from './input-rules';
import { leaveMathBlock } from './math-view';
import {
  sortTasks,
  toggleTaskStatus,
  type TaskStampOptions,
} from './todo-manager';

import { AllSelection, TextSelection, type Command, type EditorState, type Plugin, type Transaction } from 'prosemirror-state';
import { notoSchema } from '../../../shared/markdown/v3/pm/schema';
import { normalizeChord } from '../../../shared/shortcuts/chord';
import type { KeyRemap } from '../../../shared/shortcuts/bindings';
import { TIMELINE_LANGUAGE, TIMELINE_TEMPLATE } from './timeline';
import {
  insertFootnote,
  insertFrontmatter,
  insertLinkReference,
  copyTable,
  insertTableOfContents,
  prettifyTable,
} from './insert-blocks';

const { nodes, marks } = notoSchema;

/** Insert a hard break, or leave a code block when the cursor is at its end. */
const insertHardBreak: Command = chainCommands(exitCode, (state, dispatch) => {
  if (dispatch) {
    dispatch(state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());
  }
  return true;
});

/**
 * Wrap the selection in a pair of literal delimiters.
 *
 * For the syntaxes markdown has no mark for and Typora has a key for anyway:
 * `==highlight==`, `<u>underline</u>` and `$maths$`. The characters go into
 * the document, which is what makes them survive a save; the editor draws
 * them as the thing they mean and hides them again once the caret leaves.
 *
 * With nothing selected the pair is inserted and the caret placed between
 * them, so the key can be pressed before the words as well as after.
 */
/** Exported so the behaviour can be tested without a DOM to press keys in. */
export function surround(open: string, close: string): Command {
  return (state, dispatch) => {
    const { $from, from, to, empty } = state.selection;
    // Not in a fence: there the characters would be code, not syntax.
    if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
    if (!dispatch) return true;
    const tr = state.tr;
    if (empty) {
      tr.insertText(open + close, from);
      tr.setSelection(TextSelection.create(tr.doc, from + open.length));
    } else {
      // The end first, so the start's positions are still the ones measured.
      tr.insertText(close, to);
      tr.insertText(open, from);
      tr.setSelection(TextSelection.create(tr.doc, from + open.length, to + open.length));
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/**
 * Typora's Increase and Decrease Heading Level, which walk the one scale from
 * a paragraph up to a first-level heading and back down again rather than
 * jumping to a level by number.
 */
/**
 * Wrap the selection in an HTML tag, as Typora's Underline does.
 *
 * The tag goes in as `inline_html` nodes rather than as text. Text is escaped
 * on the way back out, since a bare `<` in a paragraph could open anything,
 * so a tag typed as text would be saved as `\<u>` and stop being a tag. As
 * nodes it is what it says it is, and the editor already draws a bare
 * formatting tag as the shape it names.
 */
export function surroundTag(tag: string): Command {
  return (state, dispatch) => {
    const { $from, from, to, empty } = state.selection;
    if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
    if (!dispatch) return true;
    const open = nodes.inline_html.create({ value: `<${tag}>` });
    const close = nodes.inline_html.create({ value: `</${tag}>` });
    const tr = state.tr;
    // The end first, so the start's positions are still the ones measured.
    tr.insert(to, close);
    tr.insert(from, open);
    tr.setSelection(empty
      ? TextSelection.create(tr.doc, from + open.nodeSize)
      : TextSelection.create(tr.doc, from + open.nodeSize, to + open.nodeSize));
    dispatch(tr.scrollIntoView());
    return true;
  };
}


/**
 * Turn the selection into inline maths, as Typora's Inline Math does.
 *
 * A `math_inline` node rather than a pair of dollar signs, for the same
 * reason the tag is a node: a `$` written into a paragraph is escaped on the
 * way out and stops being maths.
 */
export const wrapInMath: Command = (state, dispatch) => {
  const { $from, from, to, empty } = state.selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  if (empty) return false;
  const text = state.doc.textBetween(from, to);
  if (text.trim().length === 0) return false;
  if (dispatch) {
    const math = nodes.math_inline.create(null, notoSchema.text(text), linkOver(state.doc, from, to));
    dispatch(state.tr.replaceRangeWith(from, to, math).scrollIntoView());
  }
  return true;
};

/**
 * Turn the block into a task list, which is a bullet list whose items carry a
 * checked state. Already a task list, and the state comes off again, which is
 * what a toggle in a menu is expected to do.
 */
export const toggleTaskList: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type !== nodes.list_item) continue;
    const position = $from.before(depth);
    const checked = node.attrs.checked === null ? false : null;
    if (dispatch) dispatch(state.tr.setNodeMarkup(position, undefined, { ...node.attrs, checked }));
    return true;
  }
  // Not in a list yet: make one, then the next press marks it.
  return wrapInList(nodes.bullet_list)(state, dispatch);
};


/**
 * Tab out of the last cell makes a row, which is what every table editor does
 * and the only way a table grows without leaving the keyboard. Tried after
 * moving between cells, so it only fires where there is nowhere left to go.
 */
export const nextCellOrRow: Command = (state, dispatch, view) => {
  if (goToNextCell(1)(state, dispatch, view)) return true;
  // The caret follows into the row that was just made.
  return addRowBelowHere(state, dispatch, view);
};

/** Typora's Select Word: the word around the caret, by letters and digits. */
export const selectWord: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (!$from.parent.isTextblock) return false;
  const text = $from.parent.textBetween(0, $from.parent.content.size, '\n', '\n');
  const offset = $from.parentOffset;
  const isWord = (character: string) => /[\p{L}\p{N}_]/u.test(character);
  let start = offset;
  while (start > 0 && isWord(text[start - 1])) start -= 1;
  let end = offset;
  while (end < text.length && isWord(text[end])) end += 1;
  if (start === end) return false;
  if (dispatch) {
    const base = $from.start();
    dispatch(state.tr.setSelection(TextSelection.create(state.doc, base + start, base + end)));
  }
  return true;
};

/** Typora's Select Line: the whole of the block the caret is in. */
export const selectLine: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (!$from.parent.isTextblock) return false;
  if (dispatch) {
    dispatch(state.tr.setSelection(TextSelection.create(state.doc, $from.start(), $from.end())));
  }
  return true;
};

/** Typora's Jump to Selection: bring the caret back into view after scrolling away. */
export const jumpToSelection: Command = (state, dispatch) => {
  if (dispatch) dispatch(state.tr.scrollIntoView());
  return true;
};

export type ColumnAlign = 'left' | 'center' | 'right' | null;

/**
 * Align the caret's column, header and every cell in it at once.
 *
 * Alignment in a markdown table belongs to the column, in the rule row, so
 * setting one cell would be a lie the file could not hold. Typora's toolbar
 * sets it the same way.
 */
export function alignColumn(align: ColumnAlign): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false;
    const $cell = selectionCell(state);
    const table = $cell.node(-1);
    const start = $cell.start(-1);
    const map = TableMap.get(table);
    const index = map.map.indexOf($cell.pos - start);
    if (index < 0) return false;
    const column = index % map.width;
    if (dispatch) {
      const tr = state.tr;
      for (let row = 0; row < map.height; row += 1) {
        const pos = start + map.map[row * map.width + column];
        const cell = table.nodeAt(map.map[row * map.width + column]);
        if (cell && cell.attrs.align !== align) tr.setNodeMarkup(pos, undefined, { ...cell.attrs, align });
      }
      if (tr.docChanged) dispatch(tr);
    }
    return true;
  };
}

/** A table of the given shape, with a header row, where the caret is. */
export function insertTable(rows: number, columns: number): Command {
  return (state, dispatch) => {
    if (!state.selection.$from.parent.isTextblock) return false;
    if (dispatch) {
      const cell = (type: typeof nodes.table_cell) => type.createAndFill()!;
      const header = nodes.table_row.create(null, Array.from({ length: columns }, () => cell(nodes.table_header)));
      const body = Array.from({ length: rows }, () =>
        nodes.table_row.create(null, Array.from({ length: columns }, () => cell(nodes.table_cell))));
      dispatch(state.tr.replaceSelectionWith(nodes.table.create(null, [header, ...body])).scrollIntoView());
    }
    return true;
  };
}

/** Put a horizontal rule where the caret is, as Typora's Horizontal Line does. */
export const insertRule: Command = (state, dispatch) => {
  if (!state.selection.$from.parent.isTextblock) return false;
  if (dispatch) {
    dispatch(state.tr.replaceSelectionWith(nodes.horizontal_rule.create()).scrollIntoView());
  }
  return true;
};

/** Exported for the same reason as `surround`. */
export function shiftHeading(towardsTitle: boolean): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    const block = $from.parent;
    if (block.type === nodes.paragraph) {
      return towardsTitle ? setBlockType(nodes.heading, { level: 1 })(state, dispatch) : false;
    }
    if (block.type !== nodes.heading) return false;
    const level = (block.attrs.level as number) + (towardsTitle ? -1 : 1);
    if (level < 1) return false;
    if (level > 6) return setBlockType(nodes.paragraph)(state, dispatch);
    return setBlockType(nodes.heading, { level })(state, dispatch);
  };
}

/**
 * Enter inside a list splits the item; everywhere else it behaves normally.
 * Ordering matters: the list case has to be tried before the generic split.
 */
/**
 * Enter on an empty list item climbs out one level.
 *
 * Without this, `liftEmptyBlock` got there first and lifted the empty paragraph
 * clean out of its item, so pressing Enter at the end of a nested list dropped
 * you onto a line with no bullet instead of onto the level above. The author's
 * vault has 23,022 nested bullet lines across 1,340 notes, and climbing back
 * out of a nest is how every one of them was written.
 *
 * Guarded on the item being empty, or Enter in the middle of a list item would
 * outdent it rather than splitting it in two.
 */
export const outdentEmptyListItem: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.content.size !== 0) return false;
  if ($from.depth < 2 || $from.node(-1).type !== nodes.list_item) return false;
  return liftListItem(nodes.list_item)(state, dispatch);
};

const enter: Command = chainCommands(
  tableFromRows,
  frontmatterOnEnter,
  fenceOnEnter,
  enterInTable,
  newlineInCode,
  createParagraphNear,
  outdentEmptyListItem,
  liftEmptyBlock,
  splitListItem(nodes.list_item),
  splitBlock,
);

/**
 * Every block-shaping command by name, so a menu can offer what the keyboard
 * already does. The keys and the menu run the same code rather than two
 * implementations that drift.
 */
/**
 * Take every inline mark off the selection.
 *
 * Typora calls this Clear Format. Passing no mark type removes them all, which
 * is what the reader means: the words stay and everything drawn around them
 * goes. Block type is left alone, because a heading that stopped being a
 * heading would be a different command.
 */
export const clearFormat: Command = (state, dispatch) => {
  const { from, to, empty } = state.selection;
  // With nothing selected, Typora clears the styled run the caret is in.
  const range = empty ? styledScopeAt(state) : { from, to };
  if (!range) return false;
  if (dispatch) dispatch(state.tr.removeMark(range.from, range.to));
  return true;
};

/**
 * Select All, a step at a time inside a code block: the block's code first,
 * since that is what a reader in a fence means to take, and the whole note on
 * the next press. Elsewhere, the whole note at once.
 */
export const selectAllStepwise: Command = (state, dispatch) => {
  const { $from, $to, from, to } = state.selection;
  if ($from.sameParent($to) && $from.parent.type.spec.code && $from.parent.content.size > 0) {
    const start = $from.start();
    const end = $from.end();
    if (from !== start || to !== end) {
      dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, start, end)));
      return true;
    }
  }
  dispatch?.(state.tr.setSelection(new AllSelection(state.doc)));
  return true;
};

/**
 * The run of text around the caret that carries the same marks, or null
 * when the caret's text carries none. Typora calls this the styled scope:
 * the whole of a bold phrase, from the caret anywhere inside it.
 */
export function styledScopeAt(state: EditorState): { from: number; to: number } | null {
  const { $from } = state.selection;
  const parent = $from.parent;
  if (!parent.isTextblock) return null;
  const offset = $from.parentOffset;
  const base = $from.start();
  // The marks at the caret: the text before it, or after it at a run's start.
  let index = $from.index();
  let child = parent.maybeChild(index);
  if ($from.textOffset === 0 && index > 0) {
    const before = parent.child(index - 1);
    if (before.marks.length > 0) { index -= 1; child = before; }
  }
  if (!child || child.marks.length === 0) return null;
  const marks = child.marks;
  const same = (node: ProseNode) => node.isInline && node.marks.length === marks.length
    && marks.every((mark) => mark.isInSet(node.marks));
  let start = 0;
  let end = 0;
  let at = 0;
  let from = -1;
  let to = -1;
  parent.forEach((node, pos, position) => {
    if (position === index) { start = pos; end = pos + node.nodeSize; }
    at = pos;
  });
  void at;
  // Grow outwards over every neighbour with the same marks.
  from = start; to = end;
  for (let i = index - 1; i >= 0; i -= 1) {
    const node = parent.child(i);
    if (!same(node)) break;
    from -= node.nodeSize;
  }
  for (let i = index + 1; i < parent.childCount; i += 1) {
    const node = parent.child(i);
    if (!same(node)) break;
    to += node.nodeSize;
  }
  void offset;
  return { from: base + from, to: base + to };
}

/** Typora's Select Styled Scope, Command-E: the styled run, or the block when there is none. */
export const selectStyledScope: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (!$from.parent.isTextblock) return false;
  const range = styledScopeAt(state) ?? { from: $from.start(), to: $from.end() };
  if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(state.doc, range.from, range.to)));
  return true;
};

/**
 * Typora's Format > Comment: the selection inside an HTML comment, which
 * the note keeps and no reader sees. The two halves go in as HTML nodes, as
 * a tag does, because a `<` typed as text is escaped on the way out.
 */
export const insertComment: Command = (state, dispatch) => {
  const { $from, from, to, empty } = state.selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  if (!dispatch) return true;
  const open = nodes.inline_html.create({ value: '<!-- ' });
  const close = nodes.inline_html.create({ value: ' -->' });
  const tr = state.tr;
  tr.insert(to, close);
  tr.insert(from, open);
  tr.setSelection(empty
    ? TextSelection.create(tr.doc, from + open.nodeSize)
    : TextSelection.create(tr.doc, from + open.nodeSize, to + open.nodeSize));
  dispatch(tr.scrollIntoView());
  return true;
};

const ALERT_MARKER = /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/;

/** The depth of the innermost blockquote around `$pos`, or null. */
function alertQuoteDepth($pos: ResolvedPos): number | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type === nodes.blockquote) return depth;
  }
  return null;
}

/**
 * Write the marker at the head of the quote's first paragraph, in `transaction`.
 *
 * A quote that already carries one has it replaced rather than gaining a
 * second, so the five commands switch a callout between kinds.
 */
function writeMarker(transaction: Transaction, quotePos: number, kind: string): void {
  const quote = transaction.doc.nodeAt(quotePos);
  const first = quote?.firstChild;
  if (!quote || !first || !first.isTextblock) return;
  // Past the quote and into its first paragraph.
  const head = quotePos + 2;
  const existing = ALERT_MARKER.exec(first.textContent);
  if (existing) {
    transaction.replaceWith(head, head + existing[0].length, notoSchema.text(`[!${kind}]`));
  } else {
    // The break after the marker is the soft one the file has, a bare newline.
    // A hard break would be written as two trailing spaces, which is not what
    // `> [!NOTE]` looks like in anybody's note.
    transaction.insert(head, notoSchema.text(`[!${kind}]\n`));
  }
}

/**
 * Turn the block the caret is in into a GitHub alert.
 *
 * The alert is a quote whose first paragraph opens with `[!NOTE]` and a line
 * break, which is exactly what the file holds and what the editor draws a
 * title chip for. Nothing about it is a node type of its own, so this wraps in
 * a quote and writes the marker as text, the same two steps a reader would
 * take by hand, in one transaction so one undo takes both back.
 */
export function insertAlert(kind: 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION'): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    const inside = alertQuoteDepth($from);
    if (inside !== null) {
      if (dispatch) {
        const transaction = state.tr;
        writeMarker(transaction, $from.before(inside), kind);
        dispatch(transaction);
      }
      return true;
    }

    const range = $from.blockRange();
    const wrapping = range && findWrapping(range, nodes.blockquote);
    if (!range || !wrapping) return false;
    if (dispatch) {
      const transaction = state.tr.wrap(range, wrapping);
      const $wrapped = transaction.doc.resolve(transaction.mapping.map($from.pos));
      const depth = alertQuoteDepth($wrapped);
      if (depth !== null) writeMarker(transaction, $wrapped.before(depth), kind);
      dispatch(transaction);
    }
    return true;
  };
}


/**
 * Insert a `timeline` fence with a small template the reader can fill.
 *
 * Ordinary markdown in a fence: the file stays friendly without the drawing.
 */
export const insertTimeline: Command = (state, dispatch) => {
  const { $from } = state.selection;
  // Inside an existing fence, just set its language rather than nesting.
  if ($from.parent.type === nodes.code_block) {
    if (!dispatch) return true;
    const pos = $from.before($from.depth);
    dispatch(state.tr.setNodeMarkup(pos, undefined, {
      ...$from.parent.attrs,
      lang: TIMELINE_LANGUAGE,
    }));
    return true;
  }
  if (!dispatch) return true;
  const content = TIMELINE_TEMPLATE.length > 0
    ? state.schema.text(TIMELINE_TEMPLATE)
    : undefined;
  const block = nodes.code_block.create({ lang: TIMELINE_LANGUAGE }, content);
  const tr = state.tr.replaceSelectionWith(block);
  // Caret near the start of the fence so the next keystroke edits the source.
  const inserted = tr.selection.from;
  const start = Math.min(inserted + 1, tr.doc.content.size);
  tr.setSelection(TextSelection.create(tr.doc, start));
  dispatch(tr.scrollIntoView());
  return true;
};

export const EDITOR_COMMANDS: Readonly<Record<string, Command>> = {
  'block-paragraph': setBlockType(nodes.paragraph),
  'block-heading-1': setBlockType(nodes.heading, { level: 1 }),
  'block-heading-2': setBlockType(nodes.heading, { level: 2 }),
  'block-heading-3': setBlockType(nodes.heading, { level: 3 }),
  'block-heading-4': setBlockType(nodes.heading, { level: 4 }),
  'block-heading-5': setBlockType(nodes.heading, { level: 5 }),
  'block-heading-6': setBlockType(nodes.heading, { level: 6 }),
  'block-heading-up': shiftHeading(true),
  'block-heading-down': shiftHeading(false),
  'block-code': setBlockType(nodes.code_block),
  'insert-timeline': insertTimeline,
  'block-math': setBlockType(nodes.math_block),
  'block-quote': wrapIn(nodes.blockquote),
  'block-ordered-list': wrapInList(nodes.ordered_list),
  'block-bullet-list': wrapInList(nodes.bullet_list),
  'block-task-list': toggleTaskList,
  'task-toggle': toggleTaskStatus(),
  'task-complete': toggleTaskStatus(true),
  'task-incomplete': toggleTaskStatus(false),
  'sort-tasks': sortTasks,
  'block-rule': insertRule,
  'insert-footnote': insertFootnote,
  'insert-toc': insertTableOfContents,
  'insert-frontmatter': insertFrontmatter,
  'insert-link-reference': insertLinkReference,
  'mark-strong': toggleMark(marks.strong),
  'mark-emphasis': toggleMark(marks.emphasis),
  'mark-code': toggleMark(marks.inline_code),
  'mark-strike': toggleMark(marks.strikethrough),
  'mark-underline': surroundTag('u'),
  'mark-highlight': surround('==', '=='),
  'mark-math': wrapInMath,
  'table-insert': insertTable(2, 3),
  'table-prettify': prettifyTable,
  'table-copy': copyTable,
  'table-row-above': addRowBefore,
  'table-row-below': addRowBelowHere,
  'table-column-before': addColumnBefore,
  'table-column-after': addColumnAfter,
  'table-row-delete': deleteRowHere,
  'table-column-delete': deleteColumn,
  'table-delete': deleteTable,
  'table-align-left': alignColumn('left'),
  'table-align-center': alignColumn('center'),
  'table-align-right': alignColumn('right'),
  'table-align-none': alignColumn(null),
  'move-up': moveBlock(true),
  'move-down': moveBlock(false),
  'table-row-up': moveRow(true),
  'table-row-down': moveRow(false),
  'move-column-left': moveColumn(true),
  'move-column-right': moveColumn(false),
  'insert-link': openLinkEditor,
  'select-all': selectAllStepwise,
  'select-word': selectWord,
  'select-line': selectLine,
  'jump-to-selection': jumpToSelection,
  'select-scope': selectStyledScope,
  'insert-comment': insertComment,
  'indent-more': chainCommands(indentInCodeBlock(false), sinkListItem(nodes.list_item)),
  'indent-less': chainCommands(indentInCodeBlock(true), liftListItem(nodes.list_item)),
  'clear-format': clearFormat,
  'block-alert-note': insertAlert('NOTE'),
  'block-alert-tip': insertAlert('TIP'),
  'block-alert-important': insertAlert('IMPORTANT'),
  'block-alert-warning': insertAlert('WARNING'),
  'block-alert-caution': insertAlert('CAUTION'),
};

/**
 * Every chord the editor answers to.
 *
 * Exported so a test can set it beside the application menu's accelerators.
 * The two lists collided once: the menu gave Command and a bracket to the page
 * width while these gave the same pair to list indentation, and a native
 * accelerator is handled before the document ever sees the key, so indenting a
 * list item from the keyboard did nothing at all.
 */
export interface KeymapOptions {
  readonly mac: boolean;
  /**
   * Widen or narrow the writing column.
   *
   * Not a document command, so it is handed in rather than imported: the width
   * belongs to the shell, and the editor only knows which key was pressed.
   */
  readonly onWidthStep?: (direction: 1 | -1) => void;
  /**
   * Whether a check writes a date, and which clock it uses.
   *
   * Handed in so Settings can turn the stamp off without rebuilding the
   * keymap, the same way smart typography is read.
   */
  readonly taskStamp?: TaskStampOptions;
  /**
   * Whether a chord, in canonical form, is switched off in the Shortcuts pane.
   * A getter, read on every press, so a chord turned off takes effect without
   * the keymap being rebuilt. A binding whose chord is off passes the key on
   * as though it were not bound.
   */
  readonly isDisabled?: (chord: string) => boolean;
  /** The keys the reader moved, read on every press like `isDisabled`. */
  readonly remap?: () => KeyRemap;
}

export function notoBindings({ mac, onWidthStep, taskStamp }: KeymapOptions): Record<string, Command> {
  const mod = mac ? 'Meta' : 'Ctrl';
  /**
   * The page width, on Command and a bracket wherever the caret is.
   *
   * The pair used to indent a list item when the caret was in a list and step
   * the width elsewhere, so the same keys did two things depending on where
   * the caret happened to be. A list is indented with Tab and Shift-Tab, as
   * in every outliner; the brackets mean one thing everywhere.
   */
  const stepWidth = (direction: 1 | -1): Command => () => {
    if (!onWidthStep) return false;
    onWidthStep(direction);
    return true;
  };
  return {
    [`${mod}-b`]: toggleMark(marks.strong),
    [`${mod}-i`]: toggleMark(marks.emphasis),
    [`${mod}-Shift-x`]: toggleMark(marks.strikethrough),
    // No Command-E for inline code: the Edit menu's Select Styled Scope holds
    // that chord, and the menu answers first, so it never reached here.
    // Inline code is on Control and the backtick, as in Typora.

    [mac ? 'Meta-Alt-0' : 'Ctrl-Shift-0']: setBlockType(nodes.paragraph),
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((level) => [
      `${mod}-${level}`,
      setBlockType(nodes.heading, { level }),
    ])),

    [`${mod}-Shift-k`]: setBlockType(nodes.code_block),
    // Typora keeps its block types on Option and Command together.
    [`${mod}-Alt-c`]: setBlockType(nodes.code_block),
    [`${mod}-Alt-b`]: setBlockType(nodes.math_block),
    [`${mod}-Alt-q`]: wrapIn(nodes.blockquote),
    [`${mod}-Alt-o`]: wrapInList(nodes.ordered_list),
    [`${mod}-Alt-u`]: wrapInList(nodes.bullet_list),
    [`${mod}-Alt-x`]: toggleTaskList,
    [`${mod}-Alt--`]: insertRule,
    [`${mod}-Alt-t`]: insertTable(2, 3),
    // Typora's own bindings for the marks markdown has no key for, so a hand
    // that learned them there does not have to learn them again. Its inline
    // code, strike and maths are on Control rather than Command. Off macOS
    // Control is the command key and Control-M is Minimize, so maths moves to
    // Alt with Shift, where the menu puts it too.
    'Ctrl-`': toggleMark(marks.inline_code),
    'Ctrl-Shift-`': toggleMark(marks.strikethrough),
    [mac ? 'Ctrl-m' : 'Alt-Shift-m']: wrapInMath,
    [`${mod}-u`]: surroundTag('u'),
    [`${mod}-Shift-h`]: surround('==', '=='),
    // Typora puts these on Command with plus and minus, which here are the
    // text size, as in a browser; the heading level walks on Option and the
    // arrows, with the menu.
    [mac ? 'Meta-Alt-ArrowUp' : 'Ctrl-Shift-]']: shiftHeading(true),
    [mac ? 'Meta-Alt-ArrowDown' : 'Ctrl-Shift-[']: shiftHeading(false),
    [`${mod}-Shift-q`]: wrapIn(nodes.blockquote),
    [`${mod}-k`]: openLinkEditor,
    // Typora's Delete Row. Clear Format has its own chord, Command-\\; this
    // one clears only outside a table. In a table with nothing to delete
    // the press is still spent, or the browser takes it as delete to the
    // start of the line and empties the cell.
    [`${mod}-Shift-Backspace`]: (state, dispatch, view) =>
      deleteRowHere(state, dispatch, view) || clearFormat(state, dispatch, view) || isInTable(state),

    [`${mod}-a`]: selectAllStepwise,
    [`${mod}-z`]: undo,
    [`${mod}-Shift-z`]: redo,
    [`${mod}-y`]: redo,

    Enter: enter,
    // A quote or dash just put in for what was typed comes back as typed; then
    // whole rows or columns selected; then Typora's Backspace at the head of a
    // block, tried before the ordinary one.
    Backspace: chainCommands(undoSubstitution, deleteSelectedRowsOrColumns, unwrapAtStart, joinIntoTableAbove),
    Delete: deleteSelectedRowsOrColumns,
    // Out past a quote, a list or a code block at the edge of the note. In a
    // table the arrows move by column first (moveCellVertically), and at the
    // note's edge they stay in the table (exitAtEdge).
    // Off the last line of a math block, out into the paragraph after it, as Typora's down key does.
    ArrowDown: chainCommands(moveCellVertically(1), leaveMathBlock('last-line'), exitAtEdge(1)),
    ArrowUp: chainCommands(moveCellVertically(-1), exitAtEdge(-1)),
    'Shift-Enter': insertHardBreak,
    // Typora's Command-Enter: out of a math block anywhere in it, a row below
    // in a table; elsewhere a line break.
    [`${mod}-Enter`]: chainCommands(leaveMathBlock('any'), addRowBelowHere, insertHardBreak),

    Tab: chainCommands(indentInCodeBlock(false), nextCellOrRow, sinkListItem(nodes.list_item)),
    'Shift-Tab': chainCommands(indentInCodeBlock(true), goToNextCell(-1), liftListItem(nodes.list_item)),
    // Typora's own: one key moves a line of code, a table row, or the block
    // itself, depending on what the caret is in. Columns get their own.
    'Alt-ArrowUp': moveBlock(true),
    'Alt-ArrowDown': moveBlock(false),
    // On macOS a row and a column move on Typora's Control-Command and an
    // arrow, which leaves Option-Shift and an arrow selecting by word in a
    // cell, as it does everywhere else. Off macOS Command-Control would be
    // Control with Control, a chord that cannot be pressed, so a column
    // moves on the key its row does, with Shift for the other axis.
    ...(mac ? {
      'Ctrl-Meta-ArrowUp': moveRow(true),
      'Ctrl-Meta-ArrowDown': moveRow(false),
      'Ctrl-Meta-ArrowLeft': moveColumn(true),
      'Ctrl-Meta-ArrowRight': moveColumn(false),
    } : {
      'Alt-Shift-ArrowLeft': moveColumn(true),
      'Alt-Shift-ArrowRight': moveColumn(false),
    }),

    // Typora's own chord for it on macOS. Off macOS Control-X is Cut.
    [mac ? 'Ctrl-x' : 'Alt-Shift-x']: toggleTaskStatus(undefined, taskStamp),
    [`${mod}-]`]: stepWidth(1),
    [`${mod}-[`]: stepWidth(-1),
  };
}

/*
 * Chords the browser itself acts on inside an editable page: bold, italic,
 * underline, undo and redo. Passed on, a switched-off Command-B would bold
 * the text through the browser, behind the editor's back, and the next press
 * would find it bold. Switched off, these are swallowed; every other chord is
 * passed on, so Option and an arrow moves the caret again once Move Block is
 * off.
 */
export const BROWSER_EDITS: ReadonlySet<string> = new Set(['Mod+B', 'Mod+I', 'Mod+U', 'Mod+Z', 'Mod+Shift+Z', 'Mod+Y']);

/**
 * What a key does once the menu command it was the key of has moved away,
 * for the keys that did more than that one command. Command-Enter was also
 * the way out of a math block and a line break; Shift-Command-Backspace
 * also cleared formatting outside a table. Any other key the reader took a
 * command off does nothing, as a key the app never had would.
 */
export const KEY_REST: Readonly<Record<string, Command>> = {
  'Mod+Enter': chainCommands(leaveMathBlock('any'), insertHardBreak),
  'Mod+Shift+Backspace': clearFormat,
};

/**
 * The bindings with each one checked first against the switched-off chords,
 * then against the keys whose menu command the reader moved away: such a key
 * does only what else it did (`KEY_REST`), and otherwise goes back to the
 * browser, as a key the app never had. The moved keys themselves are
 * answered by `moved-keys.ts`, ahead of these.
 */
export function guardedBindings(options: KeymapOptions): Record<string, Command> {
  const bindings = notoBindings(options);
  const { isDisabled, remap } = options;
  if (!isDisabled && !remap) return bindings;
  return Object.fromEntries(Object.entries(bindings).map(([key, command]): [string, Command] => {
    const chord = normalizeChord(key, 'prosemirror', options.mac);
    if (!chord) return [key, command];
    return [key, (state, dispatch, view) => {
      if (isDisabled?.(chord)) return BROWSER_EDITS.has(chord);
      const activeRemap = remap?.();
      // A key whose menu command moved away — or was taken over by another
      // command — must stop running its old editor binding.
      if (activeRemap && (activeRemap.abandoned.has(chord) || activeRemap.movedTo.has(chord))) {
        const rest = KEY_REST[chord];
        return rest ? rest(state, dispatch, view) : BROWSER_EDITS.has(chord);
      }
      return command(state, dispatch, view);
    }];
  }));
}

export function notoKeymap(options: KeymapOptions): Plugin[] {
  return [keymap(guardedBindings(options)), keymap(baseKeymap)];
}
