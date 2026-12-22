/**
 * Raw HTML on screen, and the one case where it shows a picture.
 *
 * HTML in a note is kept as source and never rendered live. The block and
 * the inline node are drawn as their text in a quiet monospace face, which is
 * honest and is also what a reader expects of a thing they have to edit by
 * hand. The exception is a lone `<img>` tag, which the vault holds nine
 * hundred of: when the caret is elsewhere the tag is shown as the picture it
 * names, drawn through the same frame markdown images use, and when the
 * caret enters the block the source comes back, which is what Typora does.
 *
 * The source is never removed from the block, only hidden, so the editor's
 * view of the text, and the caret's path into it, are unchanged by the
 * picture in front of it.
 */

import { resolveImageSource } from './image-source';
import { sanitizeHtml, worthDrawing } from './html-sanitize';
import { zoomedTag } from './image-tag';
import type { Node as ProseNode } from 'prosemirror-model';
import type { Decoration } from 'prosemirror-view';
import { EMBED_FRAME_NAME } from '../../../shared/embed-frame';
import { TextSelection } from 'prosemirror-state';
import type { EditorView, NodeView } from 'prosemirror-view';
import { parseImageTag, type HtmlImage } from './html-image';
import type { ImageContext } from './image-source';
import { ImageFrame, type Picture, type Refreshable } from './image-view';
import { toggleContainer } from './html-containers';

/** What `html-containers.ts` says this block is: a section's summary, or a container's tag. */
interface FoldSpec { readonly open: boolean; readonly summary: string; readonly size: string; readonly opener: number }

function foldOf(decorations: readonly Decoration[]): FoldSpec | null {
  for (const decoration of decorations) {
    const fold = (decoration.spec as { fold?: FoldSpec }).fold;
    if (fold) return fold;
  }
  return null;
}

function tagOf(decorations: readonly Decoration[]): 'opener' | 'closer' | null {
  for (const decoration of decorations) {
    const tag = (decoration.spec as { containerTag?: 'opener' | 'closer' }).containerTag;
    if (tag) return tag;
  }
  return null;
}

function svgWholeOf(decorations: readonly Decoration[]): string | null {
  for (const decoration of decorations) {
    const markup = (decoration.spec as { svgWhole?: string }).svgWhole;
    if (typeof markup === 'string') return markup;
  }
  return null;
}

