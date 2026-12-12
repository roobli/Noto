/**
 * HTML containers written the GitHub way, drawn as GitHub draws them.
 *
 * A `<details>` or a `<div align="center">` whose body is markdown is written
 * as three things: the opening tag in an HTML block, the markdown, and the
 * closing tag in an HTML block of its own, with blank lines between so the
 * markdown is read as markdown. GitHub folds and centres it. Noto drew the two
 * tags as slabs of grey source with the markdown always shown between them,
 * and seven of the vault's twelve `<details>` are written this way.
 *
 * The blocks stay as they are in the document, so the file is written back
 * byte for byte and each block edits as it always has. This pairs openers
 * with closers among the top-level blocks, counting nesting, and decorates:
 * the opener draws as the section's summary row, the body blocks carry a
 * spine down their left and are hidden while the section is closed, and the
 * closer is a quiet tick. A centred `<div>` centres its body and keeps its
 * tags out of sight until the caret is in them.
 *
 * Opening and closing is the reader's view and writes nothing, as on GitHub;
 * the file's `open` says how a section starts, and Open by Default writes it.
 * Nothing stays hidden from someone looking for it: a selection that lands in
 * a closed section (Find, Go to Heading, a link) opens it.
 */

import { Plugin, PluginKey, Selection, type EditorState, type Transaction } from 'prosemirror-state';
import type { Node as ProseNode } from 'prosemirror-model';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';

export type ContainerKind = 'details' | 'align';

export interface HtmlContainer {
  readonly kind: ContainerKind;
  /** Position before the opening block, and after it. */
  readonly opener: number;
  readonly openerEnd: number;
  /** Position before the closing block, and after it. */
  readonly closer: number;
  readonly closerEnd: number;
  /** The top-level blocks between them, `[from, to)`. */
  readonly body: ReadonlyArray<readonly [number, number]>;
  /** The summary's words, markup taken out; empty for a section without one and for `align`. */
  readonly summary: string;
  /** The file says the section starts open. */
  readonly openByDefault: boolean;
  readonly align: 'center' | 'right' | 'left' | null;
  /** How many containers hold this one. */
  readonly depth: number;
}

