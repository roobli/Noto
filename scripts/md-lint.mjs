#!/usr/bin/env node
/**
 * Markdown portability checker & auto-fixer for GitHub / Typora / Noto.
 *
 * Scans `.md` files for diagram and inline-SVG syntax that breaks under
 * standard CommonMark or Mermaid parsers (GitHub, Typora, etc.), reports every
 * finding with exact file:line coordinates, and can safely auto-fix the
 * deterministic cases (`--fix`) after re-verifying every rewritten Mermaid
 * block with the real Mermaid parser.
 *
 * Usage:
 *   node scripts/md-lint.mjs <file-or-dir...>            # read-only check
 *   node scripts/md-lint.mjs --diff <file-or-dir...>     # preview fixes
 *   node scripts/md-lint.mjs --fix <file-or-dir...>      # apply verified fixes
 *   node scripts/md-lint.mjs --only=mermaid <path>       # only Mermaid rules
 *   node scripts/md-lint.mjs --only=svg <path>           # only SVG rules
 *   node scripts/md-lint.mjs --json <path>               # JSON output
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', '.noto', 'node_modules', 'dist', 'build', 'out', '.vite', '.next', '__pycache__', '.venv',
]);

const BARE_ASCII_WORD = /^[A-Za-z0-9]+$/;

let mermaidReady = null;

async function getMermaid() {
  if (!mermaidReady) {
    mermaidReady = (async () => {
      if (typeof globalThis.window === 'undefined' || typeof globalThis.document === 'undefined') {
        const { Window } = await import('happy-dom');
        const win = new Window();
        globalThis.window = win;
        globalThis.document = win.document;
      }
      const { default: mermaid } = await import('mermaid');
      mermaid.initialize({ startOnLoad: false, suppressErrorRendering: true });
      return mermaid;
    })();
  }
  return mermaidReady;
}

/** Count 1-based line number of character offset `at` in `text`. */
function lineOf(text, at) {
  let line = 1;
  for (let i = 0; i < at && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function stripFrontMatter(source) {
  return source.replace(/^\s*---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
}

function isXyChart(source) {
  return /^\s*(?:%%.*\r?\n\s*)*xychart(?:-beta)?\b/.test(stripFrontMatter(source));
}

function isTimeline(source) {
  return /^\s*(?:%%.*\r?\n\s*)*timeline\b/.test(stripFrontMatter(source));
}

function isSequenceDiagram(source) {
  return /^\s*(?:%%.*\r?\n\s*)*sequenceDiagram\b/.test(stripFrontMatter(source));
}

function quoteXyString(raw) {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return trimmed;
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) return trimmed;
  return `"${trimmed.replace(/"/g, "'")}"`;
}

function quoteXyTitleIfNeeded(raw) {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) return trimmed;
  if (BARE_ASCII_WORD.test(trimmed)) return trimmed;
  return quoteXyString(trimmed);
}

function normaliseCategoryList(list) {
  const items = [];
  let cursor = 0;
  const len = list.length;
  while (cursor < len) {
    while (cursor < len && /\s/.test(list[cursor])) cursor += 1;
    if (cursor >= len) break;
    if (list[cursor] === '"') {
      let end = cursor + 1;
      while (end < len && list[end] !== '"') end += 1;
      if (end < len) end += 1;
      items.push(list.slice(cursor, end));
      cursor = end;
      while (cursor < len && list[cursor] !== ',') cursor += 1;
      if (cursor < len && list[cursor] === ',') cursor += 1;
      continue;
    }
    const comma = list.indexOf(',', cursor);
    const raw = (comma < 0 ? list.slice(cursor) : list.slice(cursor, comma)).trim();
    if (raw.length > 0) items.push(quoteXyString(raw));
    if (comma < 0) break;
    cursor = comma + 1;
  }
  return items.join(', ');
}

/** Fix unquoted CJK / punctuation labels in Mermaid `xychart` / `xychart-beta`. */
export function fixXyChartSource(source) {
  if (!isXyChart(source)) return source;
  const fmMatch = /^\s*---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(source);
  const frontMatter = fmMatch ? fmMatch[0] : '';
  const body = fmMatch ? source.slice(frontMatter.length) : source;

  const normalised = body
    .split('\n')
    .map((line) => {
      if (/^\s*%%/.test(line)) return line;
      const cr = line.endsWith('\r') ? '\r' : '';
      const clean = cr ? line.slice(0, -1) : line;

      const xCat = /^([ \t]*x-axis\b)([^\n[]*)\[([^\n\]]*)\]([ \t]*)$/.exec(clean);
      if (xCat) {
        const prefix = xCat[1];
        const titleRaw = xCat[2].trim();
        const titlePart = titleRaw.length > 0 ? ` ${quoteXyTitleIfNeeded(titleRaw)}` : '';
        const listPart = normaliseCategoryList(xCat[3]);
        return `${prefix}${titlePart} [${listPart}]${xCat[4]}${cr}`;
      }

      const axisRange = /^([ \t]*(?:x|y)-axis)([ \t]+)(.+?)([ \t]+-?\d+(?:\.\d+)?[ \t]*-->[ \t]*-?\d+(?:\.\d+)?[ \t]*)$/.exec(clean);
      if (axisRange) {
        return `${axisRange[1]}${axisRange[2]}${quoteXyTitleIfNeeded(axisRange[3])}${axisRange[4]}${cr}`;
      }

      const yOnly = /^([ \t]*y-axis)([ \t]+)(.+)$/.exec(clean);
      if (yOnly && !/-->/.test(yOnly[3])) {
        return `${yOnly[1]}${yOnly[2]}${quoteXyTitleIfNeeded(yOnly[3])}${cr}`;
      }

      const titleLine = /^([ \t]*title)([ \t]+)(.+)$/.exec(clean);
      if (titleLine) {
        return `${titleLine[1]}${titleLine[2]}${quoteXyTitleIfNeeded(titleLine[3])}${cr}`;
      }

      return line;
    })
    .join('\n');

  return frontMatter + normalised;
}

/**
 * Fix ASCII `HH:MM` colons inside Mermaid `timeline` period labels (before ` : `),
 * which Mermaid's timeline lexer mistakes for the event delimiter.
 * Replaces `:` between digits with `∶` (U+2236 ratio sign, visually identical).
 */
export function fixTimelineSource(source) {
  if (!isTimeline(source)) return source;
  return source
    .split('\n')
    .map((line) => {
      if (/^\s*(?:%%|timeline\b|title\b|section\b)/i.test(line)) return line;
      const sep = line.indexOf(' : ');
      if (sep < 0) return line;
      const head = line.slice(0, sep);
      const fixedHead = head.replace(/(\d):(\d)/g, '$1\u2236$2');
      return fixedHead === head ? line : fixedHead + line.slice(sep);
    })
    .join('\n');
}

/**
 * Escape bare semicolons `;` inside `sequenceDiagram` message labels as `#59;`
 * (preserving existing HTML/Mermaid entities like `&amp;` or `#59;`), since
 * Mermaid treats unescaped `;` in sequence messages as a statement separator.
 */
export function fixSequenceSemicolons(source) {
  if (!isSequenceDiagram(source)) return source;
  return source
    .split('\n')
    .map((line) => {
      if (/^\s*%%/.test(line)) return line;
      const msg = /^([ \t]*[^:\n]+?(?:-->>|->>|-->|->|--x|-x|--\)|-\))[^:\n]+?:)(.+)$/.exec(line);
      if (!msg) return line;
      const body = msg[2];
      if (!body.includes(';')) return line;
      // Replace `;` not closing an `&entity;` or `#123;` reference.
      const fixedBody = body.replace(/(?<!&[A-Za-z0-9#]+)(?<!#[0-9]+);/g, '#59;');
      return fixedBody === body ? line : msg[1] + fixedBody;
    })
    .join('\n');
}

/** Attempt deterministic fixes on a failing Mermaid block; returns `{ fixed, rule }` or null. */
export function proposeMermaidFix(source) {
  if (isXyChart(source)) {
    const fixed = fixXyChartSource(source);
    if (fixed !== source) return { fixed, rule: 'mermaid/xychart-quotes' };
  }
  if (isTimeline(source)) {
    const fixed = fixTimelineSource(source);
    if (fixed !== source) return { fixed, rule: 'mermaid/timeline-colon' };
  }
  if (isSequenceDiagram(source)) {
    const fixed = fixSequenceSemicolons(source);
    if (fixed !== source) return { fixed, rule: 'mermaid/sequence-semicolon' };
  }
  return null;
}

/**
 * Locate all fenced code blocks (` ``` ` or `~~~`) so SVG rules never touch
 * code examples inside fences, and Mermaid rules find every `mermaid` fence.
 */
export function scanFences(text) {
  const fences = [];
  const lines = text.split('\n');
  let offset = 0;
  let open = null;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const lineStart = offset;
    const lineEnd = offset + rawLine.length;
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    offset = lineEnd + 1;

    if (!open) {
      const m = /^[ \t]{0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(line);
      if (m) {
        const marker = m[1];
        const info = m[2].trim();
        // Backtick fences cannot have backticks in their info string (CommonMark).
        if (marker[0] === '`' && info.includes('`')) continue;
        open = {
          char: marker[0],
          len: marker.length,
          lang: info.split(/\s+/)[0]?.toLowerCase() ?? '',
          fenceStart: lineStart,
          bodyStart: offset,
          openLine: i + 1,
        };
      }
    } else {
      const closeRe = new RegExp(`^[ \\t]{0,3}${open.char}{${open.len},}[ \\t]*$`);
      if (closeRe.test(line)) {
        const bodyEnd = Math.max(open.bodyStart, lineStart - (rawLine.endsWith('\r') || (lineStart > 0 && text[lineStart - 1] === '\n' && text[lineStart - 2] === '\r') ? 2 : 1));
        fences.push({
          lang: open.lang,
          fenceStart: open.fenceStart,
          fenceEnd: lineEnd,
          bodyStart: open.bodyStart,
          bodyEnd: Math.max(open.bodyStart, lineStart > 0 && text[lineStart - 1] === '\n'
            ? (lineStart > 1 && text[lineStart - 2] === '\r' ? lineStart - 2 : lineStart - 1)
            : lineStart),
          openLine: open.openLine,
        });
        open = null;
      }
    }
  }
  return fences;
}

/**
 * Find and optionally fix raw inline `<svg ...>...</svg>` blocks outside code
 * fences that break CommonMark / Typora HTML-block rules:
 *   - `svg/blank-lines`: blank lines inside `<svg>...</svg>` split the block
 *   - `svg/single-line`: `<svg ...><child>` on one line prevents Type-7 HTML block
 *   - `svg/adjacent-caption`: non-blank line right after `</svg>` gets swallowed
 */
export function lintAndFixSvgs(text, fences) {
  const issues = [];
  const edits = [];
  const eol = text.includes('\r\n') ? '\r\n' : '\n';

  const insideFence = (pos) => fences.some((f) => pos >= f.fenceStart && pos <= f.fenceEnd);

  const svgOpenRe = /<svg(?=[\s>])[^>]*>/gi;
  let match;
  while ((match = svgOpenRe.exec(text)) !== null) {
    const start = match.index;
    if (insideFence(start)) continue;
    // Skip self-closing `<svg ... />`.
    if (match[0].trimEnd().endsWith('/>')) continue;
    // Only inspect `<svg>` that starts a line (block-level inline SVG).
    const prevNl = text.lastIndexOf('\n', start - 1);
    const linePrefix = text.slice(prevNl + 1, start);
    if (!/^[ \t]*$/.test(linePrefix)) continue;

    const closeIdx = text.toLowerCase().indexOf('</svg>', start + match[0].length);
    if (closeIdx < 0) continue;
    const end = closeIdx + 6;
    if (insideFence(end)) continue;

    const original = text.slice(start, end);
    const line = lineOf(text, start);
    let fixed = original;

    // Rule 1: blank lines inside `<svg>...</svg>` break CommonMark HTML blocks.
    const hasBlankLines = /\r?\n[ \t]*\r?\n/.test(fixed);
    if (hasBlankLines) {
      fixed = fixed
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0)
        .join(eol);
      issues.push({
        line,
        rule: 'svg/blank-lines',
        fixable: true,
        message: 'Inline <svg> contains blank lines, which terminate CommonMark HTML blocks.',
      });
    }

    // Rule 2: single-line `<svg ...><child>...</svg>` is parsed as inline HTML
    // inside a paragraph instead of a CommonMark Type-7 HTML block — UNLESS it
    // is already inside a surrounding CommonMark Type-6 HTML block (such as
    // `<div>\n<svg ...>...</svg>\n</div>`).
    const prevLineEnd = prevNl;
    const prevPrevNl = prevLineEnd > 0 ? text.lastIndexOf('\n', prevLineEnd - 1) : -1;
    const prevLine = prevLineEnd >= 0 ? text.slice(prevPrevNl + 1, prevLineEnd).replace(/\r$/, '') : '';
    const insideOuterHtmlBlock = /^[ \t]*<(?:div|figure|section|article|aside|details|center|table|td|th|tr|tbody|thead)\b/i.test(prevLine);

    const openTagEnd = fixed.indexOf('>') + 1;
    const afterOpen = fixed.slice(openTagEnd);
    const isSingleLineOpen = !insideOuterHtmlBlock && !/^[ \t]*\r?\n/.test(afterOpen);
    if (isSingleLineOpen) {
      const inner = afterOpen.slice(0, afterOpen.toLowerCase().lastIndexOf('</svg>')).trim();
      fixed = `${fixed.slice(0, openTagEnd)}${eol}  ${inner}${eol}</svg>`;
      issues.push({
        line,
        rule: 'svg/single-line',
        fixable: true,
        message: 'Single-line <svg>...</svg> is parsed as inline paragraph HTML; put opening <svg> on its own line.',
      });
    }

    // Rule 3: trailing prose immediately on the next line after `</svg>`
    // (without a blank line) is swallowed into the CommonMark Type-7 HTML block.
    const afterSvg = text.slice(end);
    const nextLineMatch = /^[ \t]*(\r?\n)([ \t]*\S[^\r\n]*)/.exec(afterSvg);
    const hasAdjacentCaption = nextLineMatch !== null
      && !/^[ \t]*<\/(?:div|figure|section|article|aside|details|center|table|td|th|tr|tbody|thead)\b/i.test(nextLineMatch[2]);
    let replaceEnd = end;
    let suffix = '';
    if (hasAdjacentCaption) {
      replaceEnd = end + nextLineMatch[0].length - nextLineMatch[2].length;
      suffix = `${eol}${eol}`;
      issues.push({
        line: lineOf(text, end),
        rule: 'svg/adjacent-caption',
        fixable: true,
        message: 'Text immediately follows </svg> without a blank line and is swallowed into the HTML block.',
      });
    }

    if (fixed !== original || hasAdjacentCaption) {
      edits.push({ start, end: replaceEnd, replacement: fixed + suffix });
    }

    svgOpenRe.lastIndex = end;
  }

  return { issues, edits };
}

/** Lint (and compute verified fixes for) a single Markdown string. */
export async function lintMarkdown(text, options = {}) {
  const only = options.only ?? 'all';
  const checkMermaid = only === 'all' || only === 'mermaid';
  const checkSvg = only === 'all' || only === 'svg';

  const fences = scanFences(text);
  const issues = [];
  const edits = [];

  if (checkMermaid) {
    const mermaidFences = fences.filter((f) => f.lang === 'mermaid');
    if (mermaidFences.length > 0) {
      const mermaid = await getMermaid();
      for (const fence of mermaidFences) {
        const src = text.slice(fence.bodyStart, fence.bodyEnd);
        try {
          await mermaid.parse(src);
        } catch (err) {
          const summary = String(err?.message ?? err).split('\n')[0].trim();
          const proposal = proposeMermaidFix(src);
          let verifiedFix = null;
          if (proposal) {
            try {
              await mermaid.parse(proposal.fixed);
              verifiedFix = proposal;
            } catch {
              verifiedFix = null;
            }
          }
          if (verifiedFix) {
            issues.push({
              line: fence.openLine,
              rule: verifiedFix.rule,
              fixable: true,
              message: `Mermaid parse error (${summary})`,
            });
            edits.push({
              start: fence.bodyStart,
              end: fence.bodyEnd,
              replacement: verifiedFix.fixed,
            });
          } else {
            issues.push({
              line: fence.openLine,
              rule: 'mermaid/parse',
              fixable: false,
              message: `Mermaid parse error (${summary})`,
            });
          }
        }
      }
    }
  }

  if (checkSvg) {
    const svgResult = lintAndFixSvgs(text, fences);
    issues.push(...svgResult.issues);
    edits.push(...svgResult.edits);
  }

  issues.sort((a, b) => a.line - b.line);
  edits.sort((a, b) => a.start - b.start);

  let fixedText = text;
  if (edits.length > 0) {
    let out = '';
    let cursor = 0;
    for (const edit of edits) {
      if (edit.start < cursor) continue;
      out += text.slice(cursor, edit.start) + edit.replacement;
      cursor = edit.end;
    }
    out += text.slice(cursor);
    fixedText = out;
  }

  return { issues, fixedText, changed: fixedText !== text };
}

async function collectMarkdownFiles(targets) {
  const files = [];
  const walk = async (target) => {
    const stat = await fs.stat(target);
    if (stat.isFile()) {
      if (/\.(md|markdown|mdown|mkd)$/i.test(target)) files.push(target);
      return;
    }
    if (!stat.isDirectory()) return;
    const entries = await fs.readdir(target, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.') continue;
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      await walk(path.join(target, entry.name));
    }
  };
  for (const target of targets) await walk(path.resolve(target));
  files.sort();
  return files;
}

function previewDiff(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const lines = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    if (a[i] !== b[i]) {
      if (a[i] !== undefined) lines.push(`  - L${i + 1}: ${a[i].slice(0, 140)}`);
      if (b[i] !== undefined) lines.push(`  + L${i + 1}: ${b[i].slice(0, 140)}`);
      if (lines.length >= 20) { lines.push('  ... (diff truncated)'); break; }
    }
  }
  return lines.join('\n');
}

