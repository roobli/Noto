/**
 * A note rendered for Quick Open's preview, the way the page renders it.
 *
 * The same parser the editor opens a note with (`splitBlocks`, then the
 * dialect pass and `docFromSpans`) builds the same ProseMirror document, and
 * the schema's own `toDOM` turns it into the elements the editor's stylesheet
 * already knows how to set. So a heading is the page's heading, a table the
 * page's table, a fence the page's fence, at the page's sizes: what the
 * preview shows is what the note looks like once opened, not a likeness of it.
 *
 * What the editor adds on top with node views (a fence's line numbers and
 * colours, a typeset formula, a picture loaded from disk) is added here only
 * where it is cheap and safe: formulas are typeset with KaTeX in its untrusted
 * mode, and pictures are shown as their alternative text, never fetched,
 * because a preview walked down with the arrow keys must not reach the
 * network or the disk once per row. A block of HTML is drawn through the
 * editor's own cleaning (`sanitizeHtml`), so a table with merged cells or an
 * `<svg>` chart looks as it does on the page; a web page it embeds is named,
 * not loaded, and its pictures are alternative text like any other.
 */

import katex from 'katex';
import 'katex/contrib/mhchem';
import { DOMSerializer } from 'prosemirror-model';
import { splitBlocks } from '../shared/markdown/v3/blocks';
import { docFromSpans } from '../shared/markdown/v3/pm/from-mdast';
import { notoSchema } from '../shared/markdown/v3/pm/schema';
import { enrichSpansInRange } from '../shared/markdown/v3/roobli-md-adapter';
import { findInlineSvgs, findSplitSvgs } from './editor/noto/html-containers';
import { sanitizeHtml, worthDrawing } from './editor/noto/html-sanitize';
import { isHtmlComment } from './editor/noto/html-view';

/** Formulas typeset at most, so a note of hundreds does not stall the arrow keys. */
const FORMULAS = 60;

/**
 * The note's markdown as the page's DOM, in a fragment of the given document.
 *
 * `text` is what main read of the note: its opening, which may stop mid-block.
 * A block cut off by the read is drawn as far as it goes.
 */
export function renderNotePreview(text: string, into: Document = document): DocumentFragment {
  const spans = splitBlocks(text).spans;
  const enriched = enrichSpansInRange(spans, text, { from: 0, to: spans.length });
  const doc = docFromSpans(enriched);
  const splitSvgs = findSplitSvgs(doc);
  const inlineSvgs = findInlineSvgs(doc);
  const fragment = DOMSerializer.fromSchema(notoSchema).serializeFragment(doc.content, { document: into }) as DocumentFragment;
  applySplitSvgsToPreview(doc, splitSvgs, inlineSvgs, fragment);
  finish(fragment);
  return fragment;
}

/**
 * Reassemble split and inline `<svg>` drawings in Quick Open's static preview
 * fragment so charts with blank lines or single-line `<svg>` paragraphs preview
 * as complete drawings, matching the live editor.
 */
