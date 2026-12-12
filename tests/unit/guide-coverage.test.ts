/**
 * Every keyed menu command is represented in the guide, and the hand-drawn
 * pen primitives are deterministic.
 *
 * A menu command added with a shortcut that never lands in `guide/entries.ts`
 * fails this test, so the guide and the menu cannot drift apart again.
 */
import { describe, expect, it } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { buildMenuTemplate, menuCommands } from '../../src/main/workspace/menu-template';
import { allGuideEntries, guideChapters, guideEntryForCommand } from '../../src/renderer/guide/entries';
import { capsOfLabel, penBox, penLine } from '../../src/renderer/guide/pen';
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

describe('guide coverage of every keyed menu command', () => {
  for (const [label, platform, mac] of [
    ['macOS', 'darwin', true],
    ['Linux / Windows', 'linux', false],
  ] as const) {
    it(`covers every non-role keyed command on ${label}`, () => {
      const commands = menuCommands(template(platform), mac);
      const keyed = commands.filter((cmd) => !cmd.id.startsWith('role:') && cmd.defaultChord !== '');
      const missing = keyed.filter((cmd) => guideEntryForCommand(cmd.id, mac) === null).map((cmd) => cmd.id);
      expect(missing).toEqual([]);
    });
  }

  it('uses unique ids for chapters and entries, and names only real menu command ids', () => {
    const chapters = guideChapters(true);
    expect(new Set(chapters.map((c) => c.id)).size).toBe(chapters.length);
    const entries = allGuideEntries(true);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);

    const known = new Set(menuCommands(template('darwin'), true).map((cmd) => cmd.id));
    const unknown: string[] = [];
    for (const entry of entries) {
      for (const id of [...(entry.commands ?? []), ...(entry.aliases ?? [])]) {
        if (!known.has(id)) unknown.push(`${entry.id}:${id}`);
      }
    }
    expect(unknown).toEqual([]);
  });
});

describe('hand-drawn pen primitives', () => {
  it('draws the exact same strokes for the same seed key', () => {
    expect(penLine(0, 0, 120, 0, 'row:1')).toEqual(penLine(0, 0, 120, 0, 'row:1'));
    expect(penLine(0, 0, 120, 0, 'row:1')).not.toEqual(penLine(0, 0, 120, 0, 'row:2'));
    expect(penBox(0, 0, 40, 30, 'cap')).toHaveLength(8);
  });

  it('splits both macOS glyph chords and Windows/Linux names into individual caps', () => {
    expect(capsOfLabel('⌃⌘↑', true)).toEqual(['⌃', '⌘', '↑']);
    expect(capsOfLabel('⇧⌘⌫', true)).toEqual(['⇧', '⌘', '⌫']);
    expect(capsOfLabel('Ctrl+Alt+T', false)).toEqual(['Ctrl', 'Alt', 'T']);
    expect(capsOfLabel('Ctrl++', false)).toEqual(['Ctrl', '+']);
    expect(capsOfLabel('', true)).toEqual([]);
  });
});
