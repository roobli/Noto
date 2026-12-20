/**
 * Searching inside the notes, rather than across their names.
 *
 * Engine strategy:
 *   1. Native ripgrep (`rg --json`) when installed on the host — scans a
 *      7,000+ note vault in tens of milliseconds with zero premature 60-file
 *      cutoff, full smart-case, and native SIMD literal prefiltering.
 *   2. Pure-Node bounded-concurrency fallback when `rg` is unavailable, when a
 *      regex uses JS-only syntax that `rg` declines, or in unit tests that
 *      stub file reads.
 *
 * Both engines share `parseContentQuery` / `lineMatchesQuery` from
 * `shared/search/content-query.ts`, so multi-term AND, `'exact`, `!exclude`,
 * `^prefix`, `suffix$`, `/regex/`, `"quoted phrase"`, and smart-case behave
 * identically regardless of which backend answered.
 */

import { spawn } from 'node:child_process';
import { accessSync, constants as fsConstants } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  firstMatchIn,
  lineMatchesQuery,
  parseContentQuery,
  type ContentSearchFlags,
  type ParsedContentQuery,
} from '../../shared/search/content-query';
import { PLAIN_FLAGS } from '../../shared/search/pattern';
import type {
  WorkspaceContentLineV1,
  WorkspaceContentMatchV1,
  WorkspaceContentReplyV1,
  WorkspaceIndexEntryV1,
} from '../../shared/workspace/v1/contracts';

/** Reads in flight at once in the Node fallback. Enough to keep the disk busy, few enough to stay polite. */
const CONCURRENCY = 24;

/** A scan that has run this long stops and says so, rather than hanging the box. */
export const SEARCH_BUDGET_MS = 4_000;

/** Files reported by default. Past this nobody is reading grouped files, they are retyping. */
export const MAX_FILES = 60;

/** Lines kept per file by default (RailSearch grouped view). */
export const MAX_PER_FILE = 3;

/** Safety cap on total matched lines streamed from `rg` so a single-letter query stays snappy. */
const MAX_RG_MATCH_LINES = 5_000;

/** Lines longer than this are cut around the match: a minified file is not context. */
const MAX_LINE = 400;

const RG_EXTENSION_GLOBS = ['*.md', '*.markdown', '*.mdown', '*.mkd', '*.txt'] as const;
const RG_SKIP_GLOBS = [
  '!node_modules/**', '!dist/**', '!build/**', '!__pycache__/**', '!.venv/**', '!.next/**',
] as const;

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface ContentSearchOptions {
  readonly budgetMs?: number;
  readonly maxFiles?: number;
  readonly maxPerFile?: number;
  readonly rootDir?: string;
  readonly scope?: string;
  readonly rgPath?: string | null;
  readonly now?: () => number;
  readonly read?: (path: string) => Promise<string>;
}

let cachedRgPath: string | null | undefined;

