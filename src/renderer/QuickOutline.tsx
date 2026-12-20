/**
 * Quick outline: jump to or glance at the current note's headings without
 * touching the file tree in the rail.
 *
 * Opened on its own chord (`Control+O` on macOS, `Ctrl+Shift+O` off it), or
 * by typing `#` at the head of Quick Open (`⌘P`) and handing off here;
 * Backspace on an empty box when it came from `#` hands back to Quick Open.
 *
 * With nothing typed, the full heading tree is drawn in document order with
 * the current section selected and scrolled into view, so one glance shows
 * where you are and what surrounds it. Typing switches to fuzzy-ranked
 * matches with each heading's ancestor trail (`Section › Sub-section`) so
 * repeated sub-headings (`### API`) never look alike.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { isComposing } from './ime';
import type { OutlineEntry } from './outline';
import { SheetWidthHint, stepSheetWidth, type SheetWidthControl } from './sheet-width';
import { matchPositions, rankCandidates, type ScoreKeys } from '../shared/search/v1/fuzzy';

export interface HeadingCandidate extends ScoreKeys {
  readonly entry: OutlineEntry;
  /** Zero-based visual indent depth derived from the heading stack, so skipped
   *  markdown levels (`# Title` -> `#### Detail`) indent cleanly by one step. */
  readonly treeIndent: number;
  /** Parent headings above this one, joined by ` › `. */
  readonly crumb: string;
}

/**
 * Compute each heading's visual tree indent and parent breadcrumb in one pass
 * over the outline. Pure so unit tests can exercise skipped levels and sibling
 * resets directly.
 */
export function prepareOutlineCandidates(outline: readonly OutlineEntry[]): HeadingCandidate[] {
  const stack: OutlineEntry[] = [];
  return outline.map((entry) => {
    while (stack.length > 0 && stack[stack.length - 1]!.depth >= entry.depth) {
      stack.pop();
    }
    const crumb = stack.map((ancestor) => ancestor.text).join(' › ');
    const treeIndent = Math.min(stack.length, 4);
    stack.push(entry);
    return {
      entry,
      treeIndent,
      crumb,
      nameKey: entry.text.toLowerCase(),
      pathKey: crumb.toLowerCase(),
      rawName: entry.text,
      rawPath: crumb,
    };
  });
}

