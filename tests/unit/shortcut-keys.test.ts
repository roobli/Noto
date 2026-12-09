/**
 * @vitest-environment happy-dom
 *
 * Moving a menu command's key.
 *
 * The reader's table (`shortcutKeys`) holds only what differs from the menu's
 * own keys. The menu rewrites its accelerators from it, the editor answers the
 * moved keys and lets go of the old ones, and every surface works out a
 * command's key from the same two inputs, so none of them can disagree.
 */
import { describe, expect, it } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { EditorState, TextSelection } from 'prosemirror-state';
import { buildMenuTemplate, menuCommands, menuShortcuts, withMovedKeys } from '../../src/main/workspace/menu-template';
import type { MenuCommandV1 } from '../../src/shared/settings/v1/contracts';
import { coerceSettings, isSettingsWriteRequestV1, isShortcutsReplyV1 } from '../../src/shared/settings/v1/validate';
import { NOTO_SETTINGS_VERSION } from '../../src/shared/settings/v1/contracts';
import { acceleratorOf, isCanonicalChord, normalizeChord } from '../../src/shared/shortcuts/chord';
import {
  canHoldCommand, chordFor, holderOf, keyRemap, reservedChord, withDefaultKey, withKey,
} from '../../src/shared/shortcuts/bindings';
import { guardedBindings } from '../../src/renderer/editor/noto/keymap';
import { movedKeysPlugin } from '../../src/renderer/editor/noto/moved-keys';
import { splitBlocks } from '../../src/shared/markdown/v3/blocks';
import { docFromSpans } from '../../src/shared/markdown/v3/pm/from-mdast';
import type { RecentFileV1 } from '../../src/shared/workspace/v1/contracts';

const noop = () => undefined;
function template(platform: NodeJS.Platform): MenuItemConstructorOptions[] {
  return buildMenuTemplate({
    platform,
    appName: 'Noto',
    recent: [] as readonly RecentFileV1[],
    actions: {
      openDialog: noop, openPath: noop, openFolder: noop, refreshFolder: noop, pastePlain: noop,
      importDocument: noop, exportDocument: noop, checkUpdates: noop,
    } as never,
    sendCommand: noop,
    openExternal: noop,
  }) as MenuItemConstructorOptions[];
}

const mac = menuCommands(template('darwin'), true);
const linux = menuCommands(template('linux'), false);
const find = (list: readonly MenuCommandV1[], id: string) => list.find((command) => command.id === id)!;

describe('the menu’s commands', () => {
  it('lists every command, keyed or not, with the key it was built with', () => {
    expect(find(mac, 'table-row-delete')).toMatchObject({ defaultChord: 'Mod+Shift+Backspace', fixed: false, menu: 'Paragraph' });
    expect(find(mac, 'table-column-after')).toMatchObject({ defaultChord: '', fixed: false });
    expect(find(linux, 'table-row-up').defaultChord).toBe('');
    // Roles are Electron's; Wider and Narrower are answered by the chord in every sheet.
    expect(find(mac, 'role:copy')).toMatchObject({ defaultChord: 'Mod+C', fixed: true });
    expect(find(mac, 'widen').fixed).toBe(true);
    expect(new Set(mac.map((command) => command.id)).size).toBe(mac.length);
    // Every menu command id passes IPC reply validation (including camelCase Electron roles like hideOthers).
    expect(isShortcutsReplyV1({
      version: NOTO_SETTINGS_VERSION,
      menu: menuShortcuts(template('darwin'), true),
      commands: mac,
    })).toBe(true);
    expect(isShortcutsReplyV1({
      version: NOTO_SETTINGS_VERSION,
      menu: menuShortcuts(template('linux'), false),
      commands: linux,
    })).toBe(true);
  });

  it('puts a moved key on the menu, takes a removed one off, and leaves the rest', () => {
    const moved = withMovedKeys(template('darwin'), { 'table-row-delete': 'Mod+Ctrl+Backspace', 'mark-strong': '' });
    const keys = new Map(menuShortcuts(moved, true).map((row) => [row.id, row.chord]));
    expect(keys.get('table-row-delete')).toBe('Mod+Ctrl+Backspace');
    expect(keys.has('mark-strong')).toBe(false);
    expect(keys.get('save')).toBe('Mod+S');
    // Fixed keys are not moved, whatever the table says.
    const fixed = withMovedKeys(template('darwin'), { widen: 'Mod+Alt+]' });
    expect(new Map(menuShortcuts(fixed, true).map((row) => [row.id, row.chord])).get('widen')).toBe('Mod+]');
  });

  it('writes every canonical chord as an accelerator that reads back as the same chord', () => {
    for (const chord of ['Mod+Shift+P', 'Mod+Ctrl+ArrowUp', 'Alt+Shift+ArrowLeft', 'Mod+Enter', 'Mod+Shift+Backspace', 'Mod+-', 'Mod+Plus', 'F8', 'Mod+\\', 'Ctrl+`']) {
      expect(normalizeChord(acceleratorOf(chord), 'accelerator', true)).toBe(chord);
    }
    expect(normalizeChord(acceleratorOf('Alt+Shift+M'), 'accelerator', false)).toBe('Alt+Shift+M');
  });
});

