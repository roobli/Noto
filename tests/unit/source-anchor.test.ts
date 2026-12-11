/**
 * The caret crossing between the rendered note and Source Code Mode.
 *
 * Each case is a block as the editor holds it (its text nodes run together)
 * and as it is written. A point is taken across and back again, and must
 * land on the same character, at the same side of a run's edge.
 */
import { describe, expect, it } from 'vitest';
import { renderedOffsetFor, sourceOffsetFor } from '../../src/renderer/source-anchor';

const across = (rendered: string, source: string, at: number, leans: 'back' | 'forward' = 'back') =>
  sourceOffsetFor(rendered, source, at, leans);
const marked = (source: string, at: number) => `${source.slice(0, at)}|${source.slice(at)}`;

describe('rendered to source', () => {
  it('steps over a heading marker', () => {
    expect(marked('# Title here', across('Title here', '# Title here', 5))).toBe('# Title| here');
  });

  it('puts a caret at a mark edge on the side it leaned to', () => {
    const source = 'Some **bold** text';
    expect(marked(source, across('Some bold text', source, 5, 'back'))).toBe('Some |**bold** text');
    expect(marked(source, across('Some bold text', source, 5, 'forward'))).toBe('Some **|bold** text');
  });

  it('tells the end of one list item from the start of the next', () => {
    const source = '- one\n- two';
    expect(marked(source, across('onetwo', source, 3, 'back'))).toBe('- one|\n- two');
    expect(marked(source, across('onetwo', source, 3, 'forward'))).toBe('- one\n- |two');
  });

  it('finds a table cell past the delimiter row', () => {
    const source = '| a | b |\n| --- | --- |\n| c | d |';
    expect(marked(source, across('abcd', source, 3))).toBe('| a | b |\n| --- | --- |\n| c| | d |');
  });

  it('does not match code against a fence language tag', () => {
    const source = '```python\nprint(1)\n```';
    expect(marked(source, across('print(1)', source, 0, 'forward'))).toBe('```python\n|print(1)\n```');
    expect(marked(source, across('print(1)', source, 5))).toBe('```python\nprint|(1)\n```');
  });

  it('gets past a link address to the words after it', () => {
    const source = 'see [the docs](https://noto.example/now) now here';
    expect(marked(source, across('see the docs now here', source, 16))).toBe('see [the docs](https://noto.example/now) now| here');
  });

  it('keeps CJK text and a wiki link character for character', () => {
    const source = '这是**重点**和 [[a|b]] 内容';
    expect(marked(source, across('这是重点和 [[a|b]] 内容', source, 4))).toBe('这是**重点|**和 [[a|b]] 内容');
    expect(marked(source, across('这是重点和 [[a|b]] 内容', source, 13))).toBe('这是**重点**和 [[a|b]]| 内容');
  });

  it('puts the caret of an empty block at the end of its marker', () => {
    expect(across('', '## ', 0, 'forward')).toBe(2);
  });
});

describe('source to rendered', () => {
  it('reads a caret inside markup as at the character it stands before', () => {
    expect(renderedOffsetFor('Some bold text', 'Some **bold** text', 6)).toEqual({ at: 5, leans: 'back' });
    expect(renderedOffsetFor('Some bold text', 'Some **bold** text', 9)).toEqual({ at: 7, leans: 'back' });
  });

  it('moves a caret after a line break to the next item', () => {
    expect(renderedOffsetFor('onetwo', '- one\n- two', 5)).toEqual({ at: 3, leans: 'back' });
    expect(renderedOffsetFor('onetwo', '- one\n- two', 6)).toEqual({ at: 3, leans: 'forward' });
    expect(renderedOffsetFor('onetwo', '- one\n- two', 8)).toEqual({ at: 3, leans: 'forward' });
  });

  it('starts and ends at the block edges', () => {
    expect(renderedOffsetFor('Title', '# Title', 0)).toEqual({ at: 0, leans: 'forward' });
    expect(renderedOffsetFor('Title', '# Title', 7)).toEqual({ at: 5, leans: 'back' });
  });

  it('comes back to the same place it left', () => {
    const cases: Array<[string, string]> = [
      ['Some bold text', 'Some **bold** text'],
      ['onetwothree', '- one\n- two\n  - three'],
      ['这是重点和 [[a|b]] 内容', '这是**重点**和 [[a|b]] 内容'],
      ['print(1)\nx = 2', '```python\nprint(1)\nx = 2\n```'],
    ];
    for (const [rendered, source] of cases) {
      for (let at = 0; at <= rendered.length; at += 1) {
        for (const leans of ['back', 'forward'] as const) {
          const there = sourceOffsetFor(rendered, source, at, leans);
          const back = renderedOffsetFor(rendered, source, there);
          expect(back.at, `${rendered} @${at} ${leans}`).toBe(at);
        }
      }
    }
  });
});
