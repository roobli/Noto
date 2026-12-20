/**
 * Structured query parsing for vault content search (`Text` tab & `:Rg` mode).
 *
 * Pure and shared so main (`content-search.ts`, both native `rg` and its Node
 * fallback) and renderer (`QuickOpen.tsx`, `QuickPreview.tsx`) agree on what a
 * query means, which term drives ripgrep, and how secondary filters narrow hits.
 *
 * Extended syntax (when `extended: true` and global `regex: false`):
 *   word            exact substring (case follows smart-case / caseSensitive)
 *   'word           explicit exact literal (disables regex & fuzzy)
 *   "hello world"   exact phrase containing spaces
 *   !word / !'word  exclude lines (or files whose path) match `word`
 *   ^word           line starts with `word`
 *   word$           line ends with `word`
 *   /pattern/       inline regular expression (also `!/pattern/`)
 *   a b c           multi-term AND (anchor matches line; others match line or path)
 *
 * Two-stage separator (fzf / telescope style):
 *   `<rg query> -- <fzf filter>`
 *   Stage 1 runs ripgrep on `<rg query>`; Stage 2 filters the returned
 *   `file:line:text` rows locally with fzf extended syntax (`'`, `!`, `^`, `$`, `|`).
 */

import { hasUppercase } from './v1/fuzzy';
import { patternFor, type SearchFlags } from './pattern';

export interface ContentSearchFlags extends SearchFlags {
  /** Case-sensitive only when the term contains an uppercase letter (`rg --smart-case`). */
  readonly smartCase?: boolean;
  /** Parse extended multi-term syntax (`'exact`, `!exclude`, `^`, `$`, `/regex/`, `"phrase"`). */
  readonly extended?: boolean;
}

export type ContentTermKind = 'exact' | 'regex' | 'prefix' | 'suffix';

export interface ContentTerm {
  readonly kind: ContentTermKind;
  readonly value: string;
  readonly negated: boolean;
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
  readonly pattern: RegExp;
}

export interface ParsedContentQuery {
  readonly positive: readonly ContentTerm[];
  readonly negated: readonly ContentTerm[];
  /** Best positive term to drive `rg` (or fast line scanning). */
  readonly anchor: ContentTerm | null;
  readonly invalidPattern: boolean;
  /** Positive terms to highlight in preview / FindBar. */
  readonly highlightTerms: readonly string[];
}

