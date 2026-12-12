/**
 * Settings validation.
 *
 * A settings file is user-writable and survives upgrades, so it is exactly the
 * kind of input that arrives malformed. Every field is checked individually and
 * an unusable one falls back to its default rather than failing the whole read,
 * because losing one preference is better than starting with none.
 */

import {
  APP_ICONS,
  APP_ICON_TILES,
  type AppIconTileV1,
  type AppIconV1,
  clampSetting,
  DEFAULT_SETTINGS,
  SHEET_WIDTHS,
  type SheetWidthV1,
  QUICK_OPEN_PREVIEWS,
  QUICK_SPLIT_MAX,
  QUICK_SPLIT_MIN,
  type QuickOpenPreviewV1,
  NOTO_SETTINGS_VERSION,
  SETTING_RANGES,
  WIDTH_MODES,
  DIFF_LAYOUTS,
  LEAVE_UNSAVED,
  type NotoNumericSetting,
  type NotoSettingsV1,
  type NotoTheme,
  type SettingsReplyV1,
  type SettingsRequestV1,
  type SettingsResultV1,
  type SettingsWriteRequestV1,
  type ThemeCssReplyV1,
  type WidthModeV1,
  type DiffLayoutV1,
  type LeaveUnsavedV1,
  IMAGE_DESTINATIONS,
  type ImageDestinationV1,
  PROSE_FACES,
  PROSE_FONT_FAMILY_MAX,
  type ProseFaceV1,
  TREE_SORTS,
  type SystemFontsReplyV1,
  type ShortcutsCaptureReplyV1,
  type ShortcutsCaptureRequestV1,
  type ShortcutsReplyV1,
  type TreeSortV1,
  TREE_HELD,
  type TreeHeldV1,
  type RemoteStatusReplyV1,
  UPDATE_CHANNEL_SETTINGS,
  type UpdateChannelSettingV1,
} from './contracts';
import { isCanonicalChord } from '../../shortcuts/chord';

/** A whole percent inside the travel the divider is allowed. */
function isQuickSplit(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= QUICK_SPLIT_MIN && value <= QUICK_SPLIT_MAX;
}

/** Past this many, a list of switched-off chords is not something a person made. */
const DISABLED_SHORTCUTS_MAX = 200;

/** `owner/repo` on GitHub, or empty for no marketplace. */
function isMarketplaceRepo(value: unknown): value is string {
  return typeof value === 'string'
    && (value === '' || /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value));
}

/** Past this many, a table of moved keys is not something a person made. */
const SHORTCUT_KEYS_MAX = 300;
const COMMAND_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,95}$/;

function isShortcutKeys(value: unknown): value is Readonly<Record<string, string>> {
  if (!record(value) || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length <= SHORTCUT_KEYS_MAX
    && entries.every(([id, chord]) => COMMAND_ID.test(id) && (chord === '' || isCanonicalChord(chord)));
}

/** Kept entry by entry: one a later version cannot read is dropped, and the rest stay moved. */
function shortcutKeysFrom(value: unknown): Readonly<Record<string, string>> {
  if (!record(value) || Array.isArray(value)) return DEFAULT_SETTINGS.shortcutKeys;
  return Object.fromEntries(Object.entries(value)
    .filter(([id, chord]) => COMMAND_ID.test(id) && (chord === '' || isCanonicalChord(chord)))
    .slice(0, SHORTCUT_KEYS_MAX)) as Record<string, string>;
}

function isDisabledShortcuts(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.length <= DISABLED_SHORTCUTS_MAX
    && value.every(isCanonicalChord) && new Set(value).size === value.length;
}

const requestId = /^[A-Za-z0-9._:-]{1,96}$/;
const themes: readonly NotoTheme[] = ['light', 'dark', 'system'];
const isDiffLayout = (value: unknown): value is DiffLayoutV1 =>
  (DIFF_LAYOUTS as readonly unknown[]).includes(value);
const isLeaveUnsaved = (value: unknown): value is LeaveUnsavedV1 =>
  (LEAVE_UNSAVED as readonly unknown[]).includes(value);
const isWidthMode = (value: unknown): value is WidthModeV1 =>
  (WIDTH_MODES as readonly unknown[]).includes(value);
const numericKeys = Object.keys(SETTING_RANGES) as NotoNumericSetting[];
const isNumericKey = (key: string): key is NotoNumericSetting =>
  (numericKeys as string[]).includes(key);

/**
 * A stylesheet path.
 *
 * Absolute, because a relative one is resolved against whatever the process
 * happens to consider its working directory. Bounded, and free of the NUL and
 * newline that would let a path smuggle a second argument into anything that
 * later logs or shells it.
 */
const isCssPath = (value: unknown): value is string =>
  typeof value === 'string'
  && value.length <= 1024
  && !/[\0\r\n]/.test(value)
  && (value === '' || value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value));

