/**
 * Two-finger back and forward on a Mac trackpad, through the system's own
 * swipe tracker (`native/trackpad-swipe/`).
 *
 * The native side watches the window's scroll events. When a gesture starts
 * out horizontal it asks, through here, whether the renderer lets it go back
 * or forward from where the fingers are; the renderer knows what is under
 * them (a table that scrolls sideways keeps the gesture) and what the trail
 * holds. If it may, AppKit tracks the swipe and its reports come back here
 * on their way to the renderer, which draws them and moves along the trail
 * when the swipe ends.
 *
 * Anywhere but macOS, or with the bundle missing, there is no swipe and
 * nothing else changes.
 */

import path from 'node:path';
import type { BrowserWindow } from 'electron';
import { WORKSPACE_CHANNELS, type WorkspaceSwipeEventV1 } from '../shared/workspace/v1/contracts';

interface SwipeBridge {
  start(windowHandle: Buffer, report: (kind: number, a: number, b: number, c: number, d: number) => void): void;
  answer(serial: number, back: boolean, forward: boolean): void;
  stop(): void;
}

/** Where the bundle is: shipped under `resources/`, or beside the sources in development. */
export function swipeBridgePath(packaged: boolean, resourcesPath: string, appPath: string): string {
  return packaged
    ? path.join(resourcesPath, 'resources', 'native', 'trackpad-swipe.node')
    : path.join(appPath, 'resources', 'native', 'trackpad-swipe.node');
}

/** `NSEventPhase` as the tracker reports it, in the renderer's words. */
const PHASES: Readonly<Record<number, WorkspaceSwipeEventV1['phase']>> = {
  1: 'began',
  4: 'changed',
  8: 'ended',
  16: 'cancelled',
};

export interface TrackpadSwipe {
  /** The renderer's answer for one gesture. */
  answer(serial: number, back: boolean, forward: boolean): void;
  stop(): void;
}

/**
 * Starts listening on the window, or returns null where there is nothing to
 * listen with. Failure to load is reported once and is not an error: the
 * menu and the keys still go back and forward.
 */
export function startTrackpadSwipe(
  window: BrowserWindow,
  file: string,
  report: (event: string, detail: Record<string, unknown>) => void,
): TrackpadSwipe | null {
  if (process.platform !== 'darwin') return null;
  let bridge: SwipeBridge;
  try {
    const module = { exports: {} as SwipeBridge };
    process.dlopen(module, file);
    bridge = module.exports;
    // The newest tracker speaks for the cue; one still settling from an earlier swipe does not.
    let latest = 0;
    bridge.start(window.getNativeWindowHandle(), (kind, a, b, c, d) => {
      if (window.isDestroyed()) return;
      const contents = window.webContents;
      if (kind === 0) {
        // Points in the window to CSS pixels in the page.
        const zoom = contents.getZoomFactor() || 1;
        contents.send(WORKSPACE_CHANNELS.swipeQuery, { version: 1, serial: a, x: b / zoom, y: c / zoom });
        return;
      }
      const phase = PHASES[a];
      if (!phase || d < latest) return;
      latest = d;
      contents.send(WORKSPACE_CHANNELS.swipe, { version: 1, phase, amount: Math.max(-1, Math.min(1, b)), complete: c === 1 });
    });
  } catch (error) {
    report('trackpad_swipe_unavailable', { reason: error instanceof Error ? error.message.slice(0, 200) : String(error) });
    return null;
  }
  return {
    answer: (serial, back, forward) => bridge.answer(serial, back, forward),
    stop: () => bridge.stop(),
  };
}
