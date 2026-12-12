/**
 * What the application menu contains, as a description rather than a menu.
 *
 * Separated from building the real menu so the platform differences can be
 * checked. macOS expects an application menu holding About and Quit while
 * Windows and Linux expect those under File and Help, and Redo is bound
 * differently on each. Those are claims about behaviour, and while the platform
 * was read from `process.platform` in the middle of the builder there was no
 * way to test any of them except by running on three machines.
 *
 * Nothing here imports a value from Electron, only types, so it can be built
 * and inspected outside a running app.
 */

import type { MenuCommandV1, MenuShortcutV1, TreeSortV1 } from '../../shared/settings/v1/contracts';
import { acceleratorOf, normalizeChord } from '../../shared/shortcuts/chord';
import { canHoldCommand, reservedChord, type ShortcutKeys } from '../../shared/shortcuts/bindings';
import type { BrowserWindow, MenuItemConstructorOptions } from 'electron';
import type { RecentFileV1, WorkspaceMenuCommandV1 } from '../../shared/workspace/v1/contracts';
import { EXPORT_TARGETS, exportShape, needsPandoc } from './export-document';
import { BUILD, buildKind, releaseNotesUrl, REPOSITORY, WEBSITE } from '../../shared/build-info';

/** The two Noto draws itself, and the formats Pandoc writes, in menu order. */
const RENDERED_EXPORTS = EXPORT_TARGETS.filter((target) => !needsPandoc(target));
const PANDOC_EXPORTS = EXPORT_TARGETS.filter(needsPandoc);

export interface MenuActions {
  /** Choose the folder shown in the sidebar. */
  openFolder: () => void;
  /** Read the open folder again: the tree, quick open and the git marks. */
  refreshFolder: () => void;
  /** Close whichever document is in front. */
  closeTab: () => void;
  /** Open again the document closed most recently. */
  reopenClosed: () => void;
  openDialog: () => void;
  openPath: (filePath: string) => void;
  /** Convert a document that is not markdown and open the result. */
  importDocument: () => void;
  /** The system print dialog for the window, which prints the note alone. */
  print: () => void;
  /** Paste the clipboard's text, read as markdown, with any richer form ignored. */
  pastePlain: () => void;
  /** Use the stylesheet at this path, or none for the built-in look. */
  chooseTheme: (themePath: string) => void;
  /** Show the themes folder in the file manager, so one can be added. */
  openThemeFolder: () => void;
  clearRecent: () => void;
  /** Quiet check against the chosen GitHub Releases channel. */
  checkUpdates: () => void;
}

export interface MenuTemplateOptions {
  readonly platform: NodeJS.Platform;
  /** Shown as the application menu's title on macOS. */
  readonly appName: string;
  readonly recent: readonly RecentFileV1[];
  readonly actions: MenuActions;
  /** Sends a command to the renderer, which owns the editor's contents. */
  readonly sendCommand: (command: WorkspaceMenuCommandV1) => void;
  readonly openExternal: (url: string) => void;
  /**
   * The two things in this menu that show a tick.
   *
   * Passed in rather than remembered here, so the menu is a pure function of
   * what it is given and the state has exactly one home.
   */
  readonly state?: {
    readonly readOnly: boolean;
    readonly alwaysOnTop: boolean;
    /** Whether git's changes are drawn, which is a setting. */
    readonly gitMarks?: boolean;
    readonly noteMarks?: boolean;
    /** Whether code lines wrap, which is a setting. */
    readonly codeWrap?: boolean;
    /** What the note in front will be written with. Per document, not a setting. */
    readonly lineEnding?: 'lf' | 'crlf' | 'mixed';
    readonly finalNewline?: boolean;
    /** The order the file tree is in, which is a setting rather than a document's. */
    readonly treeSort?: TreeSortV1;
    /** The stylesheets on offer, and the one in use, for the Themes menu. */
    readonly themes?: readonly { readonly path: string; readonly label: string }[];
    readonly themePath?: string;
    /** Chords switched off in the Shortcuts pane, taken off the menu's items. */
    readonly disabledShortcuts?: readonly string[];
    /** Keys the reader moved, by command id; see `withMovedKeys`. */
    readonly shortcutKeys?: ShortcutKeys;
  };
}

function recentSubmenu(
  recent: readonly RecentFileV1[],
  actions: MenuActions,
): MenuItemConstructorOptions {
  const items: MenuItemConstructorOptions[] = recent.length === 0
    ? [{ label: 'No recent documents', enabled: false }]
    : recent.map((file) => ({
        label: file.name,
        toolTip: file.path,
        click: () => actions.openPath(file.path),
      }));
  if (recent.length > 0) {
    items.push({ type: 'separator' }, { label: 'Clear menu', click: () => actions.clearRecent() });
  }
  return { label: 'Open Recent', submenu: items };
}

