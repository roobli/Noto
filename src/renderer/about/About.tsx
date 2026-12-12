/**
 * About Noto: which build this is, whether it is current, the licence, the
 * components it is made of, and where its source is.
 *
 * One sheet on every platform, from the application menu on macOS and Help
 * elsewhere, in place of the stock panel, which can say none of that. Three
 * views share it: About, the licence, and the open-source components.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MARK_COLOURS, type MarkWay } from '../../shared/brand/mark';
import {
  BUILD,
  buildWords,
  COPYRIGHT,
  problemReportUrl,
  releaseNotesUrl,
  buildKind,
  sourceUrl,
  versionInfo,
  WEBSITE,
  REPOSITORY,
  type RuntimeInfo,
} from '../../shared/build-info';
import type { UpdateStatusV1 } from '../../shared/updates/v1/contracts';
import { BrandMark, SeedHead } from '../brand/Brand';
import { penLine } from '../guide/pen';

export type AboutView = 'about' | 'license' | 'components';

interface InventoryPackage {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly repository?: string | null;
}

/**
 * A package's license as one SPDX-like string. Most say `MIT`; an old
 * package can still say `[{ type: 'MIT', url }]` or name nothing, and the list
 * must take each as it comes.
 */
export function licenseName(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  const one = (item: unknown) => (typeof item === 'string' ? item
    : item && typeof item === 'object' && typeof (item as { type?: unknown }).type === 'string' ? (item as { type: string }).type : '');
  const names = (Array.isArray(value) ? value : [value]).map(one).filter(Boolean);
  return names.length > 0 ? names.join(' OR ') : 'Unknown';
}

/** The inventory as rows the list can trust: every field a string. */
export function inventoryRows(packages: readonly unknown[]): InventoryPackage[] {
  return packages.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const raw = item as { name?: unknown; version?: unknown; license?: unknown; repository?: unknown };
    if (typeof raw.name !== 'string') return [];
    return [{
      name: raw.name,
      version: typeof raw.version === 'string' ? raw.version : '',
      license: licenseName(raw.license),
      repository: typeof raw.repository === 'string' ? raw.repository : null,
    }];
  });
}

export function runtimeInfo(): RuntimeInfo {
  const runtime = window.notoPlatform?.runtime;
  return runtime ?? { platform: 'unknown', arch: '', os: '', electron: '', chrome: '' };
}

/**
 * Put text on the clipboard; true only when it is there. The async clipboard
 * refuses a window that is not in front, so the older copy command is tried
 * before saying it could not be done.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = globalThis.document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    globalThis.document.body.append(field);
    field.select();
    const done = globalThis.document.execCommand('copy');
    field.remove();
    return done;
  }
}

export function openLink(url: string): void {
  void window.notoWorkspace.openExternal({ version: 1, requestId: `about:${crypto.randomUUID()}`, url });
}

/** "just now", "4 minutes ago", "3 hours ago", or the day. */
export function agoWords(iso: string | null, now = Date.now()): string {
  if (!iso) return '';
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `on ${iso.slice(0, 10)}`;
}

/** The update line: a state, and the one or two things to do about it. */
function UpdateLine({ status, onCheck, onDownload, onInstall }: {
  readonly status: UpdateStatusV1 | null;
  readonly onCheck: () => void;
  readonly onDownload: () => void;
  readonly onInstall: () => void;
}) {
  const phase = status?.phase ?? 'idle';
  const link = (label: string, act: () => void, testId: string) => (
    <button type="button" className="about-link-button" data-testid={testId} onClick={act}>{label}</button>
  );
  if (phase === 'checking' || phase === 'downloading') {
    return (
      <p className="about-update is-checking" data-testid="about-update" aria-live="polite">
        <SeedHead count={8} size={16} growing className="about-update-seeds" />
        {phase === 'checking' ? 'Asking GitHub for a newer build…' : `Downloading ${status?.availableVersion ?? ''}…`}
      </p>
    );
  }
  if (phase === 'available') {
    return (
      <p className="about-update is-available" data-testid="about-update" aria-live="polite">
        <i aria-hidden="true" /><b>{status?.availableVersion} is out</b>
        {link("What's new", () => openLink(status?.releaseUrl ?? releaseNotesUrl(status?.availableVersion ?? undefined)), 'about-update-news')}
        {link('Download', onDownload, 'about-update-download')}
      </p>
    );
  }
  if (phase === 'downloaded') {
    return (
      <p className="about-update is-available" data-testid="about-update" aria-live="polite">
        <i aria-hidden="true" /><b>{status?.availableVersion} is ready</b>{link('Restart to update', onInstall, 'about-update-install')}
      </p>
    );
  }
  if (phase === 'error') {
    return (
      <p className="about-update is-problem" data-testid="about-update" aria-live="polite" title={status?.problem}>
        <i aria-hidden="true" />Could not reach GitHub{link('Try again', onCheck, 'about-update-retry')}
      </p>
    );
  }
  if (phase === 'up-to-date') {
    return (
      <p className="about-update is-latest" data-testid="about-update" aria-live="polite">
        <i aria-hidden="true" />Checked {agoWords(status?.checkedAt ?? null)} · this is the latest
      </p>
    );
  }
  return (
    <p className="about-update" data-testid="about-update" aria-live="polite">
      <i aria-hidden="true" />{status && !status.packaged ? 'A development run does not check for updates.' : 'Not checked yet'}
      {(!status || status.packaged) && link('Check now', onCheck, 'about-update-check')}
    </p>
  );
}