const TWISTY = '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M3.2 1.6 6.8 5 3.2 8.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/**
 * Whether a block is nothing but an HTML comment.
 *
 * A comment is the one kind of raw HTML that says nothing to the reader: it is
 * a note to a person editing the source, or a marker some tool writes. The
 * author's vault is full of the second kind, `<!-- note-assistant:index:start
 * -->` around generated sections, and drawing each one as a bordered block of
 * source puts a grey slab in the middle of the prose for a line nobody reads.
 * Typora draws them quietly and so does this.
 *
 * Only a block that is entirely one comment counts. A comment with markup
 * after it is still markup, and hiding its frame would hide that too.
 */
export function isHtmlComment(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith('<!--') || !trimmed.endsWith('-->')) return false;
  // No second comment inside it, or the block holds more than one thing and the
  // text between them is not a comment at all.
  return !trimmed.slice(4, -3).includes('-->');
}

const pictureOf = (tag: HtmlImage): Picture => ({
  src: tag.src,
  alt: tag.alt,
  title: tag.title,
  width: tag.width,
  height: tag.height,
  zoom: tag.zoom,
  styleWidth: tag.styleWidth,
});

export class HtmlBlockView implements NodeView, Refreshable {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private readonly preview: HTMLElement;
  private readonly markup: HTMLElement;
  private readonly frame: ImageFrame;
  /** Whether the caret is in the block, so its source is shown, not its drawing. */
  private editing = false;
  /** The source last drawn, and whether its pages were held back while it was edited. */
  private drawn: { source: string; held: boolean } | null = null;
  /** A split `<details>` this block opens: drawn as the section's summary row. */
  private fold: FoldSpec | null = null;
  /** The opening or closing tag of a container, kept out of sight until edited. */
  private tag: 'opener' | 'closer' | null = null;
  /** Assembled complete `<svg>...</svg>` when blank lines split an inline SVG across blocks. */
  private svgWhole: string | null = null;

  constructor(
    private node: ProseNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly context: () => ImageContext,
    private readonly registry: Set<Refreshable>,
    decorations: readonly Decoration[] = [],
  ) {
    this.fold = foldOf(decorations);
    this.tag = tagOf(decorations);
    this.svgWhole = svgWholeOf(decorations);
    this.dom = document.createElement('div');
    this.dom.className = 'noto-html-block';
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'noto-html-source';
    this.frame = new ImageFrame(context, registry);
    this.preview = document.createElement('div');
    this.preview.className = 'noto-html-preview';
    this.preview.contentEditable = 'false';
    this.preview.append(this.frame.dom);
    // The drawn markup, for everything that is not a lone picture. It takes
    // the same press as the picture does: a click puts the caret in the
    // source behind it, which is how the markup is edited.
    this.markup = document.createElement('div');
    this.markup.className = 'noto-html-drawn';
    this.markup.contentEditable = 'false';
    this.markup.addEventListener('mousedown', (event) => {
      // A section's summary: a press opens or closes it, as on GitHub, and
      // writes nothing. With Option (Alt) the tag is edited instead.
      if (this.fold && !event.altKey) {
        event.preventDefault();
        if (event.button === 0) toggleContainer(this.view, this.fold.opener);
        return;
      }
      // Not a link: following one is what a reader means by pressing it.
      if (event.target instanceof Element && event.target.closest('a[href]')) return;
      // Nor the twisty of a `<details>`, which is there to be opened.
      if (event.target instanceof Element && event.target.closest('summary')) return;
      // Nor the button that loads an embedded page.
      if (event.target instanceof Element && event.target.closest('.noto-embed-load')) return;
      event.preventDefault();
      const base = this.getPos();
      if (base === undefined) return;
      const { state } = this.view;
      this.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, base + 1)));
      this.view.focus();
    });
    // A press on the picture puts the caret in the source behind it, which
    // is how the tag is edited: the block becomes the active one and shows
    // its text.
    this.preview.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const base = this.getPos();
      if (base === undefined) return;
      const { state } = this.view;
      this.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, base + 1)));
      this.view.focus();
    });
    this.dom.append(this.contentDOM);
    this.render();
    registry.add(this);
  }

  update(node: ProseNode, decorations: readonly Decoration[] = []): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.editing = decorations.some((decoration) => (decoration.spec as { htmlEditing?: boolean }).htmlEditing === true);
    const fold = foldOf(decorations);
    const tag = tagOf(decorations);
    const svgWhole = svgWholeOf(decorations);
    const changed = JSON.stringify(fold) !== JSON.stringify(this.fold)
      || tag !== this.tag
      || svgWhole !== this.svgWhole;
    this.fold = fold;
    this.tag = tag;
    this.svgWhole = svgWhole;
    if (changed) {
      this.render();
      return true;
    }
    // The caret moving into the block or out of it changes nothing drawn,
    // and a page already loaded in it stays loaded: drawn again it would load
    // again. Drawn again only when the source changed, or when pages held
    // back during an edit can now load.
    const effectiveSource = this.svgWhole ?? node.textContent;
    const same = this.drawn?.source === effectiveSource;
    if (same && !(this.drawn?.held === true && !this.editing)) return true;
    this.render();
    return true;
  }

  /**
   * Draw again under a changed image context.
   *
   * A lone picture is the frame's, and the frame refreshes itself. Drawn
   * markup resolved its pictures' addresses against the context it was drawn
   * under, so with web images switched or a folder opened since, it is drawn
   * again, and so is markup holding an embedded page, which loads or not by
   * the same context. Markup with neither has nothing that depends on the
   * context and is left as it is, a `<details>` the reader opened included.
   */
  refresh(): void {
    if (this.dom.dataset.preview === 'markup' && this.markup.querySelector('img, .noto-embed')) this.render();
  }

  /** Only the source is the editor's. */
  ignoreMutation(mutation: MutationRecord | { type: 'selection'; target: Node }): boolean {
    return !this.contentDOM.contains(mutation.target);
  }

  stopEvent(event: Event): boolean {
    return event.target instanceof Node
      && (this.preview.contains(event.target) || this.markup.contains(event.target));
  }

  destroy(): void {
    this.registry.delete(this);
    this.frame.destroy();
  }

  private render(): void {
    // Said quietly rather than drawn as a slab of source. The text is still
    // there and still editable; only its frame is dropped.
    this.dom.dataset.comment = String(isHtmlComment(this.node.textContent));
    const source = this.node.textContent;
    if (this.fold) {
      this.drawn = { source, held: false };
      this.preview.remove();
      const row = document.createElement('div');
      row.className = 'noto-fold-row';
      row.dataset.testid = 'fold-summary';
      row.setAttribute('role', 'button');
      row.setAttribute('aria-expanded', String(this.fold.open));
      row.title = 'Open or close. Option-click edits the tag.';
      const twisty = document.createElement('span');
      twisty.className = 'noto-fold-twisty';
      twisty.innerHTML = TWISTY;
      const words = document.createElement('span');
      words.className = 'noto-fold-summary';
      words.textContent = this.fold.summary || 'Details';
      const size = document.createElement('span');
      size.className = 'noto-fold-size';
      size.textContent = this.fold.size;
      row.append(twisty, words, size);
      this.markup.replaceChildren(row);
      if (!this.markup.isConnected) this.dom.append(this.markup);
      this.dom.dataset.preview = 'fold';
      return;
    }
    if (this.tag) {
      this.drawn = { source, held: false };
      this.preview.remove();
      this.markup.remove();
      this.dom.dataset.preview = 'tag';
      return;
    }
    const tag = parseImageTag(source);
    if (tag) {
      this.markup.remove();
      this.frame.render(pictureOf(tag));
      if (!this.preview.isConnected) this.dom.append(this.preview);
      this.dom.dataset.preview = 'image';
      return;
    }
    const markupSource = this.svgWhole ?? source;
    this.drawn = { source: markupSource, held: false };
    this.preview.remove();
    // Everything else a note draws with: a table with a merged cell, a
    // `<details>` to fold open, a picture centred in a `<div align>`, or an
    // `<svg>` chart (including one CommonMark split across blank lines). What
    // survives the cleaning is what is drawn, and the source stays behind it.
    if (!isHtmlComment(markupSource) && worthDrawing(markupSource)) {
      const drawn = sanitizeHtml(markupSource);
      // A picture inside the markup names a file the way the note does, and
      // the renderer is not allowed to read one: each address goes through
      // the same resolver a markdown image uses, and one that resolves to
      // nothing loses its address rather than asking the network for it.
      for (const picture of drawn.querySelectorAll('img')) {
        const resolved = resolveImageSource(picture.getAttribute('src') ?? '', this.context());
        if (resolved.kind === 'url') picture.setAttribute('src', resolved.url);
        else picture.removeAttribute('src');
      }
      // An embedded page: a frame only when embeds load by themselves or the
      // reader asked for this one. Still in the inert copy, so nothing loads
      // before the copy joins the page. Not while the block is being edited,
      // when the drawing is hidden: every keystroke draws it again, and a
      // frame drawn for `src="https://e` would ask that host for a page the
      // writer never chose. The pages load once the caret leaves.
      const embeds = drawn.querySelectorAll<HTMLElement>('.noto-embed');
      for (const embed of embeds) {
        if (!this.editing) drawEmbed(embed, this.context().embeds ?? false, () => this.render());
      }
      this.drawn = { source: markupSource, held: this.editing && embeds.length > 0 };
      // Only now, with every address final, does the copy join the page.
      this.markup.replaceChildren(document.adoptNode(drawn));
      if (!this.markup.isConnected) this.dom.append(this.markup);
      this.dom.dataset.preview = 'markup';
      return;
    }
    this.markup.remove();
    this.dom.dataset.preview = 'none';
  }
}