export interface TwoStageSplit {
  readonly primary: string;
  readonly filter: string;
  readonly staged: boolean;
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether a regex pattern contains an unescaped uppercase letter (matching
 * ripgrep's `--smart-case` rule so `\D`, `\S`, `\W`, `\B` do not accidentally
 * force case-sensitivity).
 */
export function hasUnescapedUppercase(pattern: string): boolean {
  for (let index = 0; index < pattern.length; index += 1) {
    const ch = pattern[index]!;
    if (ch === '\\') {
      index += 1;
      continue;
    }
    if (ch !== ch.toLowerCase()) return true;
  }
  return false;
}

/**
 * Split a raw Text query on a whitespace-delimited `--` two-stage separator:
 *   `kestrel -- 'jobs !old` -> `{ primary: 'kestrel', filter: "'jobs !old", staged: true }`
 */
export function splitTwoStage(raw: string): TwoStageSplit {
  const match = /(?:^|\s)--(?:\s+(.*)|\s*$)/.exec(raw);
  if (!match) return { primary: raw.trim(), filter: '', staged: false };
  const primary = raw.slice(0, match.index).trim();
  const filter = (match[1] ?? '').trim();
  return { primary, filter, staged: true };
}

/**
 * Tokenise an extended content query, keeping `"quoted phrases"` and
 * `/inline regexes/` intact (including optional leading `!` / `'`).
 */
export function tokeniseContentQuery(input: string): string[] {
  const tokens: string[] = [];
  let index = 0;
  const len = input.length;

  while (index < len) {
    while (index < len && /\s/.test(input[index]!)) index += 1;
    if (index >= len) break;

    const start = index;
    // Optional leading `!` or `'` prefix before a quote or regex delimiter.
    let prefixEnd = index;
    if (input[prefixEnd] === '!') prefixEnd += 1;
    if (input[prefixEnd] === "'") prefixEnd += 1;

    if (prefixEnd < len && input[prefixEnd] === '"') {
      index = prefixEnd + 1;
      while (index < len) {
        if (input[index] === '\\' && index + 1 < len) { index += 2; continue; }
        if (input[index] === '"') { index += 1; break; }
        index += 1;
      }
      tokens.push(input.slice(start, index));
      continue;
    }

    if (prefixEnd < len && input[prefixEnd] === '/' && (prefixEnd === start || input.slice(start, prefixEnd) === '!')) {
      let scan = prefixEnd + 1;
      let closed = false;
      while (scan < len) {
        if (input[scan] === '\\' && scan + 1 < len) { scan += 2; continue; }
        if (input[scan] === '/') { scan += 1; closed = true; break; }
        scan += 1;
      }
      if (closed && scan - prefixEnd >= 3 && (scan === len || /\s/.test(input[scan]!))) {
        tokens.push(input.slice(start, scan));
        index = scan;
        continue;
      }
    }

    while (index < len && !/\s/.test(input[index]!)) index += 1;
    tokens.push(input.slice(start, index));
  }

  return tokens;
}

function compileTerm(
  kind: ContentTermKind,
  value: string,
  negated: boolean,
  caseSensitive: boolean,
  wholeWord: boolean,
): ContentTerm | null {
  if (value.length === 0) return null;
  let source: string;
  if (kind === 'regex') {
    source = wholeWord ? `\\b(?:${value})\\b` : value;
  } else if (kind === 'prefix') {
    source = `^${escapeRegex(value)}`;
  } else if (kind === 'suffix') {
    source = `${escapeRegex(value)}$`;
  } else {
    const escaped = escapeRegex(value);
    source = wholeWord ? `\\b(?:${escaped})\\b` : escaped;
  }
  try {
    const pattern = new RegExp(source, caseSensitive ? 'gu' : 'giu');
    return { kind, value, negated, caseSensitive, wholeWord, pattern };
  } catch {
    return null;
  }
}

function unescapeQuoted(text: string): string {
  return text.replace(/\\(["\\])/g, '$1');
}

function unescapeSlash(text: string): string {
  return text.replace(/\\\//g, '/');
}

/** Parse a content search query into structured terms and an `rg` anchor term. */
export function parseContentQuery(raw: string, flags: ContentSearchFlags): ParsedContentQuery {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { positive: [], negated: [], anchor: null, invalidPattern: false, highlightTerms: [] };
  }

  // Plain / global-regex mode: single pattern, exact compatibility with RailSearch & FindBar.
  if (flags.regex || !flags.extended) {
    const caseSensitive = flags.caseSensitive
      || (flags.smartCase === true && (flags.regex ? hasUnescapedUppercase(trimmed) : hasUppercase(trimmed)));
    const pattern = patternFor(trimmed, {
      caseSensitive,
      wholeWord: flags.wholeWord,
      regex: flags.regex,
    });
    if (pattern === null) {
      return { positive: [], negated: [], anchor: null, invalidPattern: true, highlightTerms: [] };
    }
    const term: ContentTerm = {
      kind: flags.regex ? 'regex' : 'exact',
      value: trimmed,
      negated: false,
      caseSensitive,
      wholeWord: flags.wholeWord,
      pattern,
    };
    return {
      positive: [term],
      negated: [],
      anchor: term,
      invalidPattern: false,
      highlightTerms: [trimmed],
    };
  }

  const rawTokens = tokeniseContentQuery(trimmed);
  const positive: ContentTerm[] = [];
  const negated: ContentTerm[] = [];

  for (const token of rawTokens) {
    let rest = token;
    let isNegated = false;
    if (rest.startsWith('!')) {
      isNegated = true;
      rest = rest.slice(1);
      if (rest.length === 0) continue;
    }

    let kind: ContentTermKind = 'exact';
    let value = rest;

    if (rest.startsWith("'")) {
      kind = 'exact';
      value = rest.slice(1);
      if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
        value = unescapeQuoted(value.slice(1, -1));
      }
    } else if (rest.startsWith('"') && rest.endsWith('"') && rest.length >= 2) {
      kind = 'exact';
      value = unescapeQuoted(rest.slice(1, -1));
    } else if (rest.startsWith('"') && rest.length >= 2) {
      // Unclosed quote while the user is still typing: search the body so far.
      kind = 'exact';
      value = unescapeQuoted(rest.slice(1));
    } else if (rest.startsWith('/') && rest.endsWith('/') && rest.length >= 3) {
      kind = 'regex';
      value = unescapeSlash(rest.slice(1, -1));
    } else if (rest.startsWith('^') && rest.length >= 2) {
      kind = 'prefix';
      value = rest.slice(1);
    } else if (rest.endsWith('$') && rest.length >= 2) {
      kind = 'suffix';
      value = rest.slice(0, -1);
    }

    if (value.length === 0) continue;

    const caseSensitive = flags.caseSensitive
      || (flags.smartCase === true && (kind === 'regex' ? hasUnescapedUppercase(value) : hasUppercase(value)));
    const compiled = compileTerm(kind, value, isNegated, caseSensitive, flags.wholeWord);
    if (compiled === null) {
      return { positive: [], negated: [], anchor: null, invalidPattern: true, highlightTerms: [] };
    }
    if (isNegated) negated.push(compiled);
    else positive.push(compiled);
  }

  if (positive.length === 0) {
    return { positive: [], negated, anchor: null, invalidPattern: false, highlightTerms: [] };
  }

  // Prefer the longest literal/exact term as the ripgrep anchor so SIMD
  // prefiltering eliminates almost all non-matching files in native code.
  let anchor = positive[0]!;
  for (let index = 1; index < positive.length; index += 1) {
    const candidate = positive[index]!;
    const anchorLiteral = anchor.kind === 'exact';
    const candidateLiteral = candidate.kind === 'exact';
    if (candidateLiteral && !anchorLiteral) {
      anchor = candidate;
    } else if (candidateLiteral === anchorLiteral && candidate.value.length > anchor.value.length) {
      anchor = candidate;
    }
  }

  return {
    positive,
    negated,
    anchor,
    invalidPattern: false,
    highlightTerms: positive.filter((term) => term.kind !== 'regex').map((term) => term.value),
  };
}

/** First non-empty hit of `pattern` in `line`, or null. */
export function firstMatchIn(line: string, pattern: RegExp): { at: number; length: number } | null {
  pattern.lastIndex = 0;
  for (;;) {
    const match = pattern.exec(line);
    if (match === null) return null;
    if (match[0].length > 0) return { at: match.index, length: match[0].length };
    pattern.lastIndex = match.index + 1;
    if (pattern.lastIndex > line.length) return null;
  }
}

/**
 * Whether a candidate line (and its vault-relative path) satisfies every
 * positive and negated term in `parsed`.
 *
 * - The anchor term must match `line` itself (we are searching note text).
 * - Additional positive `exact` terms may match either `line` or `relativePath`,
 *   matching `:Rg` + fzf where each row carries `path:line:text`.
 * - Negated terms reject if they match `line` OR `relativePath` (so `!archive`
 *   excludes both files under `archive/` and lines mentioning `archive`).
 */
export function lineMatchesQuery(
  line: string,
  relativePath: string,
  parsed: ParsedContentQuery,
): { at: number; length: number } | null {
  if (!parsed.anchor) return null;
  const anchorHit = firstMatchIn(line, parsed.anchor.pattern);
  if (anchorHit === null) return null;

  for (const term of parsed.positive) {
    if (term === parsed.anchor) continue;
    const hitLine = firstMatchIn(line, term.pattern) !== null;
    if (hitLine) continue;
    if (term.kind === 'exact' && firstMatchIn(relativePath, term.pattern) !== null) continue;
    return null;
  }

  for (const term of parsed.negated) {
    if (firstMatchIn(line, term.pattern) !== null) return null;
    if (term.kind === 'exact' && firstMatchIn(relativePath, term.pattern) !== null) return null;
  }

  return anchorHit;
}
