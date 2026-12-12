/**
 * The answer to an update check, where the reader is: a small card under the
 * title bar, never a modal. Check for Updates always gets one; a launch or
 * daily check gets one only when it finds a build, once per version, and the
 * title bar keeps a chip for that build until it is installed.
 */

import { useEffect, useRef } from 'react';
import { BUILD, releaseNotesUrl } from '../../shared/build-info';
import type { UpdateStatusV1 } from '../../shared/updates/v1/contracts';
import { SeedHead, StepGlyph } from '../brand/Brand';
import { openLink } from './About';

/** How long "You have the latest" stays before it goes by itself. */
const LATEST_STAYS_MS = 4000;

export function UpdateCard({ status, onDownload, onInstall, onCheck, onClose }: {
  readonly status: UpdateStatusV1;
  readonly onDownload: () => void;
  readonly onInstall: () => void;
  readonly onCheck: () => void;
  readonly onClose: () => void;
}) {
  const latest = status.phase === 'up-to-date';
  // Held in a ref: the window hands a new closure on every render, and a timer
  // started again on each would keep the card up while the reader types.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!latest) return undefined;
    const timer = window.setTimeout(() => close.current(), LATEST_STAYS_MS);
    return () => window.clearTimeout(timer);
  }, [latest, status.checkedAt]);

  const closeButton = (
    <button type="button" className="icon-button update-card-close" aria-label="Close" title="Close" onClick={onClose}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.25 4.25 11.75 11.75M11.75 4.25 4.25 11.75" /></svg>
    </button>
  );
  if (status.phase === 'checking') {
    return (
      <aside className="update-card is-checking" data-testid="update-card" data-phase="checking" aria-live="polite">
        <SeedHead count={13} size={22} growing />
        <p>Asking GitHub for a newer build…</p>
      </aside>
    );
  }
  if (status.phase === 'available' || status.phase === 'downloaded' || status.phase === 'downloading') {
    const ready = status.phase === 'downloaded';
    return (
      <aside className="update-card is-available" data-testid="update-card" data-phase={status.phase} aria-live="polite">
        <StepGlyph className="update-card-step" />
        <div className="update-card-words">
          <b>Noto {status.availableVersion} is {ready ? 'ready' : 'out'}</b>
          <p>You have {status.currentVersion || BUILD.version}. {ready ? 'It goes in when Noto restarts.' : 'Builds are not signed yet, so Download opens the file for this computer.'}</p>
          <div className="update-card-actions">
            <button type="button" onClick={() => openLink(status.releaseUrl ?? releaseNotesUrl(status.availableVersion ?? undefined))}>What&apos;s New</button>
            {ready
              ? <button type="button" className="primary" onClick={onInstall}>Restart</button>
              : <button type="button" className="primary" data-testid="update-card-download" disabled={status.phase === 'downloading'} onClick={onDownload}>Download</button>}
            <button type="button" data-testid="update-card-later" onClick={onClose}>Later</button>
          </div>
        </div>
      </aside>
    );
  }
  if (status.phase === 'error') {
    return (
      <aside className="update-card is-problem" data-testid="update-card" data-phase="error" aria-live="polite" title={status.problem}>
        <p><b>Could not reach GitHub.</b> Noto will ask again tomorrow.</p>
        <div className="update-card-actions"><button type="button" onClick={onCheck}>Try Again</button></div>
        {closeButton}
      </aside>
    );
  }
  return (
    <aside className="update-card is-latest" data-testid="update-card" data-phase={status.phase} aria-live="polite">
      <p>You have the latest, Noto {status.currentVersion || BUILD.version}.</p>
      {closeButton}
    </aside>
  );
}
