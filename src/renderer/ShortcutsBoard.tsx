import { useEffect, useMemo, useRef, useState } from 'react';
import type { MenuCommandV1 } from '../shared/settings/v1/contracts';
import { displayChord } from '../shared/shortcuts/chord';
import type { ShortcutKeys } from '../shared/shortcuts/bindings';
import { isComposing } from './ime';
import {
  buildShortcutRows, conflictsOf, groupRank, menuKeysNow, otherKeys, sourceText,
  type PluginHotkeySource, type ShortcutRow,
} from './shortcuts/catalog';
import { useMenuCommands } from './shortcuts/commands';
import { KeyBinder, type KeyChange } from './shortcuts/KeyBinder';

export interface ShortcutsBoardProps {
  readonly mac: boolean;
  readonly disabled: readonly string[];
  readonly keys: ShortcutKeys;
  readonly plugins: readonly PluginHotkeySource[];
  /**
   * Applied to the list as it stands when the change lands, not as this
   * render saw it: two switches flipped before the first write returns must
   * both stay flipped.
   */
  readonly onChange: (change: (disabled: readonly string[]) => readonly string[]) => void;
  /** A key moved, given or taken away, with what that left switched off. */
  readonly onKeyChange: (change: KeyChange) => void;
  /** Open the guide at the entry that shows this command, when it has one. */
  readonly onShowInGuide?: (commandId: string) => void;
  /** Whether the guide shows this command. */
  readonly inGuide?: (commandId: string) => boolean;
}

/**
 * Every key the app answers to, where it comes from, and a switch for each.
 *
 * Grouped by the menu each lives in, then the keys that live in the page and
 * the plugins'. A switch turns the chord off wherever it is bound, so the key
 * goes back to the system or the app beside this one. A menu command's key
 * is a button: pressed, it records a new key for that command, here and in
 * the guide alike. A row the app cannot do without, or the operating system
 * owns, says so instead of offering either. Commands with no key are listed
 * last, folded, each ready to be given one.
 */
export function ShortcutsBoard({ mac, disabled, keys, plugins, onChange, onKeyChange, onShowInGuide, inGuide }: ShortcutsBoardProps) {
  const commands = useMenuCommands();
  const [query, setQuery] = useState('');
  const [binding, setBinding] = useState<{ command: MenuCommandV1; anchor: HTMLElement } | null>(null);
  const [said, setSaid] = useState('');
  const [keyless, setKeyless] = useState(false);
  const saidTimer = useRef<number | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => { window.clearTimeout(saidTimer.current); }, []);

  const menu = useMemo(() => menuKeysNow(commands ?? [], keys), [commands, keys]);
  const rows = useMemo(() => buildShortcutRows({ menu, plugins, mac }), [menu, plugins, mac]);
  const conflicts = useMemo(() => conflictsOf(rows), [rows]);
  const others = useMemo(() => otherKeys(rows), [rows]);
  const off = useMemo(() => new Set(disabled), [disabled]);
  const byId = useMemo(() => new Map((commands ?? []).map((command) => [command.id, command])), [commands]);

  const needle = query.trim().toLowerCase();
  const matches = (texts: readonly string[]) => needle.length === 0 || texts.some((text) => text.toLowerCase().includes(needle));
  const shown = rows.filter((row) => matches([row.label, row.group, sourceText(row), displayChord(row.chord, mac), row.chord]));
  const groups = new Map<string, ShortcutRow[]>();
  for (const row of [...shown].sort((a, b) => groupRank(a.group) - groupRank(b.group))) {
    groups.set(row.group, [...(groups.get(row.group) ?? []), row]);
  }
  const offCount = rows.filter((row) => !row.locked && off.has(row.chord)).length;
  const movedCount = Object.keys(keys).length;
  // Include hidden aliases only when the user cleared them (`keys[id] === ''`),
  // so clearing an alias never leaves it stranded out of sight.
  const unkeyed = (commands ?? []).filter((command) => !command.fixed
    && (!command.hidden || keys[command.id] === '')
    && !menu.some((row) => row.id === command.id)
    && matches([command.label, command.menu]));

  const toggle = (row: ShortcutRow, on: boolean) => {
    onChange((current) => {
      const next = new Set(current);
      if (on) next.delete(row.chord);
      else next.add(row.chord);
      return [...next];
    });
  };
  const changed = (change: KeyChange) => {
    onKeyChange(change);
    setSaid(change.said);
    window.clearTimeout(saidTimer.current);
    saidTimer.current = window.setTimeout(() => setSaid(''), 2400);
  };
  const open = (command: MenuCommandV1 | undefined, anchor: HTMLElement) => {
    if (command) setBinding({ command, anchor });
  };

  return (
    <>
      <div className="shortcut-tools">
        <input
          ref={searchRef}
          type="search"
          className="shortcut-search"
          data-testid="shortcut-search"
          placeholder="Find a shortcut by name, key or source"
          aria-label="Find a shortcut"
          value={query}
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (isComposing(event)) return;
            if (event.key === 'Escape' && query.length > 0) { event.stopPropagation(); setQuery(''); }
          }}
        />
        <span className="shortcut-count" data-testid="shortcut-count">
          {rows.length} shortcuts{offCount > 0 ? `, ${offCount} off` : ''}{movedCount > 0 ? `, ${movedCount} changed` : ''}
        </span>
        {offCount > 0 && (
          <button type="button" className="pref-action" data-testid="shortcut-reset" onClick={() => onChange(() => [])}>
            Turn all back on
          </button>
        )}
        {movedCount > 0 && (
          <button type="button" className="pref-action" data-testid="shortcut-keys-reset"
            onClick={() => changed({ keys: {}, disabled, said: 'Every key is back where the menu puts it.' })}>
            Put all keys back
          </button>
        )}
      </div>
      <p className="shortcut-said" aria-live="polite" data-testid="shortcut-said">{said}</p>
      {commands === null && <p className="pref-note">Reading the menu&hellip;</p>}
      {shown.length === 0 && unkeyed.length === 0 && <p className="pref-note" data-testid="shortcut-no-match">No shortcut matches &ldquo;{query.trim()}&rdquo;.</p>}
      {[...groups].map(([group, members]) => [
        <p key={`group:${group}`} className="pref-group">{group}</p>,
        ...members.map((row) => {
          const id = row.key.startsWith('menu:') ? row.key.slice(5) : null;
          const command = id ? byId.get(id) : undefined;
          return (
            <ShortcutLine key={row.key} row={row} mac={mac} on={!off.has(row.chord)} sharedWith={conflicts.get(row.key)}
              onToggle={toggle} command={command} moved={command ? keys[command.id] !== undefined : false}
              onBind={command && !command.fixed ? (anchor) => open(command, anchor) : undefined}
              onGuide={command && onShowInGuide && inGuide?.(command.id) ? () => onShowInGuide(command.id) : undefined} />
          );
        }),
      ])}
      {unkeyed.length > 0 && (
        <>
          <button type="button" className="pref-group shortcut-keyless-toggle" aria-expanded={keyless || needle.length > 0}
            data-testid="shortcut-keyless" onClick={() => setKeyless((was) => !was)}>
            Commands with no key ({unkeyed.length})
          </button>
          {(keyless || needle.length > 0) && unkeyed.map((command) => (
            <div key={command.id} className="pref-row shortcut-row" data-testid="shortcut-row" data-command={command.id}>
              <span className="pref-label">
                <span className="shortcut-name">{command.label}</span>
                <small>{command.menu}</small>
              </span>
              <button type="button" className="shortcut-chip is-unset" data-testid="shortcut-chip" aria-label={`${command.label}: no key. Give it one`}
                onClick={(event) => open(command, event.currentTarget)}>
                <kbd className="shortcut-keys">Add a key</kbd>
              </button>
            </div>
          ))}
        </>
      )}
      {binding && commands && (
        <KeyBinder mac={mac} command={binding.command} commands={commands} keys={keys} disabled={disabled} others={others}
          anchor={binding.anchor} anchorScope={searchRef.current?.closest('.pref-content') as HTMLElement | null}
          fallbackFocus={searchRef.current}
          onChange={changed} onClose={() => setBinding(null)}
          elsewhere={onShowInGuide && inGuide?.(binding.command.id)
            ? { label: 'See it in the guide', follow: () => onShowInGuide(binding.command.id) } : undefined} />
      )}
    </>
  );
}

