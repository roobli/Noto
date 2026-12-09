/**
 * The keys the reader moved, answered in the page.
 *
 * The menu takes a moved key itself on most platforms, but not every menu
 * command claims its key (Add Row Below names Command-Enter without taking
 * it, since the same key is a line break outside a table), and tests press
 * keys the menu never hears. So, ahead of the keymap, a moved key runs its
 * command when the editor has one by that name. The old key is let go by the
 * keymap itself (`guardedBindings`).
 */
import { Plugin, PluginKey, type Command } from 'prosemirror-state';
import { chordOfEvent } from '../../../shared/shortcuts/chord';
import type { KeyRemap } from '../../../shared/shortcuts/bindings';
import { BROWSER_EDITS, EDITOR_COMMANDS } from './keymap';

export const movedKeysKey = new PluginKey('noto-moved-keys');

export function movedKeysPlugin(options: {
  readonly mac: boolean;
  readonly remap: () => KeyRemap;
  readonly isDisabled: (chord: string) => boolean;
  /** Optional command resolver shared with NotoEditor.runCommand so settings-aware commands (like task-toggle stamps) match. */
  readonly resolveCommand?: (id: string) => Command | undefined;
}): Plugin {
  return new Plugin({
    key: movedKeysKey,
    props: {
      handleKeyDown(view, event) {
        if (event.isComposing) return false;
        const { movedTo } = options.remap();
        if (movedTo.size === 0) return false;
        const chord = chordOfEvent(event, options.mac);
        if (!chord) return false;
        const id = movedTo.get(chord);
        const run = (command: Command | undefined) => command?.(view.state, view.dispatch, view) ?? false;
        if (id !== undefined) {
          // Switched off as well as moved: nothing, as for any switched-off key.
          if (options.isDisabled(chord)) return BROWSER_EDITS.has(chord);
          const command = options.resolveCommand ? options.resolveCommand(id) : EDITOR_COMMANDS[id];
          if (!command) return false;
          if (run(command)) { event.preventDefault(); return true; }
          return false;
        }
        return false;
      },
    },
  });
}
