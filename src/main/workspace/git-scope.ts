/**
 * What changed in the open folder at one of four scopes, and a note's two
 * texts at one of them.
 *
 * The tree's marks say one thing per file: new, changed or deleted since the
 * last commit. A reader working with git asks more than that: what is staged,
 * what is not, and what the last commit (or the one before) did. The scopes:
 *
 * - `all`: the last commit against the files now (the marks' own question).
 * - `staged`: the last commit against the index.
 * - `unstaged`: the index against the files now, untracked files included.
 * - `commit`: a commit against its first parent, `back` commits before the
 *   newest one that touched the folder.
 *
 * Everything is confined to the open folder by the same pathspec the marks
 * use, and paths come back absolute under the folder's real location, as the
 * marks' do, so the two can be compared. Read only: nothing here stages,
 * commits or writes.
 */

import { localDriverOverrides } from './git-local-drivers';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { GitRunError, locate, type GitLocationV1, type GitRunner } from './git-marks';
import { changeFromXY, vaultPathspec } from './git-status';
import {
  GIT_COMMIT_BODY_MAX,
  GIT_COMMIT_SUBJECT_MAX,
  GIT_SCOPE_NEARBY_MAX,
  NOTO_WORKSPACE_VERSION,
  type WorkspaceGitChangeV1,
  type WorkspaceGitScopeDiffReplyV1,
  type WorkspaceGitScopeFileV1,
  type WorkspaceGitScopeReplyV1,
  type WorkspaceGitScopeV1,
} from '../../shared/workspace/v1/contracts';

/**
 * A repository's own config must not choose a program for git to run: no
 * fsmonitor, and no signature check on `log` (which runs `gpg.program` for a
 * signed commit when `log.showSignature` is on). Not `--literal-pathspecs`:
 * that reads the folder's `:(top,literal)` pathspec as a file name, and the
 * pathspec carries `literal` itself.
 */
export const PLUMBING = [
  '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-c', 'log.showSignature=false',
];
const TIMEOUT_MS = 4_000;
/** Commits read around the one asked for: this many newer, the rest older. */
const NEARBY_NEWER = 6;
const NEARBY_WINDOW = Math.min(GIT_SCOPE_NEARBY_MAX, 30);

/** How long a commit read waits for the count before answering without it; the count is kept for the next step. */
const COUNT_WAIT_MS = 400;

function briefly<T>(work: Promise<T | null>): Promise<T | null> {
  return Promise.race([work, new Promise<null>((resolve) => { setTimeout(() => resolve(null), COUNT_WAIT_MS).unref?.(); })]);
}

interface LogEntry {
  readonly hash: string;
  readonly short: string;
  readonly author: string;
  readonly date: string;
  readonly parents: readonly string[];
  readonly subject: string;
  readonly body: string;
}

/** `git log -z` with the fields above, the body last since it is the one that may hold anything. */
export function parseLog(output: string): LogEntry[] {
  const out: LogEntry[] = [];
  for (const record of output.split('\0')) {
    const fields = record.replace(/^\n+/, '').split('\x1f');
    if (fields.length < 7 || !/^[0-9a-f]{40,64}$/.test(fields[0]!)) continue;
    const [hash, short, author, date, parents, subject] = fields as [string, string, string, string, string, string];
    // Git puts no limit on a subject or a name; the reply does, so a long one is cut here rather than refused there.
    out.push({
      hash, short: short.slice(0, 64), author: author.slice(0, 200), date: date.slice(0, 64),
      subject: subject.slice(0, GIT_COMMIT_SUBJECT_MAX),
      parents: parents.split(' ').filter(Boolean),
      body: fields.slice(6).join('\x1f').replace(/\s+$/, '').slice(0, GIT_COMMIT_BODY_MAX),
    });
  }
  return out;
}
/** A side of a diff past this is not read: the sheet would not draw it anyway. */
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
/** Untracked files past this have their lines left uncounted. */
const MAX_COUNTED_BYTES = 1024 * 1024;
/** Untracked files past this many are listed with their lines uncounted. */
const MAX_COUNTED_FILES = 200;
/** Rows past this are not listed; `truncated` says so. */
const MAX_FILES = 2_000;
/** The tree git compares against when there is no commit yet. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** A file's state in the index and in the work tree, from `git status --porcelain=v2`. */
export interface StageEntry {
  /** Repository-relative, with forward slashes. */
  readonly path: string;
  /** Against the last commit, as the marks say it. */
  readonly change: WorkspaceGitChangeV1;
  /** What the index holds against the last commit; null when nothing is staged. */
  readonly staged: WorkspaceGitChangeV1 | null;
  /** What the work tree holds against the index; null when nothing is unstaged. */
  readonly unstaged: WorkspaceGitChangeV1 | null;
}

