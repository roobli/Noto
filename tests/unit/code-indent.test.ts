import { describe, expect, it } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import { splitBlocks } from '../../src/shared/markdown/v3/blocks';
import { docFromSpans } from '../../src/shared/markdown/v3/pm/from-mdast';
import { blockToMarkdown } from '../../src/shared/markdown/v3/pm/to-mdast';
import { indentCodeText, indentInCodeBlock, resolveCodeIndent } from '../../src/renderer/editor/noto/code-indent';

describe('resolveCodeIndent', () => {
  it('detects 2-space, 4-space, and tab-led blocks, with language-aware fallback on unindented blocks', () => {
    expect(resolveCodeIndent('if (ok) {\n  run();\n}')).toEqual({ insert: '  ', stepColumns: 2 });
    expect(resolveCodeIndent('def f():\n    return 1')).toEqual({ insert: '    ', stepColumns: 4 });
    expect(resolveCodeIndent('func main() {\n\tfmt.Println(1)\n}')).toEqual({ insert: '\t', stepColumns: 4 });

    // Unindented fallback respects language convention
    expect(resolveCodeIndent('x = 1', 'python')).toEqual({ insert: '    ', stepColumns: 4 });
    expect(resolveCodeIndent('package main', 'go')).toEqual({ insert: '\t', stepColumns: 4 });
    expect(resolveCodeIndent('const x = 1;', 'ts')).toEqual({ insert: '  ', stepColumns: 2 });
  });
});

describe('indentCodeText', () => {
  it('batch-indents and batch-outdents multiple selected lines while keeping selection over them', () => {
    const src = 'function demo() {\n  const a = 1;\n  const b = 2;\n}';
    const from = src.indexOf('const a');
    const to = src.indexOf('2;') + 2;

    // First Tab indents both selected lines by 2 spaces
    const step1 = indentCodeText(src, from, to, false, 'ts');
    expect(step1.text).toBe('function demo() {\n    const a = 1;\n    const b = 2;\n}');
    expect(step1.text.slice(step1.from, step1.to)).toBe('const a = 1;\n    const b = 2;');

    // Second Tab on the preserved selection indents again cleanly
    const step2 = indentCodeText(step1.text, step1.from, step1.to, false, 'ts');
    expect(step2.text).toBe('function demo() {\n      const a = 1;\n      const b = 2;\n}');

    // Shift-Tab twice brings it right back to the original text and selection!
    const back1 = indentCodeText(step2.text, step2.from, step2.to, true, 'ts');
    const back2 = indentCodeText(back1.text, back1.from, back1.to, true, 'ts');
    expect(back2.text).toBe(src);
    expect(back2.from).toBe(from);
    expect(back2.to).toBe(to);
  });

  it('excludes a trailing line when selection ends right after a newline (column 0 of next line)', () => {
    const src = 'one\ntwo\nthree';
    // Selecting `one\ntwo\n` ends at index 8 (column 0 of `three`)
    const step = indentCodeText(src, 0, 8, false, 'yaml');
    expect(step.text).toBe('  one\n  two\nthree');
  });

  it('skips blank lines during multi-line indent so no trailing whitespace is added', () => {
    const src = 'a = 1\n\nb = 2';
    const step = indentCodeText(src, 0, src.length, false, 'python');
    expect(step.text).toBe('    a = 1\n\n    b = 2');
  });

  it('inserts to the next tab stop on collapsed caret Tab and outdents the line on collapsed Shift-Tab', () => {
    const inserted = indentCodeText('  hello', 2, 2, false, 'ts');
    expect(inserted).toEqual({ text: '    hello', from: 4, to: 4 });

    const outdented = indentCodeText('    hello', 6, 6, true, 'ts');
    expect(outdented).toEqual({ text: '  hello', from: 4, to: 4 });

    // Unindented Shift-Tab is a safe no-op
    const noop = indentCodeText('hello', 2, 2, true, 'ts');
    expect(noop).toEqual({ text: 'hello', from: 2, to: 2 });
  });
});

describe('indentInCodeBlock ProseMirror command', () => {
  it('indents and outdents inside a code_block, preserves reversed selection direction, and yields outside code blocks', () => {
    const md = '```python\ndef run():\n    x = 1\n    y = 2\n```';
    let state = EditorState.create({ doc: docFromSpans(splitBlocks(md).spans) });
    const text = state.doc.firstChild!.textContent;
    const startOffset = 1 + text.indexOf('x = 1');
    const endOffset = 1 + text.indexOf('y = 2') + 5;

    // Reversed selection (`anchor > head`, as when dragging upwards)
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, endOffset, startOffset)));

    expect(indentInCodeBlock(false)(state, (tr) => { state = state.apply(tr); })).toBe(true);
    expect(blockToMarkdown(state.doc.firstChild!)).toBe('```python\ndef run():\n        x = 1\n        y = 2\n```');
    expect(state.selection.anchor).toBeGreaterThan(state.selection.head);

    expect(indentInCodeBlock(true)(state, (tr) => { state = state.apply(tr); })).toBe(true);
    expect(blockToMarkdown(state.doc.firstChild!)).toBe(md);

    // Declines on a plain paragraph so list/table Tab handlers still run
    const paraState = EditorState.create({ doc: docFromSpans(splitBlocks('Plain paragraph.').spans) });
    expect(indentInCodeBlock(false)(paraState)).toBe(false);
  });
});
