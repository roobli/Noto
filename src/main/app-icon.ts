/**
 * The app icon a reader chose in Settings > Appearance, put on the Dock
 * (macOS) and the window (Windows, Linux) while Noto runs.
 *
 * The icon a build ships is ink and ember on a light tile, and the bundle keeps
 * it: Finder and the Start menu show that one. Until a reader picks another,
 * nothing is set at all, so a default install looks exactly as packaged.
 */

import path from 'node:path';
import { existsSync } from 'node:fs';
import { app, nativeImage, nativeTheme, type BrowserWindow } from 'electron';
import type { NotoSettingsV1 } from '../shared/settings/v1/contracts';

let shown: string | null = null;

/** The drawing for these settings: `resources/icon/ways/<way>-<light|dark>.png`. */
export function appIconPath(settings: Pick<NotoSettingsV1, 'appIcon' | 'appIconTile' | 'theme'>): string {
  const night = settings.appIconTile === 'dark'
    || (settings.appIconTile === 'theme'
      && (settings.theme === 'dark' || (settings.theme === 'system' && nativeTheme.shouldUseDarkColors)));
  const root = app.isPackaged ? path.join(process.resourcesPath, 'resources') : path.join(app.getAppPath(), 'resources');
  return path.join(root, 'icon', 'ways', `${settings.appIcon}-${night ? 'dark' : 'light'}.png`);
}

export function applyAppIcon(
  window: BrowserWindow | null,
  settings: Pick<NotoSettingsV1, 'appIcon' | 'appIconTile' | 'theme'>,
): void {
  const file = appIconPath(settings);
  const packaged = file.endsWith(`${path.sep}ink-ember-light.png`);
  // Never touched and still the default: leave the bundle's icon alone.
  if (shown === null && packaged) return;
  if (shown === file || !existsSync(file)) return;
  shown = file;
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) return;
  if (process.platform === 'darwin') app.dock?.setIcon(image);
  else if (window && !window.isDestroyed()) window.setIcon(image);
}
