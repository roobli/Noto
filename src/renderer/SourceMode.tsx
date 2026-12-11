/**
 * Source Code Mode: the whole note as the text it is saved as.
 *
 * Typora's Command-slash. The rendered page goes and a plain column of
 * markdown takes its place, coloured the way a fence is coloured, and the
 * reader edits the text directly. What is typed here settles a moment after
 * each pause: block changes through the same block-wise replacement a
 * transform plugin uses, and gap-only (or other whole-buffer) changes through
 * an explicit full-source escape, so the outline, the word count, the dirty
 * mark and autosave keep working without rewriting provenance on every key.
 *
 * A textarea does the editing, over a coloured copy of the same text drawn
 * underneath it. The textarea's own text is invisible and only its caret
 * shows, which is the oldest way to colour an input and the one that keeps
 * the input native: undo, the Chinese input method, drag selection and the
 * system's spelling all belong to the browser and none of them had to be
 * written.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Prism from 'prismjs';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-markdown';
import { blockAtOffset, blockRange, offsetOfBlock } from './source-lines';
import { sourceOffsetFor, type BlockPoint, type ModeAnchor } from './source-anchor';
import { indentCodeText } from './editor/noto/code-indent';

/** Typing pauses this long before the document takes the text. */
const SETTLE_MS = 350;

/**
 * Edits closer together than this are one step of Undo, as typing a word is
 * one step in any text field. The browser's own undo cannot be used: the
 * coloured copy of the text under the field is redrawn on every key, and
 * that ends the browser's typing group, so it undid a letter at a time.
 */
const UNDO_GROUP_MS = 800;
/** Steps kept; the oldest go first. */
const UNDO_LIMIT = 300;

interface SourceStep {
  readonly text: string;
  readonly caret: number;
}

export interface SourceModeProps {
  /** The text as the document holds it now. */
  readonly initialText: string;
  /** The block the caret was in, which is where the text opens when there is no anchor. */
  readonly startBlock: number;
  /** The caret and the view as the rendered note had them, in its terms. */
  readonly start?: ModeAnchor | null;
  /** Lets the owner read where the caret and the view are, before the mode is left. */
  readonly registerAnchor?: (read: (() => ModeAnchor | null) | null) => void;
  /** Put the text into the document; true when anything changed. */
  readonly apply: (markdown: string) => boolean;
  /** Called when the mode is left, with the block the caret was in. */
  readonly onLeave: (block: number) => void;
  /** Lets the owner push pending text into the document before a save. */
  readonly registerFlush: (flush: (() => void) | null) => void;
  /** Lets the owner send Undo and Redo here while the mode is open; false when there was no step. */
  readonly registerHistory: (step: ((direction: 'undo' | 'redo') => boolean) | null) => void;
}

