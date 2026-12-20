/**
 * Fuzzy and fzf-extended matching and ranking for quick open.
 *
 * Combines an fzf-shaped subsequence scorer (with the author's tuned
 * weightings for consecutive runs, word boundaries, camelCase humps and
 * prefixes) with fzf extended-search syntax and smart-case:
 *
 *   word          fuzzy subsequence (default)
 *   'word         exact contiguous substring (disables fuzzy)
 *   ^word         prefix exact match
 *   word$         suffix exact match (matches full name or stem without ext)
 *   ^word$        exact whole match
 *   !word / !'w   inverse exact match (exclude)
 *   !^w / !w$     inverse prefix / suffix match
 *   a | b         OR between space-delimited clauses
 *   Smart-case:   all-lowercase terms ignore case; any uppercase letter makes
 *                 that term case-sensitive.
 *
 * Pure, and deliberately in shared code rather than in main: ranking happens in
 * the renderer on every keystroke, and a round trip per character is the one
 * thing that would make a search box feel slow. Main sends the index once and
 * the renderer does the arithmetic.
 *
 * Matching is a code-unit pass over text, which is CJK safe as it stands: Han
 * characters are in the BMP and are unaffected by case folding, so a query in
 * Chinese matches the same way one in English does.
 */

/** Everything a candidate offers the scorer, pre-lowercased plus optional raw case for smart-case. */
export interface ScoreKeys {
  /** The file's own name (lowercased). */
  readonly nameKey: string;
  /** Its path relative to the workspace root (lowercased). */
  readonly pathKey: string;
  /** Original-case name for smart-case matching. Falls back to `nameKey`. */
  readonly rawName?: string;
  /** Original-case relative path for smart-case matching. Falls back to `pathKey`. */
  readonly rawPath?: string;
}

export interface ScoreOptions {
  /** The query looks like a path, so path matches should outrank name ones. */
  readonly pathQuery: boolean;
  /** Bounded lift from how often and how recently this file is opened. */
  readonly frecencyBoost: number;
}

export type FzfTermKind = 'fuzzy' | 'exact' | 'prefix' | 'suffix' | 'equal';

export interface FzfTerm {
  readonly kind: FzfTermKind;
  readonly value: string;
  readonly lowerValue: string;
  readonly negated: boolean;
  readonly caseSensitive: boolean;
}

/** Scored so that a miss is unmistakable rather than merely low. */
export const NO_MATCH = Number.NEGATIVE_INFINITY;

const NOTE_EXT = /\.(md|markdown|mdown|mkd|txt)$/i;
const BOUNDARY = /[\\/\-_.\s]/;

export const hasUppercase = (text: string): boolean => text !== text.toLowerCase();

function stripNoteExt(text: string): string {
  return text.replace(NOTE_EXT, '');
}

/** Parse one whitespace-delimited fzf extended-search token, or null if modifier-only. */
export function parseFzfToken(raw: string): FzfTerm | null {
  if (raw.length === 0) return null;
  let rest = raw;
  let negated = false;
  if (rest.startsWith('!')) {
    negated = true;
    rest = rest.slice(1);
    if (rest.length === 0) return null;
  }

  let kind: FzfTermKind = negated ? 'exact' : 'fuzzy';
  let value = rest;

  if (rest.startsWith("'")) {
    kind = 'exact';
    value = rest.slice(1);
  } else if (rest.startsWith('^') && rest.endsWith('$') && rest.length >= 2) {
    kind = 'equal';
    value = rest.slice(1, -1);
  } else if (rest.startsWith('^')) {
    kind = 'prefix';
    value = rest.slice(1);
  } else if (rest.endsWith('$')) {
    kind = 'suffix';
    value = rest.slice(0, -1);
  }

  if (value.length === 0) return null;
  return {
    kind,
    value,
    lowerValue: value.toLowerCase(),
    negated,
    caseSensitive: hasUppercase(value),
  };
}

/**
 * Parse a query into OR-separated clauses of AND-combined `FzfTerm`s.
 *
 * `|` must be whitespace-delimited (as in fzf) so it does not collide with
 * punctuation inside a token.
 */
export function parseFzfQuery(query: string): readonly (readonly FzfTerm[])[] {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return [];
  const clauses: FzfTerm[][] = [[]];
  for (const token of tokens) {
    if (token === '|') {
      if (clauses[clauses.length - 1]!.length > 0) clauses.push([]);
      continue;
    }
    const parsed = parseFzfToken(token);
    if (parsed !== null) clauses[clauses.length - 1]!.push(parsed);
  }
  return clauses.filter((clause) => clause.length > 0);
}

