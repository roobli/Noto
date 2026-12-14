import type { PhrasingContent } from 'mdast';
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../../src/shared/markdown/v3/syntax';
import { notoSchema } from '../../src/shared/markdown/v3/pm/schema';
import { blockToMarkdown } from '../../src/shared/markdown/v3/pm/to-mdast';
import { docFromSpans } from '../../src/shared/markdown/v3/pm/from-mdast';
import { enrichSpansInRange } from '../../src/shared/markdown/v3/roobli-md-adapter';
import { splitBlocks } from '../../src/shared/markdown/v3/blocks';

const image = (attrs: Record<string, unknown> = {}) =>
  notoSchema.nodes.image!.create({ src: 'https://example.com/a.png?x=1&y=2', ...attrs });
const paragraph = (...nodes: ReturnType<typeof image>[]) => blockToMarkdown(notoSchema.nodes.paragraph!.create(null, nodes));

/*
 * A picture pasted from a web page often has no alt. Writing the block it is
 * in threw, so the note could not be saved, and Source Code Mode, which
 * writes the note while it renders, took the whole window down (2026-12-14).
 */
describe('an image with no alt', () => {
  it('is written with empty brackets', () => {
    expect(paragraph(image())).toBe('![](https://example.com/a.png?x=1&y=2)');
  });

  it('is written as a reference', () => {
    expect(paragraph(image({ referenceType: 'full', identifier: 'pic', label: 'pic' }))).toBe('![][pic]');
  });

  it('is written inside a link, picture and reference alike', () => {
    const linked = (child: PhrasingContent) => renderMarkdown({ type: 'link', url: 'https://example.com/post', children: [child] }).trimEnd();
    expect(linked({ type: 'image', url: 'a.png', alt: null })).toBe('[![](a.png)](https://example.com/post)');
    expect(linked({ type: 'imageReference', referenceType: 'full', identifier: 'pic', label: 'pic', alt: null })).toBe('[![][pic]](https://example.com/post)');
  });
});

/*
 * A link was kept on words only, so `[![badge](b.svg)](url)` was saved as
 * `![badge](b.svg)` the first time its paragraph was edited.
 */
describe('a link round something that is not text', () => {
  /** The first block as the editor holds it, written as an edit to it would be. */
  const rewritten = (source: string) => {
    const text = `${source}\n\n[pic]: i.png\n[to]: https://example.com/r\n`;
    const spans = splitBlocks(text).spans;
    return blockToMarkdown(docFromSpans(enrichSpansInRange(spans, text, { from: 0, to: spans.length })).child(0));
  };

  for (const source of [
    '[![badge](b.svg)](https://example.com/p)',
    '[![](b.svg)](https://example.com/p "title")',
    '[![badge][pic]](https://example.com/p)',
    '[![badge](b.svg)][to]',
    '[![a](1.svg)](https://example.com/1) [![b](2.svg)](https://example.com/2)',
    'See [![badge](b.svg) and **bold** words](https://example.com/p) here',
    '[$x^2$](https://example.com/p)',
    '[$x^2$ rule](https://example.com/p)',
    '[<img src="a.png" width="20">](https://example.com/p)',
    '[press <kbd>K</kbd> now](https://example.com/p)',
    '### [![badge](b.svg)](https://example.com/p) Title',
  ]) it(source, () => { expect(rewritten(source)).toBe(source); });

  it('in a table cell', () => {
    expect(rewritten('| [![a](1.svg)](u) | b |\n| --- | --- |\n| [$x$](u) | y |'))
      .toBe('| [![a](1.svg)](u) | b |\n| --- | --- |\n| [$x$](u) | y |');
  });
});
