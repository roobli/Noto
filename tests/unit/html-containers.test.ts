/**
 * @vitest-environment happy-dom
 *
 * HTML containers written the GitHub way: `<details>` or `<div align>` as an
 * opening HTML block, markdown, and a closing HTML block. Paired among the
 * top-level blocks, opened and closed as the reader's view, opened by a
 * selection that lands inside, and written to the file only by Open by
 * Default. Exported as the element itself.
 */
import { describe, expect, it } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { splitBlocks } from '../../src/shared/markdown/v3/blocks';
import { docFromSpans } from '../../src/shared/markdown/v3/pm/from-mdast';
import {
  containersAsHtml, findContainers, htmlContainersKey, htmlContainersPlugin, isOpen, setOpenByDefault, summaryWords, toggleContainer,
} from '../../src/renderer/editor/noto/html-containers';
import { choosePictureSources } from '../../src/renderer/editor/noto/html-sanitize';

const docOf = (markdown: string) => docFromSpans(splitBlocks(markdown).spans);

const NOTE = [
  '# Casebook',
  '',
  'Intro.',
  '',
  '<details>',
  '<summary>展开查看原始需求与原版长 <b>Prompt</b></summary>',
  '',
  'Rachel 的原话：',
  '',
  '> 想要一个 casebook 模版。',
  '',
  '- 新人写案例没有结构',
  '',
  '</details>',
  '',
  'After.',
  '',
].join('\n');

const viewOf = (markdown: string) => {
  const place = document.createElement('div');
  document.body.append(place);
  const state = EditorState.create({ doc: docOf(markdown), plugins: [htmlContainersPlugin()] });
  return new EditorView(place, { state });
};

describe('pairing containers', () => {
  it('pairs a split details with its closer, and reads its summary', () => {
    const doc = docOf(NOTE);
    const [found, ...rest] = findContainers(doc);
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ kind: 'details', summary: '展开查看原始需求与原版长 Prompt', openByDefault: false, depth: 0 });
    expect(found!.body).toHaveLength(3);
    expect(doc.textBetween(found!.body[0]![0], found!.body[2]![1], '|')).toBe('Rachel 的原话：|想要一个 casebook 模版。|新人写案例没有结构');
  });

  it('counts nesting, and reads open and align', () => {
    const doc = docOf('<details open>\n<summary>Outer</summary>\n\nA.\n\n<div align="center">\n\nCentred.\n\n</div>\n\n<details>\n\nInner.\n\n</details>\n\n</details>\n');
    const found = findContainers(doc);
    expect(found.map((one) => [one.kind, one.depth, one.openByDefault, one.align])).toEqual([
      ['details', 0, true, null],
      ['align', 1, true, 'center'],
      ['details', 1, false, null],
    ]);
  });

  it('leaves alone a details written whole in one block, and a closer with no opener', () => {
    expect(findContainers(docOf('<details><summary>Compact</summary>\n<p>All here.</p>\n</details>\n\n</details>\n'))).toEqual([]);
  });

  it('lets a plain div take its own closer, so it does not close a centred one early', () => {
    const doc = docOf('<div align="center">\n\n<div class="x">\n\nInner.\n\n</div>\n\nStill centred.\n\n</div>\n');
    const [found] = findContainers(doc);
    expect(found?.kind).toBe('align');
    expect(found?.body).toHaveLength(4);
  });

  it('reads a summary as words', () => {
    expect(summaryWords('A &amp; <i>B</i>&nbsp; c')).toBe('A & B c');
  });
});