async function main(argv) {
  let fix = false;
  let showDiff = false;
  let asJson = false;
  let only = 'all';
  const targets = [];

  for (const arg of argv) {
    if (arg === '--fix') fix = true;
    else if (arg === '--diff') showDiff = true;
    else if (arg === '--json') asJson = true;
    else if (arg.startsWith('--only=')) only = arg.slice('--only='.length);
    else if (arg === '--help' || arg === '-h') {
      console.log([
        'Usage: node scripts/md-lint.mjs [--fix] [--diff] [--only=mermaid|svg] [--json] <path...>',
        '',
        'Options:',
        '  --fix             Apply verified auto-fixes in place',
        '  --diff            Print line-level before/after preview without writing',
        '  --only=mermaid    Run only Mermaid syntax checks & fixes',
        '  --only=svg        Run only inline <svg> CommonMark checks & fixes',
        '  --json            Emit machine-readable JSON report',
      ].join('\n'));
      process.exit(0);
    } else {
      targets.push(arg);
    }
  }

  if (targets.length === 0) {
    console.error('Error: pass at least one markdown file or folder.');
    process.exit(2);
  }
  if (!['all', 'mermaid', 'svg'].includes(only)) {
    console.error(`Error: invalid --only=${only} (expected all, mermaid, or svg).`);
    process.exit(2);
  }

  const files = await collectMarkdownFiles(targets);
  const report = [];
  const countsByRule = {};
  let totalIssues = 0;
  let totalFixable = 0;
  let totalManual = 0;
  let filesFixed = 0;

  for (const file of files) {
    const text = await fs.readFile(file, 'utf8');
    // Fast skip files that hold neither a mermaid fence nor an `<svg` tag.
    const maybeMermaid = (only === 'all' || only === 'mermaid') && text.includes('mermaid');
    const maybeSvg = (only === 'all' || only === 'svg') && /<svg/i.test(text);
    if (!maybeMermaid && !maybeSvg) continue;

    const result = await lintMarkdown(text, { only });
    if (result.issues.length === 0) continue;

    totalIssues += result.issues.length;
    for (const issue of result.issues) {
      countsByRule[issue.rule] = (countsByRule[issue.rule] ?? 0) + 1;
      if (issue.fixable) totalFixable += 1;
      else totalManual += 1;
    }

    if (fix && result.changed) {
      await fs.writeFile(file, result.fixedText, 'utf8');
      filesFixed += 1;
    }

    report.push({
      file,
      issues: result.issues,
      fixed: fix && result.changed,
      diff: showDiff && result.changed ? previewDiff(text, result.fixedText) : undefined,
    });
  }

  if (asJson) {
    console.log(JSON.stringify({
      scannedFiles: files.length,
      filesWithIssues: report.length,
      totalIssues,
      totalFixable,
      totalManual,
      filesFixed,
      countsByRule,
      report,
    }, null, 2));
  } else {
    for (const entry of report) {
      const rel = targets.length === 1 ? path.relative(path.resolve(targets[0]), entry.file) || path.basename(entry.file) : entry.file;
      console.log(`\n${rel}${entry.fixed ? '  [FIXED]' : ''}`);
      for (const issue of entry.issues) {
        const tag = issue.fixable ? (entry.fixed ? 'fixed' : 'auto-fixable') : 'manual';
        console.log(`  L${issue.line}  [${issue.rule}] (${tag})  ${issue.message}`);
      }
      if (entry.diff) console.log(entry.diff);
    }
    console.log('\nSummary:');
    console.log(`  Scanned: ${files.length} markdown files`);
    console.log(`  Files with issues: ${report.length} (${totalIssues} issues: ${totalFixable} auto-fixable, ${totalManual} manual)`);
    if (Object.keys(countsByRule).length > 0) {
      console.log('  By rule:', Object.entries(countsByRule).map(([k, v]) => `${k}=${v}`).join(', '));
    }
    if (fix) console.log(`  Fixed files written: ${filesFixed}`);
  }

  process.exit(totalManual > 0 || (!fix && totalIssues > 0) ? 1 : 0);
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  await main(process.argv.slice(2));
}
