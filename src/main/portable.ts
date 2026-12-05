/**
 * Whether this Noto runs from a portable form, and where a portable Noto on
 * Windows keeps its settings.
 *
 * The portable zip for Windows carries a `data` folder beside Noto.exe
 * (`scripts/make-installers.mjs`). A Noto that finds one keeps its settings,
 * history and plugins there instead of in %APPDATA%\Noto, so the folder can
 * be moved, or carried to another computer, whole. The installed app has no
 * such folder. A Linux AppImage is portable too, in that its update is
 * another AppImage, but it keeps its settings in the usual place.
 */

import path from 'node:path';

export interface PortableInput {
  readonly execPath: string;
  readonly platform: NodeJS.Platform;
  readonly packaged: boolean;
  readonly isDirectory: (candidate: string) => boolean;
  /** `APPIMAGE`, which an AppImage's runtime sets to the file it runs from. */
  readonly appImage?: string;
}

/** The `data` folder beside a portable Noto.exe, or null when Noto is installed. */
export function portableDataDirectory(input: PortableInput): string | null {
  if (!input.packaged || input.platform !== 'win32') return null;
  const candidate = path.win32.join(path.win32.dirname(input.execPath), 'data');
  return input.isDirectory(candidate) ? candidate : null;
}

/** Whether an update should be the same portable form again rather than an installer. */
export function runsPortable(input: PortableInput): boolean {
  if (portableDataDirectory(input) !== null) return true;
  return input.packaged && input.platform === 'linux' && Boolean(input.appImage);
}
