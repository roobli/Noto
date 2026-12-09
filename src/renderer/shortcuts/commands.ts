/**
 * The menu's commands, with the key each was built with, asked of main once.
 *
 * The list does not change while the app runs: a moved key changes the
 * reader's table (`shortcutKeys`), not the menu's own keys, so every place
 * that shows or answers a key works it out from this list and that table
 * (`shared/shortcuts/bindings.ts`) and never has to ask again.
 */
import { useEffect, useState } from 'react';
import { NOTO_SETTINGS_VERSION, type MenuCommandV1 } from '../../shared/settings/v1/contracts';

let asked: Promise<readonly MenuCommandV1[]> | null = null;

export function loadMenuCommands(): Promise<readonly MenuCommandV1[]> {
  asked ??= window.notoSettings
    .listShortcuts({ version: NOTO_SETTINGS_VERSION, requestId: `commands:${crypto.randomUUID()}` })
    .then((result) => (result.ok ? result.value.commands : []))
    .catch(() => []);
  // A failed read is asked again next time rather than remembered as empty.
  void asked.then((commands) => { if (commands.length === 0) asked = null; });
  return asked;
}

/** The menu's commands, or null until main has said. */
export function useMenuCommands(): readonly MenuCommandV1[] | null {
  const [commands, setCommands] = useState<readonly MenuCommandV1[] | null>(null);
  useEffect(() => {
    let live = true;
    void loadMenuCommands().then((list) => { if (live) setCommands(list); });
    return () => { live = false; };
  }, []);
  return commands;
}
