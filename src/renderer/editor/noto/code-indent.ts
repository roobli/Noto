/**
 * Tab and Shift-Tab indentation inside code-like blocks (`code_block`,
 * `frontmatter`, `html_block`, `math_block`, `source_block`), plus multi-line
 * Tab / Shift-Tab inside `SourceMode`'s plain `<textarea>`.
 *
 * Pure text + selection arithmetic (`indentCodeText`) sits beneath the
 * ProseMirror `Command` so every edge case (collapsed caret, single-line
 * selection, multi-line batch indent/outdent, trailing newline at selection
 * end, tab-led vs 2-space vs 4-space blocks, reversed anchor/head direction)
 * is unit-tested directly without a DOM.
 */

import { TextSelection, type Command } from 'prosemirror-state';
import type { ResolvedPos } from 'prosemirror-model';
import { detectIndentUnit } from './indent-guides';

const DEFAULT_TAB_SIZE = 4;

export interface CodeIndentSpec {
  /** Whether the block prefers literal `\t` or spaces, and how wide one step is. */
  readonly insert: string;
  readonly stepColumns: number;
}

/**
 * Infer one block's indent unit so pressing Tab / Shift-Tab inside a 2-space
 * TS/JS/YAML fence always steps by 2 spaces (even when all lines currently sit
 * at depth 4 after an earlier Tab!), a 4-space Python/Rust fence steps by 4
 * spaces, and a tab-led Go or Makefile fence steps by `\t`.
 */
export function resolveCodeIndent(text: string, lang = '', tabSize = DEFAULT_TAB_SIZE): CodeIndentSpec {
  const lower = lang.trim().toLowerCase();
  const lines = text.split('\n');
  let tabLed = 0;
  let spaceLed = 0;
  const indents: number[] = [];
  for (const line of lines) {
    if (line.trim() === '') continue;
    if (line[0] === '\t') {
      tabLed += 1;
      continue;
    }
    if (line[0] === ' ') {
      spaceLed += 1;
      let count = 0;
      while (count < line.length && line[count] === ' ') count += 1;
      indents.push(count);
    }
  }
  if (tabLed > spaceLed || (tabLed === 0 && spaceLed === 0 && /^(?:go|golang|make|makefile)$/.test(lower))) {
    return { insert: '\t', stepColumns: tabSize };
  }
  const prefersFour = /^(?:py|python|rust|rs|java|c|cpp|c\+\+|cs|csharp)$/.test(lower);
  const prefersTwo = /^(?:js|jsx|ts|tsx|mjs|cjs|json|jsonc|yaml|yml|html|xml|css|scss|sass|less|md|markdown|sh|bash|zsh|vue|svelte|astro|graphql|toml)$/.test(lower);

  if (prefersFour) return { insert: '    ', stepColumns: 4 };
  if (prefersTwo) return { insert: '  ', stepColumns: 2 };
  if (indents.length === 0) return { insert: '  ', stepColumns: 2 };

  // Unknown language: look at positive indent differences between adjacent
  // non-empty lines first (so a block whose only indented lines are at 4 after
  // two 2-space steps doesn't jump to 4 if it has 2-space transitions; otherwise
  // fall back to GCD capped to 2 or 4).
  const diffs: number[] = [];
  for (let i = 1; i < indents.length; i += 1) {
    const diff = Math.abs(indents[i]! - indents[i - 1]!);
    if (diff > 0) diffs.push(diff);
  }
  if (diffs.some((d) => d === 2) || indents.some((n) => n === 2)) {
    return { insert: '  ', stepColumns: 2 };
  }
  const unit = detectIndentUnit(lines, tabSize);
  const step = unit >= 4 ? 4 : 2;
  return { insert: ' '.repeat(step), stepColumns: step };
}

/** How many leading characters to strip from `line` on one Shift-Tab outdent. */
function outdentPrefixCount(line: string, stepColumns: number): number {
  if (line.startsWith('\t')) return 1;
  let spaces = 0;
  while (spaces < stepColumns && spaces < line.length && line[spaces] === ' ') {
    spaces += 1;
  }
  return spaces;
}

export interface IndentedCodeSelection {
  readonly text: string;
  readonly from: number;
  readonly to: number;
}

/**
 * Apply Tab (`outdent = false`) or Shift-Tab (`outdent = true`) to `text` with
 * selection `[from, to]` (`0 <= from <= to <= text.length`).
 *
 * Behaviour matches VS Code / Typora:
 * - Collapsed selection (`from === to`) + Tab: inserts `spec.insert` at the caret
 *   (or spaces to the next tab stop when using spaces).
 * - Non-empty selection (even within one line, or across N lines) + Tab: indents
 *   every touched line at column 0 and keeps the selection spanning the shifted
 *   text so pressing Tab / Shift-Tab repeatedly keeps batch-adjusting the block!
 * - Any selection (collapsed or range) + Shift-Tab: outdents every touched line
 *   by up to one indent unit.
 * - If `to > from` lands at column 0 of a trailing line (e.g. triple-click or
 *   Shift+Down line selection), that trailing line is NOT touched.
 */
