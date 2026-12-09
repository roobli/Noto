/**
 * Which key each menu command answers to, once the reader has moved some.
 *
 * The menu builds its commands with their own keys; settings keep only the
 * ones the reader changed (`shortcutKeys`, by command id). Everything that
 * shows or answers a key reads it through here, from the same two inputs, so
 * the menu bar, the editor, the Shortcuts pane and the guide cannot disagree
 * about where a command went: main rewrites its accelerators with
 * `chordFor`, and the renderer works out what the editor must take over and
 * what it must let go of with `keyRemap`.
 */
import type { MenuCommandV1 } from '../settings/v1/contracts';

export type ShortcutKeys = Readonly<Record<string, string>>;

/** The chord a command answers to now, or null when it has none. */
export function chordFor(command: Pick<MenuCommandV1, 'id' | 'defaultChord' | 'fixed'>, keys: ShortcutKeys): string | null {
  const moved = command.fixed ? undefined : keys[command.id];
  const chord = moved ?? command.defaultChord;
  return chord === '' ? null : chord;
}

/** Whether the reader moved this command's key, or took it away. */
export function isMoved(command: Pick<MenuCommandV1, 'id' | 'defaultChord' | 'fixed'>, keys: ShortcutKeys): boolean {
  return !command.fixed && keys[command.id] !== undefined && keys[command.id] !== command.defaultChord;
}

/** The command that answers to `chord` now, other than `except`. */
export function holderOf(
  chord: string,
  commands: readonly MenuCommandV1[],
  keys: ShortcutKeys,
  except?: string,
): MenuCommandV1 | null {
  return commands.find((command) => command.id !== except && chordFor(command, keys) === chord) ?? null;
}

/**
 * The table after giving `id` the key `chord` (null for none). When another
 * command holds that chord and `takeFrom` names it, that one is left with no
 * key, so no chord ever means two things. A key put back to the menu's own is
 * dropped from the table rather than written down.
 */
export function withKey(
  keys: ShortcutKeys,
  commands: readonly MenuCommandV1[],
  id: string,
  chord: string | null,
  takeFrom?: string,
): ShortcutKeys {
  const next: Record<string, string> = { ...keys };
  const set = (commandId: string, value: string) => {
    const command = commands.find((candidate) => candidate.id === commandId);
    if (!command || command.fixed) return;
    if (value === command.defaultChord) delete next[commandId];
    else next[commandId] = value;
  };
  if (takeFrom) set(takeFrom, '');
  set(id, chord ?? '');
  return next;
}

/** The command's key as the menu built it, put back. */
export function withDefaultKey(keys: ShortcutKeys, id: string): ShortcutKeys {
  const next: Record<string, string> = { ...keys };
  delete next[id];
  return next;
}

export interface KeyRemap {
  /** A chord the reader gave a command, and the command, for the editor to run. */
  readonly movedTo: ReadonlyMap<string, string>;
  /**
   * A command's own chord that no command answers to any more: the editor's
   * binding on it is let go, so the press means nothing, as it would had the
   * menu never had it.
   */
  readonly abandoned: ReadonlySet<string>;
}

export const NO_REMAP: KeyRemap = { movedTo: new Map(), abandoned: new Set() };

export function keyRemap(commands: readonly MenuCommandV1[], keys: ShortcutKeys): KeyRemap {
  const movedTo = new Map<string, string>();
  const held = new Set<string>();
  for (const command of commands) {
    const chord = chordFor(command, keys);
    if (chord === null) continue;
    held.add(chord);
    if (isMoved(command, keys)) movedTo.set(chord, command.id);
  }
  const abandoned = new Set<string>();
  for (const command of commands) {
    if (!isMoved(command, keys) || command.defaultChord === '') continue;
    if (!held.has(command.defaultChord)) abandoned.add(command.defaultChord);
  }
  return { movedTo, abandoned };
}

