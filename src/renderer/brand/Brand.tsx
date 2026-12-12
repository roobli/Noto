/**
 * Noto's mark and its three companions, drawn in the window from the shared
 * geometry (`src/shared/brand/mark.ts`):
 *
 * - `BrandMark`, the turning ribbon, still, breathing, or turning once;
 * - `SeedHead`, seeds by the golden angle: a folder's notes, or growth while
 *   something is under way;
 * - `StepGlyph` and `LayersGlyph`, the step and the layers cut for a 16 box,
 *   stroked like every other icon in the window.
 */

import { useEffect, useId, useMemo, useRef, type CSSProperties } from 'react';
import {
  LAYERS_GLYPH,
  MARK_COLOURS,
  ribbonBreath,
  ribbonPaths,
  seeds,
  STEP_GLYPH,
  type MarkWay,
} from '../../shared/brand/mark';

export type MarkMotion = 'breathe' | 'once' | 'still';

/** A time token from the stylesheet in milliseconds, so the stylesheet stays the one place a time is written. */
export function motionMs(token: string, fallback: number): number {
  const raw = getComputedStyle(globalThis.document.documentElement).getPropertyValue(token).trim();
  const value = raw.endsWith('ms') ? Number.parseFloat(raw) : raw.endsWith('s') ? Number.parseFloat(raw) * 1000 : Number.NaN;
  return Number.isFinite(value) ? value : fallback;
}

function curve(token: string): string {
  return getComputedStyle(globalThis.document.documentElement).getPropertyValue(token).trim() || 'linear';
}

const stillMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const REST = ribbonPaths();
let breath: ReturnType<typeof ribbonBreath> | null = null;

export function BrandMark({
  way = 'ink-ember', night = false, size = 64, motion = 'still', className, label,
}: {
  readonly way?: MarkWay;
  readonly night?: boolean;
  readonly size?: number;
  readonly motion?: MarkMotion;
  readonly className?: string;
  /** Spoken name; without one the mark is decoration. */
  readonly label?: string;
}) {
  const id = `mark-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  const front = useRef<SVGPathElement>(null);
  const back = useRef<SVGPathElement>(null);
  const colours = MARK_COLOURS[way];

  useEffect(() => {
    if (motion === 'still' || stillMotion()) return undefined;
    breath ??= ribbonBreath(9);
    // Web Animations rather than a frame loop: the browser tweens the path, as
    // a stylesheet animation would, and stops it when the window is hidden.
    const options: KeyframeAnimationOptions = {
      duration: motion === 'once' ? motionMs('--motion-ribbon-once', 2400) : motionMs('--motion-ribbon', 6500),
      iterations: motion === 'once' ? 1 : Number.POSITIVE_INFINITY,
      easing: curve('--ease-in-out'),
    };
    const frames = breath;
    const running = [
      front.current?.animate(frames.map((frame) => ({ d: `path('${frame.front}')` })), options),
      back.current?.animate(frames.map((frame) => ({ d: `path('${frame.back}')` })), options),
    ];
    return () => { for (const animation of running) animation?.cancel(); };
  }, [motion]);

  const gradient = colours.frontStops && colours.backStops;
  return (
    <svg className={['brand-mark', className].filter(Boolean).join(' ')} viewBox="0 0 256 256" width={size} height={size}
      role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} data-way={way}>
      {gradient && (
        <defs>
          <linearGradient id={`${id}-front`} x1="0" y1="0" x2="0.35" y2="1">
            <stop offset="0" stopColor={colours.frontStops![0]} /><stop offset="1" stopColor={colours.frontStops![1]} />
          </linearGradient>
          <linearGradient id={`${id}-back`} x1="0" y1="0" x2="0.35" y2="1">
            <stop offset="0" stopColor={colours.backStops![0]} /><stop offset="1" stopColor={colours.backStops![1]} />
          </linearGradient>
        </defs>
      )}
      <path ref={front} d={REST.front} fill={gradient ? `url(#${id}-front)` : night ? colours.frontNight : colours.front} />
      <path ref={back} d={REST.back} fill={gradient ? `url(#${id}-back)` : colours.back} />
    </svg>
  );
}

/**
 * Seeds by the golden angle. `count` seeds, the last `lit` of them (the
 * outermost, the newest growth) in the accent. `growing` sends a slow wave of
 * growth outward from the heart, for something under way.
 */
export function SeedHead({
  count, size = 64, lit = 0, growing = false, className, label,
}: {
  readonly count: number;
  readonly size?: number;
  readonly lit?: number;
  readonly growing?: boolean;
  readonly className?: string;
  readonly label?: string;
}) {
  const shown = Math.max(1, Math.min(count, 144));
  const field = useMemo(() => {
    // Fewer seeds are fuller, so a small head and a large one weigh the same.
    const to = Math.min(17, 13 * Math.sqrt(34 / shown));
    return seeds(shown, 98, Math.max(2.2, to * 0.38), to);
  }, [shown]);
  return (
    <svg className={['seed-head', growing ? 'is-growing' : '', className].filter(Boolean).join(' ')} viewBox="0 0 256 256"
      width={size} height={size} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {field.map((seed, index) => (
        <circle key={index} cx={seed.x.toFixed(1)} cy={seed.y.toFixed(1)} r={seed.r.toFixed(1)}
          className={index >= shown - lit ? 'seed is-lit' : 'seed'} style={{ '--i': index } as CSSProperties} />
      ))}
    </svg>
  );
}

/** The step: the n mid-stride. Moving on. */
export function StepGlyph({ className }: { readonly className?: string }) {
  return <svg className={['glyph', className].filter(Boolean).join(' ')} viewBox="0 0 16 16" aria-hidden="true"><path d={STEP_GLYPH} /></svg>;
}

/** Layers: two arches round a caret. What is kept. */
export function LayersGlyph({ className }: { readonly className?: string }) {
  return <svg className={['glyph', className].filter(Boolean).join(' ')} viewBox="0 0 16 16" aria-hidden="true"><path d={LAYERS_GLYPH} /></svg>;
}
