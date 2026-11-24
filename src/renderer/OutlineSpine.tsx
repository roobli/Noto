/**
 * The right-edge outline spine: a full-height, whisper-quiet column of
 * horizontal ticks along the right edge of the document that unveils in
 * place into a borderless, paper-feathered outline when hovered or focused.
 *
 * Stability & visual hierarchy:
 * - Zero scroll jitter at rest: `sampleSpineTicks` is pure on `outline` alone
 *   (never adding or dropping an extra tick as `currentHeading` moves), and
 *   instead returns the sampled tick index closest to `currentHeading` so the
 *   flex stack's tick count and every tick's Y coordinate stay 100% locked
 *   while the document scrolls.
 * - Seamless paper mist: `--paper` core feathering smoothly to transparent on
 *   left, top, and bottom with zero border and zero top/bottom seam.
 * - Balanced three-tier ink hierarchy (`虚实` with legible contrast):
 *   1. Other headings (`其他`): calm readable muted ink (`--muted` at ~`72%`),
 *      legible at a glance without competing with prose.
 *   2. Hovered heading (`光标划过`): crisp `--ink-strong` with medium weight
 *      and a gentle `1.5px` shift so pointer tracking feels alive.
 *   3. Current heading (`当前聚焦`): anchored in rich terracotta-ink blend
 *      (`color-mix(in srgb, var(--accent) 72%, var(--ink-strong))`, `600`
 *      weight) so your reading place stands apart unmistakably from whichever
 *      row the pointer is currently skimming over.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { OutlineEntry } from './outline';
import { prepareOutlineCandidates } from './QuickOutline';

/** Blank paper required to the right of `.ProseMirror` before the spine draws. */
export const MIN_RIGHT_GUTTER = 64;
/** Maximum ticks drawn in the resting strip so a 120-heading spec stays airy. */
const MAX_SPINE_TICKS = 42;

export interface OutlineSpineProps {
  readonly canvasId: string;
  readonly activeId: string | null;
  readonly outline: readonly OutlineEntry[];
  readonly currentHeading?: number;
  readonly hidden?: boolean;
  readonly onGoToBlock: (blockIndex: number) => void;
}

/**
 * Sample `entries` down to a fixed-count list of ticks (`<= limit`) whose
 * length and positions depend ONLY on `entries`, never on `currentHeading`.
 * That guarantees zero vertical layout jitter while scrolling long notes.
 */
export function sampleSpineTicks(
  entries: readonly OutlineEntry[],
  limit = MAX_SPINE_TICKS,
): readonly OutlineEntry[] {
  if (entries.length <= limit) return entries;
  const out: OutlineEntry[] = [];
  let prev = -1;
  for (let i = 0; i < limit; i += 1) {
    const idx = Math.round((i * (entries.length - 1)) / (limit - 1));
    if (idx !== prev) {
      out.push(entries[idx]!);
      prev = idx;
    }
  }
  return out;
}

/**
 * Map `currentHeading` (`blockIndex`) onto the nearest sampled tick at or
 * before it so the lit tick glides smoothly down the fixed tick ladder.
 */
export function activeSampledTickBlock(
  ticks: readonly OutlineEntry[],
  currentHeading: number | undefined,
): number {
  if (currentHeading === undefined || currentHeading < 0 || ticks.length === 0) return -1;
  let chosen = ticks[0]!.blockIndex;
  for (const tick of ticks) {
    if (tick.blockIndex <= currentHeading) chosen = tick.blockIndex;
    else break;
  }
  return chosen;
}