function isExecutable(candidate: string): boolean {
  try {
    accessSync(candidate, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Locate a usable `rg` binary without blocking on a subprocess.
 *
 * macOS GUI apps launched from Finder/Dock often inherit a minimal `PATH` that
 * omits Homebrew (`/opt/homebrew/bin`, `/usr/local/bin`) and Cargo
 * (`~/.cargo/bin`), so well-known install directories are checked alongside
 * `process.env.PATH`.
 */
export function resolveRipgrepBinary(): string | null {
  if (cachedRgPath !== undefined) return cachedRgPath;

  const override = process.env.NOTO_RG_PATH?.trim();
  if (override) {
    cachedRgPath = isExecutable(override) ? override : null;
    return cachedRgPath;
  }

  const exe = process.platform === 'win32' ? 'rg.exe' : 'rg';
  const candidates: string[] = [];

  if (process.platform === 'darwin') {
    candidates.push(
      '/opt/homebrew/bin/rg',
      '/usr/local/bin/rg',
      path.join(os.homedir(), '.cargo', 'bin', 'rg'),
      '/opt/local/bin/rg',
    );
  } else if (process.platform !== 'win32') {
    candidates.push(
      '/usr/bin/rg',
      '/usr/local/bin/rg',
      path.join(os.homedir(), '.cargo', 'bin', 'rg'),
      '/snap/bin/rg',
    );
  }

  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    candidates.push(path.join(dir, exe));
  }

  for (const candidate of candidates) {
    if (isExecutable(candidate)) {
      cachedRgPath = candidate;
      return cachedRgPath;
    }
  }

  cachedRgPath = null;
  return null;
}

/** Format one matched line into a readable, bounded snippet with exact UTF-16 highlight coordinates. */
function formatSnippet(
  rawLine: string,
  lineNumber: number,
  at: number,
  length: number,
): WorkspaceContentLineV1 {
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  let shown = line;
  let column = at;
  if (line.length > MAX_LINE) {
    const from = wordStart(line, Math.max(0, at - 40));
    const lead = from > 0 ? '… ' : '';
    shown = `${lead}${line.slice(from, from + MAX_LINE)}`;
    column = at - from + lead.length;
  }
  const leading = shown.length - shown.trimStart().length;
  return {
    line: shown.trim(),
    lineNumber,
    column: Math.max(0, column - leading),
    length,
  };
}

/**
 * Where the pattern appears in one file's text.
 *
 * The pattern is the find bar's, built the same way from the same switches,
 * so what the sidebar finds is what the bar would find on opening the note.
 * A match of no characters, which an expression like `a*` can make, is
 * stepped over rather than reported: a hit with nothing in it is not one.
 */
export function matchesIn(
  text: string,
  pattern: RegExp,
  limit = MAX_PER_FILE,
): WorkspaceContentLineV1[] {
  const found: WorkspaceContentLineV1[] = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length && found.length < limit; index += 1) {
    const line = lines[index]!;
    const hit = firstMatchIn(line, pattern);
    if (hit === null) continue;
    found.push(formatSnippet(line, index + 1, hit.at, hit.length));
  }
  return found;
}

/**
 * Where a window cut at `at` should begin so it starts on a whole word: the
 * next space after it within a dozen characters, or `at` itself in text with
 * no spaces to find (CJK runs, a long URL), where any character is a start.
 */
function wordStart(line: string, at: number): number {
  if (at === 0 || /\s/.test(line[at - 1] ?? '')) return at;
  const next = line.slice(at, at + 12).search(/\s/);
  return next < 0 ? at : at + next + 1;
}

/** Every non-empty match in a file, which is what a note is ranked by. */
function countOccurrences(text: string, pattern: RegExp): number {
  let count = 0;
  pattern.lastIndex = 0;
  for (;;) {
    const match = pattern.exec(text);
    if (match === null) return count;
    if (match[0].length > 0) count += 1;
    else pattern.lastIndex = match.index + 1;
    if (pattern.lastIndex > text.length) return count;
  }
}

/** Scan one file against a `ParsedContentQuery` (single- or multi-term). */
function scanTextForQuery(
  text: string,
  relativePath: string,
  parsed: ParsedContentQuery,
  maxPerFile: number,
): { hits: WorkspaceContentLineV1[]; total: number } {
  if (!parsed.anchor) return { hits: [], total: 0 };
  const singlePositiveNoNegated = parsed.positive.length === 1 && parsed.negated.length === 0;
  if (singlePositiveNoNegated) {
    const hits = matchesIn(text, parsed.anchor.pattern, maxPerFile);
    if (hits.length === 0) return { hits: [], total: 0 };
    return { hits, total: countOccurrences(text, parsed.anchor.pattern) };
  }

  const hits: WorkspaceContentLineV1[] = [];
  let total = 0;
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index]!;
    const hit = lineMatchesQuery(rawLine, relativePath, parsed);
    if (hit === null) continue;
    total += Math.max(1, countOccurrences(rawLine, parsed.anchor.pattern));
    if (hits.length < maxPerFile) {
      hits.push(formatSnippet(rawLine, index + 1, hit.at, hit.length));
    }
  }
  return { hits, total };
}

/**
 * Run `work` over `items` with at most `limit` in flight.
 *
 * A pool rather than `Promise.all` over everything: seven thousand concurrent
 * reads exhausts the file descriptor table, and the failure when it does is an
 * `EMFILE` rather than a slow search.
 */
async function pool<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      await work(items[index]!);
    }
  });
  await Promise.all(runners);
}

interface RgJsonMatchEvent {
  readonly type: 'match';
  readonly data: {
    readonly path: { readonly text?: string };
    readonly lines: { readonly text?: string };
    readonly line_number: number;
    readonly submatches: readonly { readonly start: number; readonly end: number }[];
  };
}

interface RgJsonSummaryEvent {
  readonly type: 'summary';
  readonly data: {
    readonly stats?: { readonly searches?: number };
  };
}