const DETAILS_OPEN = /^\s*<details(\s[^>]*)?>\s*(?:<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>\s*)?$/i;
const DETAILS_CLOSE = /^\s*<\/details>\s*$/i;
const DIV_OPEN = /^\s*<div(\s[^>]*)?>\s*$/i;
const DIV_CLOSE = /^\s*<\/div>\s*$/i;
const ALIGN = /\balign\s*=\s*["']?(center|right|left)\b/i;
const OPEN_ATTRIBUTE = /\sopen(?=[\s=>/]|$)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/i;

/** The words of a summary: tags dropped, the few entities a summary uses read back. */
export function summaryWords(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Open {
  readonly kind: ContainerKind | 'div';
  readonly index: number;
  readonly from: number;
  readonly to: number;
  readonly summary: string;
  readonly openByDefault: boolean;
  readonly align: HtmlContainer['align'];
}

/**
 * The containers among a document's top-level blocks, outermost first. Only
 * HTML blocks that are an opening or closing tag and nothing else count; a
 * `<details>` written whole in one block is the block's own drawing.
 */
export function findContainers(doc: ProseNode): HtmlContainer[] {
  const found: HtmlContainer[] = [];
  const stack: Open[] = [];
  const starts: number[] = [];
  let position = 0;
  for (let index = 0; index < doc.childCount; index += 1) {
    const node = doc.child(index);
    const from = position;
    const to = position + node.nodeSize;
    starts.push(from);
    position = to;
    if (node.type.name !== 'html_block') continue;
    const text = node.textContent;
    const details = DETAILS_OPEN.exec(text);
    if (details) {
      stack.push({
        kind: 'details', index, from, to,
        summary: summaryWords(details[2] ?? ''),
        openByDefault: OPEN_ATTRIBUTE.test(details[1] ?? ''),
        align: null,
      });
      continue;
    }
    const div = DIV_OPEN.exec(text);
    if (div) {
      const align = ALIGN.exec(div[1] ?? '');
      stack.push({
        kind: align ? 'align' : 'div', index, from, to, summary: '', openByDefault: true,
        align: align ? (align[1]!.toLowerCase() as HtmlContainer['align']) : null,
      });
      continue;
    }
    const closes: ContainerKind | 'div' | null = DETAILS_CLOSE.test(text) ? 'details' : DIV_CLOSE.test(text) ? 'div' : null;
    if (closes === null) continue;
    // The nearest opener of the same element; anything opened inside it and
    // never closed is dropped with it.
    let at = stack.length - 1;
    while (at >= 0 && !(closes === 'details' ? stack[at]!.kind === 'details' : stack[at]!.kind !== 'details')) at -= 1;
    if (at < 0) continue;
    const opened = stack[at]!;
    stack.length = at;
    if (opened.kind === 'div') continue;
    const body: Array<readonly [number, number]> = [];
    for (let inner = opened.index + 1; inner < index; inner += 1) {
      body.push([starts[inner]!, starts[inner]! + doc.child(inner).nodeSize]);
    }
    found.push({
      kind: opened.kind,
      opener: opened.from,
      openerEnd: opened.to,
      closer: from,
      closerEnd: to,
      body,
      summary: opened.summary,
      openByDefault: opened.openByDefault,
      align: opened.align,
      depth: stack.filter((entry) => entry.kind !== 'div').length,
    });
  }
  return found.sort((a, b) => a.opener - b.opener);
}

interface ContainersState {
  readonly containers: readonly HtmlContainer[];
  /** The reader's own opening and closing, by opener position; the file's `open` otherwise. */
  readonly toggled: ReadonlyMap<number, boolean>;
}

export const htmlContainersKey = new PluginKey<ContainersState>('noto-html-containers');

interface ToggleMeta {
  readonly opener: number;
  readonly open: boolean;
}

export function isOpen(state: ContainersState, container: HtmlContainer): boolean {
  if (container.kind !== 'details') return true;
  return state.toggled.get(container.opener) ?? container.openByDefault;
}

/** The section's size, said beside its summary while it is closed. */
export function sizeWords(doc: ProseNode, container: HtmlContainer): string {
  let characters = 0;
  for (const [from, to] of container.body) characters += doc.textBetween(from, to, '', '').replace(/\s+/g, '').length;
  const blocks = container.body.length;
  return `${blocks} ${blocks === 1 ? 'block' : 'blocks'}, ${characters.toLocaleString('en')} characters`;
}

/** Open or close a section as the reader's view: nothing is written. */
export function toggleContainer(view: EditorView, opener: number, open?: boolean): void {
  const state = htmlContainersKey.getState(view.state);
  const container = state?.containers.find((one) => one.opener === opener);
  if (!state || !container) return;
  const next = open ?? !isOpen(state, container);
  const tr = view.state.tr.setMeta(htmlContainersKey, { opener, open: next } satisfies ToggleMeta);
  // A caret in the body would be left in hidden text: it goes to the summary.
  const head = view.state.selection.head;
  if (!next && container.body.some(([from, to]) => head > from && head < to)) {
    tr.setSelection(Selection.near(view.state.doc.resolve(container.openerEnd - 1), -1));
  }
  view.dispatch(tr);
}

/** The closed sections holding a position, outermost first. */
function closedAround(state: ContainersState, pos: number): HtmlContainer[] {
  return state.containers.filter((container) => !isOpen(state, container)
    && container.body.some(([from, to]) => pos > from && pos < to));
}

/** The container whose opener holds `pos`, for the right-click menu. */
export function containerAt(state: EditorState, pos: number | null): HtmlContainer | null {
  if (pos === null) return null;
  const found = htmlContainersKey.getState(state);
  return found?.containers.find((container) => container.kind === 'details'
    && pos >= container.opener && pos < container.openerEnd) ?? null;
}

/** Write or take away `open` in the opener, which is how the file says the section starts. */
export function setOpenByDefault(view: EditorView, opener: number, open: boolean): boolean {
  const node = view.state.doc.nodeAt(opener);
  if (!node || node.type.name !== 'html_block') return false;
  const text = node.textContent;
  const tag = /<details\b[^>]*>/i.exec(text);
  if (!tag) return false;
  const has = OPEN_ATTRIBUTE.test(tag[0]);
  if (has === open) return false;
  const replaced = open
    ? tag[0].replace(/^<details/i, (head) => `${head} open`)
    : tag[0].replace(OPEN_ATTRIBUTE, '');
  const next = text.slice(0, tag.index) + replaced + text.slice(tag.index + tag[0].length);
  const tr = view.state.tr.replaceWith(opener + 1, opener + node.nodeSize - 1, view.state.schema.text(next));
  tr.setMeta(htmlContainersKey, { opener, open } satisfies ToggleMeta);
  view.dispatch(tr);
  return true;
}

function decorations(doc: ProseNode, state: ContainersState): DecorationSet {
  const decorations: Decoration[] = [];
  for (const container of state.containers) {
    if (container.kind === 'align') {
      decorations.push(Decoration.node(container.opener, container.openerEnd, {
        class: 'noto-align-tag', 'data-container-tag': 'opener', 'data-align': container.align ?? 'center',
      }, { containerTag: 'opener' }));
      decorations.push(Decoration.node(container.closer, container.closerEnd, {
        class: 'noto-align-tag', 'data-container-tag': 'closer',
      }, { containerTag: 'closer' }));
      for (const [from, to] of container.body) {
        decorations.push(Decoration.node(from, to, { class: `noto-align-body is-${container.align ?? 'center'}` }));
      }
      continue;
    }
    const open = isOpen(state, container);
    decorations.push(Decoration.node(container.opener, container.openerEnd, {
      class: `noto-fold-opener${open ? ' is-open' : ''}`,
      'data-fold-summary': container.summary,
    }, {
      fold: { open, summary: container.summary, size: sizeWords(doc, container), opener: container.opener },
    }));
    container.body.forEach(([from, to], index) => {
      const last = index === container.body.length - 1;
      decorations.push(Decoration.node(from, to, {
        class: `noto-fold-body${open ? '' : ' is-folded'}${last ? ' is-fold-end' : ''}`,
      }));
    });
    decorations.push(Decoration.node(container.closer, container.closerEnd, {
      class: `noto-fold-closer${open ? '' : ' is-folded'}`,
    }, { containerTag: 'closer' }));
  }
  return DecorationSet.create(doc, decorations);
}

/** The top-level block holding a position, as `[from, to)`. */
function topLevelAround(doc: ProseNode, pos: number): readonly [number, number] | null {
  if (doc.childCount === 0) return null;
  const index = Math.min(doc.resolve(Math.max(0, Math.min(pos, doc.content.size))).index(0), doc.childCount - 1);
  let from = 0;
  for (let at = 0; at < index; at += 1) from += doc.child(at).nodeSize;
  return [from, from + doc.child(index).nodeSize];
}

export function htmlContainersPlugin(): Plugin<ContainersState> {
  return new Plugin<ContainersState>({
    key: htmlContainersKey,
    state: {
      init: (_config, state) => ({ containers: findContainers(state.doc), toggled: new Map() }),
      apply(tr: Transaction, previous: ContainersState): ContainersState {
        const meta = tr.getMeta(htmlContainersKey) as ToggleMeta | readonly ToggleMeta[] | undefined;
        let toggled = previous.toggled;
        let containers = previous.containers;
        if (tr.docChanged) {
          const mapped = new Map<number, boolean>();
          for (const [opener, open] of toggled) {
            const result = tr.mapping.mapResult(opener, 1);
            if (!result.deleted) mapped.set(result.pos, open);
          }
          toggled = mapped;
          containers = findContainers(tr.doc);
        }
        if (meta) {
          const next = new Map(toggled);
          for (const one of Array.isArray(meta) ? meta : [meta]) next.set(one.opener, one.open);
          toggled = next;
        }
        return toggled === previous.toggled && containers === previous.containers ? previous : { containers, toggled };
      },
    },
    // A selection that lands in a closed section opens it, and every section
    // around it: Find, Go to Heading and a link never point at hidden text.
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((tr) => tr.selectionSet || tr.docChanged)) return null;
      const found = htmlContainersKey.getState(state);
      if (!found) return null;
      const around = closedAround(found, state.selection.head);
      if (around.length === 0) return null;
      return state.tr.setMeta(htmlContainersKey, around.map((container) => ({ opener: container.opener, open: true })));
    },
    props: {
      decorations(state) {
        const found = htmlContainersKey.getState(state);
        return found && found.containers.length > 0 ? decorations(state.doc, found) : DecorationSet.empty;
      },
      // Down from the block above a closed section, or from its summary,
      // goes past it rather than into hidden text; Up from below comes back
      // to the summary.
      handleKeyDown(view, event) {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false;
        if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
        const found = htmlContainersKey.getState(view.state);
        if (!found || found.containers.length === 0) return false;
        const down = event.key === 'ArrowDown';
        if (!view.endOfTextblock(down ? 'down' : 'up')) return false;
        const here = topLevelAround(view.state.doc, view.state.selection.head);
        if (!here) return false;
        const { doc } = view.state;
        const closed = found.containers.filter((container) => !isOpen(found, container));
        const target = down
          ? closed.find((container) => container.opener === here[0] || container.opener === here[1])
          : closed.find((container) => container.closerEnd === here[0]);
        if (!target) return false;
        if (down && target.opener === here[1]) return false; // onto the summary first, as any block
        const landing = down
          ? Selection.findFrom(doc.resolve(Math.min(target.closerEnd, doc.content.size)), 1, true)
            ?? Selection.atEnd(doc)
          : Selection.near(doc.resolve(target.openerEnd - 1), -1);
        view.dispatch(view.state.tr.setSelection(landing).scrollIntoView());
        return true;
      },
    },
  });
}

