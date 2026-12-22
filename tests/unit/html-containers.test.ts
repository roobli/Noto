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
  containersAsHtml, findContainers, findInlineSvgs, findSplitSvgs, htmlContainersKey, htmlContainersPlugin, isOpen, setOpenByDefault, summaryWords, toggleContainer,
} from '../../src/renderer/editor/noto/html-containers';
import { htmlNodeViews } from '../../src/renderer/editor/noto/html-view';
import { choosePictureSources } from '../../src/renderer/editor/noto/html-sanitize';
import { renderNotePreview } from '../../src/renderer/quick-preview-render';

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

describe('split and inline SVG drawings', () => {
  const SPLIT_SVG_NOTE = [
    '# Chart',
    '',
    'Intro.',
    '',
    '<svg viewBox="0 0 760 290" width="100%" height="290" xmlns="http://www.w3.org/2000/svg">',
    '  <rect x="0" y="0" width="760" height="290" fill="#ffffff" rx="6" />',
    '  <text x="20" y="28">Title</text>',
    '',
    '  <!-- 1 user -->',
    '  <text x="16" y="72">1 并发</text>',
    '  <rect x="130" y="50" width="17" height="12" fill="#1b7f3a" />',
    '',
    '  <!-- 64 users -->',
    '  <text x="16" y="242">64 并发</text>',
    '  <rect x="130" y="220" width="489" height="12" fill="#1b7f3a" />',
    '</svg>',
    '*数据：官方自测。*',
    '',
    'After.',
  ].join('\n');

  const SINGLE_LINE_SVG_NOTE = [
    '# Compact',
    '',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 200" width="100%"><rect x="0" y="0" width="640" height="200" fill="#fff"/><text x="20" y="40">Hi</text></svg>',
    '*数据：单行图。*',
  ].join('\n');

  it('reassembles a multi-line SVG split by blank lines while preserving the trailing caption', () => {
    const doc = docOf(SPLIT_SVG_NOTE);
    const svgs = findSplitSvgs(doc);
    expect(svgs).toHaveLength(1);
    const [svg] = svgs;
    expect(svg!.markup).toContain('<svg viewBox="0 0 760 290"');
    expect(svg!.markup).toContain('1 并发');
    expect(svg!.markup).toContain('64 并发');
    expect(svg!.markup.endsWith('</svg>')).toBe(true);
    expect(svg!.closerInlineRange).not.toBeNull();

    const place = document.createElement('div');
    document.body.append(place);
    const registry = new Set<never>();
    const state = EditorState.create({ doc, plugins: [htmlContainersPlugin()] });
    const view = new EditorView(place, {
      state,
      nodeViews: htmlNodeViews(registry, () => ({ documentDir: null, remote: false, embeds: false })),
    });

    // Rendered as one complete SVG picture when the caret is outside the SVG.
    const img = view.dom.querySelector<HTMLImageElement>('img.noto-html-svg');
    expect(img).not.toBeNull();
    const decoded = decodeURIComponent(img!.getAttribute('src') ?? '');
    expect(decoded).toContain('1 并发');
    expect(decoded).toContain('64 并发');
    expect(view.dom.querySelectorAll('.noto-svg-part').length).toBeGreaterThan(0);
    expect(view.dom.querySelectorAll('.noto-svg-inline-part').length).toBeGreaterThan(0);
    // Trailing caption after `</svg>` stays visible as italic prose.
    expect(view.dom.querySelector('em')?.textContent).toBe('数据：官方自测。');

    // Moving the caret inside the SVG expands its source blocks for editing.
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, svg!.opener + 1)));
    expect(view.dom.querySelectorAll('.noto-svg-part')).toHaveLength(0);
    expect(view.dom.querySelectorAll('.noto-svg-inline-part')).toHaveLength(0);

    // Moving the caret into the trailing caption keeps the SVG rendered above it.
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, svg!.closerEnd - 2)));
    expect(view.dom.querySelectorAll('.noto-svg-part').length).toBeGreaterThan(0);

    view.destroy();
  });

  it('renders a single-line <svg> inside a paragraph as a picture widget with its caption intact', () => {
    const doc = docOf(SINGLE_LINE_SVG_NOTE);
    const svgs = findInlineSvgs(doc);
    expect(svgs).toHaveLength(1);
    expect(svgs[0]!.markup).toContain('viewBox="0 0 640 200"');
    expect(svgs[0]!.markup).toContain('<text x="20" y="40">Hi</text>');

    const view = viewOf(SINGLE_LINE_SVG_NOTE);
    const img = view.dom.querySelector<HTMLImageElement>('.noto-svg-inline-widget img.noto-html-svg');
    expect(img).not.toBeNull();
    expect(decodeURIComponent(img!.getAttribute('src') ?? '')).toContain('Hi');
    expect(view.dom.querySelector('em')?.textContent).toBe('数据：单行图。');
    view.destroy();
  });

  it('renders both split and inline SVGs cleanly in Quick Open preview', () => {
    const splitFrag = renderNotePreview(SPLIT_SVG_NOTE, document);
    const splitImg = splitFrag.querySelector<HTMLImageElement>('img.noto-html-svg');
    expect(splitImg).not.toBeNull();
    expect(decodeURIComponent(splitImg!.getAttribute('src') ?? '')).toContain('64 并发');
    expect(splitFrag.querySelector('em')?.textContent).toBe('数据：官方自测。');

    const inlineFrag = renderNotePreview(SINGLE_LINE_SVG_NOTE, document);
    const inlineImg = inlineFrag.querySelector<HTMLImageElement>('img.noto-html-svg');
    expect(inlineImg).not.toBeNull();
    expect(decodeURIComponent(inlineImg!.getAttribute('src') ?? '')).toContain('Hi');
    expect(inlineFrag.querySelector('em')?.textContent).toBe('数据：单行图。');
  });
});