describe('the reader’s table', () => {
  it('keeps only what differs from the menu, and takes a held key from its holder', () => {
    let keys = withKey({}, mac, 'table-row-delete', 'Mod+Ctrl+Backspace');
    expect(keys).toEqual({ 'table-row-delete': 'Mod+Ctrl+Backspace' });
    expect(chordFor(find(mac, 'table-row-delete'), keys)).toBe('Mod+Ctrl+Backspace');
    // Command-Enter is Add Row Below's: taking it leaves Add Row Below with no key.
    expect(holderOf('Mod+Enter', mac, keys, 'table-row-delete')?.id).toBe('table-row-below');
    keys = withKey(keys, mac, 'table-row-delete', 'Mod+Enter', 'table-row-below');
    expect(keys).toEqual({ 'table-row-delete': 'Mod+Enter', 'table-row-below': '' });
    expect(chordFor(find(mac, 'table-row-below'), keys)).toBeNull();
    // Put back to the menu's own, the entry goes.
    keys = withKey(keys, mac, 'table-row-below', 'Mod+Enter', 'table-row-delete');
    expect(keys).toEqual({ 'table-row-delete': '' });
    expect(withDefaultKey(keys, 'table-row-delete')).toEqual({});
  });

  it('tells the editor which keys are new and which no command answers to any more', () => {
    const remap = keyRemap(mac, { 'table-row-delete': 'Mod+Ctrl+Backspace', 'mark-strong': '' });
    expect([...remap.movedTo]).toEqual([['Mod+Ctrl+Backspace', 'table-row-delete']]);
    expect([...remap.abandoned].sort()).toEqual(['Mod+B', 'Mod+Shift+Backspace']);
    // A key taken by another command is that command's, not let go.
    const taken = keyRemap(mac, { 'table-row-delete': 'Mod+Enter', 'table-row-below': '' });
    expect(taken.movedTo.get('Mod+Enter')).toBe('table-row-delete');
    expect(taken.abandoned.has('Mod+Enter')).toBe(false);
    expect(taken.abandoned.has('Mod+Shift+Backspace')).toBe(true);
  });

  it('refuses the system’s keys and keys that would type', () => {
    expect(reservedChord('Mod+Q', true)).toBe('Quit');
    expect(reservedChord('Alt+F4', false)).toBe('Close Window');
    expect(reservedChord('Mod+Ctrl+Backspace', true)).toBeNull();
    expect(canHoldCommand('Shift+K', true)).toBe(false);
    expect(canHoldCommand('K', true)).toBe(false);
    expect(canHoldCommand('Alt+K', true)).toBe(false);
    expect(canHoldCommand('Alt+ArrowUp', true)).toBe(true);
    expect(canHoldCommand('Alt+ArrowLeft', true)).toBe(false);
    expect(canHoldCommand('Alt+Shift+ArrowLeft', false)).toBe(true);
    expect(canHoldCommand('Alt+K', false)).toBe(false);
    expect(canHoldCommand('Alt+Shift+K', false)).toBe(true);
    expect(canHoldCommand('F7', true)).toBe(true);
    expect(canHoldCommand('Mod+Ctrl+Backspace', true)).toBe(true);
    // Caret-movement and text-editing chords are reserved on each platform.
    expect(reservedChord('Mod+ArrowLeft', true)).toBe('line start');
    expect(reservedChord('Mod+Backspace', true)).toBe('delete to line start');
    expect(reservedChord('Ctrl+A', true)).toBe('line start');
    expect(reservedChord('Alt+Space', false)).toBe('the window menu');
    expect(reservedChord('Mod+Escape', false)).toBe('the Start menu');
    // Tampered settings entries with reserved/bare chords are ignored when building the menu.
    const tampered = withMovedKeys(template('darwin'), { save: 'Mod+Q', 'mark-strong': 'K' }, true);
    const tamperedMap = new Map(menuShortcuts(tampered, true).map((row) => [row.id, row.chord]));
    expect(tamperedMap.get('save')).toBe('Mod+S');
    expect(tamperedMap.get('mark-strong')).toBe('Mod+B');
  });

  it('is kept by settings entry by entry, and a bad entry is dropped, not the table', () => {
    const settings = coerceSettings({ shortcutKeys: { 'table-row-delete': 'Mod+Ctrl+Backspace', 'mark-strong': '', 'Bad Id': 'Mod+K', save: 'not a chord' } });
    expect(settings.shortcutKeys).toEqual({ 'table-row-delete': 'Mod+Ctrl+Backspace', 'mark-strong': '' });
    const write = (patch: unknown) => isSettingsWriteRequestV1({ version: NOTO_SETTINGS_VERSION, requestId: 'r', patch });
    expect(write({ shortcutKeys: { save: 'Mod+Alt+S' } })).toBe(true);
    expect(write({ shortcutKeys: { save: 'nope' } })).toBe(false);
    expect(isCanonicalChord('Mod+Ctrl+Backspace')).toBe(true);
  });
});