const FIELDS_BEFORE_PATH: Readonly<Record<string, number>> = { 1: 8, u: 10 };

function afterFields(record: string, count: number): string | null {
  let at = 0;
  for (let field = 0; field < count; field += 1) {
    at = record.indexOf(' ', at);
    if (at === -1) return null;
    at += 1;
  }
  return record.slice(at) || null;
}

function stagedChange(x: string): WorkspaceGitChangeV1 | null {
  if (x === '.') return null;
  return x === 'A' ? 'new' : x === 'D' ? 'deleted' : 'modified';
}

function unstagedChange(y: string): WorkspaceGitChangeV1 | null {
  if (y === '.') return null;
  return y === 'D' ? 'deleted' : y === 'A' ? 'new' : 'modified';
}

/**
 * Each changed file's staged and unstaged halves, from `git status
 * --porcelain=v2 -z --no-renames`. Untracked files are unstaged and new; an
 * unmerged one is changed on both sides.
 */
export function parseStages(output: string): StageEntry[] {
  const entries: StageEntry[] = [];
  for (const record of output.split('\0')) {
    if (record.length < 2) continue;
    const kind = record[0]!;
    if (kind === '?') {
      entries.push({ path: record.slice(2), change: 'new', staged: null, unstaged: 'new' });
      continue;
    }
    const fields = FIELDS_BEFORE_PATH[kind];
    if (fields === undefined || record[1] !== ' ') continue;
    const xy = record.slice(2, 4);
    const filePath = afterFields(record, fields);
    if (filePath === null) continue;
    if (kind === 'u') {
      entries.push({ path: filePath, change: 'modified', staged: 'modified', unstaged: 'modified' });
      continue;
    }
    const change = changeFromXY(xy);
    const staged = stagedChange(xy[0]!);
    const unstaged = unstagedChange(xy[1]!);
    if (change === null && staged === null && unstaged === null) continue;
    entries.push({ path: filePath, change: change ?? 'modified', staged, unstaged });
  }
  return entries;
}

/** `git diff --numstat -z --no-renames`: lines added and removed per path; null for a binary file. */
export function parseNumstat(output: string): Map<string, { readonly added: number | null; readonly removed: number | null }> {
  const stats = new Map<string, { added: number | null; removed: number | null }>();
  for (const record of output.split('\0')) {
    if (record.length === 0) continue;
    const first = record.indexOf('\t');
    const second = first === -1 ? -1 : record.indexOf('\t', first + 1);
    if (second === -1) continue;
    const added = record.slice(0, first);
    const removed = record.slice(first + 1, second);
    stats.set(record.slice(second + 1), {
      added: added === '-' ? null : Number(added),
      removed: removed === '-' ? null : Number(removed),
    });
  }
  return stats;
}