export function OutlineSpine({
  canvasId,
  activeId,
  outline,
  currentHeading,
  hidden = false,
  onGoToBlock,
}: OutlineSpineProps) {
  const [hasRoom, setHasRoom] = useState(false);
  const [open, setOpen] = useState(false);
  const ticksBtnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const candidates = useMemo(() => prepareOutlineCandidates(outline), [outline]);
  // Pure on `outline` alone -> tick count and Y coordinates never shift on scroll!
  const ticks = useMemo(() => sampleSpineTicks(outline), [outline]);
  const activeTickBlock = useMemo(
    () => activeSampledTickBlock(ticks, currentHeading),
    [ticks, currentHeading],
  );
  const currentPos = useMemo(
    () => candidates.findIndex((c) => c.entry.blockIndex === currentHeading),
    [candidates, currentHeading],
  );

  useEffect(() => {
    if (hidden || activeId === null || outline.length < 2) {
      setHasRoom(false);
      setOpen(false);
      return undefined;
    }
    const canvas = globalThis.document.getElementById(canvasId);
    if (!canvas) return undefined;
    const host = canvas.querySelector<HTMLElement>('.canvas-slot:not([hidden]) .noto-editor-host');
    const prose = host?.querySelector<HTMLElement>('.ProseMirror') ?? null;
    if (!host || !prose) {
      setHasRoom(false);
      return undefined;
    }

    let frame = 0;
    const measureNow = () => {
      frame = 0;
      if (host.classList.contains('noto-has-sidenotes')) {
        setHasRoom(false);
        return;
      }
      const canvasRect = canvas.getBoundingClientRect();
      const proseRect = prose.getBoundingClientRect();
      setHasRoom(canvasRect.right - proseRect.right >= MIN_RIGHT_GUTTER);
    };
    const scheduleMeasure = () => {
      if (frame === 0) frame = requestAnimationFrame(measureNow);
    };

    measureNow();
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(canvas);
    observer.observe(prose);
    const mutation = new MutationObserver(scheduleMeasure);
    mutation.observe(host, { attributes: true, attributeFilter: ['class'] });
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      observer.disconnect();
      mutation.disconnect();
    };
  }, [canvasId, activeId, hidden, outline.length]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      listRef.current?.querySelector('.outline-spine-item.is-current')?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, currentHeading]);

  if (hidden || activeId === null || outline.length < 2 || !hasRoom) return null;

  return (
    <aside
      className={open ? 'outline-spine is-open' : 'outline-spine'}
      data-testid="outline-spine"
      aria-label="Document outline"
      onPointerEnter={() => setOpen(true)}
      onPointerMove={() => { if (!open) setOpen(true); }}
      onPointerLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        ticksBtnRef.current?.blur();
      }}
    >
      <button
        ref={ticksBtnRef}
        type="button"
        className="outline-spine-ticks"
        data-testid="outline-spine-ticks"
        aria-label="Show document outline"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {ticks.map((entry) => (
          <span
            key={entry.blockIndex}
            className={entry.blockIndex === activeTickBlock ? 'outline-spine-tick is-current' : 'outline-spine-tick'}
            data-depth={Math.min(entry.depth, 4)}
          />
        ))}
      </button>

      <div
        className="outline-spine-card"
        data-testid="outline-spine-card"
        role="region"
        aria-label="On this page"
        hidden={!open}
      >
        <div ref={listRef} className="outline-spine-list" data-testid="outline-spine-list">
          <div className="outline-spine-items">
            {candidates.map(({ entry, treeIndent }, index) => {
              const isCurrent = entry.blockIndex === currentHeading;
              const distance = currentPos >= 0 ? Math.abs(index - currentPos) : 99;
              return (
                <button
                  key={entry.blockIndex}
                  type="button"
                  data-testid="outline-spine-item"
                  data-indent={treeIndent}
                  data-depth={entry.depth}
                  data-near={distance === 1 ? 'true' : undefined}
                  aria-current={isCurrent ? 'location' : undefined}
                  className={isCurrent ? 'outline-spine-item is-current' : 'outline-spine-item'}
                  title={entry.text}
                  onClick={() => {
                    onGoToBlock(entry.blockIndex);
                  }}
                >
                  <span className="outline-spine-label">{entry.text}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
}