function applySplitSvgsToPreview(
  doc: ReturnType<typeof docFromSpans>,
  splitSvgs: ReturnType<typeof findSplitSvgs>,
  inlineSvgs: ReturnType<typeof findInlineSvgs>,
  fragment: DocumentFragment,
): void {
  if (splitSvgs.length === 0 && inlineSvgs.length === 0) return;
  const posToIndex = new Map<number, number>();
  let pos = 0;
  for (let index = 0; index < doc.childCount; index += 1) {
    posToIndex.set(pos, index);
    pos += doc.child(index).nodeSize;
  }
  const elements = [...fragment.children];
  const removeIndices = new Set<number>();

  for (const svg of splitSvgs) {
    const openIdx = posToIndex.get(svg.opener);
    const closeIdx = posToIndex.get(svg.closer);
    if (openIdx === undefined || closeIdx === undefined) continue;
    const openEl = elements[openIdx];
    if (openEl) openEl.textContent = svg.markup;
    for (let i = openIdx + 1; i < closeIdx; i += 1) removeIndices.add(i);
    if (!svg.closerInlineRange) {
      removeIndices.add(closeIdx);
    } else {
      const closeEl = elements[closeIdx];
      if (closeEl) {
        // Drop the inline SVG tail from the closing paragraph, keeping the caption after `</svg>`.
        let closed = false;
        for (const node of [...closeEl.childNodes]) {
          if (closed) break;
          if (node instanceof Element && node.classList.contains('noto-inline-html') && /<\/svg\s*>/i.test(node.textContent ?? '')) {
            closed = true;
          }
          node.remove();
        }
      }
    }
  }

  for (const svg of inlineSvgs) {
    let blockPos = 0;
    for (let index = 0; index < doc.childCount; index += 1) {
      const child = doc.child(index);
      const blockEnd = blockPos + child.nodeSize;
      if (svg.from > blockPos && svg.to <= blockEnd) {
        const el = elements[index];
        if (el) {
          const drawn = sanitizeHtml(svg.markup);
          const holder = el.ownerDocument.createElement('span');
          holder.className = 'noto-svg-inline-widget';
          holder.append(el.ownerDocument.importNode(drawn, true));
          let inside = false;
          let inserted = false;
          for (const node of [...el.childNodes]) {
            const isHtml = node instanceof Element && node.classList.contains('noto-inline-html');
            if (!inside && isHtml && /<svg(?=[\s>])/i.test(node.textContent ?? '')) {
              inside = true;
              if (!inserted) { el.insertBefore(holder, node); inserted = true; }
              node.remove();
              continue;
            }
            if (inside) {
              if (isHtml && /<\/svg\s*>/i.test(node.textContent ?? '')) inside = false;
              node.remove();
            }
          }
        }
        break;
      }
      blockPos = blockEnd;
    }
  }

  for (const index of removeIndices) elements[index]?.remove();
}

/** The few things the editor's node views would have drawn, done safely. */
function finish(root: DocumentFragment): void {
  for (const block of root.querySelectorAll<HTMLElement>('.noto-html-block')) {
    const source = block.textContent ?? '';
    // A comment says nothing to a reader, and the editor draws it quietly.
    if (isHtmlComment(source)) { block.remove(); continue; }
    if (!worthDrawing(source)) continue;
    const drawn = sanitizeHtml(source);
    // Named, never loaded: a preview walked with the arrow keys must not open web pages.
    for (const embed of drawn.querySelectorAll<HTMLElement>('.noto-embed')) {
      const name = embed.ownerDocument.createElement('span');
      name.className = 'quick-preview-picture';
      name.textContent = embed.dataset.embedTitle || embed.dataset.embedSrc || 'web page';
      embed.replaceWith(name);
    }
    const holder = block.ownerDocument.createElement('div');
    holder.className = 'noto-html-drawn';
    holder.append(block.ownerDocument.importNode(drawn, true));
    block.dataset.preview = 'markup';
    block.replaceChildren(holder);
  }
  let typeset = 0;
  for (const element of root.querySelectorAll<HTMLElement>('.noto-math-block, .noto-math-inline')) {
    if (typeset >= FORMULAS) break;
    const display = element.classList.contains('noto-math-block');
    const source = element.textContent ?? '';
    if (source.trim().length === 0) continue;
    try {
      katex.render(source, element, { displayMode: display, throwOnError: true, trust: false, strict: false });
      element.dataset.state = 'rendered';
      typeset += 1;
    } catch {
      // The source stays, as the editor shows a formula it cannot typeset.
      element.dataset.state = 'error';
    }
  }
  // A drawing the note wrote inline is its own markup in a data address: it
  // reads nothing from disk or the network, so it is shown, not named.
  for (const image of root.querySelectorAll('img:not(.noto-html-svg)')) {
    const placeholder = image.ownerDocument.createElement('span');
    placeholder.className = 'quick-preview-picture';
    placeholder.textContent = image.getAttribute('alt') || (image.getAttribute('src') ?? '').split(/[\\/]/).pop() || 'picture';
    image.replaceWith(placeholder);
  }
  // Links are read, not followed: the preview is for finding the note.
  for (const link of root.querySelectorAll('a')) {
    link.removeAttribute('href');
    link.setAttribute('tabindex', '-1');
  }
}