/** `git diff --name-status -z --no-renames`: what happened to each path. */
export function parseNameStatus(output: string): Map<string, WorkspaceGitChangeV1> {
  const changes = new Map<string, WorkspaceGitChangeV1>();
  const tokens = output.split('\0');
  for (let index = 0; index + 1 < tokens.length; index += 2) {
    const status = tokens[index]!;
    const file = tokens[index + 1]!;
    if (status.length === 0 || file.length === 0) continue;
    changes.set(file, status[0] === 'A' ? 'new' : status[0] === 'D' ? 'deleted' : 'modified');
  }
  return changes;
}

/** Lines a text has, as `git diff --numstat` would count them for a new file. */
function lineCount(text: string): number {
  if (text.length === 0) return 0;
  const breaks = text.split('\n').length - 1;
  return text.endsWith('\n') ? breaks : breaks + 1;
}

interface Where {
  readonly run: GitRunner;
  readonly location: GitLocationV1;
  readonly realRoot: string;
  readonly toplevel: string;
}

export class GitScopeReader {
  /** Commit counts by repository, folder and HEAD (`total`). */
  private readonly totals = new Map<string, Promise<number | null>>();

  constructor(
    private readonly runner: () => Promise<GitRunner | null>,
    /** Which folder-relative files count, as the tree's marks decide. */
    private readonly keep: (relativePath: string) => boolean,
  ) {}

  private async where(root: string): Promise<Where | null> {
    const run = await this.runner();
    if (run === null) return null;
    const realRoot = await realpath(root);
    const location = await locate(run, realRoot);
    if (location === null) return null;
    const toplevel = await realpath(location.toplevel).catch(() => location.toplevel);
    return { run, location, realRoot, toplevel };
  }

  /** A repository-relative path as an absolute one under the folder, or null when outside it or not counted. */
  private inFolder(where: Where, file: string): string | null {
    const prefix = where.location.prefix;
    const base = prefix === '' || prefix.endsWith('/') ? prefix : `${prefix}/`;
    if (!file.startsWith(base)) return null;
    const relative = file.slice(base.length);
    if (relative === '' || relative.endsWith('/') || !this.keep(relative)) return null;
    return path.join(where.realRoot, ...relative.split('/'));
  }

  private async git(where: Where, args: readonly string[]): Promise<string> {
    // Status and diffs here would run a filter or textconv the repository's own config names; those are off.
    const overrides = await localDriverOverrides(where.run, where.realRoot, TIMEOUT_MS);
    return where.run([...PLUMBING, ...overrides, ...args], where.realRoot, TIMEOUT_MS);
  }

  private async hasHead(where: Where): Promise<boolean> {
    try {
      await this.git(where, ['rev-parse', '--verify', '-q', 'HEAD']);
      return true;
    } catch (error) {
      if (error instanceof GitRunError) return false;
      throw error;
    }
  }

