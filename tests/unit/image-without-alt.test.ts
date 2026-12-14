import type { PhrasingContent } from 'mdast';
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../../src/shared/markdown/v3/syntax';
import { notoSchema } from '../../src/shared/markdown/v3/pm/schema';
import { blockToMarkdown } from '../../src/shared/markdown/v3/pm/to-mdast';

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
