/**
 * What Noto can do, drawn, with live rebindable shortcuts.
 *
 * The sheet opens from the title bar's `?` or Help → What Noto Can Do.
 * Every capability lives in `guide/entries.ts` and names the menu command
 * ids behind it rather than hard-coded shortcut strings, so the keys shown
 * here and in Settings → Shortcuts come from one binding store.
 *
 * Layout: on wide sheets, the shared hand-drawn stage occupies its own
 * column beside the scrolling entry list so it never floats over or covers
 * any row. On narrower sheets, the stage opens inline inside the picked row.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MenuCommandV1 } from '../shared/settings/v1/contracts';
import { chordOfEvent, displayChord } from '../shared/shortcuts/chord';
import { chordFor, isMoved, type ShortcutKeys } from '../shared/shortcuts/bindings';
import { buildShortcutRows, menuKeysNow, otherKeys, type PluginHotkeySource } from './shortcuts/catalog';
import { useMenuCommands } from './shortcuts/commands';
import { KeyBinder, type KeyChange } from './shortcuts/KeyBinder';
import { SheetWidthHint, stepSheetWidth, type SheetWidthControl } from './sheet-width';
import {
  GUIDE_EDITION,
  allGuideEntries,
  guideChapters,
  guideEntryForCommand,
  type GuideChapter,
  type GuideEntry,
  type GuideTry,
} from './guide/entries';
import { GuideStage } from './guide/GuideStage';

export { GUIDE_EDITION, guideEntryForCommand, type GuideTry };

export interface ShortcutsProps {
  readonly mac: boolean;
  readonly onClose: () => void;
  /** The edition last looked at: what came after is marked New, and gathered at the top. */
  readonly seen?: number;
  /** Do what an entry's Try It says; the list closes first. */
  readonly onTry?: (action: GuideTry) => void;
  /** Why a Try It cannot go anywhere yet (no folder open, no note in front), or null. */
  readonly unavailable?: (action: GuideTry) => string | null;
  /** The width all the sheets share, which ⌘[ and ⌘] step. */
  readonly sheet?: SheetWidthControl;
  /** Live shortcut overrides and off switches shared with Settings → Shortcuts. */
  readonly shortcutKeys?: ShortcutKeys;
  readonly disabledShortcuts?: readonly string[];
  readonly plugins?: readonly PluginHotkeySource[];
  readonly onKeyChange?: (change: KeyChange) => void;
  /**
   * Jump straight to the entry that owns this menu command id (from Settings →
   * Shortcuts), or to an entry by its own id written `entry:<id>` (from What's New).
   */
  readonly focusCommandId?: string | null;
  /** Open Settings → Shortcuts from a key popover's footer link. */
  readonly onOpenShortcutsSettings?: () => void;
}

/** What each Try It needs in the window: a note in front, or an open folder. */
export function tryNeeds(action: GuideTry, window: { readonly folder: boolean; readonly note: boolean }): string | null {
  const note = action === 'note-info' || action === 'note-history' || action === 'ask' || action === 'outline' || action === 'quick-outline';
  if (note && !window.note) return 'Open a note first';
  const folder = action === 'review' || action === 'changes' || action === 'folder-info' || action === 'settings-memory' || action === 'search' || action === 'quick-open';
  if (folder && !window.folder) return 'Open a folder first';
  return null;
}

const TRY_WORDS: Record<GuideTry, string> = {
  'note-info': 'Show Me', 'note-history': 'Show Me', ask: 'Try It', review: 'Show Me', changes: 'Show Me',
  'folder-info': 'Show Me', 'settings-memory': 'Show Me', outline: 'Show Me', 'quick-outline': 'Try It', search: 'Try It', 'quick-open': 'Try It', palette: 'Try It',
};