/**
 * Pages the reader has asked to load while web embeds are off, for as long as
 * the app runs. Asked once, a page loads wherever a note embeds it.
 */
const loadedEmbeds = new Set<string>();

/*
 * What an embedded page may do in its frame. Scripts and its own origin, so a
 * video or a map works; a cross-origin `https:` page with both still cannot
 * reach this window, which is another origin. Forms, for a search box. No
 * pop-ups and no presentation, which the window refuses anyway, and never
 * `allow-top-navigation`: a page in a note must not be able to take the
 * window somewhere else. The frame is named so the main process can tell it
 * from the app's own frames and let it, and only it, follow web links.
 */
const EMBED_SANDBOX = 'allow-scripts allow-same-origin allow-forms';

/**
 * Fill an embed's placeholder: the page in a sandboxed frame when embeds load
 * by themselves or the reader asked for this one, a card naming it otherwise.
 */
function drawEmbed(box: HTMLElement, live: boolean, onLoad: () => void): void {
  const src = box.dataset.embedSrc ?? '';
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    box.remove();
    return;
  }
  const doc = box.ownerDocument;
  if (live || loadedEmbeds.has(url.href)) {
    const frame = doc.createElement('iframe');
    frame.className = 'noto-embed-frame';
    frame.name = EMBED_FRAME_NAME;
    frame.setAttribute('sandbox', EMBED_SANDBOX);
    frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    frame.setAttribute('loading', 'lazy');
    frame.title = box.dataset.embedTitle ?? url.hostname;
    frame.src = url.href;
    box.replaceChildren(frame);
    box.dataset.state = 'live';
    return;
  }
  const card = doc.createElement('div');
  card.className = 'noto-embed-card';
  const host = doc.createElement('span');
  host.className = 'noto-embed-host';
  host.textContent = url.hostname;
  const rest = doc.createElement('span');
  rest.className = 'noto-embed-path';
  rest.textContent = `${url.pathname}${url.search}`.replace(/^\/$/, '');
  const load = doc.createElement('button');
  load.type = 'button';
  load.className = 'noto-embed-load';
  load.textContent = 'Load page';
  load.title = 'Load this page here. Web embeds can be turned on for every note in Settings > Images.';
  load.addEventListener('click', (event) => {
    event.preventDefault();
    loadedEmbeds.add(url.href);
    onLoad();
  });
  card.append(host, rest, load);
  box.replaceChildren(card);
  box.dataset.state = 'off';
}

