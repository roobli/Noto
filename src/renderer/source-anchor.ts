/**
 * Where the caret is, carried across the switch to Source Code Mode and back.
 *
 * The rendered note and the source text count in different units: the
 * rendered note has its characters with the markup gone, the source has the
 * markup too. Within one block, though, the rendered characters are the
 * source's characters in the same order with the markup taken out, so the two
 * are lined up by walking both and matching each rendered character to the
 * next equal one in the source. That puts the caret on the same character on
 * the other side, which a block index alone cannot: it put the caret at the
 * start of the block and the page wherever that block fell.
 *
 * The view is carried the same way, as a point and how far it was below the
 * top of the scroller, so what the reader was looking at stays where it was.
 * Pure: no DOM, so the matching is tested exactly.
 */

/** A place in one written block, in the terms of the side it was read on. */
export interface BlockPoint {
  /** The written block, counted the same way by both sides. */
  readonly block: number;
  /** The block as this side holds it: its rendered characters, or its markdown. */
  readonly text: string;
  /** The offset in `text`. */
  readonly at: number;
  /**
   * Which neighbour the point belongs to where two rendered runs meet with
   * nothing between them, as the end of one list item and the start of the
   * next do: `back` is the end of the first, `forward` the start of the next.
   */
  readonly leans: 'back' | 'forward';
}

export interface ModeAnchor {
  readonly caret: BlockPoint;
  /** The point the eye was on: the caret when it is on screen, else the top of the page. */
  readonly view: BlockPoint;
  /** How far `view` was below the top of the scroller, in CSS pixels. */
  readonly y: number;
}

/** How far ahead a character is looked for before it is taken as not there. */
const SEARCH_LIMIT = 4096;
/** Markup that may stand between two words in the source and not in the rendered text. */
const MARKUP = /[*_~`[\]()!<>#=|+:\\-]/;
const SPACE = /\s/;

/**
 * Where the block's text starts: after the opening line of a fence or a
 * display maths block, whose language tag would otherwise be matched by the
 * first characters of the code.
 */
export function bodyStart(source: string): number {
  const fence = /^[ \t]*(`{3,}|~{3,}|\$\$)[^\n]*\n/.exec(source);
  return fence ? fence[0].length : 0;
}

/**
 * For each rendered character, the source offset it was matched to, or the
 * offset of the last match before it when it has none of its own (a
 * character reference drawn as one character, say). Never decreasing.
 */
export function alignRendered(rendered: string, source: string): Int32Array {
  const match = new Int32Array(rendered.length);
  let next = bodyStart(source);
  let last = next - 1;
  for (let index = 0; index < rendered.length; index += 1) {
    const char = rendered[index]!;
    let found = -1;
    if (SPACE.test(char)) {
      // A space or a line break matches the next one in the source, past
      // markup only: a word does not get skipped to reach a space.
      let at = next;
      while (at < source.length && at - next < 16 && !SPACE.test(source[at]!) && MARKUP.test(source[at]!)) at += 1;
      if (at < source.length && SPACE.test(source[at]!)) found = at;
      // Past a link's address or an inline tag, whose characters are not
      // drawn: the next space is the one, since every drawn word between
      // would have been matched already.
      else {
        const space = source.slice(next, next + SEARCH_LIMIT).search(SPACE);
        if (space >= 0) found = next + space;
      }
    } else {
      const at = source.indexOf(char, next);
      if (at >= 0 && at - next <= SEARCH_LIMIT) found = at;
    }
    if (found >= 0) {
      match[index] = found;
      last = found;
      next = found + 1;
    } else {
      match[index] = last;
    }
  }
  return match;
}

/** The source offset of rendered offset `at`. */
export function sourceOffsetFor(rendered: string, source: string, at: number, leans: BlockPoint['leans']): number {
  const start = bodyStart(source);
  if (rendered.length === 0) return Math.max(start, source.replace(/\s+$/, '').length);
  const match = alignRendered(rendered, source);
  const clamped = Math.max(0, Math.min(at, rendered.length));
  // Glued to the character before it: just after that character's match.
  if (clamped > 0 && (leans === 'back' || clamped === rendered.length)) return Math.max(start, match[clamped - 1]! + 1);
  // Glued to the character after it: at that character, past any markup in front of it.
  return Math.max(start, match[clamped]!);
}

/** The rendered offset of source offset `at`, and which neighbour it belongs to. */
export function renderedOffsetFor(
  rendered: string,
  source: string,
  at: number,
): { readonly at: number; readonly leans: BlockPoint['leans'] } {
  if (rendered.length === 0) return { at: 0, leans: 'forward' };
  const match = alignRendered(rendered, source);
  // Every rendered character whose match lies before the caret is before it.
  let count = 0;
  while (count < rendered.length && match[count]! < at) count += 1;
  if (count === 0) return { at: 0, leans: 'forward' };
  if (count === rendered.length) return { at: count, leans: 'back' };
  // Between two characters: a line break in the source between the earlier
  // one and the caret means the caret has moved on to the later one's line.
  const between = source.slice(match[count - 1]! + 1, Math.max(at, match[count - 1]! + 1));
  return { at: count, leans: between.includes('\n') ? 'forward' : 'back' };
}
