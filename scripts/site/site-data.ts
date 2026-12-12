/**
 * What the website says about Noto, read from Noto itself: the guide's
 * chapters and entries, the keys on each platform's menu, the releases the
 * guide places entries in, the changelog, the license inventory, and the
 * mark. `scripts/make-site.mjs` bundles this and writes the pages.
 */

import type { MenuItemConstructorOptions } from 'electron';
import { guideChapters, GUIDE_RELEASES, releaseOfEdition } from '../../src/renderer/guide/entries';
import { buildMenuTemplate, type MenuActions } from '../../src/main/workspace/menu-template';
import { acceleratorLabel } from '../../src/shared/commands/accelerator-label';
import { parseChangelog } from '../../src/renderer/about/news';
import { appIconSvg } from '../../src/shared/brand/mark';

const noop = () => undefined;

/** Every command's label and key on one platform, from the menu that platform gets. */
function menuKeys(platform: NodeJS.Platform): Map<string, { readonly label: string; readonly key: string }> {
  const actions = new Proxy({}, { get: () => noop }) as unknown as MenuActions;
  const template = buildMenuTemplate({ platform, appName: 'Noto', recent: [], actions, sendCommand: noop, openExternal: noop });
  const out = new Map<string, { label: string; key: string }>();
  const walk = (items: readonly MenuItemConstructorOptions[]) => {
    for (const item of items) {
      if (typeof item.id === 'string' && typeof item.label === 'string') {
        const key = typeof item.accelerator === 'string' ? acceleratorLabel(item.accelerator, platform === 'darwin') : '';
        out.set(item.id, { label: item.label.replace(/…$/, ''), key });
      }
      if (Array.isArray(item.submenu)) walk(item.submenu);
    }
  };
  walk(template);
  return out;
}

export function siteData(changelog: string) {
  const mac = menuKeys('darwin');
  const pc = menuKeys('win32');
  const chapters = guideChapters(true).map((chapter, index) => ({
    id: chapter.id,
    title: chapter.title,
    lead: chapter.lead,
    entries: chapter.entries.map((entry) => {
      const other = guideChapters(false)[index]!.entries.find((candidate) => candidate.id === entry.id);
      return {
        id: entry.id,
        title: entry.title,
        what: entry.what,
        since: releaseOfEdition(entry.since ?? 1),
        needs: entry.needs ?? null,
        commands: (entry.commands ?? []).map((command) => ({
          id: command,
          label: mac.get(command)?.label ?? pc.get(command)?.label ?? command,
          mac: mac.get(command)?.key ?? '',
          pc: pc.get(command)?.key ?? '',
        })),
        keysMac: entry.keys ?? [],
        keysPc: other?.keys ?? entry.keys ?? [],
      };
    }),
  }));
  return {
    chapters,
    releases: GUIDE_RELEASES.map(([edition, version]) => ({ edition, version })),
    changelog: [...parseChangelog(changelog).entries()].map(([version, section]) => ({ version, ...section })),
    icon: appIconSvg('ink-ember', false),
  };
}