export function buildMenuTemplate(options: MenuTemplateOptions): MenuItemConstructorOptions[] {
  const { platform, appName, recent, actions, sendCommand, openExternal } = options;
  const state = options.state ?? { readOnly: false, alwaysOnTop: false };
  const lineEnding = state.lineEnding ?? 'lf';
  const finalNewline = state.finalNewline ?? true;
  const treeSort = state.treeSort ?? 'name';
  const themes = state.themes ?? [];
  const themePath = state.themePath ?? '';
  const mac = platform === 'darwin';

  // Each command item carries its command as its id, so the menu can be driven
  // programmatically. Native accelerators are not reachable from an automated
  // keystroke, and testing the accelerator instead of the item would prove less.
  const command = (
    label: string,
    accelerator: string | undefined,
    value: WorkspaceMenuCommandV1,
  ): MenuItemConstructorOptions => ({
    id: value,
    label,
    ...(accelerator === undefined ? {} : { accelerator }),
    click: () => sendCommand(value),
  });
  // A chord the editor answers itself, because it means something else
  // outside a table: the menu names it without claiming it, or the menu,
  // which hears a key before the page, would take it everywhere.
  const named = (
    label: string,
    accelerator: string,
    value: WorkspaceMenuCommandV1,
  ): MenuItemConstructorOptions => ({ ...command(label, accelerator, value), registerAccelerator: false });

  const fileMenu: MenuItemConstructorOptions = {
    label: '&File',
    submenu: [
      command('New Note', 'CmdOrCtrl+N', 'new-file'),
      // Finder's key for it. Beside the note in front, as New Note puts a note.
      command('New Folder', 'CmdOrCtrl+Shift+N', 'new-folder'),
      { id: 'open-dialog', label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => actions.openDialog() },
      // Not Option and Command with O: Typora gives that pair to Ordered List,
      // and a menu accelerator wins over the editor's own keys. Opening a
      // folder happens once a session; making a list happens all day.
      { id: 'open-folder', label: 'Open Folder…', accelerator: 'CmdOrCtrl+Alt+Shift+O', click: () => actions.openFolder() },
      // The folder is followed on disk by itself; this is for the change the
      // watcher could not see, and for the reader who wants to be sure.
      { id: 'refresh-folder', label: 'Refresh Folder', accelerator: 'CmdOrCtrl+Alt+R', click: () => actions.refreshFolder() },
      // The fastest way into a vault of a few thousand notes, so it sits with
      // the other ways of opening one rather than under a search menu.
      command('Quick Open…', 'CmdOrCtrl+P', 'quick-open'),
      // The author's own palette answers to Command-period, and a hand that
      // has learned it should not have to learn another. Hidden from the menu
      // so the item shows one chord rather than two, and bound all the same.
      {
        id: 'quick-open-period',
        label: 'Quick Open',
        accelerator: 'CmdOrCtrl+.',
        visible: false,
        click: () => sendCommand('quick-open'),
      },
      // Typora's Open Quickly on a Mac, kept beside Command-P for hands that
      // learned it there. Elsewhere Typora's is Control-P, so it has no key.
      {
        id: 'quick-open-typora',
        label: 'Quick Open',
        accelerator: mac ? 'Shift+Command+O' : undefined,
        visible: false,
        click: () => sendCommand('quick-open'),
      },
      // Closed in main rather than sent to the renderer: main owns which
      // documents are open, so asking the renderer which one is in front would
      // race against the tab list arriving there.
      { id: 'close-tab', label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => actions.closeTab() },
      { id: 'reopen-closed', label: 'Reopen Closed File', accelerator: 'Shift+CmdOrCtrl+T', click: () => actions.reopenClosed() },
      recentSubmenu(recent, actions),
      command(
        mac ? 'Reveal in Finder' : platform === 'win32' ? 'Reveal in File Explorer' : 'Reveal in File Manager',
        'CmdOrCtrl+Shift+R',
        'reveal-document',
      ),
      { type: 'separator' },
      // Not a renderer command: the dialog, the conversion and the file all
      // belong to main, exactly as Open does, so nothing about it has to cross
      // the boundary and come back.
      { id: 'import-document', label: 'Import…', click: () => actions.importDocument() },
      {
        label: 'Export',
        submenu: [
          // The two Noto renders itself, because what they are for is how the
          // note looks. Everything below is a conversion of the markdown.
          ...RENDERED_EXPORTS.map((target) =>
            command(`${exportShape(target).label}…`, undefined, `export-${target}` as WorkspaceMenuCommandV1)),
          { type: 'separator' },
          ...PANDOC_EXPORTS.map((target) =>
            command(`${exportShape(target).label}…`, undefined, `export-${target}` as WorkspaceMenuCommandV1)),
        ],
      },
      // Typora's Print, and the Mac's: the window prints itself with the
      // chrome hidden by the print stylesheet, so nothing crosses the
      // boundary and the dialog is the system's own on this window.
      { id: 'print', label: 'Print…', accelerator: 'CmdOrCtrl+Alt+P', click: () => actions.print() },
      { type: 'separator' },
      command('Reload from Disk', 'CmdOrCtrl+R', 'reload-from-disk'),
      { type: 'separator' },
      command('Save', 'CmdOrCtrl+S', 'save'),
      command('Save a Copy…', 'CmdOrCtrl+Shift+S', 'save-as'),
      { type: 'separator' },
      // Quit belongs to the application menu on macOS, so File closes instead.
      // Close Tab has Command-W; the window closes on Typora's Shift-Command-W.
      mac ? { role: 'close', label: 'Close Window', accelerator: 'Shift+CmdOrCtrl+W' } : { role: 'quit' },
    ],
  };

  const editMenu: MenuItemConstructorOptions = {
    label: '&Edit',
    submenu: [
      // Not the undo and redo roles. Those call `webContents.undo`, which runs
      // the browser's own undo against the contenteditable and never reaches
      // ProseMirror's history, so an edit would appear to be un-undoable.
      command('Undo', 'CmdOrCtrl+Z', 'undo'),
      command('Redo', mac ? 'Shift+CmdOrCtrl+Z' : 'CmdOrCtrl+Y', 'redo'),
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      // Typora's, on its chord: the text on the clipboard read as markdown,
      // with the rich form ignored. Main reads the clipboard for it.
      { id: 'paste-plain', label: 'Paste as Plain Text', accelerator: 'Shift+CmdOrCtrl+V', click: () => actions.pastePlain() },
      // Not the role: inside a code block the first press takes the block's
      // code and the second the note, as Typora has it, and the role would
      // take the whole page at once.
      command('Select All', 'CmdOrCtrl+A', 'select-all'),
      // Typora's own three, on its chords.
      command('Select Word', 'CmdOrCtrl+D', 'select-word'),
      command('Select Line', 'CmdOrCtrl+L', 'select-line'),
      command('Jump to Selection', 'CmdOrCtrl+J', 'jump-to-selection'),
      command('Select Styled Scope', 'CmdOrCtrl+E', 'select-scope'),
      { type: 'separator' },
      // Plain copy already puts markdown on the clipboard, which is what a
      // markdown editor should do. These are the three other things a reader
      // might mean, in the order Typora lists them.
      command('Copy as Plain Text', undefined, 'copy-as-plain'),
      command('Copy as Markdown', 'CmdOrCtrl+Shift+C', 'copy-as-markdown'),
      command('Copy as HTML', undefined, 'copy-as-html'),
      { type: 'separator' },
      {
        // Per document, like Typora: what this file is written with, not a
        // preference about what new files should be.
        label: 'Line Endings',
        submenu: [
          {
            id: 'line-endings-lf',
            label: 'Unix Line Endings (LF)',
            type: 'radio',
            checked: lineEnding === 'lf',
            click: () => sendCommand('line-endings-lf'),
          },
          {
            id: 'line-endings-crlf',
            label: 'Windows Line Endings (CRLF)',
            type: 'radio',
            checked: lineEnding === 'crlf',
            click: () => sendCommand('line-endings-crlf'),
          },
          { type: 'separator' },
          {
            id: 'toggle-final-newline',
            label: 'Insert Final New Line on Save',
            type: 'checkbox',
            checked: finalNewline,
            click: () => sendCommand('toggle-final-newline'),
          },
        ],
      },
      { type: 'separator' },
      command('Find…', 'CmdOrCtrl+F', 'find'),
      command('Find Next', 'CmdOrCtrl+G', 'find-next'),
      command('Find Previous', 'CmdOrCtrl+Shift+G', 'find-previous'),
      command('Find and Replace…', 'CmdOrCtrl+Alt+F', 'find-replace'),
      // The name every editor gives this, so nobody has to look for it.
      command('Find in Notes…', 'CmdOrCtrl+Shift+F', 'search-content'),
      // Command and K belongs to the hyperlink, in Typora and in every editor
      // that has both. The palette takes the other near universal chord.
      command('Command Palette…', 'CmdOrCtrl+Shift+P', 'command-palette'),
      { type: 'separator' },
      command('Settings…', 'CmdOrCtrl+,', 'settings'),
    ],
  };

  /**
   * Typora's Paragraph menu, so the block shapes are somewhere a hand can find
   * them. Every item runs the same editor command its shortcut runs, and the
   * shortcuts are Typora's own.
   */
  const paragraphMenu: MenuItemConstructorOptions = {
    label: '&Paragraph',
    submenu: [
      command('Heading 1', 'CmdOrCtrl+1', 'block-heading-1'),
      command('Heading 2', 'CmdOrCtrl+2', 'block-heading-2'),
      command('Heading 3', 'CmdOrCtrl+3', 'block-heading-3'),
      command('Heading 4', 'CmdOrCtrl+4', 'block-heading-4'),
      command('Heading 5', 'CmdOrCtrl+5', 'block-heading-5'),
      command('Heading 6', 'CmdOrCtrl+6', 'block-heading-6'),
      // Command-0 is the zoom's Actual Size, as in a browser.
      command('Paragraph', mac ? 'CmdOrCtrl+Alt+0' : 'Ctrl+Shift+0', 'block-paragraph'),
      { type: 'separator' },
      // Command with plus and minus is the text size, as it is a browser's
      // zoom. On a Mac the level walks on Command-Option and the arrows; off
      // one Control-Alt with an arrow turns the screen or switches desktops
      // before the window sees it, so it is Control-Shift and a bracket.
      command('Increase Heading Level', mac ? 'CmdOrCtrl+Alt+Up' : 'Ctrl+Shift+]', 'block-heading-up'),
      command('Decrease Heading Level', mac ? 'CmdOrCtrl+Alt+Down' : 'Ctrl+Shift+[', 'block-heading-down'),
      { type: 'separator' },
      command('Move Up', 'Alt+Up', 'move-up'),
      command('Move Down', 'Alt+Down', 'move-down'),
      { type: 'separator' },
      // The keys for these live in the editor, where Command-] also steps
      // the page width outside a list; the menu names the list half.
      command('Increase Indent', undefined, 'indent-more'),
      command('Decrease Indent', undefined, 'indent-less'),
      { type: 'separator' },
      {
        label: 'Table',
        submenu: [
          command('Insert Table', 'CmdOrCtrl+Alt+T', 'table-insert'),
          { type: 'separator' },
          command('Add Row Above', undefined, 'table-row-above'),
          // Typora's Command-Enter, which is a line break outside a table.
          named('Add Row Below', 'CmdOrCtrl+Enter', 'table-row-below'),
          command('Add Column Before', undefined, 'table-column-before'),
          command('Add Column After', undefined, 'table-column-after'),
          { type: 'separator' },
          command('Align Column Left', undefined, 'table-align-left'),
          command('Align Column Center', undefined, 'table-align-center'),
          command('Align Column Right', undefined, 'table-align-right'),
          command('Unalign Column', undefined, 'table-align-none'),
          { type: 'separator' },
          // Typora's Control-Command and an arrow on macOS. Off macOS a row
          // moves on Move Up and Move Down's keys, Alt and an arrow.
          command('Move Row Up', mac ? 'Ctrl+Cmd+Up' : undefined, 'table-row-up'),
          command('Move Row Down', mac ? 'Ctrl+Cmd+Down' : undefined, 'table-row-down'),
          command('Move Column Left', mac ? 'Ctrl+Cmd+Left' : 'Alt+Shift+Left', 'move-column-left'),
          command('Move Column Right', mac ? 'Ctrl+Cmd+Right' : 'Alt+Shift+Right', 'move-column-right'),
          { type: 'separator' },
          command('Delete Row', 'CmdOrCtrl+Shift+Backspace', 'table-row-delete'),
          command('Delete Column', undefined, 'table-column-delete'),
          command('Delete Table', undefined, 'table-delete'),
          { type: 'separator' },
          command('Copy Table', undefined, 'table-copy'),
          command('Prettify Table', undefined, 'table-prettify'),
        ],
      },
      { type: 'separator' },
      command('Code Fences', 'CmdOrCtrl+Alt+C', 'block-code'),
      command('Timeline', undefined, 'insert-timeline'),
      command('Math Block', 'CmdOrCtrl+Alt+B', 'block-math'),
      command('Quote', 'CmdOrCtrl+Alt+Q', 'block-quote'),
      command('Ordered List', 'CmdOrCtrl+Alt+O', 'block-ordered-list'),
      command('Unordered List', 'CmdOrCtrl+Alt+U', 'block-bullet-list'),
      command('Task List', 'CmdOrCtrl+Alt+X', 'block-task-list'),
      {
        label: 'Task Status',
        submenu: [
          // Typora's Control-X on macOS; off it Control is the command key and
          // Control-X is Cut, so the toggle moves to Alt with Shift, as Typora
          // moves Strike there.
          command('Toggle Task Status', mac ? 'Control+X' : 'Alt+Shift+X', 'task-toggle'),
          command('Mark as Complete', undefined, 'task-complete'),
          command('Mark as Incomplete', undefined, 'task-incomplete'),
          { type: 'separator' },
          command('Sort Tasks', undefined, 'sort-tasks'),
        ],
      },
      command('Horizontal Line', 'CmdOrCtrl+Alt+-', 'block-rule'),
      {
        // The five GitHub alerts, which the author's notes use and which the
        // editor already draws. Switching kinds replaces the marker rather
        // than adding a second one, so these behave as one setting.
        label: 'Callout',
        submenu: [
          command('Note', undefined, 'block-alert-note'),
          command('Tip', undefined, 'block-alert-tip'),
          command('Important', undefined, 'block-alert-important'),
          command('Warning', undefined, 'block-alert-warning'),
          command('Caution', undefined, 'block-alert-caution'),
        ],
      },
      { type: 'separator' },
      // The four Typora's Paragraph menu inserts and Noto could not write
      // without opening the source, in the order it lists them.
      command('Footnote', undefined, 'insert-footnote'),
      command('Table of Contents', undefined, 'insert-toc'),
      command('YAML Front Matter', undefined, 'insert-frontmatter'),
      command('Link Reference', undefined, 'insert-link-reference'),
    ],
  };

  /*
   * Inline marks have their own menu, as they do in Typora, which keeps
   * Paragraph for the block a thing is and Format for how its words are drawn.
   * Bold, italic, code and strike had their keys from the first day and were
   * never on a menu at all, so the only way to learn them was to already know
   * them.
   */
  const formatMenu: MenuItemConstructorOptions = {
    label: 'F&ormat',
    submenu: [
      command('Strong', 'CmdOrCtrl+B', 'mark-strong'),
      command('Emphasis', 'CmdOrCtrl+I', 'mark-emphasis'),
      command('Underline', 'CmdOrCtrl+U', 'mark-underline'),
      // Typora's chord for code; Command-E is its Select Styled Scope.
      command('Code', 'Control+`', 'mark-code'),
      command('Strike', 'CmdOrCtrl+Shift+X', 'mark-strike'),
      command('Highlight', 'CmdOrCtrl+Shift+H', 'mark-highlight'),
      // Control-M off macOS is Minimize, so Inline Math moves as the task toggle does.
      command('Inline Math', mac ? 'Control+M' : 'Alt+Shift+M', 'mark-math'),
      { type: 'separator' },
      command('Hyperlink…', 'CmdOrCtrl+K', 'insert-link'),
      command('Image…', 'CmdOrCtrl+Shift+I', 'insert-image'),
      { type: 'separator' },
      // Typora's: Command and the backslash. Shift-Command-Delete is its Delete Row in a table.
      command('Clear Format', 'CmdOrCtrl+\\', 'clear-format'),
      command('Comment', undefined, 'insert-comment'),
    ],
  };

  const viewMenu: MenuItemConstructorOptions = {
    label: '&View',
    submenu: [
      // Symmetric rail and pane chords: Control+1/2/3/0 on macOS (distinct
      // from Command+1..6 headings) and Alt+1/2/3/0 off macOS, with the
      // earlier Shift-Command-L and Control-Command-1 chords kept alive.
      command('Toggle Sidebar', mac ? 'Control+1' : 'Alt+1', 'toggle-sidebar'),
      {
        ...command('Toggle Sidebar', 'CmdOrCtrl+Shift+L', 'toggle-sidebar'),
        id: 'toggle-sidebar-legacy',
        visible: false,
        acceleratorWorksWhenHidden: true,
      },
      command('Toggle Outline', mac ? 'Control+2' : 'Alt+2', 'toggle-outline'),
      {
        ...command('Toggle Outline', mac ? 'Control+Command+1' : 'Ctrl+Shift+1', 'toggle-outline'),
        id: 'toggle-outline-typora',
        visible: false,
        acceleratorWorksWhenHidden: true,
      },
      command('Toggle Changes', mac ? 'Control+3' : 'Alt+3', 'toggle-changes'),
      command('Note Info', mac ? 'Control+0' : 'Alt+0', 'toggle-note-info'),
      {
        // Typora sorts its sidebar the same three ways, each reversible.
        label: 'Sort Files By',
        submenu: [
          { id: 'tree-sort-name', label: 'Name', type: 'radio', checked: treeSort === 'name', click: () => sendCommand('tree-sort-name') },
          { id: 'tree-sort-name-desc', label: 'Name, reversed', type: 'radio', checked: treeSort === 'name-desc', click: () => sendCommand('tree-sort-name-desc') },
          { id: 'tree-sort-modified', label: 'Recently changed first', type: 'radio', checked: treeSort === 'modified', click: () => sendCommand('tree-sort-modified') },
          { id: 'tree-sort-modified-old', label: 'Longest untouched first', type: 'radio', checked: treeSort === 'modified-old', click: () => sendCommand('tree-sort-modified-old') },
        ],
      },
      // Every folder but the ones holding the note in front, which is what a
      // reader tidying the tree after a search is tidying towards.
      command('Collapse Other Folders', mac ? 'Control+-' : 'Alt+-', 'tree-collapse-all'),
      // With the tree focused on a folder, Changes and Quick Open look inside
      // it; this widens the one in front to the whole vault, and back.
      command('Focused Folder or Whole Vault', mac ? 'Alt+Command+A' : 'Alt+Shift+A', 'scope-whole-vault'),
      { type: 'separator' },
      {
        // Typora's own: the stylesheets in a folder, one of them in use.
        label: 'Themes',
        submenu: [
          {
            id: 'theme-none',
            label: 'Noto',
            type: 'radio',
            checked: themePath === '',
            click: () => actions.chooseTheme(''),
          },
          ...(themes.length > 0 ? [{ type: 'separator' as const }] : []),
          ...themes.map((theme) => ({
            label: theme.label,
            type: 'radio' as const,
            checked: theme.path === themePath,
            click: () => actions.chooseTheme(theme.path),
          })),
          { type: 'separator' },
          { label: 'Open Themes Folder', click: () => actions.openThemeFolder() },
        ],
      },
      // Typora's chord shows the whole note as text; the block-only view
      // is this editor's own and moves to a chord of its own.
      command('Source Code Mode', 'CmdOrCtrl+/', 'source-code-mode'),
      command('Toggle Block Source', 'CmdOrCtrl+Alt+/', 'toggle-source'),
      {
        id: 'toggle-read-only',
        label: 'Read-Only Mode',
        type: 'checkbox',
        checked: state.readOnly,
        click: () => sendCommand('toggle-read-only'),
      },
      {
        id: 'toggle-always-on-top',
        label: 'Always on Top',
        type: 'checkbox',
        checked: state.alwaysOnTop,
        click: () => sendCommand('toggle-always-on-top'),
      },
      // Off for a clean screenshot without a trip to Settings.
      {
        id: 'toggle-git-marks',
        label: 'Show Git Changes',
        type: 'checkbox',
        checked: state.gitMarks ?? true,
        click: () => sendCommand('toggle-git-marks'),
      },
      {
        id: 'toggle-code-wrap',
        label: 'Wrap Lines in Code Blocks',
        type: 'checkbox',
        checked: state.codeWrap ?? true,
        click: () => sendCommand('toggle-code-wrap'),
      },
      {
        id: 'toggle-note-marks',
        label: 'Show Suggestions in Notes',
        type: 'checkbox',
        checked: state.noteMarks ?? true,
        click: () => sendCommand('toggle-note-marks'),
      },
      { type: 'separator' },
      // Typora's two writing modes, on Typora's keys (daily-use audit, finding 13).
      command('Focus Mode', 'F8', 'toggle-focus-mode'),
      command('Typewriter Mode', 'F9', 'toggle-typewriter'),
      { type: 'separator' },
      // The writing width, stepped from the keyboard. The setting is a slider
      // in preferences; these are the same value under the fingers, which is
      // where you actually want it while a paragraph is refusing to sit right.
      /*
       * No accelerator, for the same reason Focus and Typewriter have none:
       * the width is settled once for a session, not reached for mid sentence.
       * These had Command and a bracket, which the editor also gives to list
       * indentation, and a native accelerator is handled before the document
       * sees the key, so indenting a list item did nothing at all.
       */
      /*
       * Shown, not registered.
       *
       * A native accelerator is handled before the document sees the key, and
       * the same pair steps the width of whichever sheet is open (Quick Open,
       * the guide, Browse Tags, the palette) rather than the page's. The note
       * and each sheet act on it themselves; these items only say so, which is
       * how the chord stays discoverable without being stolen.
       */
      {
        id: 'widen',
        label: 'Wider',
        accelerator: 'CmdOrCtrl+]',
        registerAccelerator: false,
        click: () => sendCommand('widen'),
      },
      {
        id: 'narrow',
        label: 'Narrower',
        accelerator: 'CmdOrCtrl+[',
        registerAccelerator: false,
        click: () => sendCommand('narrow'),
      },
      { type: 'separator' },
      /* The note's zoom, on a browser's keys and in its steps: the page and
         the sidebar keep their own, and the interface's size is set in
         Settings only. Shift with the equals key is the plus itself. */
      command('Zoom In', 'CmdOrCtrl+=', 'text-larger'),
      { ...command('Zoom In', 'CmdOrCtrl+Plus', 'text-larger'), id: 'text-larger-plus', visible: false, acceleratorWorksWhenHidden: true },
      command('Zoom Out', 'CmdOrCtrl+-', 'text-smaller'),
      command('Actual Size', 'CmdOrCtrl+0', 'text-default'),
      { type: 'separator' },
      command('Developer Console', 'CmdOrCtrl+Alt+I', 'toggle-debug-console'),
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  };

  /* Where you were, and where you were going. The trail is three notes each
     way, from the author's plugin; the chord is the one it used. */
  const goMenu: MenuItemConstructorOptions = {
    label: '&Go',
    submenu: [
      command('Back', 'CmdOrCtrl+Alt+Left', 'navigate-back'),
      command('Forward', 'CmdOrCtrl+Alt+Right', 'navigate-forward'),
      { type: 'separator' },
      command('Go to Heading…', mac ? 'Control+O' : 'Ctrl+Shift+O', 'quick-outline'),
      // Not Shift-Command-T, which Reopen Closed File holds: on macOS the
      // first item with a chord takes it, so tags had no key at all.
      command('Browse Tags…', 'CmdOrCtrl+Alt+Shift+T', 'browse-tags'),
    ],
  };

  const windowMenu: MenuItemConstructorOptions = {
    label: '&Window',
    submenu: mac
      ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
      // Control-W is Close Tab's; the window takes Shift with it, as on macOS.
      : [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close', label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W' }],
  };

  const helpMenu: MenuItemConstructorOptions = {
    role: 'help',
    submenu: [
      // A reader who does not know a feature exists never opens the menu it
      // lives on, so the list of what there is has a place of its own.
      command('What Noto Can Do', 'CmdOrCtrl+Shift+/', 'shortcuts'),
      command(BUILD.version === '0.0.0' ? "What's New" : `What's New in ${BUILD.version}`, undefined, 'whats-new'),
      command('Keyboard Shortcuts', undefined, 'keyboard-shortcuts'),
      { type: 'separator' },
      { label: 'Noto Website', click: () => openExternal(WEBSITE) },
      { label: 'Release Notes', click: () => openExternal(releaseNotesUrl(buildKind() === 'local' ? undefined : BUILD.version)) },
      command('Report a Problem…', undefined, 'report-problem'),
      command('Copy Version Info', undefined, 'copy-version-info'),
      { type: 'separator' },
      {
        label: 'Check for Updates…',
        click: () => actions.checkUpdates(),
      },
      command('Open-Source Licenses', undefined, 'open-source-licenses'),
      { label: 'Noto on GitHub', click: () => openExternal(REPOSITORY) },
      // About lives in the application menu on macOS, so Help carries it only
      // on the platforms that have nowhere else to put it.
      ...(mac
        ? []
        : [{ type: 'separator' } as MenuItemConstructorOptions, command('About Noto', undefined, 'about')]),
    ],
  };

  return [
    ...(mac
      ? [{
          label: appName,
          submenu: [
            // Noto's own sheet rather than the stock panel, which cannot say
            // which build this is, whether it is current, or its licence.
            command(`About ${appName}`, undefined, 'about'),
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        } as MenuItemConstructorOptions]
      : []),
    fileMenu,
    editMenu,
    paragraphMenu,
    formatMenu,
    viewMenu,
    goMenu,
    windowMenu,
    helpMenu,
  ];
}

/** Every command id the template can emit, for checking against the contract. */
export function menuCommandIds(template: readonly MenuItemConstructorOptions[]): string[] {
  const found: string[] = [];
  const walk = (items: readonly MenuItemConstructorOptions[]) => {
    for (const item of items) {
      if (typeof item.id === 'string') found.push(item.id);
      const submenu = item.submenu;
      if (Array.isArray(submenu)) walk(submenu);
    }
  };
  walk(template);
  return found;
}

export type { BrowserWindow };

/*
 * The chords Electron gives a role when the item names none. Listed so the
 * Shortcuts pane can show them; they are the operating system's to honour,
 * and the pane shows them without a switch.
 */
function roleChord(role: string, mac: boolean): string | undefined {
  switch (role) {
    case 'undo': return 'CmdOrCtrl+Z';
    case 'redo': return mac ? 'Shift+CmdOrCtrl+Z' : 'CmdOrCtrl+Y';
    case 'cut': return 'CmdOrCtrl+X';
    case 'copy': return 'CmdOrCtrl+C';
    case 'paste': return 'CmdOrCtrl+V';
    case 'selectAll': return 'CmdOrCtrl+A';
    case 'minimize': return 'CmdOrCtrl+M';
    case 'close': return 'CmdOrCtrl+W';
    case 'quit': return mac ? 'CmdOrCtrl+Q' : undefined;
    case 'hide': return mac ? 'CmdOrCtrl+H' : undefined;
    case 'hideOthers': return mac ? 'CmdOrCtrl+Alt+H' : undefined;
    case 'togglefullscreen': return mac ? 'Ctrl+CmdOrCtrl+F' : 'F11';
    default: return undefined;
  }
}

const ROLE_LABELS: Readonly<Record<string, string>> = {
  undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All',
  minimize: 'Minimize', close: 'Close Window', quit: 'Quit', hide: 'Hide', hideOthers: 'Hide Others',
  togglefullscreen: 'Enter Full Screen', resetZoom: 'Actual Size', zoomIn: 'Zoom In', zoomOut: 'Zoom Out',
};

/**
 * Wider and Narrower answer in every sheet and in the page by their chord,
 * not through the menu, so their keys stay where they are.
 */
const FIXED_KEYS: ReadonlySet<string> = new Set(['widen', 'narrow']);

/**
 * Every command the menu holds, keyed or not, with the key the template gave
 * it: what the reader can move, give a key to, or put back. Read from the
 * template before any key is moved, so each command's own key is known.
 */
export function menuCommands(template: readonly MenuItemConstructorOptions[], mac: boolean): MenuCommandV1[] {
  const found: MenuCommandV1[] = [];
  const walk = (items: readonly MenuItemConstructorOptions[], menu: string) => {
    for (const item of items) {
      if (Array.isArray(item.submenu)) { walk(item.submenu, menu); continue; }
      const role = typeof item.role === 'string' ? item.role : undefined;
      const accelerator = typeof item.accelerator === 'string' ? item.accelerator : role ? roleChord(role, mac) : undefined;
      const chord = accelerator ? normalizeChord(accelerator, 'accelerator', mac) ?? '' : '';
      if (role) {
        if (!chord) continue;
        found.push({ id: `role:${role}`, label: ROLE_LABELS[role] ?? role, menu, defaultChord: chord, fixed: true, hidden: item.visible === false });
        continue;
      }
      if (item.id === undefined || typeof item.click !== 'function') continue;
      found.push({
        id: item.id,
        label: (item.label ?? '').replace(/…$/, ''),
        menu,
        defaultChord: chord,
        fixed: FIXED_KEYS.has(item.id),
        hidden: item.visible === false,
      });
    }
  };
  for (const top of template) {
    const named = menuName(top.label)
      || (typeof top.role === 'string' ? top.role.charAt(0).toUpperCase() + top.role.slice(1).replace(/menu$/i, '') : 'App');
    if (Array.isArray(top.submenu)) walk(top.submenu, named);
  }
  return found;
}

/**
 * The template with the reader's keys in place of the menu's own: a moved
 * command gets its new accelerator, and one given no key loses its own. A
 * command named without claiming its key (`registerAccelerator: false`)
 * keeps that, since the editor answers to it there.
 */
export function withMovedKeys(
  template: readonly MenuItemConstructorOptions[],
  keys: ShortcutKeys,
  mac = process.platform === 'darwin',
): MenuItemConstructorOptions[] {
  if (Object.keys(keys).length === 0) return [...template];
  const move = (item: MenuItemConstructorOptions): MenuItemConstructorOptions => {
    if (Array.isArray(item.submenu)) return { ...item, submenu: item.submenu.map(move) };
    if (item.id === undefined || FIXED_KEYS.has(item.id) || typeof item.role === 'string') return item;
    const chord = keys[item.id];
    if (chord === undefined) return item;
    if (chord === '') {
      const { accelerator: _gone, registerAccelerator: _also, ...rest } = item;
      return rest;
    }
    // Reject tampered settings values that would hijack typing or system chords.
    if (!canHoldCommand(chord, mac) || reservedChord(chord, mac) !== null) return item;
    return { ...item, accelerator: acceleratorOf(chord) };
  };
  return template.map(move);
}

function menuName(label: string | undefined): string {
  return (label ?? '').replace(/&/g, '');
}

/**
 * Every chord the menu holds, with the menu it sits in, read from the
 * template main is about to install. The Shortcuts pane lists these rather
 * than a copy kept beside them, so the pane cannot say a key does something
 * the menu does not.
 */
export function menuShortcuts(template: readonly MenuItemConstructorOptions[], mac: boolean): MenuShortcutV1[] {
  const found: MenuShortcutV1[] = [];
  const walk = (items: readonly MenuItemConstructorOptions[], menu: string) => {
    for (const item of items) {
      if (Array.isArray(item.submenu)) walk(item.submenu, menu);
      const role = typeof item.role === 'string' ? item.role : undefined;
      const accelerator = typeof item.accelerator === 'string' ? item.accelerator : role ? roleChord(role, mac) : undefined;
      if (!accelerator) continue;
      const chord = normalizeChord(accelerator, 'accelerator', mac);
      if (!chord) continue;
      found.push({
        id: item.id ?? `role:${role ?? 'unknown'}`,
        label: (item.label ?? (role ? ROLE_LABELS[role] ?? role : '')).replace(/…$/, ''),
        menu,
        chord,
        locked: item.id === undefined,
        hidden: item.visible === false,
      });
    }
  };
  for (const top of template) {
    // The Help and Window menus are named by their role rather than a label.
    const named = menuName(top.label)
      || (typeof top.role === 'string' ? top.role.charAt(0).toUpperCase() + top.role.slice(1).replace(/menu$/i, '') : 'App');
    if (Array.isArray(top.submenu)) walk(top.submenu, named);
  }
  return found;
}

/**
 * The template with the switched-off chords taken off its items, so the menu
 * neither shows them nor claims the key. A role keeps its chord: it is the
 * operating system's.
 */
export function withoutShortcuts(
  template: readonly MenuItemConstructorOptions[],
  disabled: ReadonlySet<string>,
  mac: boolean,
): MenuItemConstructorOptions[] {
  if (disabled.size === 0) return [...template];
  const strip = (item: MenuItemConstructorOptions): MenuItemConstructorOptions => {
    const submenu = Array.isArray(item.submenu) ? item.submenu.map(strip) : item.submenu;
    if (item.id !== undefined && typeof item.accelerator === 'string') {
      const chord = normalizeChord(item.accelerator, 'accelerator', mac);
      if (chord && disabled.has(chord)) {
        const { accelerator: _dropped, registerAccelerator: _also, ...rest } = item;
        return { ...rest, ...(submenu === undefined ? {} : { submenu }) };
      }
    }
    // A role with no id is the system's and has no switch of its own here, but
    // the pane lists its key and can switch that off: Minimize's Control-M off
    // macOS, say. Switched off, the role keeps its label and stops claiming the
    // key, or the chord would still minimize the window.
    if (item.id === undefined && typeof item.role === 'string') {
      const accelerator = typeof item.accelerator === 'string' ? item.accelerator : roleChord(item.role, mac);
      const chord = accelerator ? normalizeChord(accelerator, 'accelerator', mac) : null;
      if (chord && disabled.has(chord)) return { ...item, registerAccelerator: false };
    }
    return submenu === item.submenu ? item : { ...item, submenu };
  };
  return template.map(strip);
}
