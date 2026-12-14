/**
 * What's New: each release's new features, read from the guide's entries, and
 * the rest of what changed, read from the changelog.
 *
 * Nothing here is written for this sheet. A feature is new once, in its guide
 * entry (`since`, placed in a release by `GUIDE_RELEASES`); the changelog stays
 * the full record and supplies the fixes and changes underneath. Opens once
 * after an update, and any time from Help or About.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BUILD, buildKind, releaseNotesUrl } from '../../shared/build-info';
import { allGuideEntries, GUIDE_EDITION, GUIDE_RELEASES } from '../guide/entries';
import { parseChangelog, releasesFrom, type ChangelogSection, type Release } from './news';
import { StepGlyph } from '../brand/Brand';
import { openLink } from './About';

function ReleaseBlock({ release, first, onShowMe }: {
  readonly release: Release;
  readonly first: boolean;
  readonly onShowMe: (entryId: string) => void;
}) {
  const last = GUIDE_RELEASES[GUIDE_RELEASES.length - 1]![1];
  const title = release.version === null
    ? (buildKind() === 'local' ? `In this build, since ${last}` : `Coming after ${last}`)
    : release.version === BUILD.version ? `Noto ${release.version}, the version you have` : `Noto ${release.version}`;
  const more = [...(release.log?.changed ?? []), ...(release.log?.fixed ?? [])];
  // The first release Noto had is a list of everything it does: the guide is the place for that.
  const entries = release.version === GUIDE_RELEASES[0]![1] ? [] : release.entries;
  return (
    <details className="news-release" open={first} data-testid="news-release" data-version={release.version ?? 'coming'}>
      <summary><span className="news-version">{title}</span><span className="news-count">{entries.length > 0 ? `${entries.length} new` : ''}</span></summary>
      {entries.length > 0 && (
        <ul className="news-entries">
          {entries.map((entry) => (
            <li key={entry.id} className="news-entry" data-entry-id={entry.id}>
              <div className="news-entry-words">
                <b>{entry.title}</b>
                <p>{entry.what}</p>
                {(entry.keys?.length ?? 0) > 0 && (
                  <span className="news-keys">{entry.keys!.map((key) => <kbd key={key}>{key}</kbd>)}</span>
                )}
              </div>
              <button type="button" className="news-show" onClick={() => onShowMe(entry.id)}>Show Me</button>
            </li>
          ))}
        </ul>
      )}
      {release.version === GUIDE_RELEASES[0]![1] && (
        <p className="news-note">The first release. Everything it could do is in What Noto Can Do.</p>
      )}
      {more.length > 0 && (
        // With no new features to list, the fixes are the news: shown, not folded.
        <details className="news-more" open={first && entries.length === 0}>
          <summary>Also in {release.version ?? 'this build'}: {release.log!.changed.length} changed, {release.log!.fixed.length} fixed</summary>
          <ul>{more.map((line, index) => <li key={index}>{line}</li>)}</ul>
        </details>
      )}
      {release.version !== null && (
        <button type="button" className="about-link-button news-notes" onClick={() => openLink(releaseNotesUrl(release.version!))}>
          Release notes for {release.version}
        </button>
      )}
    </details>
  );
}

export function WhatsNew({ mac, onClose, onShowMe }: {
  readonly mac: boolean;
  readonly onClose: () => void;
  readonly onShowMe: (entryId: string) => void;
}) {
  const [log, setLog] = useState<Map<string, ChangelogSection> | null>(null);
  const sheet = useRef<HTMLElement>(null);
  const entries = useMemo(() => allGuideEntries(mac), [mac]);
  useEffect(() => {
    let live = true;
    // Without the changelog the sheet still has the guide's entries; only the folded lines go.
    void import('../../../CHANGELOG.md?raw').then(
      (module) => { if (live) setLog(parseChangelog(module.default)); },
      () => { if (live) setLog(new Map()); },
    );
    sheet.current?.focus();
    return () => { live = false; };
  }, []);
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const releases = useMemo(() => releasesFrom(entries, log ?? new Map()), [entries, log]);
  return (
    <div className="guide-scrim" data-testid="whats-new-scrim"
      onMouseDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); onClose(); } }}>
      <section ref={sheet} className="about-sheet news-sheet" role="dialog" aria-label="What's New" data-testid="whats-new"
        data-edition={GUIDE_EDITION} tabIndex={-1}>
        <header className="about-head">
          <StepGlyph className="news-step" />
          <h2>What&apos;s New</h2>
          <button type="button" className="icon-button" aria-label="Close" title="Close" data-testid="whats-new-close" onClick={onClose}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.25 4.25 11.75 11.75M11.75 4.25 4.25 11.75" /></svg>
          </button>
        </header>
        <div className="about-body news-body">
          {releases.map((release, index) => (
            <ReleaseBlock key={release.version ?? 'coming'} release={release} first={index === 0} onShowMe={onShowMe} />
          ))}
        </div>
      </section>
    </div>
  );
}
