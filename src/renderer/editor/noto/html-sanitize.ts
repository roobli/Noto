/**
 * The safe half of the HTML a note holds, ready to be drawn.
 *
 * A note in this vault carries HTML that markdown has no spelling for: a
 * table with a merged cell, a `<details>` a reader can fold open, a picture
 * centred in a `<div align>`. Typora draws all of it; this drew every one of
 * them as a slab of grey source, which is honest and is not what the author
 * wanted to look at.
 *
 * Drawing a note's HTML means putting the note's own markup into the
 * application's page, so what is drawn is decided here rather than by the
 * browser: an element not on the list is dropped and its children kept, an
 * attribute not on the list is dropped, and a style declaration is kept only
 * when both its property and its value are ones this file names. Scripts,
 * event handlers, forms and anything that could fetch are gone before the
 * markup is ever attached to the document. An `<iframe>` showing a web page
 * becomes an inert placeholder naming its address (`embedPlaceholder`); the
 * view decides whether a sandboxed frame is ever put in it. An `<svg>`
 * drawing becomes a picture of itself (`svgPicture`): the markup goes in
 * whole, as an image, where a drawing can neither run a script nor load
 * anything, so nothing in it needs cleaning.
 *
 * Pure, apart from the parsing, so what survives can be tested exactly.
 */

/** Elements drawn as themselves. Everything else is unwrapped or dropped. */
const ALLOWED = new Set([
  'a', 'b', 'blockquote', 'br', 'caption', 'center', 'code', 'col', 'colgroup',
  'dd', 'del', 'details', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'font',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark',
  'ol', 'p', 'pre', 's', 'samp', 'small', 'span', 'strong', 'sub', 'summary', 'sup',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'var',
]);

/** Dropped whole, with everything inside them: nothing here is content. */
const DISCARDED = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
  'form', 'input', 'button', 'select', 'option', 'textarea', 'link', 'meta',
  'base', 'title', 'noscript', 'template', 'svg', 'math', 'audio', 'video',
  'source', 'track', 'canvas', 'map', 'area', 'portal', 'slot',
]);

/** Attributes kept, by element, plus the ones any element may carry. */
const COMMON = new Set(['align', 'title', 'dir', 'lang']);
const PER_ELEMENT: Readonly<Record<string, ReadonlySet<string>>> = {
  a: new Set(['href']),
  col: new Set(['span', 'width']),
  colgroup: new Set(['span']),
  details: new Set(['open']),
  font: new Set(['color', 'size', 'face']),
  img: new Set(['src', 'alt', 'width', 'height']),
  ol: new Set(['start', 'type', 'reversed']),
  table: new Set(['border', 'cellpadding', 'cellspacing', 'width']),
  td: new Set(['colspan', 'rowspan', 'valign', 'width']),
  th: new Set(['colspan', 'rowspan', 'valign', 'width', 'scope']),
};

/** Style properties a note may set, all of them presentational and local. */
const STYLE_PROPERTIES = new Set([
  'color', 'background-color', 'background', 'font-weight', 'font-style',
  'font-size', 'font-family', 'text-align', 'text-decoration', 'width',
  'height', 'max-width', 'min-width', 'margin', 'margin-left', 'margin-right',
  'margin-top', 'margin-bottom', 'padding', 'border', 'border-radius',
  'border-color', 'border-width', 'border-style', 'line-height', 'zoom',
  'vertical-align', 'display', 'float', 'opacity', 'letter-spacing',
  // What a note uses to show a wide web page smaller: a box that clips, and
  // the page inside it placed and scaled. Kept inside the block it is drawn
  // in, which is positioned and paint-contained (`.noto-html-drawn`), so none
  // of it can reach outside that box or over the application.
  'position', 'left', 'top', 'right', 'bottom', 'transform', 'transform-origin',
  'overflow', 'overflow-x', 'overflow-y', 'box-sizing',
]);

/** The values those few may take; anything else is dropped. */
const POSITIONS = new Set(['static', 'relative', 'absolute']);
const OVERFLOWS = new Set(['visible', 'hidden', 'clip', 'auto', 'scroll']);
/** Scaling and moving, the only transforms a note has a use for. */
const TRANSFORM = /^(?:\s*(?:scale|scaleX|scaleY|translate|translateX|translateY)\([-\d.,%\spx]*\))+\s*$/i;