/** A font family name from the system list, or empty for the preset stack. */
const isProseFontFamily = (value: unknown): value is string =>
  typeof value === 'string'
  && value.length <= PROSE_FONT_FAMILY_MAX
  && !/[\0\r\n"']/.test(value);

/**
 * The custom folder a picture is copied into.
 *
 * Relative to the note, or absolute. The traversal check here is not the guard:
 * main resolves the folder and refuses anything that does not land inside a
 * root it already trusts, which is the check that matters because it follows
 * symbolic links. This one refuses the obvious case at the boundary so a
 * setting that could never work is not stored in the first place.
 */
const isImageFolder = (value: unknown): value is string =>
  typeof value === 'string'
  && value.length <= 512
  && !/[\0\r\n]/.test(value)
  && !value.split(/[\\/]/).includes('..');

const numeric = (value: Record<string, unknown>, key: NotoNumericSetting): number =>
  clampSetting(key, value[key]);

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof NotoSettingsV1)[];

/** A tab of the info pane, as `pluginId:tabId`, or empty for whichever comes first. */
const isInfoTab = (value: unknown): value is string =>
  typeof value === 'string' && (value === '' || /^[A-Za-z0-9._-]{1,128}:[A-Za-z0-9._-]{1,64}$/.test(value));

/** One of the three substitutions, falling back to the switch they used to share. */
function substitution(value: Record<string, unknown>, key: 'smartQuotes' | 'smartDashes' | 'smartEllipsis'): boolean {
  if (typeof value[key] === 'boolean') return value[key];
  if (typeof value.smartTypography === 'boolean') return value.smartTypography;
  return DEFAULT_SETTINGS[key];
}

