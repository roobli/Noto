/**
 * User settings.
 *
 * Deliberately short. Every setting here changes something the user can see,
 * and each one is a promise to keep working: a preference that outlives its
 * feature becomes dead weight in a file we still have to read and migrate.
 *
 * Main owns the stored value so the choice survives a reload and applies to
 * every window, and so the renderer never writes to disk directly.
 */

import { MARK_TILES, MARK_WAYS, type MarkTile, type MarkWay } from '../../brand/mark';

export const NOTO_SETTINGS_VERSION = 1 as const;

/** The colourways and tiles the app icon can take (`src/shared/brand/mark.ts`). */
export const APP_ICONS = MARK_WAYS;
export type AppIconV1 = MarkWay;
export const APP_ICON_TILES = MARK_TILES;
export type AppIconTileV1 = MarkTile;

export const SETTINGS_CHANNELS = {
  read: 'noto:v1:settings:read',
  write: 'noto:v1:settings:write',
  changed: 'noto:v1:settings:changed',
  /** Reads the stylesheet at `customCssPath`. Main owns the path; the renderer
   *  never names a file, so this cannot be pointed at anything else. */
  themeCss: 'noto:v1:settings:theme-css',
  /** Installed font families, enumerated in main for the Appearance pane. */
  listFonts: 'noto:v1:settings:list-fonts',
  /** What the remote control is doing, and a way to ask for a new token. */
  remoteStatus: 'noto:v1:settings:remote-status',
  remoteRegenerate: 'noto:v1:settings:remote-regenerate',
  /** Every accelerator the application menu holds, for the Shortcuts pane. */
  listShortcuts: 'noto:v1:settings:list-shortcuts',
  /** Temporarily suspend menu accelerators while the shortcut recorder listens. */
  captureShortcuts: 'noto:v1:settings:capture-shortcuts',
} as const;

/** `system` follows the operating system, which is the honest default. */
/** Quick Open's preview: the note as the page renders it, or its source. */
export type QuickOpenPreviewV1 = 'rendered' | 'source';
export const QUICK_OPEN_PREVIEWS: readonly QuickOpenPreviewV1[] = ['rendered', 'source'];
/** The list's share of Quick Open's body, in percent, at its widest travel. */
export const QUICK_SPLIT_MIN = 40;
export const QUICK_SPLIT_MAX = 68;

/** A sheet's width, narrowest to widest; 3 is the default. */
export type SheetWidthV1 = 1 | 2 | 3 | 4;
export const SHEET_WIDTHS: readonly SheetWidthV1[] = [1, 2, 3, 4];

export type NotoTheme = 'light' | 'dark' | 'system';

/**
 * Numeric settings, with the range each one is clamped to.
 *
 * Bounds rather than free numbers because these reach CSS: a line height of 40
 * or a text size of 400 does not produce an unusual document, it produces an
 * unusable window with no way back except editing the settings file by hand.
 * The floor is as important as the ceiling for the same reason.
 */
export const SETTING_RANGES = Object.freeze({
  fontSize: { min: 13, max: 26, step: 1 },
  /* The interface as a whole: the title bar, the status line, the panels and
     sheets, as a browser zooms a page. The document and the sidebar keep the
     sizes set for them. */
  uiScale: { min: 0.8, max: 1.4, step: 0.05 },
  /* The note's zoom, over its text size, as a browser zooms a page. */
  docZoom: { min: 0.5, max: 3, step: 0.01 },
  /* The sidebar's names, in pixels; 14 is Typora's sidebar. */
  railFontSize: { min: 11, max: 22, step: 1 },
  lineHeight: { min: 1.3, max: 2.2, step: 0.02 },
  autoSaveDelayMs: { min: 400, max: 10_000, step: 100 },
  /* A vault six levels deep spends 90px of the rail on indentation before the
     first character of a filename. 248px was chosen against a shallow fixture
     and leaves five siblings all reading "Done_TaskGro…" in a real one, so the
     width has to be the reader's to set.
     Live drag/apply max is floor(windowWidth * RAIL_WIDTH_SCREEN_FRACTION) via
     railWidthMaxForScreen. `max` here is only a soft absolute ceiling for
     persistence and coerce — not the hard drag cap (that used to be a fixed
     520, then 720). */
  railWidth: { min: 190, max: 1800, step: 1 },
  /* The note's info pane beside the page: narrow enough to leave the page its
     measure, wide enough for a commit's subject on one line. */
  infoWidth: { min: 240, max: 640, step: 1 },
} as const);

