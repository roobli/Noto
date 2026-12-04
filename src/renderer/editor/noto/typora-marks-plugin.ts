/**
 * Draws the inline syntax the parser leaves as text: Typora's `==highlight==`,
 * `^superscript^` and `~subscript~`, and the handful of raw HTML tags a note
 * uses for what markdown has no spelling for, `<kbd>`, `<sub>`, `<sup>`,
 * `<u>` and `<br>`.
 *
 * Everything here is a decoration. The file keeps every delimiter and every
 * tag byte for byte; the editor hides them while the caret is elsewhere and
 * shows them again, muted, while the selection touches the block, which is
 * the same rule the other inline syntax follows.
 *
 * The scan is incremental. A transaction that changes text is answered by
 * rescanning only the text blocks its changed ranges touch, and a selection
 * change by rescanning the blocks whose source was showing and the blocks the
 * selection's ends are in now, so a keystroke in a long document costs one
 * paragraph, not the document. While the mouse button is held nothing is
 * rescanned for the selection (`pointer-hold.ts`).
 */

import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { AddMarkStep, RemoveMarkStep } from 'prosemirror-transform';
import type { Node as ProseNode } from 'prosemirror-model';
import { ALL_MARK_KINDS, closingTag, isInlineComment, openingTag, typoraMarkRanges, type InlineTag, type TyporaMarkKinds } from '@roobli/md/inline';
import { emojiFor } from '@roobli/md/emoji';
import { pointerHeld, pointerReleased, selectionEnds } from './pointer-hold';

export const typoraMarksKey = new PluginKey<DecorationSet>('noto-typora-marks');

/** Asks the plugin to read the whole document again, whatever the transaction did. */
export const RESCAN = 'rescan';

/** Tags drawn as what they are; anything with attributes is left as source. */
const BREAK_TAG = /^<br\s*\/?>$/i;

/** A character that no mark can match, standing in for anything that is not plain text. */
const OPAQUE = '￼';

const MARK_CLASS = {
  highlight: 'noto-mark-highlight',
  superscript: 'noto-mark-sup',
  subscript: 'noto-mark-sub',
  emoji: 'noto-mark-emoji',
} as const;

/** The emoji a shortcode stands for, drawn where its name is hidden. */
function emojiWidget(emoji: string): HTMLElement {
  const span = document.createElement('span');
  span.className = 'noto-emoji';
  span.textContent = emoji;
  span.setAttribute('aria-hidden', 'true');
  return span;
}

interface TagNode {
  readonly tag: InlineTag;
  /** Position of the inline_html node. */
  readonly position: number;
}

/** The characters a mark of each kind cannot do without; `:` for an emoji shortcode. */
export function markCharacters(kinds: TyporaMarkKinds): string {
  return (kinds.highlight ? '=' : '') + (kinds.superscript ? '^' : '') + (kinds.subscript ? '~' : '') + ':';
}

/**
 * Whether a block could draw anything at all.
 *
 * Nothing is drawn without an inline HTML node or, in plain text, one of the
 * characters a mark is spelled with. Most blocks of a long note have neither,
 * and answering that from the text nodes is far cheaper than assembling the
 * block's text and running the three expressions over it, which is what the
 * scan does for a block that might.
 */
export function mightDecorate(block: ProseNode, characters: string): boolean {
  let found = false;
  block.forEach((child) => {
    if (found) return;
    if (child.type.name === 'inline_html') {
      found = true;
    } else if (child.isText && characters.length > 0) {
      const text = child.text!;
      for (let index = 0; index < characters.length; index += 1) {
        if (text.includes(characters[index]!)) {
          found = true;
          return;
        }
      }
    }
  });
  return found;
}

/** A drawn span with source of its own: a mark and its delimiters, a tag pair, a break. */
interface SourceSpan {
  readonly from: number;
  readonly to: number;
  /** The decorations that are its source, hidden unless the caret is in this span. */
  readonly source: readonly { from: number; to: number; node: boolean; class: string }[];
}

/**
 * `ends` are the selection's ends that fall in this block: the caret, or
 * either end of a range.
 *
 * The source shown is the span each end is in, the innermost when spans nest,
 * and nothing else. It used to be every span in the block from the moment the
 * caret entered it, so a click anywhere in a paragraph made every `==` and
 * `<u>` in it appear, and the text after each moved right by its width. Bold,
 * emphasis, code and links reveal the same way (`active-node-plugin.ts`): a
 * range that starts inside `==this==` keeps its `==`, and one that takes it
 * whole from outside shows none, as in Typora.
 */