/** Read whatever is usable, and fall back for whatever is not. */
export function coerceSettings(value: unknown): NotoSettingsV1 {
  if (!record(value)) return DEFAULT_SETTINGS;
  return {
    theme: themes.includes(value.theme as NotoTheme) ? value.theme as NotoTheme : DEFAULT_SETTINGS.theme,
    proseFace: PROSE_FACES.includes(value.proseFace as ProseFaceV1)
      ? value.proseFace as ProseFaceV1
      : DEFAULT_SETTINGS.proseFace,
    proseFontFamily: isProseFontFamily(value.proseFontFamily)
      ? value.proseFontFamily
      : DEFAULT_SETTINGS.proseFontFamily,
    treeSort: TREE_SORTS.includes(value.treeSort as TreeSortV1)
      ? value.treeSort as TreeSortV1
      : DEFAULT_SETTINGS.treeSort,
    treeHeld: TREE_HELD.includes(value.treeHeld as TreeHeldV1)
      ? value.treeHeld as TreeHeldV1
      : DEFAULT_SETTINGS.treeHeld,
    treeNoteExtensions: typeof value.treeNoteExtensions === 'boolean'
      ? value.treeNoteExtensions
      : DEFAULT_SETTINGS.treeNoteExtensions,
    sheetWidth: SHEET_WIDTHS.includes(value.sheetWidth as SheetWidthV1) ? value.sheetWidth as SheetWidthV1 : DEFAULT_SETTINGS.sheetWidth,
    quickOpenSplit: isQuickSplit(value.quickOpenSplit) ? value.quickOpenSplit : DEFAULT_SETTINGS.quickOpenSplit,
    quickOpenPreview: QUICK_OPEN_PREVIEWS.includes(value.quickOpenPreview as QuickOpenPreviewV1) ? value.quickOpenPreview as QuickOpenPreviewV1 : DEFAULT_SETTINGS.quickOpenPreview,
    remoteControl: typeof value.remoteControl === 'boolean'
      ? value.remoteControl
      : DEFAULT_SETTINGS.remoteControl,
    markHighlight: typeof value.markHighlight === 'boolean' ? value.markHighlight : DEFAULT_SETTINGS.markHighlight,
    markSuperscript: typeof value.markSuperscript === 'boolean'
      ? value.markSuperscript
      : DEFAULT_SETTINGS.markSuperscript,
    markSubscript: typeof value.markSubscript === 'boolean' ? value.markSubscript : DEFAULT_SETTINGS.markSubscript,
    sidenotes: typeof value.sidenotes === 'boolean' ? value.sidenotes : DEFAULT_SETTINGS.sidenotes,
    fontSize: numeric(value, 'fontSize'),
    uiScale: numeric(value, 'uiScale'),
    docZoom: numeric(value, 'docZoom'),
    railFontSize: numeric(value, 'railFontSize'),
    uiFontFamily: isProseFontFamily(value.uiFontFamily) ? value.uiFontFamily : DEFAULT_SETTINGS.uiFontFamily,
    railFontFamily: isProseFontFamily(value.railFontFamily) ? value.railFontFamily : DEFAULT_SETTINGS.railFontFamily,
    lineHeight: numeric(value, 'lineHeight'),
    widthMode: isWidthMode(value.widthMode) ? value.widthMode : DEFAULT_SETTINGS.widthMode,
    diffLayout: isDiffLayout(value.diffLayout) ? value.diffLayout : DEFAULT_SETTINGS.diffLayout,
    leaveUnsaved: isLeaveUnsaved(value.leaveUnsaved) ? value.leaveUnsaved : DEFAULT_SETTINGS.leaveUnsaved,
    /* The three were one switch called `smartTypography`. A file written by
       the older build carries only that, and its answer stands for all three
       rather than being thrown away. */
    smartQuotes: substitution(value, 'smartQuotes'),
    smartDashes: substitution(value, 'smartDashes'),
    smartEllipsis: substitution(value, 'smartEllipsis'),
    spellCheck: typeof value.spellCheck === 'boolean' ? value.spellCheck : DEFAULT_SETTINGS.spellCheck,
    remoteImages: typeof value.remoteImages === 'boolean' ? value.remoteImages : DEFAULT_SETTINGS.remoteImages,
    webEmbeds: typeof value.webEmbeds === 'boolean' ? value.webEmbeds : DEFAULT_SETTINGS.webEmbeds,
    pluginMarketplace: isMarketplaceRepo(value.pluginMarketplace) ? value.pluginMarketplace : DEFAULT_SETTINGS.pluginMarketplace,
    // Kept item by item: one chord a later version spells differently is
    // dropped, and the rest stay off.
    disabledShortcuts: Array.isArray(value.disabledShortcuts)
      ? [...new Set(value.disabledShortcuts.filter(isCanonicalChord))].slice(0, DISABLED_SHORTCUTS_MAX)
      : DEFAULT_SETTINGS.disabledShortcuts,
    shortcutKeys: shortcutKeysFrom(value.shortcutKeys),
    codeLineNumbers: typeof value.codeLineNumbers === 'boolean'
      ? value.codeLineNumbers
      : DEFAULT_SETTINGS.codeLineNumbers,
    codeWrap: typeof value.codeWrap === 'boolean' ? value.codeWrap : DEFAULT_SETTINGS.codeWrap,
    codeIndentGuides: typeof value.codeIndentGuides === 'boolean'
      ? value.codeIndentGuides
      : DEFAULT_SETTINGS.codeIndentGuides,
    codeTabMarkers: typeof value.codeTabMarkers === 'boolean'
      ? value.codeTabMarkers
      : DEFAULT_SETTINGS.codeTabMarkers,
    timelines: typeof value.timelines === 'boolean'
      ? value.timelines
      : DEFAULT_SETTINGS.timelines,
    diagramFit: typeof value.diagramFit === 'boolean'
      ? value.diagramFit
      : DEFAULT_SETTINGS.diagramFit,
    codeViewer: typeof value.codeViewer === 'boolean'
      ? value.codeViewer
      : DEFAULT_SETTINGS.codeViewer,
    autoPair: typeof value.autoPair === 'boolean' ? value.autoPair : DEFAULT_SETTINGS.autoPair,
    todoCheckTime: typeof value.todoCheckTime === 'boolean'
      ? value.todoCheckTime
      : DEFAULT_SETTINGS.todoCheckTime,
    focusMode: typeof value.focusMode === 'boolean' ? value.focusMode : DEFAULT_SETTINGS.focusMode,
    gitMarks: typeof value.gitMarks === 'boolean' ? value.gitMarks : DEFAULT_SETTINGS.gitMarks,
    noteMarks: typeof value.noteMarks === 'boolean' ? value.noteMarks : DEFAULT_SETTINGS.noteMarks,
    typewriterMode: typeof value.typewriterMode === 'boolean'
      ? value.typewriterMode
      : DEFAULT_SETTINGS.typewriterMode,
    sidebarOnLaunch: typeof value.sidebarOnLaunch === 'boolean'
      ? value.sidebarOnLaunch
      : DEFAULT_SETTINGS.sidebarOnLaunch,
    railWidth: numeric(value, 'railWidth'),
    infoWidth: numeric(value, 'infoWidth'),
    autoSave: typeof value.autoSave === 'boolean' ? value.autoSave : DEFAULT_SETTINGS.autoSave,
    autoSaveDelayMs: numeric(value, 'autoSaveDelayMs'),
    customCssPath: isCssPath(value.customCssPath)
      ? value.customCssPath
      : DEFAULT_SETTINGS.customCssPath,
    alwaysOnTop: typeof value.alwaysOnTop === 'boolean'
      ? value.alwaysOnTop
      : DEFAULT_SETTINGS.alwaysOnTop,
    reloadExternalChanges: typeof value.reloadExternalChanges === 'boolean'
      ? value.reloadExternalChanges
      : DEFAULT_SETTINGS.reloadExternalChanges,
    closeRemovedNotes: typeof value.closeRemovedNotes === 'boolean'
      ? value.closeRemovedNotes
      : DEFAULT_SETTINGS.closeRemovedNotes,
    imageDestination: IMAGE_DESTINATIONS.includes(value.imageDestination as ImageDestinationV1)
      ? value.imageDestination as ImageDestinationV1
      : DEFAULT_SETTINGS.imageDestination,
    imageCustomFolder: isImageFolder(value.imageCustomFolder)
      ? value.imageCustomFolder
      : DEFAULT_SETTINGS.imageCustomFolder,
    imageEscapeUrl: typeof value.imageEscapeUrl === 'boolean'
      ? value.imageEscapeUrl
      : DEFAULT_SETTINGS.imageEscapeUrl,
    fileTags: typeof value.fileTags === 'boolean'
      ? value.fileTags
      : DEFAULT_SETTINGS.fileTags,
    railLinks: typeof value.railLinks === 'boolean'
      ? value.railLinks
      : DEFAULT_SETTINGS.railLinks,
    infoOpen: typeof value.infoOpen === 'boolean' ? value.infoOpen : DEFAULT_SETTINGS.infoOpen,
    infoTab: isInfoTab(value.infoTab) ? value.infoTab : DEFAULT_SETTINGS.infoTab,
    updateChannel: UPDATE_CHANNEL_SETTINGS.includes(value.updateChannel as UpdateChannelSettingV1)
      ? value.updateChannel as UpdateChannelSettingV1
      : DEFAULT_SETTINGS.updateChannel,
    checkUpdatesOnLaunch: typeof value.checkUpdatesOnLaunch === 'boolean'
      ? value.checkUpdatesOnLaunch
      : DEFAULT_SETTINGS.checkUpdatesOnLaunch,
    appIcon: APP_ICONS.includes(value.appIcon as AppIconV1) ? value.appIcon as AppIconV1 : DEFAULT_SETTINGS.appIcon,
    appIconTile: APP_ICON_TILES.includes(value.appIconTile as AppIconTileV1)
      ? value.appIconTile as AppIconTileV1
      : DEFAULT_SETTINGS.appIconTile,
    autoDownloadUpdates: typeof value.autoDownloadUpdates === 'boolean'
      ? value.autoDownloadUpdates
      : DEFAULT_SETTINGS.autoDownloadUpdates,
  };
}