/** Share of the window the rail may occupy while dragging or after a resize. */
export const RAIL_WIDTH_SCREEN_FRACTION = 0.35 as const;

/** Soft max when window width is unavailable (main coerce / unknown screen). */
export const RAIL_WIDTH_FALLBACK_MAX = 720 as const;

export type NotoNumericSetting = keyof typeof SETTING_RANGES;

/**
 * The three widths of the writing column, in the order `Cmd+]` walks them.
 *
 * Modes rather than a number, because the width is not a number the reader
 * owns: it is a share of whatever canvas is left beside the rail, capped so a
 * paragraph never runs across a 27-inch display. The share and the cap for each
 * mode live in the stylesheet, where the canvas width is known, and each one is
 * `min(canvas - gutters, cap)`. That last clause is the rule the whole thing
 * exists for: the column is never wider than the canvas it sits in, so the
 * document never scrolls sideways, whatever the mode and however narrow the
 * window.
 *
 * `default` is the reading column, up to 860px, which is the width of Typora's
 * own page. `wide` is 78% of the canvas held between 1000px and 1180px, for a
 * code block that runs past the reading column. `full` is everything beside
 * the rail, up to 1680px. Ported from the author's `wider` plugin for Typora,
 * whose numbers were tuned against a real vault.
 */
export const WIDTH_MODES = ['default', 'wide', 'full'] as const;

export type WidthModeV1 = (typeof WIDTH_MODES)[number];

/**
 * The next mode in `direction`, wrapping at either end.
 *
 * A ring rather than a line, as in the plugin: the chord is a single motion
 * ("make it wider") and a press that does nothing at the end of the range reads
 * as a key that is broken rather than as a limit reached.
 */
export function stepWidthMode(current: WidthModeV1, direction: 1 | -1): WidthModeV1 {
  const at = Math.max(0, WIDTH_MODES.indexOf(current));
  return WIDTH_MODES[(at + direction + WIDTH_MODES.length) % WIDTH_MODES.length];
}

/**
 * Where a pasted or dropped picture is put, which is the only choice in the
 * image pane that changes what lands in the vault.
 *
 * `upload` is Typora's "Upload image": the picture goes to PicGo.app, which
 * this vault already uses for 2,486 of its pictures, and the note refers to the
 * address that comes back. It is written beside the note first and that copy
 * is removed once the address arrives, so a paste while PicGo is not running
 * leaves a picture in the vault rather than nothing at all.
 *
 * Typora offers the same choices and its own default is `assets`, a folder beside
 * the note. That is the one that keeps a note portable: the note and its
 * pictures move together, and nothing lands loose in the folder the reader is
 * looking at. `note-assets` is the same idea with a folder per note, for a
 * vault where one note owns forty screenshots. `folder` writes beside the note.
 * `custom` is for a vault that already has a pictures folder and wants it used.
 */
export const IMAGE_DESTINATIONS = ['assets', 'note-assets', 'folder', 'custom', 'upload'] as const;

export type ImageDestinationV1 = (typeof IMAGE_DESTINATIONS)[number];

/**
 * The faces a document can be set in.
 *
 * Typora's Appearance pane offers a font, and a reader of Chinese cares
 * which: a Song face for reading, a Hei face for the screen, a mono face
 * for a note that is mostly code. Named rather than free text, because a
 * name the machine does not have is a note set in Times and no way to see
 * why; each of these carries the fallbacks the theme already lists.
 *
 * Serif is the recommended default. A specific installed family can also be
 * chosen via `proseFontFamily`; empty means use the preset's stack alone.
 */
export const PROSE_FACES = ['serif', 'sans', 'mono'] as const;

export type ProseFaceV1 = (typeof PROSE_FACES)[number];