export function SourceMode({ initialText, startBlock, start = null, apply, onLeave, registerFlush, registerHistory, registerAnchor }: SourceModeProps) {
  const [text, setText] = useState(initialText);
  const textRef = useRef(text);
  textRef.current = text;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** The coloured copy under the field, laid out as the field is: where a character is drawn is read from here. */
  const highlightRef = useRef<HTMLPreElement>(null);
  const startAt = useMemo(
    () => (start ? offsetOfRenderedPoint(initialText, start.caret) : offsetOfBlock(initialText, startBlock)),
    // The opening place only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const timer = useRef<number | null>(null);
  const pending = useRef<string | null>(null);
  // The text the note was last given, so leaving can tell whether the field
  // still says something the note does not.
  const applied = useRef(initialText);
  const applyText = useCallback((draft: string) => {
    applied.current = draft;
    apply(draft);
  }, [apply]);

  const flush = useCallback(() => {
    if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; }
    if (pending.current !== null) {
      const draft = pending.current;
      pending.current = null;
      applyText(draft);
    }
  }, [applyText]);

  // Read while the field is still on the page: by the time the mode's
  // unmount runs, the field and its coloured copy are gone.
  useEffect(() => {
    if (!registerAnchor) return undefined;
    registerAnchor(() => {
      const input = inputRef.current;
      const pre = highlightRef.current;
      const scroller = input?.closest('.canvas-scroll');
      if (!input || !pre || !(scroller instanceof HTMLElement)) return null;
      const value = input.value;
      const at = input.selectionDirection === 'backward' ? input.selectionStart : input.selectionEnd;
      const caretPoint = sourcePointAt(value, at);
      const top = scroller.getBoundingClientRect().top;
      const caretRect = charRect(pre, at);
      if (caretRect && caretRect.top - top >= 0 && caretRect.top - top < scroller.clientHeight) {
        return { caret: caretPoint, view: caretPoint, y: caretRect.top - top };
      }
      const first = offsetAtTop(pre, top + 4, value.length);
      const firstRect = charRect(pre, first);
      return { caret: caretPoint, view: sourcePointAt(value, first), y: firstRect ? firstRect.top - top : 0 };
    });
    return () => registerAnchor(null);
  }, [registerAnchor]);

  useEffect(() => {
    registerFlush(flush);
    return () => registerFlush(null);
  }, [flush, registerFlush]);

  // Text set from here, by Undo or Redo: the field, the colours and the note all follow.
  const restore = useCallback((step: SourceStep) => {
    const input = inputRef.current;
    if (!input) return;
    input.value = step.text;
    input.setSelectionRange(step.caret, step.caret);
    setText(step.text);
    pending.current = step.text;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (pending.current !== null) {
        const draft = pending.current;
        pending.current = null;
        applyText(draft);
      }
    }, SETTLE_MS);
  }, [applyText]);

  useEffect(() => {
    registerHistory((direction) => {
      const history = steps.current;
      const target = direction === 'undo' ? history.at - 1 : history.at + 1;
      if (target < 0 || target >= history.list.length) return false;
      history.at = target;
      // A step taken back is never extended by the next key.
      history.last = 0;
      restore(history.list[target]!);
      return true;
    });
    return () => registerHistory(null);
  }, [registerHistory, restore]);

  // The caret opens where the reader was, and the leave hands back where
  // they went. Ref-held so the unmount sees the last caret, not the first.
  const leaveRef = useRef(onLeave);
  leaveRef.current = onLeave;
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    // Set once and left to the browser after that. A controlled field had its
    // text written back by React on every key, which cut the browser's undo
    // into single characters: Cmd+Z took back one letter at a time.
    input.value = initialText;
    const at = startAt;
    // The selection before the focus: a focused field that is handed a caret
    // scrolls it into view, which would undo keeping the page where it was
    // when the caret was off screen.
    input.setSelectionRange(at, at);
    input.focus({ preventScroll: true });
    caret.current = at;
    const scroller = input.closest('.canvas-scroll');
    if (!(scroller instanceof HTMLElement)) return;
    // What the eye was on goes back to the same height on the page, so the
    // switch reads as the markup appearing in place rather than a jump.
    const seen = start && highlightRef.current ? charRect(highlightRef.current, offsetOfRenderedPoint(initialText, start.view)) : null;
    if (start && seen) {
      scroller.scrollTop += seen.top - scroller.getBoundingClientRect().top - start.y;
      return;
    }
    // No anchor: the caret's line a third of the way down rather than under
    // the fold, since a textarea does not scroll to a programmatic selection.
    const lines = initialText.slice(0, at).split('\n').length - 1;
    const lineHeight = parseFloat(getComputedStyle(input).lineHeight) || 22;
    scroller.scrollTop = Math.max(0, lines * lineHeight - scroller.clientHeight / 3);
    // Only on mount: the text changes on every key, and the caret is the reader's after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Where the caret is, kept as it moves: by the time the unmount runs the
  // textarea has been let go and cannot be asked.
  const caret = useRef(0);
  const noteCaret = useCallback(() => {
    const input = inputRef.current;
    if (input) caret.current = input.selectionStart;
  }, []);

  useEffect(() => () => {
    // Leaving: whatever is still pending goes in, then the caret's block is
    // handed back so the rendered document opens at the same place.
    const at = caret.current;
    const draft = pending.current ?? textRef.current;
    if (timer.current !== null) window.clearTimeout(timer.current);
    pending.current = null;
    // Whatever the field says goes in, settled or not: the rendered note must
    // open showing what was last seen here.
    if (draft !== applied.current) applyText(draft);
    leaveRef.current(blockAtOffset(draft, at));
    // Mount and unmount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Undo history: the text after each step, with the caret where the step left it.
  const steps = useRef<{ list: SourceStep[]; at: number; last: number }>({
    list: [{ text: initialText, caret: startAt }],
    at: 0,
    last: 0,
  });
  const record = useCallback((next: string, caret: number) => {
    const history = steps.current;
    const now = Date.now();
    history.list.length = history.at + 1;
    if (history.at > 0 && now - history.last < UNDO_GROUP_MS) {
      history.list[history.at] = { text: next, caret };
    } else {
      history.list.push({ text: next, caret });
      if (history.list.length > UNDO_LIMIT) history.list.shift();
      history.at = history.list.length - 1;
    }
    history.last = now;
  }, []);

  const onChange = useCallback((next: string) => {
    setText(next);
    record(next, inputRef.current?.selectionEnd ?? next.length);
    pending.current = next;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (pending.current !== null) {
        const draft = pending.current;
        pending.current = null;
        applyText(draft);
      }
    }, SETTLE_MS);
  }, [applyText]);

  // Coloured the way a fence is: the same grammar library, the markdown
  // grammar, and a trailing newline so the last empty line still has height.
  const html = useMemo(() => Prism.highlight(`${text}\n`, Prism.languages.markdown, 'markdown'), [text]);

  return (
    <div className="noto-source" data-testid="source-mode">
      <pre ref={highlightRef} className="noto-source-highlight" aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />
      <textarea
        ref={inputRef}
        className="noto-source-input"
        data-testid="source-input"
        aria-label="Markdown source"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap="soft"
        onChange={(event) => { onChange(event.target.value); noteCaret(); }}
        onSelect={noteCaret}
        onKeyUp={noteCaret}
        onMouseUp={noteCaret}
        onKeyDown={(event) => {
          // Tab / Shift-Tab indents or outdents the selected lines (or inserts
          // at a collapsed caret) without moving focus to another control.
          if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) {
            event.preventDefault();
            const el = event.currentTarget;
            const start = el.selectionStart ?? 0;
            const end = el.selectionEnd ?? start;
            const res = indentCodeText(el.value, Math.min(start, end), Math.max(start, end), event.shiftKey, 'md');
            if (res.text !== el.value) {
              onChange(res.text);
              requestAnimationFrame(() => {
                const input = inputRef.current;
                if (!input) return;
                input.setSelectionRange(res.from, res.to, el.selectionDirection ?? 'none');
                caret.current = res.to;
              });
            }
          }
        }}
      />
    </div>
  );
}