/**
 * A patch from the renderer.
 *
 * Stricter than a read: an unknown key or a wrong type is rejected outright
 * rather than dropped, because a write that silently does nothing is worse than
 * one that reports failure.
 */
export function isSettingsWriteRequestV1(value: unknown): value is SettingsWriteRequestV1 {
  if (!record(value) || value.version !== NOTO_SETTINGS_VERSION
    || typeof value.requestId !== 'string' || !requestId.test(value.requestId)
    || !record(value.patch)) return false;

  const patch = value.patch;
  const keys = Object.keys(patch);
  if (keys.length === 0 || keys.length > SETTING_KEYS.length) return false;
  return keys.every((key) => {
    if (!SETTING_KEYS.includes(key as keyof NotoSettingsV1)) return false;
    if (key === 'theme') return themes.includes(patch.theme as NotoTheme);
    if (key === 'widthMode') return isWidthMode(patch.widthMode);
    if (key === 'diffLayout') return isDiffLayout(patch.diffLayout);
    if (key === 'leaveUnsaved') return isLeaveUnsaved(patch.leaveUnsaved);
    if (key === 'infoTab') return isInfoTab(patch.infoTab);
    if (key === 'disabledShortcuts') return isDisabledShortcuts(patch.disabledShortcuts);
    if (key === 'shortcutKeys') return isShortcutKeys(patch.shortcutKeys);
    if (key === 'pluginMarketplace') return isMarketplaceRepo(patch.pluginMarketplace);
    if (key === 'proseFace') return PROSE_FACES.includes(patch.proseFace as ProseFaceV1);
    if (key === 'proseFontFamily') return isProseFontFamily(patch.proseFontFamily);
    if (key === 'uiFontFamily') return isProseFontFamily(patch.uiFontFamily);
    if (key === 'railFontFamily') return isProseFontFamily(patch.railFontFamily);
    if (key === 'treeSort') return TREE_SORTS.includes(patch.treeSort as TreeSortV1);
    if (key === 'treeHeld') return TREE_HELD.includes(patch.treeHeld as TreeHeldV1);
    if (key === 'sheetWidth') return SHEET_WIDTHS.includes(patch.sheetWidth as SheetWidthV1);
    if (key === 'quickOpenSplit') return isQuickSplit(patch.quickOpenSplit);
    if (key === 'quickOpenPreview') return QUICK_OPEN_PREVIEWS.includes(patch.quickOpenPreview as QuickOpenPreviewV1);
    if (key === 'customCssPath') return isCssPath(patch.customCssPath);
    if (key === 'imageDestination') return IMAGE_DESTINATIONS.includes(patch.imageDestination as ImageDestinationV1);
    if (key === 'imageCustomFolder') return isImageFolder(patch.imageCustomFolder);
    if (key === 'appIcon') return APP_ICONS.includes(patch.appIcon as AppIconV1);
    if (key === 'appIconTile') return APP_ICON_TILES.includes(patch.appIconTile as AppIconTileV1);
    if (key === 'updateChannel') {
      return UPDATE_CHANNEL_SETTINGS.includes(patch.updateChannel as UpdateChannelSettingV1);
    }
    // Out of range is refused rather than clamped: a write says what it wants,
    // and silently storing something else is the kind of disagreement that
    // shows up later as a control that will not move.
    if (isNumericKey(key)) {
      const candidate = patch[key];
      const range = SETTING_RANGES[key];
      return typeof candidate === 'number' && Number.isFinite(candidate)
        && candidate >= range.min && candidate <= range.max;
    }
    return typeof patch[key] === 'boolean';
  });
}