/** Upper bound for a stored system font family name. */
export const PROSE_FONT_FAMILY_MAX = 80;

/** How the file tree is ordered. Typora's sidebar offers the same choice. */
export const TREE_SORTS = ['name', 'name-desc', 'modified', 'modified-old'] as const;

/**
 * How the folders you are in are held at the top of the file tree as it
 * scrolls. `stack` holds each on its own row, the path to the note in front,
 * as the author's Typora theme does; `trail` folds the folders around what is
 * in view into one row of names, which costs one row instead of one a level.
 */
export const TREE_HELD = ['stack', 'trail'] as const;

export type TreeHeldV1 = (typeof TREE_HELD)[number];

/**
 * How a note's unsaved changes are laid out: the saved file and the note as
 * it is now in two columns, in two panes one above the other, or as one text
 * with what went struck through and what came marked in place.
 */
export const DIFF_LAYOUTS = ['side', 'stacked', 'inline'] as const;

export type DiffLayoutV1 = (typeof DIFF_LAYOUTS)[number];

/**
 * What happens to a note's unsaved changes when another note or file is
 * opened over it. `save` writes them first, so nothing is left as a draft
 * that a later change on disk, a return to the note or a quit has to reckon
 * with; `ask` asks each time, with Save, Don't Save and Cancel.
 */
export const LEAVE_UNSAVED = ['save', 'ask'] as const;

export type LeaveUnsavedV1 = (typeof LEAVE_UNSAVED)[number];

export type TreeSortV1 = (typeof TREE_SORTS)[number];

/**
 * Which GitHub Releases track to follow.
 *
 * `stable` is only formal releases. `testing` includes prereleases (alphas).
 * Day-to-day default is stable; testing is an explicit choice.
 */
export const UPDATE_CHANNEL_SETTINGS = ['stable', 'testing'] as const;

export type UpdateChannelSettingV1 = (typeof UPDATE_CHANNEL_SETTINGS)[number];

