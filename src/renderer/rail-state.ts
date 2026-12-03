/**
 * State transitions for the navigation rail (`Files`, `Outline`, `Search`,
 * and plugin pages such as `Changes`).
 *
 * Kept pure so unit tests verify every transition directly.
 *
 * The recurring annoyance with a single shared rail was: you have `Files`
 * open, press `⌃2` to glance at `Outline` (or `⌃3` for `Changes`), and want
 * to go right back to `Files`. Previously, pressing `Outline`'s key a second
 * time closed the entire rail (`open: false`), hiding the file tree too.
 *
 * `stepRailToggle` remembers `returnView` when a view switch steps away from
 * a standing tab (`files`):
 * - If the rail was closed (`open: false`), asking for `outline` opens it on
 *   `outline` with `returnView: null`; pressing `outline` again closes the
 *   rail back to `open: false`.
 * - If the rail was open on `files`, asking for `outline` (or `search` /
 *   `page:dev.lr00rl.noto.changes:changes`) switches to that view and records
 *   `returnView: 'files'`; pressing that same view's key a second time returns
 *   straight to `files` instead of shutting the rail!
 * - Asking explicitly for `files` while `files` is already showing closes the
 *   rail (`open: false`), so `⌃1` / `⇧⌘L` remains a true toggle for the tree.
 */

import type { RailView } from './WorkspaceRail';

export interface RailState {
  readonly open: boolean;
  readonly view: RailView;
  /** Where a temporary switch came from, so pressing the same key steps back. */
  readonly returnView?: RailView | null;
}

/** Toggle or switch to `target` from a keyboard shortcut or menu command. */
export function stepRailToggle(current: RailState, target: RailView): RailState {
  if (!current.open) {
    return { open: true, view: target, returnView: null };
  }
  if (current.view === target) {
    if (target !== 'files' && current.returnView && current.returnView !== target) {
      return { open: true, view: current.returnView, returnView: null };
    }
    return { open: false, view: target, returnView: null };
  }
  const returnView = current.view === 'files'
    ? 'files'
    : target === 'files'
      ? null
      : (current.returnView ?? null);
  return { open: true, view: target, returnView };
}

/**
 * `Find in Notes` (`⇧⌘F` / `Ctrl+Shift+F`):
 * - If Search is not currently open in front, open Search (recording
 *   `returnView: 'files'` if coming from `files`).
 * - If Search IS already open, but the user clicked into the note to read a
 *   match (`searchInputFocused === false`), keep Search open so the caller can
 *   re-focus the search box to refine the query without wiping results.
 * - If Search is open AND the search input already holds focus
 *   (`searchInputFocused === true`), step back via `stepRailToggle` (returning
 *   to `files` if `returnView === 'files'`, or closing the rail if opened from
 *   closed).
 */
export function stepSearchRail(
  current: RailState,
  searchInputFocused: boolean,
): { readonly next: RailState; readonly refocusSearch: boolean } {
  if (current.open && current.view === 'search') {
    if (!searchInputFocused) {
      return { next: current, refocusSearch: true };
    }
    return { next: stepRailToggle(current, 'search'), refocusSearch: false };
  }
  return { next: stepRailToggle(current, 'search'), refocusSearch: true };
}

/** Switch tabs directly inside an already-open rail (clicking a tab header). */
export function selectRailTab(current: RailState, target: RailView): RailState {
  const returnView = current.open && current.view === 'files' && target !== 'files'
    ? 'files'
    : target === 'files'
      ? null
      : (current.returnView ?? null);
  return { open: true, view: target, returnView };
}