/** Whether the query uses any explicit fzf syntax (`'`, `!`, `^`, `$`, `|`). */
export function hasFzfOperators(query: string): boolean {
  return queryTokens(query).some((token) => (
    token === '|' || token.startsWith("'") || token.startsWith('!') || token.startsWith('^') || token.endsWith('$')
  ));
}

export function fuzzyScore(text: string, query: string, caseSensitive = false): number {
  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  if (needle.length === 0) return 0;

  const positions: number[] = [];
  let queryIndex = 0;
  for (let index = 0; index < haystack.length && queryIndex < needle.length; index += 1) {
    if (haystack[index] === needle[queryIndex]) {
      positions.push(index);
      queryIndex += 1;
    }
  }
  if (queryIndex < needle.length) return NO_MATCH;

  let score = 100;
  let previous = -2;
  let run = 0;

  for (const position of positions) {
    if (position === previous + 1) {
      run += 1;
      score += run * 6;
    } else {
      run = 0;
    }
    const before = position > 0 ? haystack[position - 1] : '';
    if (position === 0 || BOUNDARY.test(before)) score += 10;
    // A camelCase hump: a capital following a lower case letter reads as the
    // start of a word even without a separator.
    if (position > 0
      && text[position] !== text[position].toLowerCase()
      && text[position - 1] === text[position - 1].toLowerCase()) {
      score += 8;
    }
    if (position === 0) score += 12;
    previous = position;
  }

  if (haystack.startsWith(needle)) score += 20;

  const span = positions[positions.length - 1]! - positions[0]! + 1;
  score -= span * 0.4;
  score -= (haystack.length - needle.length) * 0.1;
  return score;
}

/** Score a contiguous exact match at `at` on the same scale as `fuzzyScore`. */
function scoreContiguous(rawText: string, haystack: string, needle: string, at: number): number {
  let score = 100;
  // Same consecutive-run bonus as `fuzzyScore`: sum_{k=1}^{n-1} 6*k.
  for (let offset = 0; offset < needle.length; offset += 1) {
    const position = at + offset;
    if (offset > 0) score += offset * 6;
    const before = position > 0 ? haystack[position - 1] : '';
    if (position === 0 || BOUNDARY.test(before)) score += 10;
    if (position > 0
      && rawText[position] !== rawText[position]!.toLowerCase()
      && rawText[position - 1] === rawText[position - 1]!.toLowerCase()) {
      score += 8;
    }
    if (position === 0) score += 12;
  }
  if (at === 0) score += 20;
  score -= needle.length * 0.4;
  score -= (haystack.length - needle.length) * 0.1;
  return score;
}

/** Find the best contiguous occurrence of `needle` in `haystack`, preferring a word boundary. */
function bestExactIndex(haystack: string, needle: string): number {
  let first = -1;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
    if (first < 0) first = at;
    if (at === 0 || BOUNDARY.test(haystack[at - 1]!)) return at;
  }
  return first;
}

/** Score one `FzfTerm` against a single string (ignoring `negated`). */
function scoreTextForTerm(rawText: string, lowerText: string, term: FzfTerm): number {
  const haystack = term.caseSensitive ? rawText : lowerText;
  const needle = term.caseSensitive ? term.value : term.lowerValue;
  if (needle.length === 0) return 0;

  switch (term.kind) {
    case 'fuzzy':
      return fuzzyScore(term.caseSensitive ? rawText : lowerText, needle, term.caseSensitive);
    case 'exact': {
      const at = bestExactIndex(haystack, needle);
      return at < 0 ? NO_MATCH : scoreContiguous(rawText, haystack, needle, at);
    }
    case 'prefix':
      return haystack.startsWith(needle) ? scoreContiguous(rawText, haystack, needle, 0) + 15 : NO_MATCH;
    case 'suffix': {
      if (haystack.endsWith(needle)) {
        return scoreContiguous(rawText, haystack, needle, haystack.length - needle.length) + 15;
      }
      if (!needle.includes('.')) {
        const stem = stripNoteExt(haystack);
        if (stem.length !== haystack.length && stem.endsWith(needle)) {
          return scoreContiguous(rawText, haystack, needle, stem.length - needle.length) + 12;
        }
      }
      return NO_MATCH;
    }
    case 'equal': {
      if (haystack === needle) return scoreContiguous(rawText, haystack, needle, 0) + 30;
      if (!needle.includes('.')) {
        const stem = stripNoteExt(haystack);
        if (stem.length !== haystack.length && stem === needle) {
          return scoreContiguous(rawText, haystack, needle, 0) + 25;
        }
      }
      return NO_MATCH;
    }
  }
}