export interface NotoSettingsV1 {
  readonly theme: NotoTheme;
  /** The order of the rows in the file tree. See `TREE_SORTS`. */
  readonly treeSort: TreeSortV1;
  /** How the folders you are in are held at the top of the tree. See `TREE_HELD`. */
  readonly treeHeld: TreeHeldV1;
  /**
   * Whether a note's row shows its `.md`. On by default, as Typora's sidebar
   * shows it; off gives a deep tree in a narrow rail the width back.
   */
  readonly treeNoteExtensions: boolean;
  /**
   * The inline syntax Typora adds to markdown, each on its own switch.
   *
   * `==highlight==` is safe anywhere, but `^x^` and `~x~` are a caret and a
   * tilde in ordinary prose as often as they are a mark, and a note full of
   * file names or maths is better off with them read as the characters they
   * are. Typora's Markdown pane offers the same three.
   */
  /**
   * Whether the editor can be driven from outside it.
   *
   * Off until it is switched on, and the status line says while it is on.
   * The port and the token live in main, which is what listens.
   */
  /**
   * How wide the sheets are drawn (Quick Open, What Noto Can Do, Browse Tags,
   * the command palette), one of four steps of the window, which ⌘[ and ⌘]
   * change in any of them. One preference for all four, so a reader who
   * wants them wide gets every one of them wide. Replaces `quickOpenWidth`,
   * which had two widths for Quick Open alone; a file that still has it reads
   * as the default step.
   */
  readonly sheetWidth: SheetWidthV1;
  /**
   * How much of Quick Open's body the list of results takes, in percent; the
   * preview beside it takes the rest. The reader drags the divider between
   * them, and the sheet keeps each side wide enough to read whatever the
   * width step (QUICK_SPLIT_MIN..QUICK_SPLIT_MAX here, narrower in use).
   */
  readonly quickOpenSplit: number;
  /**
   * How Quick Open shows the note beside the list: as the page renders it,
   * through the editor's own parser and styles, or as its source, every byte
   * numbered. Nothing half way between.
   */
  readonly quickOpenPreview: QuickOpenPreviewV1;
  /**
   * The layout the unsaved changes open in, which is the one last chosen
   * there: a reader who compares side by side does so every time.
   */
  readonly diffLayout: DiffLayoutV1;
  readonly remoteControl: boolean;
  readonly markHighlight: boolean;
  readonly markSuperscript: boolean;
  readonly markSubscript: boolean;
  /**
   * Deprecated: sidenotes are the bundled Sidenotes plugin now, switched on
   * and off in Plugin Center, and nothing reads this. Kept so a settings file
   * that holds it still validates; it can go in a later version.
   */
  readonly sidenotes: boolean;
  /** Which face the document is set in. See `PROSE_FACES`. Serif recommended. */
  readonly proseFace: ProseFaceV1;
  /**
   * An installed family name to lead the document face, or empty for the
   * preset stack alone. Enumerated in main; never a path.
   */
  readonly proseFontFamily: string;
  /** Document text size in CSS pixels. */
  readonly fontSize: number;
  /**
   * The note's zoom, 1 for the text size set: Command with plus and minus walk
   * it through `DOC_ZOOM_STEPS` and Command-0 sets it back, as in a browser.
   */
  readonly docZoom: number;
  /** The interface's size, 1 as designed. See `SETTING_RANGES.uiScale`. */
  readonly uiScale: number;
  /** An installed family for the interface, or empty for the system's. Never a path. */
  readonly uiFontFamily: string;
  /** The sidebar's text size in CSS pixels. */
  readonly railFontSize: number;
  /** An installed family for the sidebar, or empty for the document's preset face. Never a path. */
  readonly railFontFamily: string;
  /** Unitless line height for document text. */
  readonly lineHeight: number;
  /** How much of the canvas the text column takes. See `WIDTH_MODES`. */
  readonly widthMode: WidthModeV1;
  /** Turn quotes and dashes into their typographic forms as you type. */
  /*
   * The three substitutions, each on its own switch.
   *
   * They were one, and one is the wrong number: a reader who wants an em dash
   * typed for them very often does not want their quotes curled, because a
   * curled quote inside a code span or a shell command is wrong in a way a
   * dash never is. Typora keeps them apart on its Edit menu for the same
   * reason.
   */
  readonly smartQuotes: boolean;
  readonly smartDashes: boolean;
  readonly smartEllipsis: boolean;
  readonly spellCheck: boolean;
  /**
   * Show images that live on the web.
   *
   * On by default, because a third of the author's notes embed one and a
   * picture that does not appear is a broken note. Every one is a request to
   * the server that holds it, though, which is why it is a switch and why the
   * switch says so. Local images are not affected: they are served by main
   * from the open folder and never leave the machine.
   */
  readonly remoteImages: boolean;
  /**
   * Whether a web page a note embeds with `<iframe>` loads by itself. Off by
   * default, as web images are: opening a note should not visit other sites.
   * Off, each embed is a card naming the page, with a button that loads it.
   */
  readonly webEmbeds: boolean;
  /**
   * Key chords switched off in the Shortcuts pane, in the canonical form of
   * `src/shared/shortcuts/chord.ts` (`Mod+Shift+T`). A chord, not an action:
   * turned off, the press does nothing wherever it was bound, the menu, the
   * editor and a plugin alike, so the key is free for the system or another
   * app. Empty by default.
   */
  readonly disabledShortcuts: readonly string[];
  /**
   * Menu commands whose key the reader moved, by command id, each to a chord
   * in canonical form, or to an empty string for no key at all. Only what
   * differs from the menu's own key is kept, so a key a later version
   * changes still reaches someone who never moved it. Empty by default.
   */
  readonly shortcutKeys: Readonly<Record<string, string>>;
  /**
   * The GitHub repository whose `index.json` lists the plugins Plugin
   * Center's marketplace offers, as `owner/repo`, or empty to turn the
   * marketplace off. Only the repository is a setting; the host is fixed, so
   * a settings file cannot point the app at another site.
   */
  readonly pluginMarketplace: string;
  /**
   * Number the lines of every code block.
   *
   * On by default, as the author's own Typora is set. The gutter is as wide
   * as each block's line count needs, which is the `fence-enhance` plugin's
   * rule rather than Typora's fixed width.
   */
  readonly codeLineNumbers: boolean;
  /**
   * Wrap a code line longer than its block onto the next line, instead of
   * scrolling the block sideways. On, as Typora's Auto wrap long lines is,
   * which the author's Typora left at its default; a wrapped line keeps its
   * one number in the gutter.
   */
  readonly codeWrap: boolean;
  /**
   * Vertical rules at each tab stop of a code line's indentation.
   *
   * On by default, as the author's `fence-enhance` plugin is set. Drawn on the
   * indentation itself, so a document of ten thousand code lines gains no
   * elements for them.
   */
  readonly codeIndentGuides: boolean;
  /**
   * Mark each tab character inside a code block with a quiet arrow.
   *
   * On by default, completing the author's `fence-enhance` port: line numbers,
   * language, copy, indent guides, and now the tab markers. Drawn on the tab
   * itself, so a document gains no elements for lines that hold none.
   */
  readonly codeTabMarkers: boolean;
  /**
   * Draw a `timeline` fence as a vertical chronology.
   *
   * On by default, matching the author's Typora timeline plugin. Off leaves
   * the fence as ordinary source.
   */
  readonly timelines: boolean;
  /**
   * Fit wide or tall Mermaid diagrams inside the column and viewport by default
   * instead of scrolling horizontally.
   *
   * On by default (`true`) so complex architecture and sequence diagrams can be
   * taken in at a glance with zero scrollbars; individual diagrams can still
   * toggle `Fit` off/on from their bottom-right bar, or open `Full view`.
   */
  readonly diagramFit: boolean;
  /**
   * Open non-Markdown text and code files in a read-only viewer.
   *
   * On by default, matching the author's typora-plugin-lite `code-viewer`.
   * Off leaves the tree and Open path as Markdown-only.
   */
  readonly codeViewer: boolean;
  /**
   * Close a bracket or a quote as it is opened.
   *
   * On, as the author's Typora is set. It never pairs in the middle of a word,
   * so an apostrophe stays an apostrophe, and typing a closing bracket where
   * one already sits walks past it rather than doubling it.
   */
  readonly autoPair: boolean;
  /**
   * Append ` ✅ YYYY-MM-DD` when a task is checked.
   *
   * On by default: the author's todo-manager writes the check time into the
   * note so a finished item stays dated without a plugin. Off leaves ticking
   * as a bare `[x]`.
   */
  readonly todoCheckTime: boolean;
  /**
   * Dim every block but the one the caret is in.
   *
   * Typora calls this focus mode. It is off by default: it is a thing you
   * reach for when a draft is fighting you, not a way to read.
   */
  readonly focusMode: boolean;
  /**
   * Draw what git says changed: the bars beside changed blocks in the margin
   * and the marks on changed notes in the tree. On by default; off leaves the
   * page and the tree clean, for a screenshot or for reading. Only the
   * drawing stops, so turning it back on shows the current changes at once.
   */
  readonly gitMarks: boolean;
  /**
   * The marks plugins put on the note in front: a faint dotted underline
   * under a few words, with a card of what can be done about them (a note
   * named but not linked, say). On by default; off draws none, and loads none.
   */
  readonly noteMarks: boolean;
  /**
   * Keep the line being typed at the middle of the window.
   *
   * Typora calls this typewriter mode. Off by default for the same reason,
   * and because it moves the page under the reader, which is startling until
   * it is asked for.
   */
  readonly typewriterMode: boolean;
  /** Show the workspace tree when the app starts. */
  readonly sidebarOnLaunch: boolean;
  /** Width of the navigation rail, in CSS pixels. Dragged, not typed. */
  readonly railWidth: number;
  /**
   * Save on a timer after typing stops.
   *
   * Off by default. Noto refuses a save whose file has changed underneath it,
   * and an automatic save turns that refusal into something that happens while
   * nobody is looking, so it is a choice rather than a default.
   */
  readonly autoSave: boolean;
  readonly autoSaveDelayMs: number;
  /** Leaving a note with unsaved changes for another. See `LEAVE_UNSAVED`. */
  readonly leaveUnsaved: LeaveUnsavedV1;
  /**
   * Absolute path to a stylesheet layered over the theme, or '' for none.
   *
   * A path rather than the stylesheet itself: a theme is a file someone edits
   * in their own editor and reloads, not a blob pasted into a preferences
   * field.
   */
  readonly customCssPath: string;
  /** Keep the window above every other, for writing beside something else. */
  readonly alwaysOnTop: boolean;
  /**
   * Take an external edit into a note with no unsaved changes, without asking.
   *
   * There is deliberately no second setting for the other case. A note with
   * unsaved changes is never replaced silently whatever this says, because
   * never losing what the reader wrote is not a preference.
   */
  readonly reloadExternalChanges: boolean;
  /**
   * Close a note with no unsaved changes when its file is deleted on disk,
   * with Undo in the status line. A note with unsaved changes always stays
   * open and asks, whatever this says.
   */
  readonly closeRemovedNotes: boolean;
  /** Where a pasted or dropped picture is written. See `IMAGE_DESTINATIONS`. */
  readonly imageDestination: ImageDestinationV1;
  /** The folder `custom` uses, relative to the note when it is not absolute. */
  readonly imageCustomFolder: string;
  /** Percent-encode the reference, so a space in a folder name still resolves. */
  readonly imageEscapeUrl: boolean;
  /**
   * Show a note's frontmatter tags and let them open other notes that share one.
   *
   * On by default: the author's vault already carries `tags:` on nearly a
   * hundred notes, and the brief for file-tags was multi-file linking by tag
   * without needing a plugin to read the file. Off hides the chips and the
   * Browse Tags command's panel still works from the menu only when on.
   */
  readonly fileTags: boolean;
  /**
   * Show the Links view in the rail (backlinks, outbound wiki links, related
   * notes from `.note-assistant/graph.json`).
   *
   * Off by default. Graph / MOC / related browsing is powerful for a linked
   * vault and noise for a writing editor: advanced users turn it on in
   * Settings. The graph reader and seed path stay in the build either way.
   */
  readonly railLinks: boolean;
  /** Whether the note's info pane is open beside the page. */
  readonly infoOpen: boolean;
  /** The info pane's tab in front, as `pluginId:tabId`; empty for the first. */
  readonly infoTab: string;
  /** The info pane's width in pixels. */
  readonly infoWidth: number;
  /**
   * GitHub Releases track: Stable (formal only) or Testing (includes alphas).
   *
   * Default Stable. A build that is itself an alpha will not see newer alphas
   * until Testing is chosen.
   */
  readonly updateChannel: UpdateChannelSettingV1;
  /**
   * Ask GitHub for a newer build when the app finishes launching, and once a
   * day while it runs.
   *
   * On for a new install; a settings file that already says off keeps it. A
   * launch or daily check that finds nothing shows nothing; one that finds a
   * build puts a chip in the title bar. Check for Updates always answers.
   */
  readonly checkUpdatesOnLaunch: boolean;
  /**
   * The app icon's colourway, in the Dock and on the window, and the mark
   * drawn inside the app. Ink and ember is the one a build ships with.
   */
  readonly appIcon: AppIconV1;
  /** The tile behind it: light, dark, or following the theme. */
  readonly appIconTile: AppIconTileV1;
  /**
   * When a launch or manual check finds a build, download it without asking.
   *
   * Off by default. Install still waits for the reader (Restart in Settings, or
   * quit). Linux opens the release download instead of swapping the package.
   */
  readonly autoDownloadUpdates: boolean;
}