/** Run native `rg --json` over `rootDir` (or `rootDir/scope`), returning null to trigger Node fallback. */
async function searchWithRipgrep(
  rgBin: string,
  rootDir: string,
  scope: string,
  entries: readonly WorkspaceIndexEntryV1[],
  parsed: ParsedContentQuery,
  budgetMs: number,
  maxFiles: number,
  maxPerFile: number,
): Promise<WorkspaceContentReplyV1 | null> {
  const anchor = parsed.anchor;
  if (!anchor) return null;

  const realRoot = await realpath(rootDir).catch(() => null);
  if (!realRoot) return null;

  const targetDir = scope.length > 0 ? path.resolve(realRoot, scope) : realRoot;
  // Confinement: scope must stay inside realRoot.
  const relTarget = path.relative(realRoot, targetDir);
  if (relTarget.startsWith('..') || path.isAbsolute(relTarget)) return null;

  const entryByRel = new Map<string, WorkspaceIndexEntryV1>();
  for (const entry of entries) entryByRel.set(entry.relativePath, entry);

  const args: string[] = [
    '--json',
    '--no-config',
    '--color=never',
    '--no-ignore',
    '--max-depth=12',
  ];

  for (const glob of RG_EXTENSION_GLOBS) args.push('-g', glob);
  for (const skip of RG_SKIP_GLOBS) args.push('-g', skip);

  args.push(anchor.caseSensitive ? '-s' : '-i');
  if (anchor.wholeWord) args.push('-w');

  let rgPattern: string;
  if (anchor.kind === 'exact') {
    args.push('-F');
    rgPattern = anchor.value;
  } else if (anchor.kind === 'prefix') {
    rgPattern = `^${escapeRegex(anchor.value)}`;
  } else if (anchor.kind === 'suffix') {
    rgPattern = `${escapeRegex(anchor.value)}$`;
  } else {
    rgPattern = anchor.value;
  }

  args.push('--', rgPattern, targetDir);

  return new Promise<WorkspaceContentReplyV1 | null>((resolve) => {
    let child;
    try {
      child = spawn(rgBin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch {
      resolve(null);
      return;
    }

    const foundByRel = new Map<string, {
      entry: WorkspaceIndexEntryV1;
      hits: WorkspaceContentLineV1[];
      total: number;
    }>();

    let buffer = '';
    let scanned = 0;
    let totalLinesMatched = 0;
    let capped = false;
    let timedOut = false;
    let spawnFailed = false;
    let settled = false;

    const finish = (value: WorkspaceContentReplyV1 | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, budgetMs);

    const processJsonLine = (jsonLine: string) => {
      if (jsonLine.length === 0) return;
      let event: RgJsonMatchEvent | RgJsonSummaryEvent | { readonly type: string };
      try {
        event = JSON.parse(jsonLine) as RgJsonMatchEvent | RgJsonSummaryEvent;
      } catch {
        return;
      }
      if (event.type === 'summary') {
        const count = (event as RgJsonSummaryEvent).data?.stats?.searches;
        if (typeof count === 'number') scanned = count;
        return;
      }
      if (event.type !== 'match') return;

      const data = (event as RgJsonMatchEvent).data;
      const rawFilePath = data.path?.text;
      const rawText = data.lines?.text;
      if (typeof rawFilePath !== 'string' || typeof rawText !== 'string') return;

      const absPath = path.isAbsolute(rawFilePath) ? rawFilePath : path.resolve(targetDir, rawFilePath);
      const relativePath = path.relative(realRoot, absPath).split(path.sep).join('/');
      if (relativePath.startsWith('..')) return;

      // Keep agreement with the workspace file index when an index was provided.
      const indexed = entryByRel.get(relativePath);
      if (entryByRel.size > 0 && !indexed) return;
      const entry: WorkspaceIndexEntryV1 = indexed ?? {
        path: absPath,
        name: path.basename(absPath),
        relativePath,
      };

      const lineText = rawText.replace(/\r?\n$/, '');
      const hit = lineMatchesQuery(lineText, relativePath, parsed);
      if (hit === null) return;

      const lineOccurrences = Math.max(1, data.submatches?.length ?? 1);
      let bucket = foundByRel.get(relativePath);
      if (!bucket) {
        bucket = { entry, hits: [], total: 0 };
        foundByRel.set(relativePath, bucket);
      }
      bucket.total += lineOccurrences;
      if (bucket.hits.length < maxPerFile) {
        bucket.hits.push(formatSnippet(lineText, data.line_number, hit.at, hit.length));
      }

      totalLinesMatched += 1;
      if (totalLinesMatched >= MAX_RG_MATCH_LINES) {
        capped = true;
        child.kill();
      }
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        processJsonLine(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        if (capped || timedOut) return;
        nl = buffer.indexOf('\n');
      }
    });

    child.on('error', () => {
      spawnFailed = true;
      finish(null);
    });

    child.on('close', (code) => {
      if (spawnFailed) return;
      if (!capped && !timedOut && buffer.length > 0) processJsonLine(buffer);

      // Exit code 2 means ripgrep rejected the invocation or regex syntax
      // (for example JS-only lookarounds): fall back cleanly to the Node engine.
      if (!capped && !timedOut && code !== 0 && code !== 1) {
        finish(null);
        return;
      }

      const found = [...foundByRel.values()];
      found.sort((a, b) => b.total - a.total
        || a.entry.relativePath.localeCompare(b.entry.relativePath));

      const matches: WorkspaceContentMatchV1[] = found.slice(0, maxFiles).map((item) => ({
        path: item.entry.path,
        name: item.entry.name,
        relativePath: item.entry.relativePath,
        occurrences: item.total,
        lines: item.hits,
      }));

      finish({
        version: 1,
        matches,
        scanned: scanned || entries.length,
        truncated: capped || found.length > maxFiles,
        timedOut,
        invalidPattern: false,
        engine: 'rg',
      });
    });
  });
}

/**
 * Every note containing `query`, best first.
 *
 * Uses native `rg --json` when available on disk, falling back seamlessly to
 * bounded-concurrency Node reads. Ranked by how many times the query appears,
 * then by path so the order is total and a repeated search does not reshuffle.
 */
export async function searchContent(
  entries: readonly WorkspaceIndexEntryV1[],
  query: string,
  flags: ContentSearchFlags = PLAIN_FLAGS,
  options: ContentSearchOptions = {},
): Promise<WorkspaceContentReplyV1> {
  const needle = query.trim();
  if (needle.length === 0) {
    return { version: 1, matches: [], scanned: 0, truncated: false, timedOut: false, invalidPattern: false };
  }

  const parsed = parseContentQuery(needle, flags);
  if (parsed.invalidPattern) {
    return { version: 1, matches: [], scanned: 0, truncated: false, timedOut: false, invalidPattern: true };
  }
  if (!parsed.anchor) {
    return { version: 1, matches: [], scanned: 0, truncated: false, timedOut: false, invalidPattern: false };
  }

  const budget = options.budgetMs ?? SEARCH_BUDGET_MS;
  const maxFiles = options.maxFiles ?? MAX_FILES;
  const maxPerFile = options.maxPerFile ?? MAX_PER_FILE;

  // Prefer native ripgrep whenever we are searching a real directory on disk
  // without a custom read stub.
  if (options.read === undefined && options.rootDir) {
    const rgBin = options.rgPath !== undefined ? options.rgPath : resolveRipgrepBinary();
    if (rgBin) {
      const rgReply = await searchWithRipgrep(
        rgBin,
        options.rootDir,
        options.scope ?? '',
        entries,
        parsed,
        budget,
        maxFiles,
        maxPerFile,
      );
      if (rgReply !== null) return rgReply;
    }
  }

  const now = options.now ?? Date.now;
  const read = options.read ?? ((filePath: string) => readFile(filePath, 'utf8'));
  const started = now();

  const found: { entry: WorkspaceIndexEntryV1; hits: WorkspaceContentLineV1[]; total: number }[] = [];
  let scanned = 0;
  let timedOut = false;

  // Scan the whole vault within the time budget rather than stopping after the
  // first `maxFiles` BFS entries: otherwise deep-folder top matches are silently
  // dropped whenever shallow folders contain enough hits.
  await pool(entries, CONCURRENCY, async (entry) => {
    if (timedOut) return;
    if (now() - started > budget) { timedOut = true; return; }

    let text: string;
    try {
      text = await read(entry.path);
    } catch {
      // A file that cannot be read is skipped rather than fatal: one unreadable
      // note should not cost the user the rest of their results.
      return;
    }
    scanned += 1;

    const { hits, total } = scanTextForQuery(text, entry.relativePath, parsed, maxPerFile);
    if (hits.length === 0) return;
    found.push({ entry, hits, total });
  });

  found.sort((a, b) => b.total - a.total
    || a.entry.relativePath.localeCompare(b.entry.relativePath));

  const matches: WorkspaceContentMatchV1[] = found.slice(0, maxFiles).map((item) => ({
    path: item.entry.path,
    name: item.entry.name,
    relativePath: item.entry.relativePath,
    occurrences: item.total,
    lines: item.hits,
  }));

  return {
    version: 1,
    matches,
    scanned,
    truncated: found.length > maxFiles,
    timedOut,
    invalidPattern: false,
    engine: 'node',
  };
}