/**
 * The words of a query. Quick open matches each word on its own and wants all
 * of them, the way fzf does, so `docker es` finds `Docker/deploy_es.md`: as
 * one subsequence the space had to be in the name too, and nothing matched.
 */
export const queryTokens = (query: string): string[] => query.trim().split(/\s+/).filter((token) => token.length > 0);

function subsequence(haystack: string, needle: string): number[] | null {
  const positions: number[] = [];
  let queryIndex = 0;
  for (let index = 0; index < haystack.length && queryIndex < needle.length; index += 1) {
    if (haystack[index] === needle[queryIndex]) {
      positions.push(index);
      queryIndex += 1;
    }
  }
  return queryIndex === needle.length ? positions : null;
}

/**
 * Where a word sits whole in the text, preferring a start of a word, so the
 * highlight shows `es` in `docker_es` rather than an `e` from one word and an
 * `s` from the next.
 */
function occurrence(haystack: string, needle: string): number[] | null {
  const at = bestExactIndex(haystack, needle);
  return at < 0 ? null : Array.from(needle, (_, offset) => at + offset);
}

function termPositions(rawText: string, lowerText: string, term: FzfTerm): number[] | null {
  if (term.negated) return null;
  const haystack = term.caseSensitive ? rawText : lowerText;
  const needle = term.caseSensitive ? term.value : term.lowerValue;
  if (needle.length === 0) return null;
  switch (term.kind) {
    case 'fuzzy':
      return occurrence(haystack, needle) ?? subsequence(haystack, needle);
    case 'exact':
      return occurrence(haystack, needle);
    case 'prefix':
      return haystack.startsWith(needle) ? Array.from(needle, (_, offset) => offset) : null;
    case 'suffix': {
      if (haystack.endsWith(needle)) {
        const start = haystack.length - needle.length;
        return Array.from(needle, (_, offset) => start + offset);
      }
      if (!needle.includes('.')) {
        const stem = stripNoteExt(haystack);
        if (stem.length !== haystack.length && stem.endsWith(needle)) {
          const start = stem.length - needle.length;
          return Array.from(needle, (_, offset) => start + offset);
        }
      }
      return null;
    }
    case 'equal': {
      if (haystack === needle) return Array.from(needle, (_, offset) => offset);
      if (!needle.includes('.')) {
        const stem = stripNoteExt(haystack);
        if (stem.length !== haystack.length && stem === needle) {
          return Array.from(needle, (_, offset) => offset);
        }
      }
      return null;
    }
  }
}

/**
 * Which characters of `text` the match consumed, for highlighting. With
 * several words, each word's own characters, so a name shows the words it
 * carries even when another word matched in the path instead. Negated terms
 * (`!foo`) never highlight.
 */
export function matchPositions(text: string, query: string): number[] | null {
  const clauses = parseFzfQuery(query);
  if (clauses.length === 0) return [];
  const lowerText = text.toLowerCase();
  const all = new Set<number>();
  let any = false;
  for (const clause of clauses) {
    for (const term of clause) {
      if (term.negated) continue;
      const positions = termPositions(text, lowerText, term);
      if (positions === null) continue;
      any = true;
      for (const position of positions) all.add(position);
    }
  }
  return any ? [...all].sort((a, b) => a - b) : null;
}

function scoreParsedTerm(keys: ScoreKeys, term: FzfTerm, options: ScoreOptions): number {
  const rawName = keys.rawName ?? keys.nameKey;
  const rawPath = keys.rawPath ?? keys.pathKey;
  const nameRaw = scoreTextForTerm(rawName, keys.nameKey, term);
  const pathRaw = scoreTextForTerm(rawPath, keys.pathKey, term);
  const name = nameRaw === NO_MATCH ? NO_MATCH : nameRaw + (options.pathQuery ? 6 : 25);
  const path = pathRaw === NO_MATCH ? NO_MATCH : pathRaw + (options.pathQuery ? 22 : 8);
  return Math.max(name, path);
}