export const DEFAULT_SETTINGS: NotoSettingsV1 = Object.freeze({
  theme: 'system',
  // A step under the author's theme, which reads at 16px in Typora: set beside
  // it, Noto's 16 looked a size louder, and 15 is where the two windows match
  // to his eye. The leading is the theme's.
  proseFace: 'serif',
  proseFontFamily: '',
  treeSort: 'name',
  treeHeld: 'stack',
  treeNoteExtensions: true,
  sheetWidth: 3,
  quickOpenSplit: 50,
  quickOpenPreview: 'rendered',
  diffLayout: 'side',
  remoteControl: false,
  markHighlight: true,
  markSuperscript: true,
  markSubscript: true,
  sidenotes: true,
  fontSize: 15,
  docZoom: 1,
  uiScale: 1,
  uiFontFamily: '',
  railFontSize: 14,
  railFontFamily: '',
  lineHeight: 1.58,
  widthMode: 'default',
  // Off by default, unlike Typora. Each one changes the bytes the file ends up
  // holding, and in technical notes the change is wrong more often than not:
  // `"--flag"` came out as `“—flag”`. A reader who wants them turns them on.
  smartQuotes: false,
  smartDashes: false,
  smartEllipsis: false,
  spellCheck: true,
  remoteImages: true,
  webEmbeds: false,
  disabledShortcuts: [],
  shortcutKeys: {},
  pluginMarketplace: 'roobli/noto-plugins',
  codeLineNumbers: true,
  codeWrap: true,
  codeIndentGuides: true,
  codeTabMarkers: true,
  timelines: true,
  diagramFit: true,
  codeViewer: true,
  autoPair: true,
  todoCheckTime: true,
  focusMode: false,
  gitMarks: true,
  noteMarks: true,
  typewriterMode: false,
  sidebarOnLaunch: false,
  railWidth: 272,
  autoSave: false,
  autoSaveDelayMs: 1_200,
  leaveUnsaved: 'save',
  customCssPath: '',
  // Typora's own default, and the one that keeps a note portable: the note and
  // its pictures move together.
  alwaysOnTop: false,
  reloadExternalChanges: true,
  closeRemovedNotes: false,
  imageDestination: 'assets',
  imageCustomFolder: './images',
  imageEscapeUrl: true,
  fileTags: true,
  railLinks: false,
  infoOpen: false,
  infoTab: '',
  infoWidth: 320,
  updateChannel: 'stable',
  checkUpdatesOnLaunch: true,
  appIcon: 'ink-ember',
  appIconTile: 'light',
  autoDownloadUpdates: false,
});


