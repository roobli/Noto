/**
 * The trail, along the bottom, as marks rather than names.
 *
 * This replaced the tab bar, and then a row of note names in the order they
 * were last used. That row reordered itself on every switch: the note pressed
 * jumped to the front and the rest shifted, so nothing stayed where the eye
 * had left it, and the note in front repeated the title bar.
 *
 * It now draws the trail the title bar's arrows, Command-Option and the arrows,
 * and a two-finger swipe all walk: a hollow mark for each note behind, the one
 * in front as a filled pill, and a fainter mark for each note ahead. Going back
 * or forward slides the pill along marks that do not move. A mark's note is
 * named beside the marks while the pointer or the keys rest on it, and a press
 * goes there, as several
 * steps at once. A note with unsaved edits has its mark in the accent.
 */

import { useState } from 'react';
import type { WorkspaceTabV1 } from '../shared/workspace/v1/contracts';
import { trailMarks, type Trail } from './trail';

export interface RecentStripProps {
  readonly trail: Trail;
  /** The open notes, for which of them have unsaved edits. */
  readonly tabs: readonly WorkspaceTabV1[];
  readonly dirty: ReadonlySet<string>;
  /** Go along the trail: negative is back. */
  readonly onJump: (offset: number) => void;
}

const nameOf = (path: string) => (path.split(/[\\/]/).at(-1) ?? path).replace(/\.md$/i, '');

export function RecentStrip({ trail, tabs, dirty, onJump }: RecentStripProps) {
  const marks = trailMarks(trail);
  /** The mark the pointer or the keys rest on, named beside the marks. */
  const [peek, setPeek] = useState<string | null>(null);
  // Nowhere to go but here: nothing to draw.
  if (marks.length < 2) return null;
  const peeked = peek !== null && marks.some((mark) => mark.path === peek) ? peek : null;
  const unsaved = new Set(tabs.filter((tab) => dirty.has(tab.documentId)).map((tab) => tab.path));

  return (
    <nav className="recent-strip" data-testid="recent-strip" aria-label="Back and forward">
      {marks.map(({ path, offset }) => {
        const name = nameOf(path);
        const where = offset < 0 ? 'behind' : offset > 0 ? 'ahead' : 'here';
        const label = offset === 0 ? name : `${offset < 0 ? 'Back' : 'Forward'} to ${name}`;
        return (
          <button
            key={path}
            type="button"
            className="recent-chip"
            data-testid="recent-chip"
            data-path={path}
            data-where={where}
            data-dirty={unsaved.has(path) ? 'true' : undefined}
            aria-current={offset === 0 ? 'page' : undefined}
            aria-label={unsaved.has(path) ? `${label}, unsaved` : label}
            aria-disabled={offset === 0 ? 'true' : undefined}
            onClick={() => { if (offset !== 0) onJump(offset); }}
            onPointerEnter={() => setPeek(path)}
            onPointerLeave={() => setPeek((current) => (current === path ? null : current))}
            onFocus={() => setPeek(path)}
            onBlur={() => setPeek((current) => (current === path ? null : current))}
          >
            <span className="recent-mark" aria-hidden="true" />
            {/* The name, for finding the mark by it; drawn beside the marks instead. */}
            <span className="recent-name">{name}</span>
          </button>
        );
      })}
      <span className="recent-label" data-testid="recent-label" aria-hidden="true" data-shown={peeked ? 'true' : undefined}>
        {peeked ? `${nameOf(peeked)}${unsaved.has(peeked) ? ' · unsaved' : ''}` : ''}
      </span>
    </nav>
  );
}
