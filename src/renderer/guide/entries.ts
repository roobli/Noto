/**
 * Every capability Noto has, and the live menu commands behind it.
 *
 * Unlike a hand-typed reference card, an entry names the menu command ids it
 * teaches (`commands`). The guide resolves each id against the live binding
 * store (the menu's defaults plus the reader's moved keys and off switches),
 * so a key changed in Settings or on the guide updates everywhere at once.
 * A unit test verifies that every non-role keyed menu command appears here.
 */

export const GUIDE_EDITION = 14;

/**
 * The last guide edition each release shipped with, oldest first. An entry's
 * `since` edition places it in a release; one past the last row is in the
 * release being made. What's New, the dot on `?` and the website read this,
 * so a feature is new once, in one place. Add a row when a version is tagged.
 */
export const GUIDE_RELEASES: ReadonlyArray<readonly [edition: number, version: string]> = [
  [8, '0.1.0'],
  [9, '0.1.1'],
  [11, '0.1.2'],
  [14, '0.2.0'],
  // Fixes only: the guide taught nothing new, so its edition is the one before's.
  [14, '0.2.1'],
];

/** The release an edition shipped in, or null while it is still to come. */
export function releaseOfEdition(edition: number): string | null {
  for (const [last, version] of GUIDE_RELEASES) if (edition <= last) return version;
  return null;
}

/** What a Try It / Show Me button opens in the live window. */
export type GuideTry =
  | 'note-info' | 'note-history' | 'ask' | 'review' | 'changes' | 'folder-info' | 'settings-memory'
  | 'outline' | 'quick-outline' | 'search' | 'quick-open' | 'palette';

/** Every hand-drawn scene the shared stage can play. */
export type SceneId =
  // Interactive hand-drawn table (live "Try it here" supported)
  | 'table-enter' | 'table-tab' | 'table-arrows' | 'table-insert'
  | 'table-row-below' | 'table-row-delete' | 'table-row-move'
  | 'table-col-move' | 'table-col-add' | 'table-leave' | 'table-join' | 'table-tools'
  // Hand-drawn page scenes
  | 'page-move-block' | 'page-headings' | 'page-block-source' | 'page-select'
  | 'page-marks' | 'page-code-tab' | 'page-blocks' | 'page-wiki-link'
  | 'page-width' | 'page-zoom' | 'page-focus' | 'page-source-mode'
  | 'page-smart-undo' | 'page-image-resize' | 'page-blank-lines' | 'page-math'
  // Hand-drawn miniature window scenes
  | 'win-quick-open' | 'win-quick-preview' | 'win-palette' | 'win-rail'
  | 'win-quick-outline' | 'win-note-info' | 'win-history' | 'win-memory'
  | 'win-find' | 'win-search' | 'win-trail' | 'win-tags'
  | 'win-tree-focus' | 'win-tree-collapse' | 'win-tree-drag' | 'win-files';

export interface GuideEntry {
  readonly id: string;
  readonly title: string;
  readonly what: string;
  /** Menu command ids shown as live, rebindable key chips. */
  readonly commands?: readonly string[];
  /** Hidden menu aliases covered by this entry (not duplicated as extra chips unless shown). */
  readonly aliases?: readonly string[];
  /** Page-level keys, gestures, or syntax tokens (not menu commands). */
  readonly keys?: readonly string[];
  /** Hand-drawn animated scene on the shared stage; omitted falls back to the drawn key card. */
  readonly scene?: SceneId;
  readonly needs?: string;
  /** Edition in which the entry arrived; default is 1. */
  readonly since?: number;
  readonly tryIt?: GuideTry;
}

export interface GuideChapter {
  readonly id: string;
  readonly title: string;
  readonly lead: string;
  readonly entries: readonly GuideEntry[];
}

const alt = (mac: boolean) => (mac ? '⌥' : 'Alt+');
const shift = (mac: boolean) => (mac ? '⇧' : 'Shift+');
const mod = (key: string, mac: boolean) => (mac ? `⌘${key}` : `Ctrl+${key}`);