export function isRemoteStatusReplyV1(value: unknown): value is RemoteStatusReplyV1 {
  return record(value) && Object.keys(value).length === 5
    && value.version === NOTO_SETTINGS_VERSION
    && typeof value.listening === 'boolean'
    && (value.port === null || (typeof value.port === 'number' && Number.isSafeInteger(value.port)))
    && typeof value.token === 'string' && value.token.length <= 256
    && typeof value.problem === 'string' && value.problem.length <= 512;
}

export function isRemoteStatusResultV1(
  value: unknown,
  expectedRequestId: string,
): value is SettingsResultV1<RemoteStatusReplyV1> {
  if (!record(value) || value.requestId !== expectedRequestId) return false;
  if (value.ok === true) return isRemoteStatusReplyV1(value.value);
  return value.ok === false && record(value.error)
    && typeof value.error.code === 'string' && typeof value.error.message === 'string';
}

export function isSettingsRequestV1(value: unknown): value is SettingsRequestV1 {
  return record(value) && value.version === NOTO_SETTINGS_VERSION
    && Object.keys(value).length === 2
    && typeof value.requestId === 'string' && requestId.test(value.requestId);
}

export function isSettingsReplyV1(value: unknown): value is SettingsReplyV1 {
  if (!record(value) || value.version !== NOTO_SETTINGS_VERSION || !record(value.settings)) return false;
  const settings = value.settings;
  return themes.includes(settings.theme as NotoTheme)
    && isWidthMode(settings.widthMode)
    && isDiffLayout(settings.diffLayout)
    && isLeaveUnsaved(settings.leaveUnsaved)
    && numericKeys.every((key) => typeof settings[key] === 'number' && Number.isFinite(settings[key]))
    && typeof settings.smartQuotes === 'boolean'
    && typeof settings.smartDashes === 'boolean'
    && typeof settings.smartEllipsis === 'boolean'
    && typeof settings.spellCheck === 'boolean'
    && typeof settings.remoteImages === 'boolean'
    && typeof settings.webEmbeds === 'boolean'
    && isDisabledShortcuts(settings.disabledShortcuts)
    && isShortcutKeys(settings.shortcutKeys)
    && isMarketplaceRepo(settings.pluginMarketplace)
    && typeof settings.codeLineNumbers === 'boolean'
    && typeof settings.codeWrap === 'boolean'
    && isQuickSplit(settings.quickOpenSplit)
    && QUICK_OPEN_PREVIEWS.includes(settings.quickOpenPreview as QuickOpenPreviewV1)
    && typeof settings.codeIndentGuides === 'boolean'
    && typeof settings.codeTabMarkers === 'boolean'
    && typeof settings.timelines === 'boolean'
    && typeof settings.diagramFit === 'boolean'
    && typeof settings.codeViewer === 'boolean'
    && typeof settings.sidenotes === 'boolean'
    && typeof settings.fileTags === 'boolean'
    && typeof settings.railLinks === 'boolean'
    && TREE_HELD.includes(settings.treeHeld as TreeHeldV1)
    && typeof settings.treeNoteExtensions === 'boolean'
    && typeof settings.infoOpen === 'boolean'
    && isInfoTab(settings.infoTab)
    && UPDATE_CHANNEL_SETTINGS.includes(settings.updateChannel as UpdateChannelSettingV1)
    && typeof settings.checkUpdatesOnLaunch === 'boolean'
    && APP_ICONS.includes(settings.appIcon as AppIconV1)
    && APP_ICON_TILES.includes(settings.appIconTile as AppIconTileV1)
    && typeof settings.autoDownloadUpdates === 'boolean'
    && typeof settings.autoPair === 'boolean'
    && typeof settings.todoCheckTime === 'boolean'
    && typeof settings.focusMode === 'boolean'
    && typeof settings.gitMarks === 'boolean'
    && typeof settings.noteMarks === 'boolean'
    && typeof settings.typewriterMode === 'boolean'
    && typeof settings.sidebarOnLaunch === 'boolean'
    && typeof settings.autoSave === 'boolean'
    && typeof settings.imageEscapeUrl === 'boolean'
    && typeof settings.reloadExternalChanges === 'boolean'
    && typeof settings.closeRemovedNotes === 'boolean'
    && typeof settings.alwaysOnTop === 'boolean'
    && IMAGE_DESTINATIONS.includes(settings.imageDestination as ImageDestinationV1)
    && isImageFolder(settings.imageCustomFolder)
    && isCssPath(settings.customCssPath)
    && PROSE_FACES.includes(settings.proseFace as ProseFaceV1)
    && isProseFontFamily(settings.proseFontFamily)
    && isProseFontFamily(settings.uiFontFamily)
    && isProseFontFamily(settings.railFontFamily);
}

