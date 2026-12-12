/**
 * A wiki link's label pipe in a table cell.
 *
 * GFM ends a cell at every bare pipe, so `[[target|label]]` in a row came
 * apart into two cells: the row grew a column and one cell started with
 * `label]]`. A vault writes links that way in tables, and the escaped form,
 * `[[target\|label]]`, is the same link. Both read as one cell, and an edited
 * table writes the escaped one, which GitHub, Typora and Obsidian also keep
 * in one cell.
 */

import { describe, expect, it } from 'vitest';
import { splitBlocks } from '../../src/shared/markdown/v3/blocks';
import { docFromSpans } from '../../src/shared/markdown/v3/pm/from-mdast';
import { parseMarkdown, renderMarkdown } from '../../src/shared/markdown/v3/syntax';
import { splitTableRow } from '../../src/shared/markdown/v3/table-row';
import { alignTableMarkdown } from '../../src/shared/markdown/v3/table-align';
import { tableRowChanges } from '../../src/renderer/editor/noto/git-table-rows';
import { findWikiLinks } from '../../src/renderer/editor/noto/wiki-link-plugin';

const ROW = '| **M-6** | 无一次性邮箱拦截 | 结合 [[../a/2026_12_07_x|12-07 薅羊毛排查]]：在 `p` 透传 IP |';
const TABLE = `| 编号 | 问题 | 做法 |\n| --- | --- | --- |\n${ROW}`;

const cellsOf = (markdown: string): string[][] => {
  const table = docFromSpans(splitBlocks(markdown).spans).firstChild!;
  expect(table.type.name).toBe('table');
  const rows: string[][] = [];
  table.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => cells.push(cell.textContent));
    rows.push(cells);
  });
  return rows;
};

describe('a table row with a wiki link in it', () => {
  it('splits around the link, escapes and code spans', () => {
    expect(splitTableRow('| a | [[x|y]] | `c|d` | e \\| f |')).toEqual(['a', '[[x|y]]', '`c|d`', 'e \\| f']);
    expect(splitTableRow('a | [[x\\|y]] | z \\|')).toEqual(['a', '[[x\\|y]]', 'z \\|']);
    // Brackets that do not close on the line are text, and the pipe after them divides.
    expect(splitTableRow('| [[open | shut |')).toEqual(['[[open', 'shut']);
  });

  it('reads as one cell in the editor, written bare or escaped, and as the same link', () => {
    expect(cellsOf(TABLE)[1]).toEqual(['M-6', '无一次性邮箱拦截', '结合 [[../a/2026_12_07_x|12-07 薅羊毛排查]]：在 p 透传 IP']);
    // The editor keeps a wiki link's text as written, backslash and all, so it is saved byte for byte.
    const escaped = cellsOf(TABLE.replace('x|12', 'x\\|12'))[1]!;
    expect(escaped).toHaveLength(3);
    const [bare] = findWikiLinks(cellsOf(TABLE)[1]![2]!, 0);
    const [written] = findWikiLinks(escaped[2]!, 0);
    expect([written!.target, written!.label]).toEqual([bare!.target, bare!.label]);
    expect([bare!.target, bare!.label]).toEqual(['../a/2026_12_07_x', '12-07 薅羊毛排查']);
    // The backslash is hidden with the pipe, and only the label shows.
    expect(escaped[2]!.slice(written!.linkFrom, written!.linkTo)).toBe('12-07 薅羊毛排查');
  });

  it('reads as one cell where the fast path declines and micromark reads the table', () => {
    // A footnote reference sends the table to micromark.
    const slow = `| a | b |\n| --- | --- |\n| [[p|q]][^1] | z |\n\n[^1]: note`;
    const root = parseMarkdown(slow);
    const row = (root.children[0] as { children: { children: { children: { value?: string; type: string }[] }[] }[] }).children[1]!;
    expect(row.children).toHaveLength(2);
    expect(row.children[0]!.children[0]!.value).toBe('[[p|q]]');
  });

  it('is written back escaped once the table is edited, and stays so', () => {
    for (const source of [TABLE, TABLE.replace('x|12', 'x\\|12')]) {
      const written = renderMarkdown(parseMarkdown(source).children[0]!).trim().split('\n')[2];
      expect(written).toContain('[[../a/2026_12_07_x\\|12-07 薅羊毛排查]]');
      const again = renderMarkdown(parseMarkdown(renderMarkdown(parseMarkdown(source).children[0]!)).children[0]!);
      expect(again.trim().split('\n')[2]).toBe(written);
    }
  });

  it('leaves a link outside a table unescaped', () => {
    expect(renderMarkdown(parseMarkdown('See [[a|b]] here.').children[0]!).trim()).toBe('See [[a|b]] here.');
  });

  it('reads a text that already holds the stand-in character as it always did', () => {
    const root = parseMarkdown('| a | b |\n| --- | --- |\n|  [[p|q]] | z |');
    const row = (root.children[0] as { children: { children: unknown[] }[] }).children[1]!;
    expect(row.children).toHaveLength(3);
  });

  it('lines up as one column in Prettify Table, and marks its row in the gutter', () => {
    const aligned = alignTableMarkdown(TABLE).split('\n');
    expect(aligned[2]!.split(/(?<!\\)\|(?![^[]*\]\])/).length).toBe(aligned[0]!.split('|').length);
    const changes = tableRowChanges(TABLE, TABLE.replace('IP', 'IPs'));
    expect(changes?.rows).toEqual(['same', 'modified']);
  });
});
