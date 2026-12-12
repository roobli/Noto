/**
 * What this build is, and the places that tell its story: the words About and
 * Copy Version Info use, and the links Help opens. One module, so the menu in
 * main and the sheet in the window say the same thing.
 */

export interface BuildInfo {
  readonly version: string;
  readonly commit: string;
  /** The tag on the commit when it is a release, such as `v0.1.2`. */
  readonly tag: string | null;
  /** Built from a tree with uncommitted changes. */
  readonly dirty: boolean;
  /** The day of the build, YYYY-MM-DD. */
  readonly date: string;
}

/** Set by both Vite configs from `scripts/build-info.mjs`; absent in unit tests. */
export const BUILD: BuildInfo = typeof __NTO_BUILD__ !== 'undefined'
  ? __NTO_BUILD__
  : { version: '0.0.0', commit: 'unknown', tag: null, dirty: false, date: '' };

export const REPOSITORY = 'https://github.com/roobli/Noto';
export const WEBSITE = 'https://roobli.github.io/Noto.docs/';
export const COPYRIGHT = '© 2026 lr00rl';

export type BuildKind = 'release' | 'prerelease' | 'local';

/** A release is a clean build of the commit its version is tagged on; anything else is local. */
export function buildKind(build: BuildInfo = BUILD): BuildKind {
  if (build.dirty || build.tag !== `v${build.version}`) return 'local';
  return build.version.includes('-') ? 'prerelease' : 'release';
}

/** The line under the version: `Stable · 3fbd00c · 2026-12-11`, or `Local build 2e36eea+ · not a release · …`. */
export function buildWords(build: BuildInfo = BUILD): { readonly lead: string; readonly rest: string } {
  const kind = buildKind(build);
  const commit = `${build.commit}${build.dirty ? '+' : ''}`;
  const date = build.date ? ` · ${build.date}` : '';
  if (kind === 'local') return { lead: 'Local build', rest: ` ${commit} · not a release${date}` };
  return { lead: kind === 'prerelease' ? 'Testing' : 'Stable', rest: ` · ${commit}${date}` };
}

export interface RuntimeInfo {
  readonly platform: string;
  readonly arch: string;
  readonly os: string;
  readonly electron: string;
  readonly chrome: string;
}

const PLATFORM_NAMES: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };

export function platformName(platform: string): string {
  return PLATFORM_NAMES[platform] ?? platform;
}

/** What Copy Version Info puts on the clipboard, and what a problem report opens with. */
export function versionInfo(runtime: RuntimeInfo, build: BuildInfo = BUILD): string {
  const words = buildWords(build);
  return [
    `Noto ${build.version} · ${words.lead}${words.rest}`,
    `${platformName(runtime.platform)} ${runtime.os} ${runtime.arch}`,
    `Electron ${runtime.electron}, Chromium ${runtime.chrome}`,
  ].join('\n');
}

/** The repository at this build's commit: what the AGPL asks a copy to point at. */
export function sourceUrl(build: BuildInfo = BUILD): string {
  return build.commit === 'unknown' ? REPOSITORY : `${REPOSITORY}/tree/${build.commit}`;
}

export function releaseNotesUrl(version?: string): string {
  return version ? `${REPOSITORY}/releases/tag/v${version}` : `${REPOSITORY}/releases`;
}

/** A new issue with the version info filled in; nothing is sent until the reader submits it there. */
export function problemReportUrl(info: string): string {
  const body = `What happened, and what you expected:\n\n\n\nSteps to see it again:\n\n1. \n\n---\n${info}\n`;
  return `${REPOSITORY}/issues/new?body=${encodeURIComponent(body)}`;
}