export function guideChapters(mac: boolean): GuideChapter[] {
  return [
    {
      id: 'tables',
      title: 'Tables',
      lead: 'Typora’s table keys, drawn live. Pick a row to watch it move, or press Try it here to drive the drawn table with your real keys.',
      entries: [
        {
          id: 'table-enter',
          title: 'Enter in a table',
          keys: ['↩'],
          what: 'Moves down the column and selects the cell’s words so typing replaces them. From the last row, leaves the table for the block below or makes a new line at the note’s end.',
          scene: 'table-enter',
          since: 12,
        },
        {
          id: 'table-tab',
          title: 'Tab and Shift+Tab',
          keys: ['⇥', `${shift(mac)}⇥`],
          what: 'Steps to the next or previous cell with its words selected. Tab from the last cell appends an empty row and puts the caret in its first cell.',
          scene: 'table-tab',
        },
        {
          id: 'table-arrows',
          title: 'Up and Down by column',
          keys: ['↑', '↓'],
          what: 'Moves straight to the cell above or below in the same column, never sideways to the next cell along.',
          scene: 'table-arrows',
        },
        {
          id: 'table-insert',
          title: 'Insert Table',
          commands: ['table-insert'],
          what: 'Opens the size picker and inserts a table where the caret sits.',
          scene: 'table-insert',
        },
        {
          id: 'table-row-below',
          title: 'Add Row Below',
          commands: ['table-row-below'],
          what: 'Inserts an empty row under the caret’s and lands in its first cell. Outside a table the same key is a line break.',
          scene: 'table-row-below',
          since: 12,
        },
        {
          id: 'table-row-delete',
          title: 'Delete Row',
          commands: ['table-row-delete'],
          what: 'Removes the row and lands at the start of the row that took its place, or the row above when it was the last. Deleting the header promotes the first body row.',
          scene: 'table-row-delete',
          since: 12,
        },
        {
          id: 'table-row-move',
          title: 'Move Row',
          commands: ['table-row-up', 'table-row-down'],
          what: 'Swaps the row up or down past its neighbour while keeping the header on top. On Windows and Linux, Alt+Up and Alt+Down move rows too.',
          scene: 'table-row-move',
          since: 12,
        },
        {
          id: 'table-col-move',
          title: 'Move Column',
          commands: ['move-column-left', 'move-column-right'],
          what: 'Moves the column left or right, carrying the header and every cell in it together.',
          scene: 'table-col-move',
          since: 12,
        },
        {
          id: 'table-col-add',
          title: 'Add Row Above & Add Column',
          commands: ['table-row-above', 'table-column-before', 'table-column-after'],
          what: 'Inserts a row above or a column before or after the caret. Give any of them a shortcut by clicking Add a key.',
          scene: 'table-col-add',
          since: 12,
        },
        {
          id: 'table-leave',
          title: 'Down / Up at the note’s edge',
          keys: ['↓', '↑'],
          what: 'Down from the last row of a table that ends the note makes a plain line below it; Up from the header of one that starts the note makes one above. An empty last line is never saved.',
          scene: 'table-leave',
          since: 12,
        },
        {
          id: 'table-join',
          title: 'Backspace after a table',
          keys: ['⌫'],
          what: 'At the start of the line right after a table, joins its words into the table’s last cell instead of selecting the whole table.',
          scene: 'table-join',
          since: 12,
        },
        {
          id: 'table-tools',
          title: 'Table toolbar, Delete & Prettify',
          commands: ['table-column-delete', 'table-delete', 'table-prettify'],
          keys: ['Toolbar'],
          what: 'A table shows its own tools while the caret is in it: column alignment, a row, a column, and away. Prettify lines up CJK and ASCII columns in source.',
          scene: 'table-tools',
        },
      ],
    },
    {
      id: 'finding',
      title: 'Finding your way',
      lead: 'Jump to any note, heading, tag, command or match without taking your hands off the keyboard.',
      entries: [
        {
          id: 'quick-open',
          title: 'Quick Open',
          commands: ['quick-open'],
          aliases: ['quick-open-typora', 'quick-open-period'],
          what: 'Quick open. Tab cycles names, folders and the words inside notes; pressing it again opens straight into names.',
          scene: 'win-quick-open',
          tryIt: 'quick-open',
        },
        {
          id: 'quick-preview',
          title: 'Quick Open preview & source',
          keys: [`${alt(mac)}E`, `${alt(mac)}[`, `${alt(mac)}]`],
          what: 'Quick open’s preview shows the note as the page shows it, or its source, every line numbered. Move the divider with the bracket keys or drag it; double-click resets it.',
          scene: 'win-quick-preview',
          since: 9,
          tryIt: 'quick-open',
        },
        {
          id: 'quick-open-tips',
          title: 'Quick Open queries & creation',
          keys: ['type:', 'scope:', '/ or ~/', `${shift(mac)}↩`],
          what: 'Match words in any order, narrow with type:content or scope:folder, paste any full path from disk, or press Shift+Enter on an unmatched name to create a note or folder.',
          scene: 'win-quick-open',
          since: 6,
          tryIt: 'quick-open',
        },
        {
          id: 'command-palette',
          title: 'Command Palette',
          commands: ['command-palette'],
          what: 'The command palette: every command in the menus, by name or by its menu, with its current key.',
          scene: 'win-palette',
          since: 6,
          tryIt: 'palette',
        },
        {
          id: 'rail-files',
          title: 'Show Files',
          commands: ['toggle-sidebar'],
          aliases: ['toggle-sidebar-legacy'],
          what: 'Show the file tree, or hide the rail when Files is already in front.',
          scene: 'win-rail',
          since: 11,
        },
        {
          id: 'rail-outline',
          title: 'Show Outline',
          commands: ['toggle-outline'],
          aliases: ['toggle-outline-typora'],
          what: 'The outline in the rail. If you came from Files, pressing the key a second time steps back to Files.',
          scene: 'win-rail',
          since: 11,
          tryIt: 'outline',
        },
        {
          id: 'rail-changes',
          title: 'Show Changes',
          commands: ['toggle-changes'],
          keys: ['1 2 3 4', '[ ]'],
          what: 'The rail’s Changes view, at four scopes: everything uncommitted, the staged part, the unstaged part, or what a commit did, stepping back through history with [ and ]. Rows show lines added and removed; pressing one opens it with its diff, whose bar switches scope too.',
          needs: 'The folder is in git.',
          scene: 'win-rail',
          since: 13,
          tryIt: 'changes',
        },
        {
          id: 'rail-note-info',
          title: 'Note Info',
          commands: ['toggle-note-info'],
          what: 'Show or hide Note Info on the right (History, Properties, Related, Activity).',
          scene: 'win-note-info',
          since: 11,
          tryIt: 'note-info',
        },
        {
          id: 'quick-outline',
          title: 'Go to Heading',
          commands: ['quick-outline'],
          keys: ['#'],
          what: 'Go to Heading over the page, or type # in Quick Open: lands on the current section and filters headings with ancestor context without changing the rail.',
          scene: 'win-quick-outline',
          since: 11,
          tryIt: 'quick-outline',
        },
        {
          id: 'search-content',
          title: 'Find in Notes',
          commands: ['search-content'],
          what: 'Search the whole vault from the rail, and keep the results while you read.',
          scene: 'win-search',
          tryIt: 'search',
        },
        {
          id: 'find-in-note',
          title: 'Find & Replace in the note',
          commands: ['find', 'find-next', 'find-previous', 'find-replace'],
          what: 'Find brings each match into view as you type and as Enter, Next and Previous step through them, with Replace when needed.',
          scene: 'win-find',
          since: 7,
        },
        {
          id: 'navigate-trail',
          title: 'Back & Forward',
          commands: ['navigate-back', 'navigate-forward'],
          keys: mac ? ['Two fingers ← →'] : undefined,
          what: 'Back and forward along the notes you have read, with status-bar trail marks. On a Mac trackpad, swipe with two fingers as in a browser.',
          scene: 'win-trail',
          since: 11,
        },
        {
          id: 'browse-tags',
          title: 'Browse Tags',
          commands: ['browse-tags'],
          what: 'Browse tags, most used first, with the notes of the tag under the cursor beside them. Right goes to the notes; Left comes back.',
          scene: 'win-tags',
          since: 8,
        },
        {
          id: 'wiki-links',
          title: 'Wiki links',
          keys: ['[['],
          what: 'Typing two brackets asks which note you mean and writes the link where they are. Inside tables, [[target|label]] stays in one cell.',
          scene: 'page-wiki-link',
        },
        {
          id: 'sheet-width',
          title: 'Page & sheet width',
          commands: ['narrow', 'widen'],
          what: 'Narrow or widen the page column while writing, or step Quick Open, this guide, Browse Tags and the command palette through four widths.',
          scene: 'page-width',
          since: 10,
        },
      ],
    },
    {
      id: 'writing',
      title: 'Writing & formatting',
      lead: 'Headings, blocks, marks, selection and moving lines without reaching for the mouse.',
      entries: [
        {
          id: 'headings',
          title: 'Headings & Paragraph',
          commands: ['block-heading-1', 'block-heading-2', 'block-heading-3', 'block-heading-4', 'block-heading-5', 'block-heading-6', 'block-paragraph'],
          what: 'Turn the current block into Heading 1 through 6, or back into a plain paragraph.',
          scene: 'page-headings',
        },
        {
          id: 'heading-step',
          title: 'Raise or lower heading',
          commands: ['block-heading-up', 'block-heading-down'],
          what: 'Raise or lower the heading level one step at a time.',
          scene: 'page-headings',
        },
        {
          id: 'move-block',
          title: 'Move Up & Move Down',
          commands: ['move-up', 'move-down'],
          what: 'Move the block, the list item, the line inside a code fence, or the table row past its neighbour.',
          scene: 'page-move-block',
        },
        {
          id: 'blocks',
          title: 'Code, Math, Quote & Rule',
          commands: ['block-code', 'block-math', 'block-quote', 'block-rule'],
          what: 'Insert or turn the block into Code Fences, a Math Block, a Quote, or a Horizontal Line.',
          scene: 'page-blocks',
        },
        {
          id: 'lists',
          title: 'Lists & Tasks',
          commands: ['block-ordered-list', 'block-bullet-list', 'block-task-list', 'task-toggle'],
          what: 'Start an ordered, unordered or task list, and toggle a task’s checkbox from anywhere on the line.',
          scene: 'page-blocks',
        },
        {
          id: 'marks',
          title: 'Inline marks & links',
          commands: ['mark-strong', 'mark-emphasis', 'mark-underline', 'mark-code', 'mark-strike', 'mark-highlight', 'mark-math', 'insert-link', 'clear-format'],
          what: 'Strong, Emphasis, Underline, Code, Strike, Highlight, Inline Math, Hyperlink and Clear Format, on Typora’s keys.',
          scene: 'page-marks',
          since: 6,
        },
        {
          id: 'selection',
          title: 'Select Word, Line, Scope & All',
          commands: ['select-word', 'select-line', 'select-scope', 'select-all', 'jump-to-selection'],
          what: 'Select the word, the line, the styled run (like the whole bold phrase), or the whole note, and jump back to the caret after scrolling away.',
          scene: 'page-select',
        },
        {
          id: 'clipboard',
          title: 'Undo, Redo, Copy & Paste Plain',
          commands: ['undo', 'redo', 'copy-as-markdown', 'paste-plain'],
          what: 'Undo and Redo, copy a selection as raw Markdown, or paste plain text read as Markdown.',
        },
        {
          id: 'code-tab',
          title: 'Tab in code & lists',
          keys: ['⇥', `${shift(mac)}⇥`],
          what: 'Indent or outdent selected lines in a code block (keeping the block’s own 2-space, 4-space or tab step) or indent and outdent a list item.',
          scene: 'page-code-tab',
          since: 11,
        },
        {
          id: 'smart-undo',
          title: 'Undo smart punctuation',
          keys: ['⌫'],
          what: 'Straight after a smart quote, dash or ellipsis is put in, Backspace gives back what you typed. Settings → Markdown turns each one off.',
          scene: 'page-smart-undo',
          since: 5,
        },
        {
          id: 'pandoc-math',
          title: 'Prices vs inline maths',
          keys: ['$8,000 - $50,000', '$x$'],
          what: 'Prices stay text and $x$ is maths: one dollar opens maths only before a non-space and closes it only after one, as in Pandoc. Tildes across Chinese punctuation stay ranges.',
          scene: 'page-math',
          since: 6,
        },
        {
          id: 'blank-lines',
          title: 'Blank lines & exact source',
          keys: ['↩ ↩'],
          what: 'Empty lines between two blocks are blank lines in the file, one each. Untouched blocks save byte for byte.',
          scene: 'page-blank-lines',
          since: 7,
        },
        {
          id: 'context-and-wrap',
          title: 'Right-click & code wrap',
          keys: ['Right-click', 'Wrap'],
          what: 'Right-click offers Format, Paragraph, Insert and Copy as Markdown. Long lines in a code block wrap under their one line number; Wrap in the corner toggles it.',
          since: 8,
        },
        {
          id: 'github-html',
          title: 'Collapsible sections, GitHub’s way',
          keys: ['<details>', `${alt(mac)}click edits`, '```math'],
          what: 'A <details> written around Markdown folds on the page, closed unless the file says open; its summary opens it, a search opens it, and right-click writes open into the file. A centred <div> centres what it holds, a ```math fence is typeset, and a <picture> shows its dark source in the dark theme.',
          since: 13,
        },
      ],
    },
    {
      id: 'views',
      title: 'Views & reading modes',
      lead: 'Inspect raw Markdown, quiet the page, or scale the typography.',
      entries: [
        {
          id: 'source-mode',
          title: 'Source Code Mode',
          commands: ['source-code-mode'],
          what: 'Show the whole note as the exact Markdown text it is saved as. The caret stays on the same character, at the same height on the page, going in and coming back.',
          scene: 'page-source-mode',
          since: 13,
        },
        {
          id: 'block-source',
          title: 'Toggle Block Source',
          commands: ['toggle-source'],
          what: 'Show just the block under the caret as its Markdown in a ruled band, and press again to render it back.',
          scene: 'page-block-source',
          since: 7,
        },
        {
          id: 'focus-typewriter',
          title: 'Focus & Typewriter Mode',
          commands: ['toggle-focus-mode', 'toggle-typewriter'],
          what: 'Focus Mode dims everything except the current paragraph; Typewriter Mode keeps the line you are writing centred.',
          scene: 'page-focus',
          since: 6,
        },
        {
          id: 'zoom',
          title: 'Zoom In, Out & Actual Size',
          commands: ['text-larger', 'text-smaller', 'text-default'],
          aliases: ['text-larger-plus'],
          what: 'Zoom the note in or out as a browser does, and return to the text size set in Settings.',
          scene: 'page-zoom',
        },
        {
          id: 'dev-console',
          title: 'Developer Console',
          commands: ['toggle-debug-console'],
          what: 'Inspect diagram errors, Mermaid diagnostics and logs when a chart or plugin misbehaves.',
          since: 11,
        },
      ],
    },
    {
      id: 'files',
      title: 'Files, tabs & settings',
      lead: 'Create, open, save, reopen and configure.',
      entries: [
        {
          id: 'file-removed',
          title: 'A note deleted on disk',
          keys: ['Restore', 'Discard', `${shift(mac)}${mod('T', mac)}`],
          what: 'When another program deletes an open note, its name is struck through and you choose: Restore writes it back, Save a copy puts it elsewhere, Discard lets it go with Undo, and Reopen Closed File brings it back later in the session.',
          since: 13,
        },
        {
          id: 'new-file-folder',
          title: 'New Note & New Folder',
          commands: ['new-file', 'new-folder'],
          what: 'Create a new note or a new folder beside the note in front, named directly on its tree row.',
          scene: 'win-files',
          since: 5,
        },
        {
          id: 'open-save',
          title: 'Open, Save & Save a Copy',
          commands: ['open-dialog', 'open-folder', 'save', 'save-as'],
          what: 'Open a single note or a whole folder, save explicitly with a subtle confirmation toast, or save a copy elsewhere.',
          scene: 'win-files',
        },
        {
          id: 'tabs-close-reopen',
          title: 'Close Tab & Reopen Closed File',
          commands: ['close-tab', 'reopen-closed'],
          what: 'Close the active note tab, or reopen the note closed most recently, back at the paragraph you were reading.',
          scene: 'win-files',
        },
        {
          id: 'reload-reveal-print',
          title: 'Reload, Refresh, Reveal & Print',
          commands: ['reload-from-disk', 'refresh-folder', 'reveal-document', 'print'],
          what: 'Reload the note from disk, refresh the folder tree, reveal the file in Finder or Explorer, or print.',
        },
        {
          id: 'settings-and-guide',
          title: 'Settings & What Noto Can Do',
          commands: ['settings', 'shortcuts'],
          what: 'Open Settings (including Shortcuts, where every key can be moved or switched off) or open this guide.',
        },
      ],
    },
    {
      id: 'note-info',
      title: 'Note Info, beside the page',
      lead: 'Commit history, passage blame, frontmatter and reading activity beside the note.',
      entries: [
        {
          id: 'get-info',
          title: 'Get Info & Timeline',
          keys: ['Get Info', 'Earlier · date'],
          what: 'Right-click a note, or View → Note Info: its timeline of commits and reads, and tabs for History, Properties, Related and Activity. Press the left end of the axis for commits older than a year.',
          scene: 'win-note-info',
          since: 3,
          tryIt: 'note-info',
        },
        {
          id: 'note-history',
          title: 'History & Restore',
          keys: ['History', '[', ']'],
          what: 'Every commit that touched the note, through renames. Press one for the diff; [ and ] step through, Restore This Version takes it back as one edit Undo reverses.',
          needs: 'The folder is in git.',
          scene: 'win-history',
          since: 2,
          tryIt: 'note-history',
        },
        {
          id: 'passage-history',
          title: 'History of This Passage',
          keys: ['Right-click'],
          what: 'History of This Passage, on a paragraph: only the commits that changed those lines, followed where they moved.',
          needs: 'The folder is in git.',
          scene: 'win-history',
          since: 2,
        },
        {
          id: 'note-properties',
          title: 'Properties',
          keys: ['Properties'],
          what: 'The note’s frontmatter, its words, links and code, its first and last commit, and what the folder’s memory says it is.',
          scene: 'win-note-info',
          since: 2,
        },
      ],
    },
    {
      id: 'memory',
      title: "The folder's memory",
      lead: 'Local note graph, unlinked mentions, agent access and human-reviewed proposals.',
      entries: [
        {
          id: 'memory-related',
          title: 'Related',
          keys: ['Related'],
          what: 'The notes worth having in mind while writing this one, each with why: what links here, what it names without linking, what is read with it, what is about the same.',
          needs: 'The folder keeps memory (it has a .noto folder).',
          scene: 'win-memory',
          since: 2,
          tryIt: 'note-info',
        },
        {
          id: 'memory-ask',
          title: 'Ask the vault',
          keys: ['Ask the vault'],
          what: 'A question in words, at the top of Related, answered with the notes that matter and a few lines of each. Copy as Context gives the Markdown an agent gets.',
          needs: 'The folder keeps memory.',
          scene: 'win-memory',
          since: 2,
          tryIt: 'ask',
        },
        {
          id: 'memory-mentions',
          title: 'Unlinked mentions',
          keys: ['Dotted underline', `${alt(mac)}↩`],
          what: 'A name of another note you did not link. Rest on it, or press the keys with the caret in it: Link writes the link, Not This says no for good.',
          needs: 'The folder keeps memory.',
          scene: 'win-memory',
          since: 2,
        },
        {
          id: 'memory-review',
          title: 'Review queue',
          keys: ['Review', 'Y / N / S'],
          what: 'The rail’s queue: agents’ proposals in the diff view, links to moved notes to fix at once, names to link one by one with Y, N and S.',
          needs: 'The folder keeps memory.',
          scene: 'win-memory',
          since: 2,
          tryIt: 'review',
        },
        {
          id: 'folder-info',
          title: 'Get Info on a folder',
          keys: ['Get Info on a folder'],
          what: 'Right-click a folder: how many notes and broken links, the warmest, the newest commits, what is read most and what nothing links to.',
          scene: 'win-note-info',
          since: 2,
          tryIt: 'folder-info',
        },
        {
          id: 'memory-privacy',
          title: 'Folder privacy & agent keys',
          keys: ['Privacy', 'Settings → Memory', 'Agent hook'],
          what: 'Right-click a folder to mark it open, private or sealed. Settings → Memory manages agent keys, Claude Code / Codex setups, and the Copy Hook so external agent reads and edits show up in Activity.',
          needs: 'The folder keeps memory.',
          since: 2,
          tryIt: 'settings-memory',
        },
      ],
    },
    {
      id: 'tree',
      title: 'Moving notes & tree',
      lead: 'Organize deep vaults without breaking a single link.',
      entries: [
        {
          id: 'tree-collapse',
          title: 'Collapse Other Folders',
          commands: ['tree-collapse-all'],
          what: 'Collapse every other folder in the tree at once, keeping only the branch that holds the current note open and scrolled into view.',
          scene: 'win-tree-collapse',
          since: 11,
        },
        {
          id: 'tree-keyboard',
          title: 'Keyboard file tree',
          keys: ['↑ ↓ ← →', 'F2'],
          what: 'Walk the file tree from the keyboard: Right opens a folder, Left closes it or goes up, Home and End, F2 renames, and typing a name jumps to it.',
          scene: 'win-tree-collapse',
          since: 6,
        },
        {
          id: 'tree-drag',
          title: 'Drag, multi-select & Links follow',
          keys: ['Drag', `${mod('click', mac)}`, `${shift(mac)}click`],
          what: 'Drag one or several selected rows onto a folder or note. Rename or move anything and every link to it is rewritten automatically, with Undo.',
          scene: 'win-tree-drag',
          since: 2,
        },
        {
          id: 'tree-focus',
          title: 'Focus on a folder',
          commands: ['scope-whole-vault'],
          keys: [`${alt(mac)}click`],
          what: 'Focus the tree on a folder so it becomes the rail’s root with a bar above it to climb back up. Changes, Quick Open and Collapse Other Folders then work inside it; one key widens the view in front to the whole vault and back. Escape in the tree shows everything again.',
          scene: 'win-tree-focus',
          since: 4,
        },
        {
          id: 'tree-narrow',
          title: 'Deep folders in a narrow rail',
          keys: ['Rest on a name', 'File tree'],
          what: 'A long name truncates from the middle and shows whole on hover. Settings → Appearance switches between stacked folders and a folded trail row.',
          scene: 'win-tree-focus',
          since: 4,
        },
      ],
    },
    {
      id: 'media-vault',
      title: 'Pictures, diagrams & the vault',
      lead: 'Images, Mermaid 12 diagrams, themes, customizable shortcuts and local automation.',
      entries: [
        {
          id: 'insert-image',
          title: 'Insert & paste pictures (PicGo)',
          commands: ['insert-image'],
          keys: ['Paste'],
          what: 'Insert an image or paste one straight from the clipboard: filed beside the note, or uploaded through PicGo when the Images pane says so.',
        },
        {
          id: 'image-resize',
          title: 'Resize pictures',
          keys: ['Drag corner'],
          what: 'A picture’s corner resizes it, and the note keeps the zoom as Typora writes it.',
          scene: 'page-image-resize',
        },
        {
          id: 'diagrams',
          title: 'Mermaid, ELK, timeline & SVG',
          keys: ['```mermaid', '```timeline'],
          what: 'Mermaid 12 with ELK layout and semantic role classes, native timeline blocks, and SVG rendering. Diagram controls sit at the bottom right and auto-hide.',
          since: 11,
        },
        {
          id: 'rebind-shortcuts',
          title: 'Move or disable any shortcut',
          keys: ['Shortcuts'],
          what: 'Click any rebindable key chip here or in Settings → Shortcuts to record a new key, swap it with another command, turn it off, or put it back to default.',
          since: 12,
        },
        {
          id: 'about-noto',
          title: 'About, updates and what is new',
          commands: ['about', 'whats-new'],
          aliases: ['copy-version-info', 'report-problem', 'open-source-licenses', 'keyboard-shortcuts'],
          keys: ['Help menu'],
          what: 'About says which build this is, whether a newer one is out, and its licence and components. Noto checks once a day and answers in the window when you ask; What’s New lists each release from this guide, and Copy Version Info is ready for a problem report.',
          since: 14,
        },
        {
          id: 'app-icon',
          title: 'Choose the app icon',
          keys: ['Settings → Appearance'],
          what: 'The ribbon in ink and ember, indigo and coral, deep teal and sun, or a living gradient, on a light or dark tile or one that follows the theme. The Dock and the window take it at once.',
          since: 14,
        },
        {
          id: 'vault-extras',
          title: 'Themes, index blocks & remote control',
          keys: ['View menu', 'Themes', 'Remote'],
          what: 'Sort the tree from View, drop custom CSS into your themes folder, render generated index and Related Notes blocks cleanly, or enable local script remote control.',
        },
      ],
    },
  ];
}

/** Every entry across all chapters, in order. */
export function allGuideEntries(mac: boolean): GuideEntry[] {
  return guideChapters(mac).flatMap((chapter) => chapter.entries);
}

/** The guide entry that owns a given menu command id, or null. */
export function guideEntryForCommand(commandId: string, mac: boolean): GuideEntry | null {
  for (const entry of allGuideEntries(mac)) {
    if (entry.commands?.includes(commandId) || entry.aliases?.includes(commandId)) return entry;
  }
  return null;
}