function scoreClauses(
  keys: ScoreKeys,
  clauses: readonly (readonly FzfTerm[])[],
  options: ScoreOptions,
): number {
  if (clauses.length === 0) return options.frecencyBoost;
  let bestClause = NO_MATCH;
  for (const clause of clauses) {
    let total = 0;
    let positiveCount = 0;
    let failed = false;
    for (const term of clause) {
      if (term.negated) {
        const rawName = keys.rawName ?? keys.nameKey;
        const rawPath = keys.rawPath ?? keys.pathKey;
        if (scoreTextForTerm(rawName, keys.nameKey, term) !== NO_MATCH
          || scoreTextForTerm(rawPath, keys.pathKey, term) !== NO_MATCH) {
          failed = true;
          break;
        }
        continue;
      }
      const best = scoreParsedTerm(keys, term, options);
      if (best === NO_MATCH) {
        failed = true;
        break;
      }
      total += best;
      positiveCount += 1;
    }
    if (failed) continue;
    const score = (positiveCount > 0 ? total / positiveCount : 0) + options.frecencyBoost;
    if (score > bestClause) bestClause = score;
  }
  return bestClause;
}

/**
 * The best a candidate scores across the keys it offers.
 *
 * The name is worth more than the path, because people search for what a note
 * is called far more often than for where it lives. A query containing a slash
 * says otherwise about itself, and flips the weighting.
 */
export function scoreCandidate(keys: ScoreKeys, query: string, options: ScoreOptions): number {
  const clauses = parseFzfQuery(query);
  if (clauses.length === 0) return options.frecencyBoost;
  return scoreClauses(keys, clauses, options);
}

/** A query is about location when any positive term names one. */
export const isPathQuery = (query: string): boolean => parseFzfQuery(query)
  .some((clause) => clause.some((term) => !term.negated && term.value.includes('/')));

/**
 * The top `limit` candidates, without sorting the rest.
 *
 * A bounded max-heap keyed on the *worst* kept entry, so a vault of several
 * thousand notes costs one scoring pass and a heap of ten, rather than a full
 * sort per keystroke. The comparison falls through to the path and then to
 * input order so the ranking is total: equal scores must not reorder between
 * keystrokes, or the list flickers under the fingers while you are aiming at it.
 */
export function rankCandidates<T extends ScoreKeys>(
  candidates: readonly T[],
  query: string,
  optionsFor: (candidate: T) => ScoreOptions,
  limit: number,
): T[] {
  const bounded = Math.max(0, Math.floor(limit));
  if (bounded === 0) return [];
  const clauses = parseFzfQuery(query);

  interface Ranked { candidate: T; score: number; index: number }
  const heap: Ranked[] = [];
  const worseFirst = (a: Ranked, b: Ranked): number => (
    b.score - a.score
    || a.candidate.pathKey.localeCompare(b.candidate.pathKey)
    || a.index - b.index
  );
  const swap = (left: number, right: number) => {
    const held = heap[left];
    heap[left] = heap[right];
    heap[right] = held;
  };

  const raise = (start: number) => {
    let index = start;
    while (index > 0) {
      const parent = (index - 1) >>> 1;
      if (worseFirst(heap[index], heap[parent]) <= 0) break;
      swap(index, parent);
      index = parent;
    }
  };
  const sink = () => {
    let index = 0;
    for (;;) {
      const left = index * 2 + 1;
      if (left >= heap.length) return;
      const right = left + 1;
      const worst = right < heap.length && worseFirst(heap[right], heap[left]) > 0 ? right : left;
      if (worseFirst(heap[worst], heap[index]) <= 0) return;
      swap(worst, index);
      index = worst;
    }
  };

  candidates.forEach((candidate, index) => {
    const score = scoreClauses(candidate, clauses, optionsFor(candidate));
    if (score === NO_MATCH) return;
    const entry: Ranked = { candidate, score, index };
    if (heap.length < bounded) {
      heap.push(entry);
      raise(heap.length - 1);
      return;
    }
    if (worseFirst(entry, heap[0]) >= 0) return;
    heap[0] = entry;
    sink();
  });

  return heap.sort(worseFirst).map((entry) => entry.candidate);
}

/**
 * How long to wait after a keystroke before searching inside the notes.
 *
 * Adaptive, because the cost is not the same for every query. One or two
 * characters match nearly every file, so the scan does the most work and
 * returns the least useful answer; a longer query is both cheaper to satisfy
 * and more likely to be what the reader actually meant, so it starts sooner.
 * Ported from the same plugin as the ranking, where these numbers were tuned
 * against a vault this size.
 */
export function contentDebounceMs(query: string): number {
  const length = [...query.trim()].length;
  if (length === 0) return 120;
  if (length === 1) return 260;
  if (length === 2) return 180;
  return 110;
}