/**
 * Chords the operating system or native text editing keeps, which no command
 * may take: pressing one either reaches the system before the window sees it
 * or conflicts with basic caret movement / word editing.
 */
export function reservedChord(chord: string, mac: boolean): string | null {
  const macReserved: Record<string, string> = {
    'Mod+Q': 'Quit', 'Mod+W': 'Close Window', 'Mod+H': 'Hide', 'Mod+Alt+H': 'Hide Others', 'Mod+M': 'Minimize',
    'Mod+Tab': 'the app switcher', 'Mod+Space': 'Spotlight', 'Mod+Ctrl+Q': 'Lock Screen',
    'Mod+Ctrl+Space': 'the character viewer', 'Mod+Ctrl+F': 'Full Screen', 'Mod+`': 'the next window',
    'Mod+C': 'Copy', 'Mod+V': 'Paste', 'Mod+X': 'Cut',
    'Mod+ArrowLeft': 'line start', 'Mod+ArrowRight': 'line end',
    'Mod+Shift+ArrowLeft': 'select to line start', 'Mod+Shift+ArrowRight': 'select to line end',
    'Mod+ArrowUp': 'document start', 'Mod+ArrowDown': 'document end',
    'Mod+Shift+ArrowUp': 'select to document start', 'Mod+Shift+ArrowDown': 'select to document end',
    'Alt+ArrowLeft': 'previous word', 'Alt+ArrowRight': 'next word',
    'Alt+Shift+ArrowLeft': 'select previous word', 'Alt+Shift+ArrowRight': 'select next word',
    'Mod+Backspace': 'delete to line start', 'Alt+Backspace': 'delete word', 'Alt+Delete': 'delete next word',
    'Ctrl+A': 'line start', 'Ctrl+E': 'line end', 'Ctrl+K': 'kill line',
    'Ctrl+D': 'forward delete', 'Ctrl+H': 'backspace',
    'Ctrl+F': 'next character', 'Ctrl+B': 'previous character', 'Ctrl+N': 'next line', 'Ctrl+P': 'previous line',
  };
  const otherReserved: Record<string, string> = {
    'Alt+F4': 'Close Window', 'Alt+Tab': 'the window switcher', 'Alt+Space': 'the window menu',
    'Mod+Alt+Delete': 'the system', 'Mod+Escape': 'the Start menu', 'Mod+Shift+Escape': 'Task Manager',
    'Mod+C': 'Copy', 'Mod+V': 'Paste', 'Mod+X': 'Cut', F11: 'Full Screen',
    'Mod+ArrowLeft': 'previous word', 'Mod+ArrowRight': 'next word',
    'Mod+Shift+ArrowLeft': 'select previous word', 'Mod+Shift+ArrowRight': 'select next word',
    'Mod+Backspace': 'delete word', 'Mod+Delete': 'delete next word',
    'Alt+ArrowLeft': 'browser back', 'Alt+ArrowRight': 'browser forward',
  };
  return (mac ? macReserved : otherReserved)[chord] ?? null;
}

/**
 * Whether a chord can be a command's key: a modifier that does not type, or
 * a function key. A bare letter or Shift and a letter would type instead.
 * On a Mac, Option with a letter or a digit types a symbol; elsewhere, Alt
 * with a letter opens a menu by its underlined letter, so it needs Shift.
 * Alt with Up/Down moves blocks everywhere; Left/Right stay with word movement.
 */
export function canHoldCommand(chord: string, mac: boolean): boolean {
  const parts = chord.split('+');
  const key = parts.pop() ?? '';
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return true;
  if (parts.includes('Mod') || parts.includes('Ctrl')) return true;
  if (!parts.includes('Alt')) return false;
  if (key === 'ArrowUp' || key === 'ArrowDown') return true;
  if (key === 'ArrowLeft' || key === 'ArrowRight') return !mac && parts.includes('Shift');
  if (mac) return false;
  return parts.includes('Shift') || !/^[A-Z]$/.test(key);
}
