/**
 * What changed at each git scope, and a note's two texts at one of them.
 *
 * The parsers against git's own output shapes, then the reader against a
 * real repository with the system git, as the tree's marks are tested: a
 * note with one edit staged and another not, an untracked note, a staged
 * deletion, two commits to step back through, and a note outside the open
 * folder that must never be listed.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { systemGit } from '../../src/main/workspace/git-marks';
import { GitScopeReader, PLUMBING, parseNameStatus, parseNumstat, parseStages } from '../../src/main/workspace/git-scope';

describe('what a repository may not choose', () => {
  it('turns off fsmonitor and the signature check, which would run a program the repository names', () => {
    expect(PLUMBING.join(' ')).toContain('-c core.fsmonitor=false');
    expect(PLUMBING.join(' ')).toContain('-c log.showSignature=false');
  });
});

describe('reading git output', () => {
  it('splits each file into its staged and unstaged halves', () => {
    const output = [
      '1 MM N... 100644 100644 100644 aaa bbb notes/both.md',
      '1 A. N... 000000 100644 100644 000 ccc notes/added.md',
      '1 .D N... 100644 100644 000000 ddd ddd notes/gone.md',
      '? notes/new file.md',
      'u UU N... 100644 100644 100644 100644 e f g notes/conflict.md',
      '',
    ].join('\0');
    expect(parseStages(output)).toEqual([
      { path: 'notes/both.md', change: 'modified', staged: 'modified', unstaged: 'modified' },
      { path: 'notes/added.md', change: 'new', staged: 'new', unstaged: null },
      { path: 'notes/gone.md', change: 'deleted', staged: null, unstaged: 'deleted' },
      { path: 'notes/new file.md', change: 'new', staged: null, unstaged: 'new' },
      { path: 'notes/conflict.md', change: 'modified', staged: 'modified', unstaged: 'modified' },
    ]);
  });

  it('reads lines added and removed, and a binary file as uncounted', () => {
    const stats = parseNumstat('3\t1\tnotes/a.md\0-\t-\tpicture.png\0');
    expect(stats.get('notes/a.md')).toEqual({ added: 3, removed: 1 });
    expect(stats.get('picture.png')).toEqual({ added: null, removed: null });
  });

  it('reads what happened to each path', () => {
    expect([...parseNameStatus('M\0a.md\0A\0b.md\0D\0c.md\0')]).toEqual([
      ['a.md', 'modified'], ['b.md', 'new'], ['c.md', 'deleted'],
    ]);
  });
});

const hasGit = (() => {
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; }
})();

describe.skipIf(!hasGit)('the scopes of a real repository', () => {
  const top = realpathSync(mkdtempSync(path.join(tmpdir(), 'noto-git-scope-')));
  const vault = path.join(top, 'vault');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: top, stdio: 'pipe' });
  const write = (relative: string, text: string) => {
    mkdirSync(path.dirname(path.join(top, relative)), { recursive: true });
    writeFileSync(path.join(top, relative), text);
  };
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  write('vault/plan.md', 'One.\nTwo.\n');
  write('vault/old.md', 'Old.\n');
  write('elsewhere.md', 'Outside the vault.\n');
  git('add', '.');
  git('commit', '-qm', 'first');
  write('vault/plan.md', 'One.\nTwo.\nThree.\n');
  write('vault/sub/added.md', 'Added.\n');
  git('add', '.');
  git('commit', '-qm', 'second', '-m', 'The body,\nas written.\n\n  Indented, kept.');
  // Staged: a line in plan.md and old.md deleted. Unstaged: another line in
  // plan.md, an untracked note, and a change outside the vault.
  write('vault/plan.md', 'One, staged.\nTwo.\nThree.\n');
  git('add', 'vault/plan.md');
  git('rm', '-q', 'vault/old.md');
  write('vault/plan.md', 'One, staged.\nTwo.\nThree, not staged.\n');
  write('vault/fresh.md', 'Fresh.\nNotes.\n');
  write('elsewhere.md', 'Changed outside.\n');
  const reader = new GitScopeReader(async () => systemGit('git'), (relative) => relative.endsWith('.md'));
  const at = (relative: string) => path.join(vault, ...relative.split('/'));
  const rows = (files: readonly { path: string; change: string; added: number | null; removed: number | null }[]) =>
    files.map((file) => [path.relative(vault, file.path).split(path.sep).join('/'), file.change, file.added, file.removed]).sort();
  afterAll(() => rmSync(top, { recursive: true, force: true }));

  it('lists everything uncommitted, with a part-staged note marked as both', async () => {
    const reply = await reader.files(vault, 'all', 0);
    expect(reply.state).toBe('ok');
    expect(rows(reply.files)).toEqual([
      ['fresh.md', 'new', 2, 0],
      ['old.md', 'deleted', 0, 1],
      ['plan.md', 'modified', 2, 2],
    ]);
    const plan = reply.files.find((file) => file.path === at('plan.md'))!;
    expect([plan.staged, plan.unstaged]).toEqual([true, true]);
  });

  it('lists what is staged and what is not, each with its own counts', async () => {
    expect(rows((await reader.files(vault, 'staged', 0)).files)).toEqual([
      ['old.md', 'deleted', 0, 1],
      ['plan.md', 'modified', 1, 1],
    ]);
    expect(rows((await reader.files(vault, 'unstaged', 0)).files)).toEqual([
      ['fresh.md', 'new', 2, 0],
      ['plan.md', 'modified', 1, 1],
    ]);
  });

  it('steps back through the commits that touched the folder', async () => {
    const last = await reader.files(vault, 'commit', 0);
    expect(last.commit?.subject).toBe('second');
    // The message as written, line breaks and indent kept.
    expect(last.commit?.body).toBe('The body,\nas written.\n\n  Indented, kept.');
    expect(last.commit?.merge).toBe(false);
    expect(last.more).toBe(true);
    // Where it stands, and the ones round it to go to by name.
    expect(last.total).toBe(2);
    expect(last.nearby.map((entry) => [entry.back, entry.subject])).toEqual([[0, 'second'], [1, 'first']]);
    expect(rows(last.files)).toEqual([['plan.md', 'modified', 1, 0], ['sub/added.md', 'new', 1, 0]]);
    const first = await reader.files(vault, 'commit', 1);
    expect(first.commit?.subject).toBe('first');
    expect(first.commit?.parent).toBeNull();
    expect(first.commit?.body).toBe('');
    expect(first.more).toBe(false);
    expect(first.total).toBe(2);
    expect(rows(first.files)).toEqual([['old.md', 'new', 1, 0], ['plan.md', 'new', 2, 0]]);
    expect((await reader.files(vault, 'commit', 2)).commit).toBeNull();
  });

  it('reads a log whose body holds anything, the field separator included', async () => {
    const { parseLog } = await import('../../src/main/workspace/git-scope');
    const hash = 'a'.repeat(40);
    const entries = parseLog([`${hash}\x1faaaaaaa\x1fMe\x1f2026-12-11T08:00:00+08:00\x1f${'b'.repeat(40)} ${'c'.repeat(40)}\x1fMerge it\x1fline one\x1fstill the body\n\n`, ''].join('\0'));
    expect(entries).toEqual([{
      hash, short: 'aaaaaaa', author: 'Me', date: '2026-12-11T08:00:00+08:00', subject: 'Merge it',
      parents: ['b'.repeat(40), 'c'.repeat(40)], body: 'line one\x1fstill the body',
    }]);
  });

  it('cuts a subject longer than a reply carries, rather than have the reply refused', async () => {
    const { parseLog } = await import('../../src/main/workspace/git-scope');
    const { GIT_COMMIT_SUBJECT_MAX } = await import('../../src/shared/workspace/v1/contracts');
    const [entry] = parseLog(`${'d'.repeat(40)}\x1fddddddd\x1fMe\x1f2026-12-11T08:00:00Z\x1f\x1f${'long '.repeat(400)}\x1f`);
    expect(entry!.subject.length).toBe(GIT_COMMIT_SUBJECT_MAX);
  });

  it('gives a note the two texts each scope compares', async () => {
    expect(await reader.texts(vault, at('plan.md'), 'staged', 0)).toMatchObject({
      found: true, before: 'One.\nTwo.\nThree.\n', after: 'One, staged.\nTwo.\nThree.\n', beforeLabel: 'Last commit', afterLabel: 'Staged',
    });
    expect(await reader.texts(vault, at('plan.md'), 'unstaged', 0)).toMatchObject({
      before: 'One, staged.\nTwo.\nThree.\n', after: 'One, staged.\nTwo.\nThree, not staged.\n',
    });
    expect(await reader.texts(vault, at('plan.md'), 'all', 0)).toMatchObject({
      before: 'One.\nTwo.\nThree.\n', after: 'One, staged.\nTwo.\nThree, not staged.\n',
    });
    expect(await reader.texts(vault, at('plan.md'), 'commit', 0)).toMatchObject({
      before: 'One.\nTwo.\n', after: 'One.\nTwo.\nThree.\n',
    });
    // Words and the hash as git writes it, never upper-cased.
    const labelled = await reader.texts(vault, at('plan.md'), 'commit', 0);
    expect(labelled.beforeLabel).toMatch(/^Before · [0-9a-f]{7,}$/);
    expect(labelled.afterLabel).toMatch(/^After · [0-9a-f]{7,}$/);
    // A deletion has nothing after it; a new note nothing before it.
    expect(await reader.texts(vault, at('old.md'), 'staged', 0)).toMatchObject({ before: 'Old.\n', after: null });
    expect(await reader.texts(vault, at('fresh.md'), 'unstaged', 0)).toMatchObject({ before: null, after: 'Fresh.\nNotes.\n' });
  });

  it('never reads a file the scope does not list, or one outside the folder', async () => {
    expect((await reader.texts(vault, path.join(top, 'elsewhere.md'), 'all', 0)).found).toBe(false);
    expect((await reader.texts(vault, at('sub/added.md'), 'all', 0)).found).toBe(false);
  });

  it('answers not-git for a folder outside any repository', async () => {
    const outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'noto-no-repo-')));
    try {
      expect((await reader.files(outside, 'all', 0)).state).toBe('not-git');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('compares against the empty tree before the first commit', async () => {
    const fresh = realpathSync(mkdtempSync(path.join(tmpdir(), 'noto-git-unborn-')));
    try {
      execFileSync('git', ['init', '-q'], { cwd: fresh });
      writeFileSync(path.join(fresh, 'a.md'), 'A.\n');
      execFileSync('git', ['add', 'a.md'], { cwd: fresh });
      const reply = await reader.files(fresh, 'all', 0);
      expect(reply.files.map((file) => [path.basename(file.path), file.change, file.added])).toEqual([['a.md', 'new', 1]]);
      expect((await reader.files(fresh, 'commit', 0)).commit).toBeNull();
      unlinkSync(path.join(fresh, 'a.md'));
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });
});
