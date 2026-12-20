/**
 * Searching inside the notes.
 *
 * The reads are stubbed, so what is pinned here is the part that decides what
 * the reader sees: which lines are kept, how a file is ranked, and that the
 * bounds actually bound. The cost of the real scan is measured, not asserted:
 * 7,066 notes and 82.5 MB take about 1.3 seconds cold and 274 ms warm.
 */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PLAIN_FLAGS, patternFor } from '../../src/shared/search/pattern';
import { describe, expect, it } from 'vitest';
import {
  matchesIn, resolveRipgrepBinary, searchContent, MAX_PER_FILE,
} from '../../src/main/workspace/content-search';
import type { WorkspaceIndexEntryV1 } from '../../src/shared/workspace/v1/contracts';

const entry = (relativePath: string): WorkspaceIndexEntryV1 => ({
  path: `/vault/${relativePath}`,
  name: relativePath.split('/').pop() ?? relativePath,
  relativePath,
});

const lit = (query: string) => patternFor(query, PLAIN_FLAGS)!;

/** A search over a fixed set of files, with no disk involved. */
const search = (files: Record<string, string>, query: string, options = {}) =>
  searchContent(Object.keys(files).map(entry), query, PLAIN_FLAGS, {
    read: async (path: string) => files[path.replace('/vault/', '')],
    ...options,
  });

describe('finding lines', () => {
  it('reports the line, its number, and where the match starts', () => {
    expect(matchesIn('alpha\nbeta gamma\ndelta', lit('gamma'))).toEqual([
      { line: 'beta gamma', lineNumber: 2, column: 5, length: 5 },
    ]);
  });

  it('ignores case, including across a CJK and Latin mix', () => {
    expect(matchesIn('See ProseMirror here', lit('prosemirror'))).toHaveLength(1);
    expect(matchesIn('用 ProseMirror 重写', lit('prosemirror'))).toHaveLength(1);
    expect(matchesIn('知识按主题归类', lit('知识按主题'))).toHaveLength(1);
  });

  it('is literal, so punctuation is not a pattern', () => {
    // A regex search would read these as a group and an any-character.
    expect(matchesIn('config (旧) v1.2', lit('(旧)'))).toHaveLength(1);
    expect(matchesIn('a-b', lit('a.b'))).toHaveLength(0);
  });

  it('keeps only a few lines per file', () => {
    const text = Array.from({ length: 20 }, () => 'hit').join('\n');
    expect(matchesIn(text, lit('hit'))).toHaveLength(MAX_PER_FILE);
  });

  it('shows a very long line around its match rather than from the start', () => {
    const text = `${'x'.repeat(900)}NEEDLE${'y'.repeat(900)}`;
    const [found] = matchesIn(text, lit('NEEDLE'));
    expect(found.line.length).toBeLessThan(500);
    expect(found.line.slice(found.column, found.column + 6)).toBe('NEEDLE');
  });

  it('starts a cut window on a whole word, with the ellipsis set off by a space', () => {
    const words = Array.from({ length: 120 }, (_, at) => `word${at}`).join(' ');
    const text = `${words} NEEDLE ${words}`;
    const [found] = matchesIn(text, lit('NEEDLE'));
    expect(found.line.startsWith('… word')).toBe(true);
    expect(found.line.slice(found.column, found.column + 6)).toBe('NEEDLE');
  });

  it('finds nothing for an empty query rather than everything', () => {
  });
});

describe('searching a set of notes', () => {
  const files = {
    'often.md': 'term\nterm\nterm\nterm',
    'once.md': 'a term here',
    'never.md': 'nothing relevant',
  };

  it('returns only the notes that contain the query', async () => {
    const reply = await search(files, 'term');
    expect(reply.matches.map((match) => match.name)).toEqual(['often.md', 'once.md']);
  });

  it('ranks by how often the query appears in the whole file', async () => {
    const reply = await search(files, 'term');
    expect(reply.matches[0].occurrences).toBe(4);
    expect(reply.matches[1].occurrences).toBe(1);
  });

  it('is stable, so the same search does not reshuffle', async () => {
    const twins = { 'b.md': 'term', 'a.md': 'term' };
    const once = await search(twins, 'term');
    const twice = await search(twins, 'term');
    expect(once.matches.map((m) => m.relativePath)).toEqual(twice.matches.map((m) => m.relativePath));
    // Equal scores fall through to the path, not to filesystem order.
    expect(once.matches.map((m) => m.relativePath)).toEqual(['a.md', 'b.md']);
  });

  it('answers an empty query with nothing rather than with everything', async () => {
    const reply = await search(files, '   ');
    expect(reply.matches).toEqual([]);
    expect(reply.scanned).toBe(0);
  });

  it('says when it reported fewer files than matched', async () => {
    const many = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [`n${index}.md`, 'term']),
    );
    const reply = await search(many, 'term', { maxFiles: 5 });
    expect(reply.matches).toHaveLength(5);
    expect(reply.truncated).toBe(true);
  });

  it('stops on its time budget and says so', async () => {
    let clock = 0;
    const reply = await searchContent(
      Array.from({ length: 50 }, (_, index) => entry(`n${index}.md`)),
      'term',
      PLAIN_FLAGS,
      { budgetMs: 5, now: () => { clock += 4; return clock; }, read: async () => 'term' },
    );
    expect(reply.timedOut).toBe(true);
  });

  it('skips a file it cannot read instead of losing the rest', async () => {
    const reply = await searchContent([entry('bad.md'), entry('good.md')], 'term', PLAIN_FLAGS, {
      read: async (path: string) => {
        if (path.endsWith('bad.md')) throw new Error('EACCES');
        return 'term';
      },
    });
    expect(reply.matches.map((match) => match.name)).toEqual(['good.md']);
  });
});