function blockDecorations(
  block: ProseNode,
  position: number,
  ends: readonly number[],
  kinds: TyporaMarkKinds,
): Decoration[] {
  if (!mightDecorate(block, markCharacters(kinds))) return [];
  const contentStart = position + 1;
  const decorations: Decoration[] = [];
  const spans: SourceSpan[] = [];
  let text = '';
  const opens = new Map<string, TagNode[]>();
  let plain = false;

  block.forEach((child, offset) => {
    if (child.isText && !child.marks.some((mark) => mark.type.spec.code === true)) {
      text += child.text;
      plain = true;
      return;
    }
    if (child.type.name === 'inline_html') {
      const value = (child.attrs.value as string).trim();
      const here = contentStart + offset;
      if (BREAK_TAG.test(value)) {
        spans.push({ from: here, to: here + child.nodeSize, source: [
          { from: here, to: here + child.nodeSize, node: true, class: 'noto-inline-tag noto-inline-break' },
        ] });
      } else if (isInlineComment(value)) {
        // A comment says nothing to the reader: hidden, back while the caret is on it.
        spans.push({ from: here, to: here + child.nodeSize, source: [
          { from: here, to: here + child.nodeSize, node: true, class: 'noto-inline-tag noto-inline-comment' },
        ] });
      } else {
        const open = openingTag(value);
        const close = open ? null : closingTag(value);
        if (open) {
          const stack = opens.get(open.name) ?? [];
          stack.push({ tag: open, position: here });
          opens.set(open.name, stack);
        } else if (close) {
          const opener = opens.get(close)?.pop();
          if (opener) {
            const quote = close === 'q';
            spans.push({ from: opener.position, to: here + child.nodeSize, source: [
              { from: opener.position, to: opener.position + 1, node: true, class: quote ? 'noto-inline-tag noto-inline-quote-open' : 'noto-inline-tag' },
              { from: here, to: here + child.nodeSize, node: true, class: quote ? 'noto-inline-tag noto-inline-quote-close' : 'noto-inline-tag' },
            ] });
            if (here > opener.position + 1) {
              const attrs: Record<string, string> = { class: `noto-html-inline noto-html-${close}` };
              if (opener.tag.style.length > 0) {
                attrs.class += ' noto-html-styled';
                attrs.style = opener.tag.style;
              }
              if (opener.tag.title !== null) attrs.title = opener.tag.title;
              decorations.push(Decoration.inline(opener.position + 1, here, attrs));
            }
          }
        }
      }
    }
    text += OPAQUE.repeat(child.nodeSize);
  });

  if (plain) {
    for (const range of typoraMarkRanges(text, kinds, emojiFor)) {
      if (range.kind === 'emoji') {
        const emoji = range.emoji!;
        decorations.push(Decoration.widget(contentStart + range.from, () => emojiWidget(emoji), {
          side: -1, key: `emoji-${emoji}`, marks: [], ignoreSelection: true, emojiFor: contentStart + range.from,
        }));
        spans.push({ from: contentStart + range.from, to: contentStart + range.to, source: [
          { from: contentStart + range.from, to: contentStart + range.to, node: false, class: 'noto-typora-delim noto-emoji-name' },
        ] });
        continue;
      }
      decorations.push(Decoration.inline(contentStart + range.innerFrom, contentStart + range.innerTo, { class: MARK_CLASS[range.kind] }));
      spans.push({ from: contentStart + range.from, to: contentStart + range.to, source: [
        { from: contentStart + range.from, to: contentStart + range.innerFrom, node: false, class: 'noto-typora-delim' },
        { from: contentStart + range.innerTo, to: contentStart + range.to, node: false, class: 'noto-typora-delim' },
        ...range.escapes.map((at) => ({ from: contentStart + at, to: contentStart + at + 1, node: false, class: 'noto-typora-delim' })),
      ] });
    }
  }

  // The innermost span holding each end, edges included, so the delimiters
  // are there while the caret sits just inside or just outside them.
  const live = new Set<SourceSpan>();
  for (const end of ends) {
    let innermost: SourceSpan | null = null;
    for (const span of spans) {
      if (end < span.from || end > span.to) continue;
      if (!innermost || span.to - span.from < innermost.to - innermost.from) innermost = span;
    }
    if (innermost) live.add(innermost);
  }
  for (const span of spans) {
    for (const part of span.source) {
      const attrs = { class: live.has(span) ? `${part.class} noto-source-live` : part.class };
      decorations.push(part.node ? Decoration.node(part.from, part.to, attrs) : Decoration.inline(part.from, part.to, attrs));
    }
  }
  if (live.size > 0) {
    decorations.push(Decoration.node(position, position + block.nodeSize, { class: 'noto-marks-editing' }, { noto: 'marks-live' }));
  }
  return decorations;
}