export class InlineHtmlView implements NodeView {
  readonly dom: HTMLElement;
  private readonly source: HTMLElement;
  private readonly preview: HTMLElement;
  private readonly frame: ImageFrame;

  constructor(
    private node: ProseNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    context: () => ImageContext,
    registry: Set<Refreshable>,
  ) {
    this.dom = document.createElement('span');
    this.dom.className = 'noto-inline-html';
    this.source = document.createElement('span');
    this.source.className = 'noto-inline-html-source';
    this.frame = new ImageFrame(context, registry);
    this.frame.resizer = {
      editable: () => this.view.editable,
      commit: (zoom) => {
        const pos = this.getPos();
        if (pos === undefined) return;
        const value = zoomedTag(this.node.attrs.value as string, zoom);
        if (value === null) return;
        this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, value }));
      },
    };
    this.preview = document.createElement('span');
    this.preview.className = 'noto-html-preview';
    this.preview.append(this.frame.dom);
    this.dom.append(this.source);
    this.render();
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.render();
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.frame.destroy();
  }

  private render(): void {
    const value = this.node.attrs.value as string;
    this.source.textContent = value;
    const tag = parseImageTag(value);
    if (tag) {
      this.frame.render(pictureOf(tag));
      if (!this.preview.isConnected) this.dom.append(this.preview);
      this.dom.dataset.preview = 'image';
    } else {
      this.preview.remove();
      this.dom.dataset.preview = 'none';
    }
  }
}

export function htmlNodeViews(registry: Set<Refreshable>, context: () => ImageContext) {
  return {
    html_block: (node: ProseNode, view: EditorView, getPos: () => number | undefined, decorations: readonly Decoration[]) =>
      new HtmlBlockView(node, view, getPos, context, registry, decorations),
    inline_html: (node: ProseNode, view: EditorView, getPos: () => number | undefined) =>
      new InlineHtmlView(node, view, getPos, context, registry),
  };
}