/** Filter and rank headings when `query` is non-empty, or keep document order. */
export function filterOutlineCandidates(
  candidates: readonly HeadingCandidate[],
  rawQuery: string,
): { readonly items: readonly HeadingCandidate[]; readonly terms: string } {
  const terms = rawQuery.replace(/^#+\s*/, '').trim();
  if (terms.length === 0) return { items: candidates, terms: '' };
  const ranked = rankCandidates(
    candidates,
    terms,
    () => ({ pathQuery: false, frecencyBoost: 0 }),
    candidates.length,
  );
  return { items: ranked, terms };
}

function Highlighted({ text, query }: { text: string; query: string }) {
  const positions = useMemo(() => new Set(matchPositions(text, query) ?? []), [text, query]);
  if (positions.size === 0) return <>{text}</>;
  return (
    <>
      {[...text].map((character, index) => (
        positions.has(index)
          // eslint-disable-next-line react/no-array-index-key -- character index is the identity
          ? <mark key={index} className="quick-hit">{character}</mark>
          // eslint-disable-next-line react/no-array-index-key
          : <span key={index}>{character}</span>
      ))}
    </>
  );
}

export interface QuickOutlineProps {
  readonly open: boolean;
  readonly outline: readonly OutlineEntry[];
  readonly currentHeading?: number;
  /** Initial text after `#` when handed off from Quick Open. */
  readonly initialQuery?: string;
  /** When opened by typing `#` in Quick Open, Backspace on empty returns there. */
  readonly fromQuickOpen?: boolean;
  readonly onBackToQuickOpen?: () => void;
  readonly onGoToBlock: (blockIndex: number) => void;
  readonly onClose: () => void;
  readonly sheet?: SheetWidthControl;
}

const LIST_ID = 'quick-outline-results';
const optionId = (index: number) => `quick-outline-option-${index}`;

export function QuickOutline({
  open,
  outline,
  currentHeading,
  initialQuery = '',
  fromQuickOpen = false,
  onBackToQuickOpen,
  onGoToBlock,
  onClose,
  sheet,
}: QuickOutlineProps) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const dialogRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: -1, y: -1 });
  const wasOpen = useRef(false);

  const candidates = useMemo(() => prepareOutlineCandidates(outline), [outline]);
  const { items, terms } = useMemo(() => filterOutlineCandidates(candidates, query), [candidates, query]);
  const filtering = terms.length > 0;

  // Reset query and initial selection ONLY on the closed-to-open transition so
  // background scroll settling or file updates never wipe what the user typed.
  useLayoutEffect(() => {
    if (!open) {
      wasOpen.current = false;
      return;
    }
    if (wasOpen.current) return;
    wasOpen.current = true;
    setQuery(initialQuery);
    if (initialQuery.trim().length > 0) {
      setActive(0);
    } else {
      const currentAt = candidates.findIndex((item) => item.entry.blockIndex === currentHeading);
      setActive(currentAt >= 0 ? currentAt : 0);
    }
    queueMicrotask(() => inputRef.current?.focus({ preventScroll: true }));
  }, [open, initialQuery, candidates, currentHeading]);

  // Escape closes from anywhere in the window before focus settles.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isComposing(event)) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const current = items.length === 0 ? -1 : Math.min(active, items.length - 1);

  useEffect(() => {
    if (!open || current < 0) return;
    listRef.current?.querySelector(`#${optionId(current)}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, current, filtering]);

  if (!open) return null;

  const choose = (candidate: HeadingCandidate | undefined) => {
    if (!candidate) return;
    onGoToBlock(candidate.entry.blockIndex);
    onClose();
  };

  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isComposing(event)) return;
    if (event.key === 'Backspace' && query.length === 0 && fromQuickOpen && onBackToQuickOpen) {
      event.preventDefault();
      onBackToQuickOpen();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (items.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current < 0 ? 0 : current + step + items.length) % items.length);
      return;
    }
    if (event.key === 'Home' && items.length > 0 && query.length === 0) {
      event.preventDefault();
      setActive(0);
      return;
    }
    if (event.key === 'End' && items.length > 0 && query.length === 0) {
      event.preventDefault();
      setActive(items.length - 1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      choose(items[current]);
    }
  };

  const onDialogKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (stepSheetWidth(event, sheet)) return;
    if (event.key !== 'Tab') return;
    event.preventDefault();
    inputRef.current?.focus();
  };

  return (
    <div
      className="command-palette-scrim quick-outline-scrim"
      data-testid="quick-outline-scrim"
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="command-palette quick-outline"
        data-sheet-width={sheet?.width}
        role="dialog"
        aria-modal="true"
        aria-label="Go to heading"
        data-testid="quick-outline"
        onKeyDown={onDialogKey}
      >
        <div className="dialog-heading quick-outline-head">
          <span className="quick-outline-hash" aria-hidden="true">#</span>
          <input
            ref={inputRef}
            type="text"
            className="palette-input quick-outline-input"
            data-testid="quick-outline-input"
            role="combobox"
            aria-expanded="true"
            aria-controls={LIST_ID}
            aria-activedescendant={current >= 0 ? optionId(current) : undefined}
            aria-label="Go to heading"
            spellCheck={false}
            placeholder={outline.length === 0 ? 'This document has no headings' : 'Go to heading…'}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onFieldKey}
          />
          {outline.length > 0 && (
            <span className="quick-outline-tally" data-testid="quick-outline-tally" aria-live="polite">
              {filtering ? <>{items.length} / {outline.length}</> : <>{outline.length} {outline.length === 1 ? 'heading' : 'headings'}</>}
            </span>
          )}
        </div>

        <div ref={listRef} id={LIST_ID} role="listbox" aria-label="Headings" className="palette-results quick-outline-results">
          {outline.length === 0 ? (
            <p className="palette-empty" data-testid="quick-outline-empty">This document has no headings.</p>
          ) : items.length === 0 ? (
            <p className="palette-empty" data-testid="quick-outline-empty">No heading matches &quot;{terms}&quot;.</p>
          ) : (
            items.map((candidate, index) => {
              const isHere = candidate.entry.blockIndex === currentHeading;
              return (
                <div
                  key={candidate.entry.blockIndex}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === current}
                  aria-current={isHere ? 'location' : undefined}
                  data-testid="quick-outline-row"
                  data-depth={candidate.entry.depth}
                  data-indent={filtering ? 0 : candidate.treeIndent}
                  data-filtering={filtering ? 'true' : 'false'}
                  className={`quick-outline-row${isHere ? ' is-here' : ''}`}
                  onMouseMove={(event) => {
                    if (event.clientX === pointer.current.x && event.clientY === pointer.current.y) return;
                    pointer.current = { x: event.clientX, y: event.clientY };
                    if (index !== current) setActive(index);
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(candidate)}
                >
                  {filtering && (
                    <span className="quick-outline-level" aria-hidden="true">H{candidate.entry.depth}</span>
                  )}
                  <span className="quick-outline-text">
                    <Highlighted text={candidate.entry.text} query={terms} />
                  </span>
                  {filtering && candidate.crumb.length > 0 && (
                    <span className="quick-outline-crumb" title={candidate.crumb}>{candidate.crumb}</span>
                  )}
                  {!filtering && isHere && (
                    <span className="quick-outline-here" aria-hidden="true">here</span>
                  )}
                </div>
              );
            })
          )}
        </div>

        <footer className="palette-foot quick-outline-foot">
          {items.length > 0 && <span><kbd>↑</kbd> <kbd>↓</kbd> move</span>}
          {items.length > 0 && <span><kbd>↩</kbd> jump</span>}
          {fromQuickOpen && query.length === 0 && <span><kbd>⌫</kbd> notes</span>}
          <span className="sheet-foot-end"><SheetWidthHint control={sheet} /><span><kbd>esc</kbd> close</span></span>
        </footer>
      </section>
    </div>
  );
}
