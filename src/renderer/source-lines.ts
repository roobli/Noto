/**
 * Where a block sits in the markdown, for the caret to follow between modes.
 *
 * Source Code Mode shows the whole file as text, and the caret has to arrive
 * where the reader was and come back to where the reader went, as it does
 * in Typora. The rendered document counts in blocks and the text counts in
 * characters, and these two functions are the exchange rate.
 */

import { splitBlocks } from '../shared/markdown/v3/blocks';

/** The character offset where block `index` starts, or the end when there is no such block. */
export function offsetOfBlock(markdown: string, index: number): number {
  const spans = splitBlocks(markdown).spans;
  if (index < 0 || spans.length === 0) return 0;
  return index < spans.length ? spans[index].start : markdown.length;
}

/** The block holding character `offset`; the one before a gap when it falls between two. */
export function blockAtOffset(markdown: string, offset: number): number {
  const spans = splitBlocks(markdown).spans;
  let found = 0;
  for (let index = 0; index < spans.length; index += 1) {
    if (spans[index].start > offset) break;
    found = index;
  }
  return found;
}

/** The character offset where 1-based `lineNumber` begins in `markdown`. */
export function offsetOfLine(markdown: string, lineNumber: number): number {
  if (lineNumber <= 1) return 0;
  let line = 1;
  let cursor = 0;
  while (line < lineNumber) {
    const nl = markdown.indexOf('\n', cursor);
    if (nl === -1) return markdown.length;
    cursor = nl + 1;
    line += 1;
  }
  return cursor;
}

/** The block holding 1-based `lineNumber` in `markdown`. */
export function blockAtLine(markdown: string, lineNumber: number): number {
  return blockAtOffset(markdown, offsetOfLine(markdown, lineNumber));
}

/** Block `index`'s text, `[start, end)`; an empty range at the end when there is no such block. */
export function blockRange(markdown: string, index: number): { readonly start: number; readonly end: number } {
  const spans = splitBlocks(markdown).spans;
  const span = index >= 0 ? spans[index] : undefined;
  return span ? { start: span.start, end: span.end } : { start: markdown.length, end: markdown.length };
}