/**
 * A style value that names nothing outside itself.
 *
 * Letters, digits, the punctuation a length or a colour needs, and the
 * parentheses of `rgb()`. No `url(`, no `\`, no `@`, and nothing that could
 * carry a second declaration, so a value cannot reach the network or escape
 * into a property this file did not allow.
 */
const SAFE_VALUE = /^[-#%.,()/\sA-Za-z0-9]*$/;
const UNSAFE_WORD = /url\s*\(|expression|javascript:|@import|behaviou?r\s*:|-moz-binding/i;

/** Where a link may point. A note's link is a place, never a program. */
const SAFE_HREF = /^(?:https?:|mailto:|#|\/|\.{1,2}\/|[^:]*$)/i;

/**
 * The declarations of a style attribute that survive, as pairs.
 *
 * They are applied through the CSSOM rather than written back as an
 * attribute, because the page's content policy is `style-src 'self'` with no
 * inline styles: a style attribute in a note is inert, and setting each
 * property on the element is both what works and what keeps the whitelist in
 * charge of every value that lands.
 */
export function safeDeclarations(style: string): [string, string][] {
  const kept: [string, string][] = [];
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (!STYLE_PROPERTIES.has(property)) continue;
    if (value.length === 0 || value.length > 120) continue;
    if (UNSAFE_WORD.test(value) || !SAFE_VALUE.test(value)) continue;
    // A `display` of anything but the ordinary few is dropped, and so is a
    // position that is not relative to the block: `fixed` and `sticky` would
    // pin the note's markup to the window rather than to its place in it.
    if (property === 'display' && !['block', 'inline', 'inline-block', 'flex', 'none', 'table', 'table-cell'].includes(value.toLowerCase())) continue;
    if (property === 'position' && !POSITIONS.has(value.toLowerCase())) continue;
    if (property.startsWith('overflow') && !OVERFLOWS.has(value.toLowerCase())) continue;
    if (property === 'transform' && !TRANSFORM.test(value)) continue;
    kept.push([property, value]);
  }
  return kept;
}

/**
 * A host a note may not embed: an address literal, this machine, or a name
 * that only means something on the local network. A note opened from
 * anywhere would otherwise send requests to the reader's router or printer,
 * and could place a scaled-down admin page under the reader's click. The URL
 * parser has already turned every IPv4 spelling (`0x7f.1`, `2130706433`) into
 * dotted decimal and wrapped every IPv6 one in brackets.
 */
function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  if (!host.includes('.')) return true;
  return /(?:^|\.)(?:localhost|local|internal|lan|home\.arpa|intranet|corp)$/.test(host);
}

/** A width or height an `<iframe>` may give as an attribute: pixels or a share. */
const FRAME_SIZE = /^\d{1,5}(?:\.\d+)?(%|px)?$/;

/**
 * The placeholder an `<iframe>` becomes: a box the size and place the note
 * asked for, naming the page, with nothing in it that loads.
 *
 * Only an `https:` page qualifies; anything else, a file, a script, an app
 * URL, drops with nothing left. The view fills the box with a sandboxed frame
 * when web embeds are on or the reader asks for this one, and otherwise with a
 * card naming the site. A box placed absolutely, which is how a note scales a
 * page down inside a clipping box, keeps its size; any other is held to the
 * column (`data-embed-fit`), so a page 1300 pixels wide fits the note.
 */
export function embedPlaceholder(source: Element, into: Document = inertDocument()): HTMLElement | null {
  const raw = (source.getAttribute('src') ?? '').trim();
  let url: URL;
  try {
    // `//codepen.io/...`, as the embed codes sites hand out are often
    // written, means the page's own scheme in a browser; for a page shown
    // from a note that is https.
    url = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname.length === 0 || url.username || url.password) return null;
  if (isLocalHost(url.hostname)) return null;
  const box = into.createElement('div');
  box.className = 'noto-embed';
  box.dataset.embedSrc = url.href;
  for (const dimension of ['width', 'height'] as const) {
    const value = (source.getAttribute(dimension) ?? '').trim();
    if (FRAME_SIZE.test(value)) box.style.setProperty(dimension, /\d$/.test(value) ? `${value}px` : value);
  }
  for (const [property, value] of safeDeclarations(source.getAttribute('style') ?? '')) {
    box.style.setProperty(property, value);
  }
  if (box.style.position !== 'absolute') box.dataset.embedFit = 'true';
  const title = (source.getAttribute('title') ?? '').trim();
  if (title.length > 0) box.dataset.embedTitle = title.slice(0, 200);
  return box;
}

/** The same, joined, which is what reads well in a test. */
export function safeStyle(style: string): string {
  return safeDeclarations(style).map(([property, value]) => `${property}: ${value}`).join('; ');
}

/** Whether an element survives, is unwrapped, or takes its children with it. */
export type Verdict = 'keep' | 'unwrap' | 'drop';

export function verdictFor(tag: string): Verdict {
  if (DISCARDED.has(tag)) return 'drop';
  if (ALLOWED.has(tag)) return 'keep';
  return 'unwrap';
}

/** A colour word or code a `<font color>` may carry. */
const COLOUR = /^(?:#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s.,%]+\))$/i;

/** Copy what an element may keep onto a fresh one, styles through the CSSOM. */
function copyAttributes(source: Element, copy: HTMLElement): void {
  const tag = copy.tagName.toLowerCase();
  const allowed = PER_ELEMENT[tag];
  for (const attribute of [...source.attributes]) {
    const name = attribute.name.toLowerCase();
    if (name === 'style') {
      for (const [property, value] of safeDeclarations(attribute.value)) {
        copy.style.setProperty(property, value);
      }
      continue;
    }
    if (name === 'href' && tag === 'a') {
      const href = attribute.value.trim();
      if (SAFE_HREF.test(href) && !/^\s*javascript:/i.test(href)) copy.setAttribute('href', href);
      continue;
    }
    // `<font color>` is the old spelling of a colour and the vault still has
    // some; it becomes the property it means rather than an attribute the
    // page would have to be told to honour.
    if (tag === 'font' && name === 'color' && COLOUR.test(attribute.value.trim())) {
      copy.style.setProperty('color', attribute.value.trim());
      continue;
    }
    if (tag === 'font' && name === 'face') {
      const face = attribute.value.trim();
      if (SAFE_VALUE.test(face) && !UNSAFE_WORD.test(face)) copy.style.setProperty('font-family', face);
      continue;
    }
    // Everything else is dropped unless it is named, which takes every
    // `on*` handler, every `data-*`, and `class` and `id` with them: a note
    // must not be able to borrow the application's own styles or anchors.
    if (COMMON.has(name) || (allowed?.has(name) ?? false)) copy.setAttribute(name, attribute.value);
  }
}

/**
 * A document with no window, where the cleaned copy is built.
 *
 * An `<img>` given a `src` while it belongs to the page's own document starts
 * loading at once, attached or not, which is how `new Image()` preloads. The
 * copy keeps the address the note wrote so the image resolver can judge it,
 * so the copy must not belong to the page until that judgement is made, or a
 * web picture is fetched with web images turned off. A document made by
 * `createHTMLDocument` has no browsing context: nothing created in it loads,
 * runs or draws. The caller adopts the fragment once each address is final.
 */
let inert: Document | null = null;
export function inertDocument(): Document {
  inert ??= document.implementation.createHTMLDocument('');
  return inert;
}

/**
 * The fragment a note's HTML becomes, cleaned.
 *
 * Parsed by the browser into a document of its own, which is inert: the
 * parser of `DOMParser` runs no script and fetches nothing, so the walk
 * happens before anything in the markup could act. The copy is built in
 * `inertDocument()` for the same reason; see there.
 */
export function sanitizeHtml(html: string, into: Document = inertDocument()): DocumentFragment {
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  choosePictureSources(parsed, colorScheme());
  const walk = (source: Node, target: Node): void => {
    for (const child of [...source.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) {
        target.appendChild(into.createTextNode(child.nodeValue ?? ''));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const element = child as Element;
      if (element.tagName.toLowerCase() === 'iframe') {
        const embed = embedPlaceholder(element, into);
        if (embed) target.appendChild(embed);
        continue;
      }
      if (element.namespaceURI === SVG_NS && element.localName === 'svg') {
        const picture = svgPicture(element, into);
        if (picture) target.appendChild(picture);
        continue;
      }
      const verdict = verdictFor(element.tagName.toLowerCase());
      if (verdict === 'drop') continue;
      if (verdict === 'unwrap') { walk(element, target); continue; }
      const copy = into.createElement(element.tagName.toLowerCase());
      copyAttributes(element, copy);
      walk(element, copy);
      target.appendChild(copy);
    }
  };
  const fragment = into.createDocumentFragment();
  walk(parsed.body, fragment);
  return fragment;
}

/** The theme the window is drawn in, which a `<picture>`'s sources are chosen by. */
function colorScheme(): 'light' | 'dark' {
  return globalThis.document?.documentElement?.dataset.theme === 'dark' ? 'dark' : 'light';
}

/**
 * GitHub's dark-mode picture: a `<picture>` whose `<source>` names
 * `prefers-color-scheme`. The source matching the window's theme gives the
 * `<img>` its address, as a browser would, before the sources are dropped
 * with the rest of what cannot load by itself. A source with no media, or
 * another media query, is left to the `<img>` it falls back to.
 */
export function choosePictureSources(parsed: Document, scheme: 'light' | 'dark'): void {
  for (const picture of parsed.querySelectorAll('picture')) {
    const img = picture.querySelector('img');
    if (!img) continue;
    for (const source of picture.querySelectorAll('source')) {
      const media = (source.getAttribute('media') ?? '').toLowerCase().replace(/\s+/g, '');
      if (media !== `(prefers-color-scheme:${scheme})`) continue;
      const address = (source.getAttribute('srcset') ?? '').trim().split(/\s+/)[0]?.replace(/,$/, '');
      if (address) img.setAttribute('src', address);
      break;
    }
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** A drawing whose markup is longer than this stays source: it is a file pasted in, not a note's chart. */
const SVG_LIMIT = 1_000_000;

/** A length an `<svg>` may give its size in that an image can take: plain pixels. */
const SVG_LENGTH = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/;

/**
 * An `<svg>` a note writes inline, as a picture of itself.
 *
 * The element is serialized whole into a `data:image/svg+xml` address and
 * shown by an `<img>`. A drawing shown as an image is a closed document: its
 * scripts do not run, its event attributes do nothing, and it loads no
 * picture, font or style from anywhere, so the markup needs no element list
 * and the chart is drawn exactly as written, colours, text and all. This is
 * what the code viewer already does for a `.svg` file.
 *
 * The size is the drawing's own: its `width` and `height` when they are
 * pixels, the other worked out from the `viewBox` when only one is, and the
 * `viewBox` itself when neither is, since an image with no size of its own
 * would be drawn at 300 by 150. A share such as `width="100%"` gives no
 * size, and the stylesheet holds the picture to the column either way.
 */
export function svgPicture(source: Element, into: Document = inertDocument()): HTMLImageElement | null {
  const markup = new XMLSerializer().serializeToString(source);
  if (markup.length > SVG_LIMIT) return null;
  const image = into.createElement('img');
  image.className = 'noto-html-svg';
  image.setAttribute('src', `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`);
  const title = [...source.children].find((child) => child.localName === 'title')?.textContent?.trim();
  image.setAttribute('alt', title || source.getAttribute('aria-label')?.trim() || 'Drawing');
  const pixels = (name: string): number | null => {
    const match = SVG_LENGTH.exec(source.getAttribute(name) ?? '');
    const value = match ? Number(match[1]) : NaN;
    return value > 0 ? value : null;
  };
  let width = pixels('width');
  let height = pixels('height');
  const box = (source.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const [boxWidth, boxHeight] = [box[2] ?? NaN, box[3] ?? NaN];
  if (boxWidth > 0 && boxHeight > 0) {
    if (width === null && height === null) [width, height] = [boxWidth, boxHeight];
    else if (width === null && height !== null) width = height * boxWidth / boxHeight;
    else if (height === null && width !== null) height = width * boxHeight / boxWidth;
  }
  if (width !== null) image.setAttribute('width', String(Math.round(width)));
  if (height !== null) image.setAttribute('height', String(Math.round(height)));
  return image;
}

/** The same, as markup, which is what a test can read. */
export function sanitizeToHtml(html: string, into: Document = inertDocument()): string {
  const holder = into.createElement('div');
  holder.appendChild(sanitizeHtml(html, into));
  return holder.innerHTML;
}

/**
 * Whether a block is worth drawing rather than showing as source.
 *
 * A block of one tag with nothing in it says less drawn than written, and a
 * block that survives the cleaning as nothing at all would draw as a hole.
 */
export function worthDrawing(html: string, into: Document = inertDocument()): boolean {
  const trimmed = html.trim();
  if (trimmed.length === 0 || !trimmed.startsWith('<')) return false;
  const holder = into.createElement('div');
  holder.appendChild(sanitizeHtml(trimmed, into));
  return holder.childElementCount > 0 && (holder.textContent ?? '').trim().length + holder.querySelectorAll('img, br, hr, .noto-embed').length > 0;
}