function ShortcutLine({ row, mac, on, sharedWith, onToggle, command, moved, onBind, onGuide }: {
  row: ShortcutRow;
  mac: boolean;
  on: boolean;
  sharedWith: readonly string[] | undefined;
  onToggle: (row: ShortcutRow, on: boolean) => void;
  command: MenuCommandV1 | undefined;
  moved: boolean;
  onBind?: (anchor: HTMLElement) => void;
  onGuide?: () => void;
}) {
  const notes = [sourceText(row)];
  if (row.hidden) notes.push('not shown in the menu');
  if (row.locked) notes.push('always on');
  if (moved && command) notes.push(command.defaultChord ? `was ${displayChord(command.defaultChord, mac)}` : 'had no key');
  const keys = <kbd className="shortcut-keys" data-off={String(!row.locked && !on)}>{displayChord(row.chord, mac)}</kbd>;
  const chip = onBind ? (
    <button type="button" className={moved ? 'shortcut-chip is-moved' : 'shortcut-chip'} data-testid="shortcut-chip"
      aria-label={`${row.label}: ${displayChord(row.chord, mac)}. Change the key`} title="Change the key"
      onClick={(event) => { event.preventDefault(); onBind(event.currentTarget); }}>
      {keys}
    </button>
  ) : keys;
  const label = (
    <span className="pref-label">
      <span className="shortcut-name">{row.label}</span>
      <small>
        {notes.join(', ')}
        {sharedWith && <span className="shortcut-clash" data-testid="shortcut-clash">. Shares its key with {sharedWith.join(', ')}</span>}
        {onGuide && <> &middot; <button type="button" className="shortcut-guide-link" onClick={(event) => { event.preventDefault(); onGuide(); }}>See it drawn</button></>}
      </small>
    </span>
  );
  if (row.locked) {
    return (
      <div className="pref-row shortcut-row is-locked" data-testid="shortcut-row" data-chord={row.chord}>
        {label}
        {keys}
      </div>
    );
  }
  // A div, not a label: a press on the key chip must open the chip, not flip the switch.
  return (
    <div className={`pref-row pref-switch shortcut-row${on ? '' : ' is-off'}`} data-testid="shortcut-row" data-chord={row.chord}
      data-command={command?.id}>
      {label}
      {chip}
      <label className="shortcut-switch">
        <input
          type="checkbox"
          role="switch"
          aria-label={`${row.label}, ${displayChord(row.chord, mac)}`}
          data-testid="shortcut-switch"
          checked={on}
          onChange={(event) => onToggle(row, event.target.checked)}
        />
        <span className="pref-track" aria-hidden="true" />
      </label>
    </div>
  );
}