const EDITING_CHORDS = new Set([
  'Mod+A', 'Mod+C', 'Mod+V', 'Mod+X', 'Mod+Z', 'Mod+Shift+Z', 'Mod+ArrowLeft', 'Mod+ArrowRight',
  'Mod+Shift+ArrowLeft', 'Mod+Shift+ArrowRight', 'Mod+Backspace', 'Mod+Delete', 'Mod+[', 'Mod+]',
  'Ctrl+A', 'Ctrl+E', 'Ctrl+K', 'Ctrl+D', 'Ctrl+H', 'Ctrl+F', 'Ctrl+B', 'Ctrl+N', 'Ctrl+P',
]);

const SIDE_STAGE_MIN_WIDTH = 820;

/** The entry a jump names: `entry:<id>` by its id, anything else as a menu command. */
function focusTarget(focus: string, mac: boolean): GuideEntry | null {
  if (!focus.startsWith('entry:')) return guideEntryForCommand(focus, mac);
  const id = focus.slice('entry:'.length);
  return allGuideEntries(mac).find((entry) => entry.id === id) ?? null;
}

export function Shortcuts({
  mac,
  onClose,
  seen = GUIDE_EDITION,
  onTry,
  unavailable,
  sheet,
  shortcutKeys = {},
  disabledShortcuts = [],
  plugins = [],
  onKeyChange,
  focusCommandId = null,
  onOpenShortcutsSettings,
}: ShortcutsProps) {
  const commands = useMenuCommands() ?? [];
  const [query, setQuery] = useState('');
  const [section, setSection] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string>(() => {
    if (focusCommandId) {
      const target = focusTarget(focusCommandId, mac);
      if (target) return target.id;
    }
    return 'table-enter';
  });
  const [wideStage, setWideStage] = useState(true);
  const [binding, setBinding] = useState<{ command: MenuCommandV1; anchor: HTMLElement } | null>(null);
  const [said, setSaid] = useState('');
  const panelRef = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const saidTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => { window.clearTimeout(saidTimer.current); }, []);

  // Measure the sheet width so only ONE GuideStage mounts (side column when wide,
  // inline inside the selected row when narrow). Prevents duplicate SVG pattern
  // ids and duplicate animation timer loops.
  useLayoutEffect(() => {
    const node = panelRef.current;
    if (!node) return;
    const sync = () => setWideStage(node.clientWidth >= SIDE_STAGE_MIN_WIDTH);
    sync();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const byId = useMemo(() => new Map(commands.map((command) => [command.id, command])), [commands]);
  const menuNow = useMemo(() => menuKeysNow(commands, shortcutKeys), [commands, shortcutKeys]);
  const others = useMemo(
    () => otherKeys(buildShortcutRows({ menu: menuNow, plugins, mac })),
    [menuNow, plugins, mac],
  );

  const chapters = useMemo(() => guideChapters(mac), [mac]);
  const allEntries = useMemo(() => allGuideEntries(mac), [mac]);

  useEffect(() => { field.current?.focus(); }, []);

  // Scroll the focused command's row into view when jumped here from Settings → Shortcuts.
  useEffect(() => {
    if (!focusCommandId) return;
    const target = focusTarget(focusCommandId, mac);
    if (!target) return;
    setSelectedKey(target.id);
    window.requestAnimationFrame(() => {
      body.current?.querySelector<HTMLElement>(`[data-entry-id="${target.id}"]`)?.scrollIntoView({ block: 'center' });
    });
  }, [focusCommandId, mac]);

  // As the sheet is drawn, not after the paint, so Escape closes it immediately
  // (unless KeyBinder or the live practice table is handling Escape, or the
  // search box has a query to clear first).
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (binding) return;
      const active = document.activeElement;
      if (active instanceof Element && active.closest('.guide-table-scene.is-practising')) return;
      if (active === field.current && query.length > 0) {
        event.preventDefault();
        setQuery('');
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, binding, query]);

  /** Display strings for an entry's keys, combining live commands + static page keys. */
  const keyTextsFor = (entry: GuideEntry): readonly string[] => {
    const out: string[] = [];
    for (const id of entry.commands ?? []) {
      const cmd = byId.get(id);
      if (!cmd) continue;
      const chord = chordFor(cmd, shortcutKeys);
      if (chord) out.push(displayChord(chord, mac));
    }
    for (const key of entry.keys ?? []) out.push(key);
    return out;
  };

  const wanted = query.trim().toLowerCase();
  const fresh = chapters.flatMap((chapter) => chapter.entries.filter((entry) => (entry.since ?? 1) > seen));
  const rawGroups: readonly GuideChapter[] = fresh.length > 0
    ? [{ id: 'new', title: 'New since you last looked', lead: 'Added or changed since you last opened this guide.', entries: fresh }, ...chapters]
    : chapters;

  const groups = rawGroups
    .map((group) => ({
      ...group,
      entries: wanted.length === 0
        ? group.entries
        : group.entries.filter((entry) => {
          const cmdText = (entry.commands ?? [])
            .map((id) => {
              const cmd = byId.get(id);
              if (!cmd) return id;
              const chord = chordFor(cmd, shortcutKeys);
              return `${cmd.label} ${chord ?? ''} ${chord ? displayChord(chord, mac) : ''}`;
            })
            .join(' ');
          const hay = `${entry.title} ${entry.what} ${entry.needs ?? ''} ${keyTextsFor(entry).join(' ')} ${cmdText}`.toLowerCase();
          return wanted.split(/\s+/).every((word) => hay.includes(word));
        }),
    }))
    .filter((group) => group.entries.length > 0);

  const visibleRows = groups.flatMap((group) =>
    group.entries.map((entry) => ({ rowKey: `${group.id}:${entry.id}`, entry })),
  );
  // Match either an exact `group:entry` row key or a bare `entry.id` (from focusCommandId / default).
  const activeRow = visibleRows.find((row) => row.rowKey === selectedKey)
    ?? visibleRows.find((row) => row.entry.id === selectedKey)
    ?? visibleRows[0]
    ?? (allEntries[0] ? { rowKey: `default:${allEntries[0].id}`, entry: allEntries[0] } : null);
  const activeEntry: GuideEntry | null = activeRow?.entry ?? null;
  const activeRowKey = activeRow?.rowKey ?? null;

  const followScroll = () => {
    const list = body.current;
    if (!list) return;
    const sections = Array.from(list.querySelectorAll<HTMLElement>('.shortcuts-group'));
    const top = list.scrollTop + 12;
    let at = 0;
    sections.forEach((element, index) => { if (element.offsetTop - list.offsetTop <= top) at = index; });
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 2) at = sections.length - 1;
    setSection(Math.max(0, at));
  };

  const goToSection = (index: number) => {
    const list = body.current;
    const target = list?.querySelectorAll<HTMLElement>('.shortcuts-group')[index];
    if (!list || !target) return;
    list.scrollTop = target.offsetTop - list.offsetTop;
    setSection(index);
    const first = groups[index]?.entries[0];
    if (first && groups[index]) setSelectedKey(`${groups[index]!.id}:${first.id}`);
  };

  const handleKeyChange = (change: KeyChange) => {
    onKeyChange?.(change);
    setSaid(change.said);
    window.clearTimeout(saidTimer.current);
    saidTimer.current = window.setTimeout(() => setSaid(''), 2200);
  };

  const openBinder = (command: MenuCommandV1, anchor: HTMLElement) => {
    if (!onKeyChange || command.fixed) return;
    setBinding({ command, anchor });
  };

  /** Chips for one row: live clickable chips for menu commands (capped compactly in row, full list in stage), plus page keys. */
  const renderRowKeys = (entry: GuideEntry, rowKey: string) => {
    const cmdIds = entry.commands ?? [];
    // Show keyed commands first; if none are bound yet, show one compact "Add key" chip
    // (individual unbound commands appear by name inside the stage's shortcut list).
    const boundIds = cmdIds.filter((id) => {
      const cmd = byId.get(id);
      return cmd !== undefined && chordFor(cmd, shortcutKeys) !== null;
    });
    const shownCmds = boundIds.length > 0 ? boundIds.slice(0, 3) : cmdIds.slice(0, 1);
    const extraCount = boundIds.length > 0 ? boundIds.length - shownCmds.length : 0;

    return (
      <>
        {shownCmds.map((id) => {
          const cmd = byId.get(id);
          if (!cmd) return null;
          const chord = chordFor(cmd, shortcutKeys);
          const off = chord !== null && disabledShortcuts.includes(chord);
          const moved = isMoved(cmd, shortcutKeys);
          const label = chord ? displayChord(chord, mac) : '';
          if (cmd.fixed || !onKeyChange) {
            return chord ? <kbd key={id}>{label}</kbd> : null;
          }
          return (
            <button
              key={id}
              type="button"
              className={`guide-key-chip${moved ? ' is-moved' : ''}${chord === null ? ' is-unset' : ''}${off ? ' is-off' : ''}`}
              data-testid="guide-key-chip"
              data-command={id}
              aria-label={chord ? `${cmd.label}: ${label}. Change the key` : `${cmd.label}: no key. Give it one`}
              title={`${cmd.label}: click to change`}
              onClick={(event) => {
                event.stopPropagation();
                setSelectedKey(rowKey);
                openBinder(cmd, event.currentTarget);
              }}
            >
              <kbd>{label || 'Add key'}</kbd>
            </button>
          );
        })}
        {extraCount > 0 && <span className="guide-key-more">+{extraCount}</span>}
        {(entry.keys ?? []).map((key) => <kbd key={key}>{key}</kbd>)}
      </>
    );
  };

  return (
    <div className="guide-scrim" data-testid="shortcuts-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section
        ref={panelRef}
        className="shortcuts"
        data-sheet-width={sheet?.width}
        role="dialog"
        aria-label="What Noto can do"
        data-testid="shortcuts-panel"
        onKeyDown={(event) => { stepSheetWidth(event, sheet); }}
      >
        <header className="shortcuts-header">
          <h2>What Noto can do</h2>
          <input
            ref={field}
            type="search"
            className="shortcuts-search"
            data-testid="shortcuts-search"
            placeholder={mac ? 'Search, or press a key like ⌘↩' : 'Search, or press a key like Ctrl+Enter'}
            aria-label="Search the list by words or by pressing a key"
            value={query}
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape' && query.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                setQuery('');
                return;
              }
              const chord = chordOfEvent(event.nativeEvent, mac);
              if (chord && (chord.includes('Mod+') || chord.includes('Ctrl+')) && !EDITING_CHORDS.has(chord)) {
                event.preventDefault();
                setQuery(displayChord(chord, mac));
              }
            }}
          />
          <button type="button" className="pref-close" data-testid="shortcuts-close" onClick={onClose}>Done</button>
        </header>

        <div className="shortcuts-main">
          <nav className="shortcuts-index" aria-label="Sections">
            {groups.map((group, index) => (
              <button
                key={group.id}
                type="button"
                className={index === Math.min(section, groups.length - 1) ? 'is-current' : undefined}
                aria-current={index === Math.min(section, groups.length - 1) ? 'true' : undefined}
                onClick={() => goToSection(index)}
              >
                <span>{group.title}</span>
                <small>{group.entries.length}</small>
              </button>
            ))}
          </nav>

          <div className="shortcuts-body" ref={body} onScroll={followScroll}>
            {groups.length === 0 && <p className="rail-empty">Nothing here matches that.</p>}
            {groups.map((group) => (
              <section key={group.id} className="shortcuts-group">
                <h3>{group.title}</h3>
                <dl>
                  {group.entries.map((entry) => {
                    const rowKey = `${group.id}:${entry.id}`;
                    const selected = activeRowKey === rowKey;
                    const isNew = (entry.since ?? 1) > seen;
                    return (
                      <div
                        key={rowKey}
                        className={`shortcuts-row${selected ? ' is-selected' : ''}`}
                        data-testid="shortcuts-row"
                        data-entry-id={entry.id}
                        data-new={isNew || undefined}
                        onClick={() => setSelectedKey(rowKey)}
                      >
                        <dt>{renderRowKeys(entry, rowKey)}</dt>
                        <dd>
                          <span className="shortcuts-what">
                            <button
                              type="button"
                              className="shortcuts-pick"
                              aria-pressed={selected}
                              onClick={(event) => { event.stopPropagation(); setSelectedKey(rowKey); }}
                            >
                              {isNew && <span className="shortcuts-new">New</span>}
                              <strong className="shortcuts-entry-title">{entry.title}</strong>
                            </button>
                            <span className="shortcuts-entry-desc">{entry.what}</span>
                          </span>
                          {entry.needs && <span className="shortcuts-needs">{entry.needs}</span>}
                          {entry.tryIt && onTry && (() => {
                            const reason = unavailable?.(entry.tryIt) ?? null;
                            return reason
                              ? <span className="shortcuts-later" data-testid="shortcuts-later" data-try={entry.tryIt}>{reason}</span>
                              : (
                                <button
                                  type="button"
                                  className="shortcuts-try"
                                  data-testid="shortcuts-try"
                                  data-try={entry.tryIt}
                                  onClick={(event) => { event.stopPropagation(); onClose(); onTry(entry.tryIt!); }}
                                >
                                  {TRY_WORDS[entry.tryIt]}
                                </button>
                              );
                          })()}
                        </dd>
                        {/* Narrow-sheet layout: mounts the single GuideStage inline inside the picked row. */}
                        {selected && !wideStage && (
                          <div className="guide-inline-stage">
                            <GuideStage
                              entry={entry}
                              mac={mac}
                              commands={commands}
                              keys={shortcutKeys}
                              disabled={disabledShortcuts}
                              onBind={openBinder}
                              onTry={onTry ? (action) => { onClose(); onTry(action); } : undefined}
                              unavailable={unavailable}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </dl>
              </section>
            ))}
          </div>

          {activeEntry && wideStage && (
            <div className="guide-side-stage">
              <GuideStage
                entry={activeEntry}
                mac={mac}
                commands={commands}
                keys={shortcutKeys}
                disabled={disabledShortcuts}
                onBind={openBinder}
                onTry={onTry ? (action) => { onClose(); onTry(action); } : undefined}
                unavailable={unavailable}
              />
            </div>
          )}
        </div>

        <footer className="shortcuts-foot">
          <span>
            {new Set(groups.flatMap((group) => group.entries.map((entry) => entry.id))).size}{' '}
            {wanted.length > 0 ? 'found' : 'things it can do'}
            {said && <span className="guide-foot-said" role="status"> · {said}</span>}
          </span>
          <span className="sheet-foot-end">
            {onOpenShortcutsSettings && (
              <button
                type="button"
                className="shortcut-guide-link"
                onClick={() => { onClose(); onOpenShortcutsSettings(); }}
              >
                All shortcuts
              </button>
            )}
            <SheetWidthHint control={sheet} />
            <span><kbd>esc</kbd> close</span>
          </span>
        </footer>
      </section>

      {binding && onKeyChange && (
        <KeyBinder
          mac={mac}
          command={binding.command}
          commands={commands}
          keys={shortcutKeys}
          disabled={disabledShortcuts}
          others={others}
          anchor={binding.anchor}
          anchorScope={panelRef.current}
          fallbackFocus={field.current}
          onChange={handleKeyChange}
          onClose={() => setBinding(null)}
          elsewhere={onOpenShortcutsSettings
            ? { label: 'Settings › Shortcuts', follow: () => { onClose(); onOpenShortcutsSettings(); } }
            : undefined}
        />
      )}
    </div>
  );
}
