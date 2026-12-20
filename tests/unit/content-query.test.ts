import { describe, expect, it } from 'vitest';
import {
  lineMatchesQuery,
  parseContentQuery,
  splitTwoStage,
  type ContentSearchFlags,
} from '../../src/shared/search/content-query';

const SMART_EXTENDED: ContentSearchFlags = {
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  smartCase: true,
  extended: true,
};

describe('two-stage `:Rg` split', () => {
  it('splits on whitespace-delimited `--`', () => {
    expect(splitTwoStage("kestrel -- 'jobs !old")).toEqual({
      primary: 'kestrel',
      filter: "'jobs !old",
      staged: true,
    });
    expect(splitTwoStage('kestrel --')).toEqual({
      primary: 'kestrel',
      filter: '',
      staged: true,
    });
    expect(splitTwoStage('foo--bar')).toEqual({
      primary: 'foo--bar',
      filter: '',
      staged: false,
    });
  });
});

describe('extended content query parsing', () => {
  it('parses multi-word AND, quoted phrases, exact literals, excludes and inline regex', () => {
    const parsed = parseContentQuery(`'rg "hello world" !archive /v\\d+/`, SMART_EXTENDED);
    expect(parsed.invalidPattern).toBe(false);
    expect(parsed.positive.map((t) => [t.kind, t.value])).toEqual([
      ['exact', 'rg'],
      ['exact', 'hello world'],
      ['regex', 'v\\d+'],
    ]);
    expect(parsed.negated.map((t) => [t.kind, t.value])).toEqual([
      ['exact', 'archive'],
    ]);
    // Longest literal term is picked as the ripgrep anchor.
    expect(parsed.anchor?.value).toBe('hello world');
  });

  it('applies smart-case per term', () => {
    const parsed = parseContentQuery('Docker deploy', SMART_EXTENDED);
    expect(parsed.positive[0]?.caseSensitive).toBe(true);
    expect(parsed.positive[1]?.caseSensitive).toBe(false);
  });

  it('matches secondary positive terms in line or path and rejects excluded lines/paths', () => {
    const parsed = parseContentQuery('kestrel jobs !archive', SMART_EXTENDED);
    expect(lineMatchesQuery('The kestrel plan', 'works/jobs/hiring.md', parsed)).not.toBeNull();
    expect(lineMatchesQuery('The kestrel plan', 'works/other.md', parsed)).toBeNull();
    expect(lineMatchesQuery('The kestrel jobs plan', 'archive/old.md', parsed)).toBeNull();
    expect(lineMatchesQuery('The kestrel jobs archive note', 'works/plan.md', parsed)).toBeNull();
  });

  it('reports invalid inline regexes cleanly', () => {
    const parsed = parseContentQuery('/(unclosed/', SMART_EXTENDED);
    expect(parsed.invalidPattern).toBe(true);
  });
});