describe('opening and closing', () => {
  it('starts closed without open, opens and closes as the reader asks, and writes nothing', () => {
    const view = viewOf(NOTE);
    const state = htmlContainersKey.getState(view.state)!;
    const [section] = state.containers;
    expect(isOpen(state, section!)).toBe(false);
    expect(view.dom.querySelectorAll('.is-folded')).toHaveLength(4);
    const before = view.state.doc;
    toggleContainer(view, section!.opener);
    expect(isOpen(htmlContainersKey.getState(view.state)!, section!)).toBe(true);
    expect(view.dom.querySelectorAll('.is-folded')).toHaveLength(0);
    expect(view.state.doc.eq(before)).toBe(true);
    view.destroy();
  });

  it('opens a closed section when a selection lands inside it, as Find does', () => {
    const view = viewOf(NOTE);
    const [section] = htmlContainersKey.getState(view.state)!.containers;
    const inside = section!.body[0]![0] + 2;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, inside)));
    expect(isOpen(htmlContainersKey.getState(view.state)!, section!)).toBe(true);
    view.destroy();
  });

  it('moves a caret out of a section before closing it, so it is not left in hidden text', () => {
    const view = viewOf(NOTE);
    const [section] = htmlContainersKey.getState(view.state)!.containers;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, section!.body[0]![0] + 2)));
    toggleContainer(view, section!.opener, false);
    const head = view.state.selection.head;
    expect(isOpen(htmlContainersKey.getState(view.state)!, section!)).toBe(false);
    expect(head > section!.opener && head < section!.openerEnd).toBe(true);
    view.destroy();
  });

  it("keeps the reader's choice through edits elsewhere", () => {
    const view = viewOf(NOTE);
    const [section] = htmlContainersKey.getState(view.state)!.containers;
    toggleContainer(view, section!.opener, true);
    view.dispatch(view.state.tr.insertText('More ', 1));
    const [moved] = htmlContainersKey.getState(view.state)!.containers;
    expect(isOpen(htmlContainersKey.getState(view.state)!, moved!)).toBe(true);
    view.destroy();
  });

  it('writes open into the file only through Open by Default, and takes it out again', () => {
    const view = viewOf(NOTE);
    const [section] = htmlContainersKey.getState(view.state)!.containers;
    expect(setOpenByDefault(view, section!.opener, true)).toBe(true);
    const [after] = htmlContainersKey.getState(view.state)!.containers;
    expect(view.state.doc.nodeAt(after!.opener)!.textContent).toBe('<details open>\n<summary>展开查看原始需求与原版长 <b>Prompt</b></summary>');
    expect(after!.openByDefault).toBe(true);
    expect(setOpenByDefault(view, after!.opener, false)).toBe(true);
    expect(view.state.doc.nodeAt(after!.opener)!.textContent.startsWith('<details>\n')).toBe(true);
    view.destroy();
  });
});

describe('exporting', () => {
  it('writes a section as an open details holding its body, and a centred div as itself', () => {
    const root = document.createElement('div');
    root.innerHTML = [
      '<p>Intro.</p>',
      '<div class="noto-html-block noto-fold-opener" data-fold-summary="Original"><div class="noto-fold-row">x</div></div>',
      '<p class="noto-fold-body is-folded">Body one.</p>',
      '<ul class="noto-fold-body is-folded is-fold-end"><li>Two</li></ul>',
      '<div class="noto-html-block noto-fold-closer is-folded"></div>',
      '<div class="noto-html-block noto-align-tag" data-container-tag="opener" data-align="center"></div>',
      '<h2 class="noto-align-body is-center">Centred</h2>',
      '<div class="noto-html-block noto-align-tag" data-container-tag="closer"></div>',
      '<p>After.</p>',
    ].join('');
    containersAsHtml(root);
    expect(root.innerHTML).toBe([
      '<p>Intro.</p>',
      '<details open=""><summary>Original</summary><p>Body one.</p><ul><li>Two</li></ul></details>',
      '<div align="center"><h2>Centred</h2></div>',
      '<p>After.</p>',
    ].join(''));
  });
});

describe("a picture's dark and light sources", () => {
  const picture = `<picture>
    <source media="(prefers-color-scheme: dark)" srcset="dark.png 2x">
    <source media="(prefers-color-scheme: light)" srcset="light.png">
    <img alt="logo" src="fallback.png">
  </picture>`;
  const chosen = (scheme: 'light' | 'dark') => {
    const parsed = new DOMParser().parseFromString(`<body>${picture}</body>`, 'text/html');
    choosePictureSources(parsed, scheme);
    return parsed.querySelector('img')!.getAttribute('src');
  };

  it('gives the img the source for the theme, as a browser would', () => {
    expect(chosen('dark')).toBe('dark.png');
    expect(chosen('light')).toBe('light.png');
  });
});