/** Noto's name with the guide's pen line under it, drawn once as the sheet opens. */
function PenName() {
  const strokes = useMemo(() => penLine(2, 5, 70, 4, 'about-name', 'is-accent'), []);
  return (
    <span className="about-name">
      Noto
      <svg viewBox="0 0 72 10" preserveAspectRatio="none" aria-hidden="true">
        {strokes.map((stroke) => <path key={stroke.cls} className={stroke.cls} d={stroke.d} pathLength={1} />)}
      </svg>
    </span>
  );
}

function LicenseView() {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void import('../../../LICENSE?raw').then(
      (module) => { if (live) setText(module.default); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, []);
  return (
    <div className="about-license" data-testid="about-license">
      <p className="about-license-lead">
        Noto is free software: you can share it and change it under the terms of the GNU Affero General Public
        License, version 3 only. It comes with no warranty. The source of this build is at{' '}
        <button type="button" className="about-link-button" onClick={() => openLink(sourceUrl())}>{sourceUrl().replace(/^https:\/\//, '')}</button>.
      </p>
      {failed
        ? <p className="about-license-lead">The text could not be read here. It is the <button type="button" className="about-link-button" onClick={() => openLink(`${REPOSITORY}/blob/main/LICENSE`)}>LICENSE file on GitHub</button>.</p>
        : text === null ? <SeedHead count={13} size={28} growing className="about-wait" /> : <pre className="about-license-text">{text}</pre>}
    </div>
  );
}

const LICENSE_GROUPS = ['MIT', 'ISC', 'Apache-2.0', 'BSD', 'Other'] as const;
type LicenseGroup = (typeof LICENSE_GROUPS)[number];

function groupOf(license: string): LicenseGroup {
  if (license === 'MIT' || license === 'ISC' || license === 'Apache-2.0') return license;
  if (/^(0?BSD|BSD-)/.test(license)) return 'BSD';
  return 'Other';
}

/** How many rows the list draws at once; the search narrows it. */
const SHOWN = 160;

function ComponentsView() {
  const [packages, setPackages] = useState<readonly InventoryPackage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<LicenseGroup | null>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    void import('../../../resources/provenance/THIRD_PARTY_INVENTORY.json').then((module) => {
      const value = (module.default ?? module) as { packages?: unknown[] };
      if (live) setPackages(inventoryRows(value.packages ?? []));
    }, () => { if (live) setFailed(true); });
    search.current?.focus();
    return () => { live = false; };
  }, []);
  const counts = useMemo(() => {
    const out = new Map<LicenseGroup, number>();
    for (const item of packages ?? []) out.set(groupOf(item.license), (out.get(groupOf(item.license)) ?? 0) + 1);
    return out;
  }, [packages]);
  const needle = query.trim().toLowerCase();
  const rows = (packages ?? []).filter((item) => (group === null || groupOf(item.license) === group)
    && (needle === '' || item.name.toLowerCase().includes(needle) || item.license.toLowerCase().includes(needle)));
  return (
    <div className="about-components" data-testid="about-components">
      <p className="about-license-lead">
        Noto is built on {packages ? packages.length.toLocaleString('en') : '…'} open-source packages, each under its own license.
        Their notices ship inside Noto, and are on GitHub for{' '}
        <button type="button" className="about-link-button"
          onClick={() => openLink(`${REPOSITORY}/blob/${BUILD.commit === 'unknown' ? 'main' : BUILD.commit}/resources/provenance/THIRD_PARTY_NOTICES.md`)}>
          this build
        </button>.
      </p>
      <div className="about-inventory-head">
        <input ref={search} type="search" className="shortcuts-search" placeholder="Find a package or a license…"
          aria-label="Find a package or a license" data-testid="about-components-search"
          value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      <div className="about-licence-chips" role="group" aria-label="License">
        {LICENSE_GROUPS.map((name) => (
          <button key={name} type="button" aria-pressed={group === name}
            onClick={() => setGroup((current) => (current === name ? null : name))}>
            {name} <span>{counts.get(name) ?? 0}</span>
          </button>
        ))}
      </div>
      {failed
        ? <p className="about-license-lead">The list could not be read here; the notices link above has every package.</p>
        : packages === null
        ? <SeedHead count={21} size={32} growing className="about-wait" />
        : (
          <ul className="about-inventory" data-testid="about-inventory">
            {rows.slice(0, SHOWN).map((item) => (
              <li key={`${item.name}@${item.version}`}>
                {item.repository
                  ? <button type="button" className="about-package" title={item.repository}
                      onClick={() => openLink(item.repository!.replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://'))}>{item.name}</button>
                  : <span className="about-package">{item.name}</span>}
                <span className="about-package-version">{item.version}</span>
                <span className="about-package-licence">{item.license}</span>
              </li>
            ))}
            {rows.length > SHOWN && <li className="about-inventory-more">and {rows.length - SHOWN} more; search to narrow the list.</li>}
            {rows.length === 0 && <li className="about-inventory-more">No package matches.</li>}
          </ul>
        )}
    </div>
  );
}

export function About({
  view, way, night, status, onView, onClose, onCheck, onDownload, onInstall, onWhatsNew,
}: {
  readonly view: AboutView;
  readonly way: MarkWay;
  readonly night: boolean;
  readonly status: UpdateStatusV1 | null;
  readonly onView: (view: AboutView) => void;
  readonly onClose: () => void;
  readonly onCheck: () => void;
  readonly onDownload: () => void;
  readonly onInstall: () => void;
  readonly onWhatsNew: () => void;
}) {
  const [copied, setCopied] = useState<{ readonly text: string; readonly done: boolean } | null>(null);
  const sheet = useRef<HTMLElement>(null);
  const words = buildWords();
  const runtime = runtimeInfo();

  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (view !== 'about') onView('about');
      else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [view, onView, onClose]);

  useEffect(() => { sheet.current?.focus(); }, [view]);

  const copy = () => {
    const text = versionInfo(runtime);
    void copyText(text).then((done) => setCopied({ text, done }));
  };

  const title = view === 'license' ? 'License' : view === 'components' ? 'Open-source components' : 'About Noto';
  return (
    <div className="guide-scrim" data-testid="about-scrim"
      onMouseDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); onClose(); } }}>
      <section ref={sheet} className="about-sheet" role="dialog" aria-label={title} data-testid="about" data-view={view} tabIndex={-1}>
        <header className="about-head">
          {view !== 'about' && (
            <button type="button" className="about-back" data-testid="about-back" onClick={() => onView('about')}>
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.75 4.25 6 8l3.75 3.75" /></svg>About
            </button>
          )}
          <h2>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" title="Close" data-testid="about-close" onClick={onClose}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.25 4.25 11.75 11.75M11.75 4.25 4.25 11.75" /></svg>
          </button>
        </header>
        <div className="about-body">
          {view === 'license' && <LicenseView />}
          {view === 'components' && <ComponentsView />}
          {view === 'about' && (
            <>
              <div className="about-top">
                <div className="about-tile" data-way={way} aria-hidden="true"
                  style={{ background: night ? MARK_COLOURS[way].tileNight : MARK_COLOURS[way].tile }}>
                  <BrandMark way={way} night={night} size={56} motion="breathe" />
                </div>
                <div className="about-words">
                  <PenName />
                  <div className="about-version" data-testid="about-version">Version {BUILD.version}</div>
                  <div className="about-build" data-testid="about-build" data-kind={buildKind()}><b>{words.lead}</b>{words.rest}</div>
                </div>
              </div>
              <UpdateLine status={status} onCheck={onCheck} onDownload={onDownload} onInstall={onInstall} />
              <div className="about-buttons">
                <button type="button" data-testid="about-check" onClick={onCheck} disabled={status?.phase === 'checking'}>Check for Updates</button>
                <button type="button" data-testid="about-whats-new" onClick={onWhatsNew}>What&apos;s New</button>
                <button type="button" data-testid="about-copy" onClick={copy}>{copied ? (copied.done ? 'Copied' : 'Copy Version Info') : 'Copy Version Info'}</button>
              </div>
              {copied && !copied.done && <p className="about-copy-failed">The clipboard refused it. Here it is to select:</p>}
              {copied && <pre className="about-copied" data-testid="about-copied">{copied.text}</pre>}
              <nav className="about-links" aria-label="Noto elsewhere">
                <button type="button" onClick={() => openLink(WEBSITE)}>Website</button>
                <button type="button" onClick={() => openLink(releaseNotesUrl(buildKind() === 'local' ? undefined : BUILD.version))}>Release notes</button>
                <button type="button" title={sourceUrl()} onClick={() => openLink(sourceUrl())}>Source for this build</button>
                <button type="button" onClick={() => openLink(problemReportUrl(versionInfo(runtime)))}>Report a problem</button>
              </nav>
              <div className="about-legal">
                <p>
                  {COPYRIGHT}. Noto is free software under the GNU Affero General Public License, version 3 only, and comes
                  with no warranty. <button type="button" data-testid="about-license-open" onClick={() => onView('license')}>License</button>
                  {' · '}<button type="button" data-testid="about-components-open" onClick={() => onView('components')}>Open-source components</button>
                </p>
                <p>
                  What leaves this machine: once a day Noto asks GitHub whether a newer build is out (Settings, Updates turns that
                  off). Otherwise only what you ask for: a picture from the web in a note you open, a plugin you install, and
                  Remote Control or picture upload once you turn them on.
                </p>
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