  /** The files changed at `scope`, with their lines added and removed. */
  async files(root: string, scope: WorkspaceGitScopeV1, back: number): Promise<WorkspaceGitScopeReplyV1> {
    const reply = (state: WorkspaceGitScopeReplyV1['state'], rest: Partial<WorkspaceGitScopeReplyV1> = {}): WorkspaceGitScopeReplyV1 => ({
      version: NOTO_WORKSPACE_VERSION, state, scope, back, files: [], commit: null, more: false, truncated: false,
      total: null, nearby: [], ...rest,
    });
    let where: Where | null;
    try {
      where = await this.where(root);
    } catch {
      return reply('unavailable');
    }
    if (where === null) return reply('not-git');
    const spec = vaultPathspec(where.location.prefix);
    try {
      if (scope === 'commit') return await this.commitFiles(where, spec, back, reply);
      const head = await this.hasHead(where);
      const status = parseStages(await this.git(where, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--ignore-submodules=all', '--no-renames', '--', spec]));
      const diffArgs = scope === 'staged'
        ? ['diff', '--cached', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv']
        : scope === 'unstaged'
          ? ['diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv']
          : ['diff', head ? 'HEAD' : EMPTY_TREE, '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv'];
      const stats = parseNumstat(await this.git(where, [...diffArgs, '--', spec]));
      const files: WorkspaceGitScopeFileV1[] = [];
      let counted = 0;
      for (const entry of status) {
        const change = scope === 'staged' ? entry.staged : scope === 'unstaged' ? entry.unstaged : entry.change;
        if (change === null) continue;
        const absolute = this.inFolder(where, entry.path);
        if (absolute === null) continue;
        let numbers = stats.get(entry.path) ?? null;
        // Untracked: git does not count it, so its lines are counted here,
        // up to a budget: a fresh vault of thousands of notes is not read
        // whole on every save.
        if (numbers === null && entry.staged === null && entry.unstaged === 'new' && counted < MAX_COUNTED_FILES) {
          counted += 1;
          numbers = { added: await countLines(absolute), removed: 0 };
        }
        files.push({
          path: absolute,
          change,
          staged: entry.staged !== null,
          unstaged: entry.unstaged !== null,
          added: numbers?.added ?? null,
          removed: numbers?.removed ?? null,
        });
        if (files.length >= MAX_FILES) return reply('ok', { files, truncated: true });
      }
      return reply('ok', { files });
    } catch (error) {
      if (error instanceof GitRunError) return reply(error.reason === 'slow' ? 'slow' : 'unavailable');
      throw error;
    }
  }

  private async commitFiles(
    where: Where,
    spec: string,
    back: number,
    reply: (state: WorkspaceGitScopeReplyV1['state'], rest?: Partial<WorkspaceGitScopeReplyV1>) => WorkspaceGitScopeReplyV1,
  ): Promise<WorkspaceGitScopeReplyV1> {
    if (!(await this.hasHead(where))) return reply('ok');
    // The commit asked for, a few newer and more older ones around it to step
    // to by name, in one read. The message is read raw: its subject and body
    // as written, which is how the page shows them.
    const at = Math.max(0, Math.floor(back));
    const start = Math.max(0, at - NEARBY_NEWER);
    // The count walks the whole history, so it runs beside the reads below and is waited on only briefly.
    const counting = this.total(where, spec);
    const log = await this.git(where, [
      'log', '-z', `--skip=${start}`, `-${NEARBY_WINDOW}`, '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%P%x1f%s%x1f%b', '--', spec,
    ]);
    const entries = parseLog(log);
    const nearby = entries.map((entry, index) => ({ back: start + index, short: entry.short, subject: entry.subject, date: entry.date }));
    const first = entries[at - start];
    if (!first) return reply('ok', { nearby, total: await briefly(counting) });
    const { hash, short, subject, body, author, date, parents: parentList } = first;
    const parents = parentList.join(' ');
    const parent = parents.split(' ').filter(Boolean)[0] ?? null;
    const range = parent ? [parent, hash] : [EMPTY_TREE, hash];
    const flags = ['-z', '--no-renames', '--no-ext-diff', '--no-textconv'];
    const [names, numbers] = await Promise.all([
      this.git(where, ['diff', '--name-status', ...flags, ...range, '--', spec]),
      this.git(where, ['diff', '--numstat', ...flags, ...range, '--', spec]),
    ]);
    const changes = parseNameStatus(names);
    const stats = parseNumstat(numbers);
    const files: WorkspaceGitScopeFileV1[] = [];
    for (const [file, change] of changes) {
      const absolute = this.inFolder(where, file);
      if (absolute === null) continue;
      const counted = stats.get(file);
      files.push({ path: absolute, change, staged: false, unstaged: false, added: counted?.added ?? null, removed: counted?.removed ?? null });
      if (files.length >= MAX_FILES) break;
    }
    return reply('ok', {
      files,
      truncated: files.length >= MAX_FILES,
      more: entries.length > at - start + 1,
      commit: { hash, short, subject, body, author, date, parent, merge: parentList.length > 1 },
      total: await briefly(counting),
      nearby,
    });
  }

  /**
   * How many commits touched `spec` from HEAD back. One walk per repository,
   * folder and HEAD, shared by every read that asks while it runs and kept
   * after; a walk too slow to finish is remembered too, so a big history is
   * not walked again on every step.
   */
  private total(where: Where, spec: string): Promise<number | null> {
    return this.git(where, ['rev-parse', '--verify', '-q', 'HEAD']).then((output) => {
      const key = `${where.toplevel}\0${spec}\0${output.trim()}`;
      const known = this.totals.get(key);
      if (known) return known;
      const counting = this.git(where, ['rev-list', '--count', 'HEAD', '--', spec])
        .then((count) => { const value = Number.parseInt(count.trim(), 10); return Number.isSafeInteger(value) ? value : null; })
        .catch(() => null);
      if (this.totals.size > 64) this.totals.clear();
      this.totals.set(key, counting);
      return counting;
    }, () => null);
  }

  /**
   * A note's two texts at `scope`: what it is compared against, and what it
   * is compared as. A side the file has no version on is null (new, or
   * deleted). Only a path under the open folder that the scope lists is read.
   */
  async texts(root: string, real: string, scope: WorkspaceGitScopeV1, back: number): Promise<WorkspaceGitScopeDiffReplyV1> {
    const none: WorkspaceGitScopeDiffReplyV1 = { version: NOTO_WORKSPACE_VERSION, before: null, after: null, beforeLabel: '', afterLabel: '', found: false };
    const listed = await this.files(root, scope, back);
    if (listed.state !== 'ok' || !listed.files.some((file) => file.path === real)) return none;
    const where = await this.where(root);
    if (where === null) return none;
    const fromTop = path.relative(where.toplevel, real).split(path.sep).join('/');
    if (fromTop === '..' || fromTop.startsWith('../') || path.isAbsolute(fromTop)) return none;
    const blob = async (rev: string): Promise<string | null> => {
      try {
        const text = await this.git(where, ['cat-file', 'blob', `${rev}:${fromTop}`]);
        return text.length > MAX_TEXT_BYTES ? null : text;
      } catch (error) {
        if (error instanceof GitRunError) return null;
        throw error;
      }
    };
    const disk = async (): Promise<string | null> => {
      try {
        const info = await stat(real);
        return info.size > MAX_TEXT_BYTES ? null : await readFile(real, 'utf8');
      } catch {
        return null;
      }
    };
    const head = await this.hasHead(where);
    const lastCommit = async () => (head ? blob('HEAD') : null);
    const index = () => blob('');
    let before: string | null;
    let after: string | null;
    let labels: [string, string];
    if (scope === 'staged') {
      [before, after] = await Promise.all([lastCommit(), index()]);
      labels = ['Last commit', 'Staged'];
    } else if (scope === 'unstaged') {
      [before, after] = await Promise.all([index(), disk()]);
      labels = ['Staged', 'Files now'];
    } else if (scope === 'all') {
      [before, after] = await Promise.all([lastCommit(), disk()]);
      labels = ['Last commit', 'Files now'];
    } else {
      const commit = listed.commit;
      if (commit === null) return none;
      [before, after] = await Promise.all([commit.parent ? blob(commit.parent) : Promise.resolve(null), blob(commit.hash)]);
      // Words and the hash as git writes it; the head above each side is not where a hash is upper-cased.
      labels = [commit.parent ? `Before · ${commit.parent.slice(0, commit.short.length)}` : 'Before the first commit', `After · ${commit.short}`];
    }
    return { version: NOTO_WORKSPACE_VERSION, before, after, beforeLabel: labels[0], afterLabel: labels[1], found: true };
  }
}

async function countLines(file: string): Promise<number | null> {
  try {
    const info = await stat(file);
    if (info.size > MAX_COUNTED_BYTES) return null;
    return lineCount(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}