/**
 * A copy of the page, with its containers as the HTML they stand for: an
 * opener, its body and its closer become one `<details open>` (open, since a
 * printed page cannot be pressed) or one `<div align>`. For export, which is
 * read from the page as drawn.
 */
export function containersAsHtml(root: HTMLElement): void {
  const doc = root.ownerDocument;
  const children = [...root.children];
  const stack: { readonly element: HTMLElement; readonly into: HTMLElement[] }[] = [];
  const place = (node: Element) => {
    const top = stack[stack.length - 1];
    if (top) top.into.push(node as HTMLElement);
  };
  for (const child of children) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.classList.contains('noto-fold-opener')) {
      const details = doc.createElement('details');
      details.setAttribute('open', '');
      const summary = doc.createElement('summary');
      summary.textContent = child.dataset.foldSummary || 'Details';
      details.append(summary);
      child.replaceWith(details);
      stack.push({ element: details, into: [] });
      continue;
    }
    if (child.classList.contains('noto-fold-closer') || (child.classList.contains('noto-align-tag') && stack.length > 0 && child.dataset.containerTag === 'closer')) {
      const done = stack.pop();
      child.remove();
      if (done) {
        done.element.append(...done.into);
        place(done.element);
      }
      continue;
    }
    if (child.classList.contains('noto-align-tag')) {
      const box = doc.createElement('div');
      box.setAttribute('align', child.dataset.align ?? 'center');
      child.replaceWith(box);
      stack.push({ element: box, into: [] });
      continue;
    }
    const ours = ['is-folded', 'noto-fold-body', 'is-fold-end', 'noto-align-body', 'is-center', 'is-right', 'is-left'];
    if (ours.some((name) => child.classList.contains(name))) {
      child.classList.remove(...ours);
      if (child.classList.length === 0) child.removeAttribute('class');
    }
    place(child);
  }
  // An opener never closed keeps what followed it, inside.
  while (stack.length > 0) {
    const done = stack.pop()!;
    done.element.append(...done.into);
    place(done.element);
  }
}