export function isSystemFontsReplyV1(value: unknown): value is SystemFontsReplyV1 {
  return record(value) && value.version === NOTO_SETTINGS_VERSION
    && Array.isArray(value.families)
    && value.families.length <= 800
    && value.families.every((name) => typeof name === 'string' && name.length > 0
      && name.length <= PROSE_FONT_FAMILY_MAX && !/[\0\r\n"']/.test(name));
}

export function isShortcutsCaptureRequestV1(value: unknown): value is ShortcutsCaptureRequestV1 {
  return record(value)
    && value.version === NOTO_SETTINGS_VERSION
    && typeof value.requestId === 'string' && requestId.test(value.requestId)
    && typeof value.capturing === 'boolean';
}

export function isShortcutsCaptureReplyV1(value: unknown): value is ShortcutsCaptureReplyV1 {
  return record(value)
    && value.version === NOTO_SETTINGS_VERSION
    && typeof value.capturing === 'boolean';
}

export function isShortcutsCaptureResultV1(
  value: unknown,
  expectedRequestId: string,
): value is SettingsResultV1<ShortcutsCaptureReplyV1> {
  if (!record(value) || value.requestId !== expectedRequestId) return false;
  if (value.ok === true) return isShortcutsCaptureReplyV1(value.value);
  return value.ok === false && record(value.error)
    && typeof value.error.code === 'string' && typeof value.error.message === 'string';
}

export function isShortcutsReplyV1(value: unknown): value is ShortcutsReplyV1 {
  return record(value) && value.version === NOTO_SETTINGS_VERSION
    && Array.isArray(value.menu) && value.menu.length <= 400
    && value.menu.every((item) => record(item)
      && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 96
      && typeof item.label === 'string' && item.label.length <= 120
      && typeof item.menu === 'string' && item.menu.length <= 60
      && isCanonicalChord(item.chord)
      && typeof item.locked === 'boolean' && typeof item.hidden === 'boolean')
    && Array.isArray(value.commands) && value.commands.length <= 600
    && value.commands.every((item) => record(item)
      && typeof item.id === 'string' && COMMAND_ID.test(item.id)
      && typeof item.label === 'string' && item.label.length <= 120
      && typeof item.menu === 'string' && item.menu.length <= 60
      && (item.defaultChord === '' || isCanonicalChord(item.defaultChord))
      && typeof item.fixed === 'boolean' && typeof item.hidden === 'boolean');
}

export function isShortcutsResultV1(
  value: unknown,
  expectedRequestId: string,
): value is SettingsResultV1<ShortcutsReplyV1> {
  if (!record(value) || value.requestId !== expectedRequestId) return false;
  if (value.ok === true) return isShortcutsReplyV1(value.value);
  return value.ok === false && record(value.error)
    && typeof value.error.code === 'string' && typeof value.error.message === 'string';
}

export function isSystemFontsResultV1(
  value: unknown,
  expectedRequestId: string,
): value is SettingsResultV1<SystemFontsReplyV1> {
  if (!record(value) || value.requestId !== expectedRequestId) return false;
  if (value.ok === true) return isSystemFontsReplyV1(value.value);
  return value.ok === false && record(value.error)
    && typeof value.error.code === 'string' && typeof value.error.message === 'string';
}

export function isSettingsResultV1(
  value: unknown,
  expectedRequestId: string,
): value is SettingsResultV1<SettingsReplyV1> {
  if (!record(value) || value.requestId !== expectedRequestId) return false;
  if (value.ok === true) return isSettingsReplyV1(value.value);
  return value.ok === false && record(value.error)
    && typeof value.error.code === 'string' && typeof value.error.message === 'string';
}

export function isThemeCssReplyV1(value: unknown): value is ThemeCssReplyV1 {
  return record(value) && value.version === NOTO_SETTINGS_VERSION
    && typeof value.css === 'string' && typeof value.problem === 'string';
}

export function isThemeCssResultV1(
  value: unknown,
  expectedRequestId: string,
): value is SettingsResultV1<ThemeCssReplyV1> {
  if (!record(value) || value.requestId !== expectedRequestId) return false;
  if (value.ok === true) return isThemeCssReplyV1(value.value);
  return value.ok === false && record(value.error)
    && typeof value.error.code === 'string' && typeof value.error.message === 'string';
}