/** The selection's ends that fall in this block. */
function endsIn(state: EditorState, position: number, block: ProseNode): number[] {
  return selectionEnds(state).filter((end) => end > position && end < position + block.nodeSize);
}

/** The text blocks any part of a range falls in, whole. */
function blocksIn(doc: ProseNode, from: number, to: number): Map<number, ProseNode> {
  const blocks = new Map<number, ProseNode>();
  const size = doc.content.size;
  const $from = doc.resolve(Math.max(0, Math.min(from, size)));
  const $to = doc.resolve(Math.max(0, Math.min(to, size)));
  const start = $from.parent.isTextblock ? $from.before() : $from.pos;
  const end = $to.parent.isTextblock ? $to.after() : $to.pos;
  doc.nodesBetween(start, end, (node, position) => {
    if (node.isTextblock) {
      if (!node.type.spec.code) blocks.set(position, node);
      return false;
    }
    return true;
  });
  return blocks;
}

function scan(
  state: EditorState,
  set: DecorationSet,
  blocks: Map<number, ProseNode>,
  kinds: TyporaMarkKinds,
): DecorationSet {
  let next = set;
  for (const [position, block] of blocks) {
    // Strictly inside the block. `find` includes what ends at the block's
    // start, which is the previous block's own node decoration.
    const stale = next.find(position + 1, position + block.nodeSize - 1);
    if (stale.length > 0) next = next.remove(stale);
    const fresh = blockDecorations(block, position, endsIn(state, position, block), kinds);
    if (fresh.length > 0) next = next.add(state.doc, fresh);
  }
  return next;
}

function fullScan(state: EditorState, kinds: TyporaMarkKinds): DecorationSet {
  return scan(state, DecorationSet.empty, blocksIn(state.doc, 0, state.doc.content.size), kinds);
}

function apply(
  tr: Transaction,
  set: DecorationSet,
  oldState: EditorState,
  state: EditorState,
  kinds: TyporaMarkKinds,
): DecorationSet {
  const released = pointerReleased(tr);
  if (!tr.docChanged && !tr.selectionSet && !released) return set;
  const blocks = new Map<number, ProseNode>();
  const collect = (from: number, to: number) => {
    for (const [position, block] of blocksIn(state.doc, from, to)) blocks.set(position, block);
  };

  let next = set;
  if (tr.docChanged) {
    next = set.map(tr.mapping, tr.doc);
    tr.steps.forEach((step, index) => {
      const rest = tr.mapping.slice(index + 1);
      // A mark step replaces nothing, so its map is empty and says nothing;
      // its own range is where the text changed, and whether a run is code is
      // exactly what this plugin reads.
      if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
        collect(rest.map(step.from, -1), rest.map(step.to, 1));
        return;
      }
      tr.mapping.maps[index].forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        collect(rest.map(newStart, -1), rest.map(newEnd, 1));
      });
    });
  }
  // While the button is held the source shown stays as it was; on release,
  // and for any other move, the blocks showing source and the blocks the
  // selection's ends are in now are read again.
  if ((tr.selectionSet && !pointerHeld(tr, oldState)) || released) {
    for (const live of next.find(undefined, undefined, (spec) => spec.noto === 'marks-live')) collect(live.from, live.to);
    for (const end of selectionEnds(state)) collect(end, end);
  }
  return blocks.size > 0 ? scan(state, next, blocks, kinds) : next;
}

/**
 * `kinds` is read at each scan rather than captured, so turning one of the
 * three off in preferences shows at the next keystroke without the plugin
 * list being rebuilt, which would cost the reader their undo stack.
 */
export function typoraMarksPlugin(kinds: () => TyporaMarkKinds = () => ALL_MARK_KINDS): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: typoraMarksKey,
    state: {
      init: (_config, state) => fullScan(state, kinds()),
      apply: (tr, set, oldState, state) => (tr.getMeta(typoraMarksKey) === RESCAN
        // A switch in preferences changes what counts as a mark without
        // changing a character, so nothing in the transaction says where to
        // look and the whole document is read again. It happens once, when
        // the switch is pressed.
        ? fullScan(state, kinds())
        : apply(tr, set, oldState, state, kinds())),
    },
    props: {
      decorations(state) {
        return this.getState(state) ?? DecorationSet.empty;
      },
    },
  });
}