/** Clamp to the declared range and drop anything that is not a real number. */
/** The zoom levels a browser steps through, from half size to three times. */
export const DOC_ZOOM_STEPS: readonly number[] = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** The next zoom level up or down from `current`, as Chrome steps: to the next level, never past the ends. */
export function stepDocZoom(current: number, direction: 1 | -1): number {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
  if (direction > 0) return DOC_ZOOM_STEPS.find((level) => level > current && !near(level, current)) ?? DOC_ZOOM_STEPS[DOC_ZOOM_STEPS.length - 1]!;
  return [...DOC_ZOOM_STEPS].reverse().find((level) => level < current && !near(level, current)) ?? DOC_ZOOM_STEPS[0]!;
}

export function clampSetting(key: NotoNumericSetting, value: unknown): number {
  const range = SETTING_RANGES[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SETTINGS[key];
  return Math.min(range.max, Math.max(range.min, value));
}

/**
 * Live drag/apply ceiling for the left rail.
 *
 * Thirty-five percent of the window, floored, and never below the declared min.
 * Falls back to RAIL_WIDTH_FALLBACK_MAX when the width is not a usable number,
 * and never above SETTING_RANGES.railWidth.max (soft absolute for storage).
 */
export function railWidthMaxForScreen(screenWidth: number): number {
  const { min, max } = SETTING_RANGES.railWidth;
  if (typeof screenWidth !== 'number' || !Number.isFinite(screenWidth) || screenWidth <= 0) {
    return Math.min(max, RAIL_WIDTH_FALLBACK_MAX);
  }
  return Math.min(max, Math.max(min, Math.floor(screenWidth * RAIL_WIDTH_SCREEN_FRACTION)));
}

/** Clamp a rail width into the live range for the given window width. */
export function clampRailWidth(value: unknown, screenWidth: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SETTINGS.railWidth;
  const max = railWidthMaxForScreen(screenWidth);
  return Math.min(max, Math.max(SETTING_RANGES.railWidth.min, value));
}

export interface SettingsRequestV1 {
  readonly version: typeof NOTO_SETTINGS_VERSION;
  readonly requestId: string;
}

export interface SettingsWriteRequestV1 extends SettingsRequestV1 {
  /** Only the keys being changed, so two writers cannot clobber each other. */
  readonly patch: Partial<NotoSettingsV1>;
}

export interface SettingsReplyV1 {
  readonly version: typeof NOTO_SETTINGS_VERSION;
  readonly settings: NotoSettingsV1;
}

export type SettingsResultV1<T> =
  | { readonly ok: true; readonly requestId: string; readonly value: T }
  | {
      readonly ok: false;
      readonly requestId: string;
      readonly error: { readonly code: string; readonly message: string };
    };

export interface ThemeCssReplyV1 {
  readonly version: typeof NOTO_SETTINGS_VERSION;
  /** The stylesheet's text, or '' when no path is set or it cannot be read. */
  readonly css: string;
  /** What went wrong, for the preferences row to show. '' when it did not. */
  readonly problem: string;
}

/** Past this, a stylesheet is a mistake rather than a theme. */
export const THEME_CSS_MAX_BYTES = 512 * 1024;

/**
 * What the remote control is doing right now.
 *
 * The token is here because the reader has to be able to give it to whatever
 * they are driving the editor from, and it is only ever sent to this app's
 * own window over the channel the preload defines.
 */
export interface RemoteStatusReplyV1 {
  readonly version: typeof NOTO_SETTINGS_VERSION;
  readonly listening: boolean;
  readonly port: number | null;
  readonly token: string;
  /** Empty unless it could not start, in which case this says why. */
  readonly problem: string;
}

/**
 * One accelerator the application menu holds, as main built it, with its
 * chord in canonical form. `locked` marks a role's chord (Copy, Quit), which
 * Electron owns and the pane shows without a switch.
 */
export interface MenuShortcutV1 {
  readonly id: string;
  readonly label: string;
  readonly menu: string;
  readonly chord: string;
  readonly locked: boolean;
  readonly hidden: boolean;
}

/**
 * One command the application menu holds, with or without a key, as main
 * built it before any key was moved: what the reader can give a key, move
 * one to, or put back. `defaultChord` is empty for a command with no key of
 * its own. `fixed` marks one whose key cannot move: a role's, which Electron
 * owns, and Wider and Narrower, which every sheet answers to by the chord.
 */
export interface MenuCommandV1 {
  readonly id: string;
  readonly label: string;
  readonly menu: string;
  readonly defaultChord: string;
  readonly fixed: boolean;
  readonly hidden: boolean;
}

export interface ShortcutsReplyV1 {
  readonly version: typeof NOTO_SETTINGS_VERSION;
  readonly menu: readonly MenuShortcutV1[];
  readonly commands: readonly MenuCommandV1[];
}

export interface ShortcutsCaptureRequestV1 {
  readonly version: typeof NOTO_SETTINGS_VERSION;
  readonly requestId: string;
  readonly capturing: boolean;
}

export interface ShortcutsCaptureReplyV1 {
  readonly version: typeof NOTO_SETTINGS_VERSION;
  readonly capturing: boolean;
}

export interface SystemFontsReplyV1 {
  readonly version: typeof NOTO_SETTINGS_VERSION;
  readonly families: readonly string[];
}

export interface NotoSettingsApiV1 {
  read(request: SettingsRequestV1): Promise<SettingsResultV1<SettingsReplyV1>>;
  write(request: SettingsWriteRequestV1): Promise<SettingsResultV1<SettingsReplyV1>>;
  readThemeCss(request: SettingsRequestV1): Promise<SettingsResultV1<ThemeCssReplyV1>>;
  listFonts(request: SettingsRequestV1): Promise<SettingsResultV1<SystemFontsReplyV1>>;
  listShortcuts(request: SettingsRequestV1): Promise<SettingsResultV1<ShortcutsReplyV1>>;
  setShortcutCapture(request: ShortcutsCaptureRequestV1): Promise<SettingsResultV1<ShortcutsCaptureReplyV1>>;
  remoteStatus(request: SettingsRequestV1): Promise<SettingsResultV1<RemoteStatusReplyV1>>;
  regenerateRemoteToken(request: SettingsRequestV1): Promise<SettingsResultV1<RemoteStatusReplyV1>>;
  onChanged(listener: (event: SettingsReplyV1) => void): () => void;
}