/** A rendered point, as an offset in the whole source text. */
function offsetOfRenderedPoint(markdown: string, point: BlockPoint): number {
  const range = blockRange(markdown, point.block);
  return range.start + sourceOffsetFor(point.text, markdown.slice(range.start, range.end), point.at, point.leans);
}

/** Offset `at` of the source as a point in its block, in the source's terms. */
function sourcePointAt(markdown: string, at: number): BlockPoint {
  const block = blockAtOffset(markdown, at);
  const range = blockRange(markdown, block);
  const text = markdown.slice(range.start, range.end);
  return { block, text, at: Math.max(0, Math.min(at - range.start, text.length)), leans: 'back' };
}

/** The coloured copy's text runs, and the offset each starts at. */
function textRuns(pre: HTMLElement): { readonly nodes: Text[]; readonly starts: number[] } {
  const nodes: Text[] = [];
  const starts: number[] = [];
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    nodes.push(text);
    starts.push(seen);
    seen += text.data.length;
  }
  return { nodes, starts };
}

/** Where character `offset` is drawn, measured on the coloured copy. */
function charRect(pre: HTMLElement, offset: number, runs = textRuns(pre)): DOMRect | null {
  const { nodes, starts } = runs;
  let low = 0;
  let high = nodes.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle]! <= offset) low = middle; else high = middle - 1;
  }
  const node = nodes[low];
  if (!node) return null;
  const inside = Math.max(0, Math.min(offset - starts[low]!, node.data.length - 1));
  const range = document.createRange();
  range.setStart(node, inside);
  range.setEnd(node, Math.min(inside + 1, node.data.length));
  return range.getClientRects()[0] ?? range.getBoundingClientRect();
}

/** The first character drawn below `top`: what is at the top of the page. */
function offsetAtTop(pre: HTMLElement, top: number, length: number): number {
  const runs = textRuns(pre);
  let low = 0;
  let high = Math.max(0, length - 1);
  while (low < high) {
    const middle = (low + high) >> 1;
    const rect = charRect(pre, middle, runs);
    if (rect && rect.bottom > top) high = middle; else low = middle + 1;
  }
  return low;
}