export function indentCodeText(
  text: string,
  from: number,
  to: number,
  outdent: boolean,
  lang = '',
): IndentedCodeSelection {
  const spec = resolveCodeIndent(text, lang);

  // Compute line start/end offsets across `text`.
  const lines = text.split('\n');
  const starts: number[] = [];
  let cursor = 0;
  for (const line of lines) {
    starts.push(cursor);
    cursor += line.length + 1;
  }

  const lineIndexAt = (offset: number): number => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  const firstLine = lineIndexAt(from);
  let lastLine = lineIndexAt(to);
  // Exclude the line after a trailing newline when `to` sits right at column 0 of `lastLine`.
  if (to > from && lastLine > firstLine && to === starts[lastLine]) {
    lastLine -= 1;
  }

  // Collapsed caret + plain Tab: insert indent at the caret position.
  if (!outdent && from === to) {
    let piece = spec.insert;
    if (piece !== '\t') {
      const col = from - starts[firstLine]!;
      const rem = spec.stepColumns - (col % spec.stepColumns);
      piece = ' '.repeat(rem > 0 ? rem : spec.stepColumns);
    }
    return {
      text: text.slice(0, from) + piece + text.slice(to),
      from: from + piece.length,
      to: from + piece.length,
    };
  }

  let nextFrom = from;
  let nextTo = to;
  let cumulativeDelta = 0;
  const updatedLines = lines.slice();

  for (let idx = firstLine; idx <= lastLine; idx += 1) {
    const line = lines[idx]!;
    const lineStart = starts[idx]!;
    if (!outdent) {
      // Skip completely empty lines during multi-line batch indent so we don't leave trailing whitespace,
      // unless only a single empty line is selected.
      if (line.length === 0 && firstLine < lastLine) continue;
      updatedLines[idx] = spec.insert + line;
      const added = spec.insert.length;
      if (idx === firstLine) {
        nextFrom = from + added;
      }
      cumulativeDelta += added;
    } else {
      const removed = outdentPrefixCount(line, spec.stepColumns);
      if (removed === 0) continue;
      updatedLines[idx] = line.slice(removed);
      if (idx === firstLine) {
        const offsetInLine = from - lineStart;
        nextFrom = lineStart + Math.max(0, offsetInLine - removed);
      }
      if (idx === lastLine && to > lineStart) {
        const endOffsetInLine = to - lineStart;
        const shrunk = Math.min(removed, endOffsetInLine);
        cumulativeDelta -= shrunk;
      } else {
        cumulativeDelta -= removed;
      }
    }
  }

  nextTo = Math.max(nextFrom, to + cumulativeDelta);
  return {
    text: updatedLines.join('\n'),
    from: nextFrom,
    to: nextTo,
  };
}

/** Find the innermost code-like block (`spec.code === true`) when both ends sit inside the same one. */
function sharedCodeBlockDepth($from: ResolvedPos, $to: ResolvedPos): number | null {
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.spec.code === true) {
      if ($to.depth >= depth && $from.before(depth) === $to.before(depth)) {
        return depth;
      }
      return null;
    }
  }
  return null;
}

/**
 * ProseMirror command for `Tab` (`outdent = false`) and `Shift-Tab`
 * (`outdent = true`) inside any code-like block (`code_block`, `frontmatter`,
 * `html_block`, `math_block`, `source_block`).
 *
 * Returns `false` outside code-like blocks so tables and lists keep their own
 * `Tab` / `Shift-Tab` handlers, and always returns `true` inside a code-like
 * block so `Tab` never leaks focus out of the editor onto browser chrome!
 */
export function indentInCodeBlock(outdent: boolean): Command {
  return (state, dispatch) => {
    const { $from, $to, anchor, head } = state.selection;
    const depth = sharedCodeBlockDepth($from, $to);
    if (depth === null) return false;

    if (!dispatch) return true;

    const block = $from.node(depth);
    const blockStart = $from.start(depth);
    const localFrom = Math.max(0, $from.pos - blockStart);
    const localTo = Math.min(block.content.size, $to.pos - blockStart);
    const lang = typeof block.attrs?.lang === 'string' ? block.attrs.lang : '';
    const text = block.textContent;

    const result = indentCodeText(text, localFrom, localTo, outdent, lang);
    if (result.text === text) {
      // Even when Shift-Tab on unindented lines changes no bytes, swallow the
      // key (`return true`) so focus stays inside the code block.
      return true;
    }

    const tr = state.tr.replaceWith(
      blockStart,
      blockStart + block.content.size,
      result.text.length > 0 ? state.schema.text(result.text) : [],
    );
    const newAnchor = anchor <= head ? blockStart + result.from : blockStart + result.to;
    const newHead = anchor <= head ? blockStart + result.to : blockStart + result.from;
    tr.setSelection(TextSelection.create(tr.doc, newAnchor, newHead));
    dispatch(tr.scrollIntoView());
    return true;
  };
}