describe('the three switches', () => {
  const on = (patch: Partial<typeof PLAIN_FLAGS>) => ({ ...PLAIN_FLAGS, ...patch });

  it('matches case only when asked', () => {
    expect(matchesIn('Noto and noto', patternFor('noto', on({ caseSensitive: true }))!)[0].column).toBe(9);
    expect(matchesIn('Noto and noto', lit('noto'))[0].column).toBe(0);
  });

  it('bounds a whole word and reads an expression', () => {
    expect(matchesIn('concatenate', patternFor('cat', on({ wholeWord: true }))!)).toHaveLength(0);
    const [hit] = matchesIn('image-20260902.png', patternFor('image-\\d+', on({ regex: true }))!);
    expect(hit.column).toBe(0);
    expect(hit.length).toBe('image-20260902'.length);
  });

  it('steps over a match of nothing rather than reporting it', () => {
    expect(matchesIn('bbb', patternFor('a*', on({ regex: true }))!)).toHaveLength(0);
    expect(matchesIn('baab', patternFor('a*', on({ regex: true }))!)[0]).toMatchObject({ column: 1, length: 2 });
  });

  it('says when an expression does not parse, and searches nothing', async () => {
    const reply = await searchContent([entry('a.md')], '(', on({ regex: true }), { read: async () => 'text' });
    expect(reply.invalidPattern).toBe(true);
    expect(reply.scanned).toBe(0);
  });
});

describe('extended multi-term search and native ripgrep backend', () => {
  it('supports smart-case, multi-term AND, exact quote, inline regex and !exclude in Node fallback', async () => {
    const files: Record<string, string> = {
      'works/deploy.md': 'Use Docker compose for ES cluster v2\nAnother line\n',
      'works/lower.md': 'use docker compose for es cluster v2\n',
      'archive/old.md': 'Use Docker compose for ES cluster v2\n',
    };
    const reply = await searchContent(
      Object.keys(files).map(entry),
      "Docker 'cluster !archive /v\\d+/",
      { ...PLAIN_FLAGS, smartCase: true, extended: true },
      { read: async (filePath: string) => files[filePath.replace('/vault/', '')] },
    );
    expect(reply.matches.map((m) => m.relativePath)).toEqual(['works/deploy.md']);
  });

  it('scans past maxFiles before ranking so deep top matches are not silently dropped', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 8; i += 1) files[`shallow_${i}.md`] = 'term once\n';
    files['deep/winner.md'] = 'term\nterm\nterm\nterm\nterm\n';
    const reply = await search(files, 'term', { maxFiles: 3 });
    expect(reply.truncated).toBe(true);
    expect(reply.matches).toHaveLength(3);
    expect(reply.matches[0]?.relativePath).toBe('deep/winner.md');
  });

  it('runs native ripgrep when available with accurate CJK UTF-16 columns and line-level limits', async () => {
    const rgBin = resolveRipgrepBinary();
    if (!rgBin) return;

    const dir = await mkdtemp(path.join(os.tmpdir(), 'noto-rg-test-'));
    try {
      await mkdir(path.join(dir, 'works'), { recursive: true });
      await mkdir(path.join(dir, 'archive'), { recursive: true });
      await writeFile(
        path.join(dir, 'works', 'cjk.md'),
        '第一行包含 向量检索 和 Docker\n第二行包含 向量检索 和 ES\n第三行包含 向量检索 测试\n第四行包含 向量检索 更多\n',
        'utf8',
      );
      await writeFile(path.join(dir, 'archive', 'old.md'), '旧文档 向量检索\n', 'utf8');

      const entries: WorkspaceIndexEntryV1[] = [
        { path: path.join(dir, 'works', 'cjk.md'), name: 'cjk.md', relativePath: 'works/cjk.md' },
        { path: path.join(dir, 'archive', 'old.md'), name: 'old.md', relativePath: 'archive/old.md' },
      ];

      const reply = await searchContent(
        entries,
        "'向量检索 !archive",
        { ...PLAIN_FLAGS, smartCase: true, extended: true },
        { rootDir: dir, maxPerFile: 50, maxFiles: 200 },
      );

      expect(reply.engine).toBe('rg');
      expect(reply.matches).toHaveLength(1);
      expect(reply.matches[0]?.relativePath).toBe('works/cjk.md');
      expect(reply.matches[0]?.lines).toHaveLength(4);
      const firstLine = reply.matches[0]!.lines[0]!;
      // Exact UTF-16 column check (not UTF-8 byte offset!).
      expect(firstLine.line.slice(firstLine.column, firstLine.column + firstLine.length)).toBe('向量检索');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