describe('the editor', () => {
  const TABLE = '| h1 | h2 |\n| --- | --- |\n| a1 | a2 |\n| b1 | b2 |';
  const stateIn = (markdown: string, text: string) => {
    const state = EditorState.create({ doc: docFromSpans(splitBlocks(markdown).spans) });
    let at = -1;
    state.doc.descendants((node, pos) => { if (node.isText && node.text === text) at = pos; });
    return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
  };
  const press = (state: EditorState, key: string, init: KeyboardEventInit, remap: ReturnType<typeof keyRemap>) => {
    let next = state;
    const view = { state, dispatch: (tr: never) => { next = state.apply(tr); } } as never;
    const event = new KeyboardEvent('keydown', { key, ...init });
    const plugin = movedKeysPlugin({ mac: true, remap: () => remap, isDisabled: () => false });
    const handled = plugin.props.handleKeyDown!.call(plugin, view, event)
      || (() => {
        const bindings = guardedBindings({ mac: true, remap: () => remap });
        const name = `${init.ctrlKey ? 'Ctrl-' : ''}${init.metaKey ? 'Meta-' : ''}${init.altKey ? 'Alt-' : ''}${init.shiftKey ? 'Shift-' : ''}${key}`;
        return bindings[name]?.(state, (tr) => { next = state.apply(tr); }) ?? false;
      })();
    return { handled, rows: next.doc.firstChild!.childCount };
  };

  it('runs a moved key’s command, and lets the old key go', () => {
    const remap = keyRemap(mac, { 'table-row-delete': 'Mod+Ctrl+Backspace' });
    const state = stateIn(TABLE, 'a1');
    expect(press(state, 'Backspace', { code: 'Backspace', metaKey: true, ctrlKey: true }, remap)).toEqual({ handled: true, rows: 2 });
    // The old chord no longer deletes the row; in a table it clears nothing and is the browser's.
    expect(press(state, 'Backspace', { code: 'Backspace', metaKey: true, shiftKey: true }, remap).rows).toBe(3);
  });

  it('keeps what else the old key did: Command-Enter is a line break once Add Row Below moves', () => {
    const remap = keyRemap(mac, { 'table-row-below': 'Mod+Ctrl+Enter' });
    const state = stateIn('words here', 'words here');
    const bindings = guardedBindings({ mac: true, remap: () => remap });
    let next = state;
    expect(bindings['Meta-Enter']!(state, (tr) => { next = state.apply(tr); })).toBe(true);
    expect(next.doc.firstChild!.childCount).toBeGreaterThan(state.doc.firstChild!.childCount);
    const table = stateIn(TABLE, 'a1');
    expect(press(table, 'Enter', { code: 'Enter', metaKey: true, ctrlKey: true }, remap).rows).toBe(4);
  });

  it('stops running the old editor binding when another command takes its chord, even outside that command’s context', () => {
    // Delete Row takes Mod+B from Strong; pressing Mod+B in a plain paragraph must NOT bold text.
    const remap = keyRemap(mac, { 'table-row-delete': 'Mod+B', 'mark-strong': '' });
    const para = EditorState.create({ doc: docFromSpans(splitBlocks('hello world').spans) });
    const selected = para.apply(para.tr.setSelection(TextSelection.create(para.doc, 1, 6)));
    let next = selected;
    const view = { state: selected, dispatch: (tr: never) => { next = selected.apply(tr); } } as never;
    const event = new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', metaKey: true });
    const plugin = movedKeysPlugin({ mac: true, remap: () => remap, isDisabled: () => false });
    const pluginHandled = plugin.props.handleKeyDown!.call(plugin, view, event);
    expect(pluginHandled).toBe(false);
    const bindings = guardedBindings({ mac: true, remap: () => remap });
    // Handled (swallowed so the browser does not bold behind the editor's back) with zero mark applied.
    expect(bindings['Meta-b']!(selected, (tr) => { next = selected.apply(tr); })).toBe(true);
    expect(next.doc.firstChild!.firstChild!.marks).toEqual([]);
  });
});
