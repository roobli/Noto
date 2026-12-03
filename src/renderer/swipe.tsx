/**
 * Two-finger back and forward on a Mac trackpad, the renderer's half.
 *
 * macOS tracks the swipe itself (`src/main/trackpad-swipe.ts`); what only
 * the page knows is asked here once per gesture, as it starts: is there
 * something under the fingers that a sideways gesture belongs to, and which
 * ways does the trail go. Then the cue is drawn as far as the system says the
 * swipe has gone, and the trail steps when the system says it completed.
 */

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Trail } from './trail';

/** Sheets over the page, and the full-window diagram: a swipe there is not the note's. */
const OVER_THE_PAGE = '[role="dialog"], [aria-modal="true"], [class*="scrim"], .noto-diagram-lightbox';

/**
 * Whether what is at the swipe's start keeps the gesture: a sheet over the
 * page, or anything between it and the top that scrolls sideways (a wide
 * table, a wide diagram, a code line that does not wrap), which the gesture
 * scrolls instead, as a browser's history swipe leaves a carousel alone.
 * Nothing there at all is off the page, and keeps it too.
 */
export function swipeKeptBy(start: Element | null, view: Pick<Window, 'getComputedStyle'> = window): boolean {
  if (start === null) return true;
  for (let element: Element | null = start; element !== null; element = element.parentElement) {
    if (element.matches(OVER_THE_PAGE)) return true;
    if (element.scrollWidth > element.clientWidth + 1) {
      const overflow = view.getComputedStyle(element).overflowX;
      if (overflow === 'auto' || overflow === 'scroll') return true;
    }
  }
  return false;
}

/** Which ways a swipe starting at `start` may go along `trail`. */
export function swipeWays(start: Element | null, trail: Trail, view?: Pick<Window, 'getComputedStyle'>): { back: boolean; forward: boolean } {
  if (swipeKeptBy(start, view)) return { back: false, forward: false };
  return { back: trail.back.length > 0, forward: trail.forward.length > 0 };
}

interface Cue {
  /** Positive is toward back, the left edge. */
  readonly amount: number;
  readonly done: boolean;
  /** The swipe has settled and the cue is fading. */
  readonly leaving: boolean;
  readonly left: number;
  readonly right: number;
}

/** The cue's size and its distance in from the page's edge, clear of the rail's border. */
const CUE_SIZE = 36;
const CUE_INSET = 24;

/** How long the cue takes to fade once the swipe has settled, in ms; the stylesheet's transition is the same. */
const CUE_FADE_MS = 160;
/** How long after the fingers lift the cue waits for the tracker to say it has settled. */
const SETTLE_WAIT_MS = 450;

/** How far the system's amount goes before the cue is fully in: a third of the way across. */
const CUE_FULL_AT = 1 / 3;

/**
 * Answers the main process's questions and draws the cue. `trail` and `step`
 * are read through refs, so the listeners are set up once.
 */
export function TrackpadSwipe({ trail, step }: { trail: Trail; step: (direction: -1 | 1) => void }) {
  const trailRef = useRef(trail);
  trailRef.current = trail;
  const stepRef = useRef(step);
  stepRef.current = step;
  const [cue, setCue] = useState<Cue | null>(null);

  useEffect(() => {
    const workspace = window.notoWorkspace;
    if (!workspace?.onSwipeQuery) return undefined;
    const stopQuery = workspace.onSwipeQuery((query) => {
      const ways = swipeWays(document.elementFromPoint(query.x, query.y), trailRef.current);
      workspace.answerSwipe({ version: 1, serial: query.serial, ...ways });
    });
    // One step per swipe: the tracker goes on reporting `ended` while it settles.
    let stepped = false;
    // Its last report says it has settled; if that never comes, the cue still goes.
    let settle = 0;
    let fade = 0;
    const leave = () => {
      stepped = false;
      toward = 0;
      setCue((current) => (current ? { ...current, leaving: true } : null));
      window.clearTimeout(fade);
      fade = window.setTimeout(() => setCue(null), CUE_FADE_MS);
    };
    let toward = 0;
    let edges = { left: 0, right: window.innerWidth };
    const stopSwipe = workspace.onSwipe((event) => {
      if (event.phase === 'began') {
        window.clearTimeout(fade);
        stepped = false;
        toward = 0;
        const canvas = (document.getElementById('document-canvas') ?? document.querySelector('.canvas-scroll'))?.getBoundingClientRect();
        edges = canvas ? { left: canvas.left, right: canvas.right } : { left: 0, right: window.innerWidth };
      }
      if (event.amount !== 0) toward = Math.sign(event.amount);
      if (event.phase === 'ended' && !stepped && toward !== 0) {
        stepped = true;
        stepRef.current(toward > 0 ? -1 : 1);
      }
      window.clearTimeout(settle);
      if (event.complete) {
        leave();
        return;
      }
      if (event.phase === 'ended' || event.phase === 'cancelled') settle = window.setTimeout(leave, SETTLE_WAIT_MS);
      setCue({ amount: event.amount !== 0 ? event.amount : toward * 0.0001, done: event.phase === 'ended', leaving: false, ...edges });
    });
    return () => { stopQuery(); stopSwipe(); window.clearTimeout(settle); window.clearTimeout(fade); };
  }, []);

  if (cue === null || cue.amount === 0) return null;
  const back = cue.amount > 0;
  const progress = Math.min(1, Math.abs(cue.amount) / CUE_FULL_AT);
  const style = {
    '--swipe-progress': String(progress),
    '--swipe-from': back ? '-1' : '1',
    left: back ? `${cue.left + CUE_INSET}px` : `${cue.right - CUE_INSET - CUE_SIZE}px`,
  } as CSSProperties;
  return (
    <div className="swipe-cue" data-testid="swipe-cue" data-way={back ? 'back' : 'forward'} data-state={cue.done ? 'done' : 'tracking'} data-leaving={cue.leaving ? 'true' : undefined}
      style={style} aria-hidden="true">
      <svg viewBox="0 0 16 16">
        <path d={back ? 'M12.5 8h-9M7.5 4 3.5 8l4 4' : 'M3.5 8h9M8.5 4l4 4-4 4'} />
      </svg>
    </div>
  );
}
