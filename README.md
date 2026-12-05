# Noto

**Edit the page. Keep the file.**

Noto is a Markdown editor that edits the rendered document and keeps the file
byte for byte. You type into headings, tables, task lists, math and fenced code
directly; there is no separate preview pane and no read-only source island that
you have to leave the document to edit. When you save, every block you did not
touch is written back exactly as it was found, including its line endings and
whatever whitespace it happened to have.

It runs on macOS, Windows and Linux, and it is built with TypeScript, Electron,
React and ProseMirror.

![Noto editing a note with a callout, a table, inline math, a fenced block and a task list, with the file rail open](docs/images/noto-light.png)

<details>
<summary>The same window in the dark theme, and a Chinese note</summary>

![Noto in the dark theme](docs/images/noto-dark.png)

![Noto editing a Chinese note](docs/images/noto-light-zh.png)

</details>

Downloads, guides and the project's direction live at
[roobli.github.io/Noto.docs](https://roobli.github.io/Noto.docs/).

## Around the window

The four states below come from the packaged build in the light theme.

| Quick open | Command palette |
| --- | --- |
| ![Quick open over the file rail with three cache notes in the results](docs/images/noto-quick-open.png) | ![The command palette listing export formats over a cache sizing note](docs/images/noto-command-palette.png) |

| Outline | Source mode |
| --- | --- |
| ![The outline in the rail beside a cache sizing note](docs/images/noto-outline.png) | ![The cache sizing note shown as Markdown source beside the file rail](docs/images/noto-source.png) |

## Project status

Noto is usable and under active development. The current formal release is
`v0.1.1` (19 November 2026), on the Stable channel; the first release outside
alpha was `v0.0.3`. Releases are unsigned by choice: macOS builds are ad-hoc signed and not
notarized, and the Windows installer is not code-signed.
Signing comes in a later release: an Apple Developer ID with notarization on
macOS and a code-signing certificate on Windows, and only then is in-app
install turned back on. See [RELEASING.md](RELEASING.md).
The honest summary of where it stands is worth reading before you depend on
it.

All three platforms are now verified the same way: the packaged application is
built and then driven through its real interface, and the whole suite of 440
end-to-end tests in 129 files runs on macOS, Windows and Linux on every pull
request, alongside 3,345 unit tests in 244 files. Windows was unproven until the run that proved it,
which is also the run that found two faults nobody could have read out of the
code: every plugin came up needing recovery because a durability step that
only POSIX has was being treated as a failure, and the remote control refused
the token its own Settings pane had shown, because the file's permissions
mean nothing there and the token was being replaced on every read.

Which is the honest summary: it is exercised most on macOS, where it is used
daily against a vault of about seven thousand notes, and the other two are
proven by machine rather than by living in them.

The performance story is likewise mixed rather than a clean win, and the
numbers are below.

## Download

Builds for macOS, Windows and Linux are on the
[releases page](https://github.com/roobli/Noto/releases). Each release carries
the downloads listed below. From the release after `v0.1.1`, each system
gets the form its users expect: a disk image on macOS, a setup wizard that lets
you choose the folder (or a portable zip) on Windows, and a deb, an rpm or an
AppImage on Linux. `v0.1.1` itself shipped zips for macOS and Squirrel's
`NotoSetup-<version>.exe` for Windows.

**First open:** `v0.1.1` is unsigned, so each OS warns once on a fresh
download. That is expected, not a broken build. On macOS, Gatekeeper blocks a
double-click on the first open; on Windows, SmartScreen asks once (*More info ->
Run anyway*). Follow [`docs/install.md`](docs/install.md) (short, per
platform).

On macOS 15 Sequoia and later, double-click Noto once, click **Done**, then
open **System Settings -> Privacy & Security** and click **Open Anyway**. Or:

```sh
xattr -cr /Applications/Noto.app && open /Applications/Noto.app
```

Right-click -> Open still works on macOS 14 and older.

Packaged builds can check GitHub Releases from **Settings -> Updates**. Stable
(default) follows formal releases only; Testing includes alphas. Until builds
are signed, a found update opens its download on the releases page instead of
installing itself, from the first release after `v0.0.3` (#329). See
[`docs/architecture/updates.md`](docs/architecture/updates.md).

| Platform | Download |
| --- | --- |
| macOS, Apple silicon | `Noto-<version>-macos-arm64.dmg`: open it and drag Noto to Applications |
| macOS, Intel | `Noto-<version>-macos-x64.dmg`: the same, for Intel Macs |
| Windows, x64 | `Noto-<version>-windows-x64-setup.exe`: the setup wizard |
| Windows, x64, portable | `Noto-<version>-windows-x64-portable.zip`: extract anywhere and run `Noto.exe` |
| Linux, Debian and Ubuntu, x64 | `noto_<version>_amd64.deb` |
| Linux, Fedora and openSUSE, x64 | `noto-<version>-1.x86_64.rpm` |
| Linux, any distribution, x64 | `Noto-<version>-linux-x86_64.AppImage` |

Each release also carries the macOS zips that the in-app updater reads.

## Getting started

You need Node 22 and pnpm 11. Newer Node majors are rejected on purpose, since
the packaging path is pinned to the runtime it was verified against.

```sh
pnpm install
node node_modules/electron/install.js   # see the note below
pnpm start
```

The second line fetches Electron's own binary. The published `electron` package
declares a `postinstall` script, but the copy pnpm 11 installs arrives without
a `scripts` field, so nothing runs it and `node_modules/electron/dist` never
appears. Without that directory, packaging fails and the app cannot launch.
`pnpm rebuild electron` does not help, because from pnpm's side there is no
build to run.

## Using it

Open a file with `Cmd+O`, or open a folder with `Cmd+Alt+Shift+O` to get the
workspace tree. `Cmd+P` (or `Cmd+.`) opens any note in it by name, and typing
`#` into an empty `Cmd+P` box (or pressing `Control+O`, `Ctrl+Shift+O` off
macOS) filters headings in the current note in place with ancestor breadcrumbs.
There is no tab bar: the status bar draws the way you came as a row of marks,
a ring for each note behind, a filled pill for the one in front and a fainter
ring for each note ahead, and back and forward slide the pill along them. The rail on the left holds Files and Outline, plus icon
toggles for Git Changes, Review and vault Search. The control at the top left
opens and closes the rail, and `Control+1` (`Cmd+Shift+L`), `Control+2`
(`Control+Cmd+1`) and `Control+3` open Files, Outline and Changes directly
(`Alt+1/2/3` on Windows and Linux), stepping straight back to Files when
pressed a second time; `Control+0` (`Alt+0`) toggles Note Info on the right,
and when the prose column leaves room on the right, resting the pointer on the
right-edge tick strip unveils a full-height scrollable outline without touching
the file tree. `Cmd+Alt+Left` and `Cmd+Alt+Right` go back and forward along the
notes you have read, and on a Mac trackpad so does a two-finger swipe, tracked
by macOS itself as in Safari. `Cmd+F` finds, `Cmd+Alt+F` finds and replaces, `Cmd+Shift+P`
opens the command palette, `Cmd+Alt+I` opens the read-only Developer Console,
and `Cmd+,` opens Settings (and closes it again), a full-page shell with
categories, where plugins are turned on under the Plugins section. On Windows
and Linux, read Control for Command.

The title bar carries the filename, centred over the page, and nothing else
that is not an action you can take right now: Save appears when there is
something to save and is absent when there is not. The gear is the single
Settings entry; Plugins is reached from Settings' left nav, not a second top-bar
icon. Beside the gear, `?` opens What Noto Can Do: every feature, where to find
it, a Show Me that goes there, and a dot on the button when something is new. What the chrome is for, and
why it is this quiet, is written down in
[`docs/design/chrome.md`](docs/design/chrome.md).

Settings carries the document's typography, shown on a small page at the top
of Appearance that follows each control as it moves, so text size, line height
and line width are yours to set rather than fixed: the width is a character count,
not a pixel width, so it holds as the size changes. Saving automatically is
there too, off by default and debounced against typing, and it refuses in
exactly the cases the Save button refuses. A custom stylesheet can be pointed at
any absolute path and wins over the built-in theme, so `:root { --accent: ... }`
is enough to retheme the app without editing it.

`Cmd+P` is quick open: type part of a note's name or its path and it ranks the
whole folder by how well it matches and by how often and how recently you open
it, so an empty box already shows the few notes you probably want. `Enter`
opens the note; `Alt+Enter` writes a `[[wiki link]]` to it at the caret instead.
Quick open is one page: the results on the left, and the highlighted note on
the right drawn as it reads in the editor, tables, math and diagrams included,
with a divider you can move. You can tell two notes with the same name apart
before opening either; in a narrow window the list takes the width alone.
Wiki links render inline wherever they appear, and `Cmd+click` follows one.

The links are decorations rather than a node type, so they cannot reach the
saved bytes: `[[a note]]` is ordinary text in the file, exactly as you typed it.

`Cmd+Shift+F` searches inside the notes rather than across their names, and
`Tab` switches between the two without leaving the box. A content result shows
the lines it was found on, and opening one lands on the match with the find bar
already carrying the query. The scan reads the folder on demand rather than
keeping an index: on a vault of 7,066 notes and 82.5 MB it takes about 1.3
seconds cold and 274 ms once the operating system has the files cached, which is
what the adaptive debounce is for.

The open folder names itself on the tree's first row; an ellipsis on that
row holds what acts on the folder: open another, reveal it in the file manager,
refresh, and the folders you opened before. `Cmd+Shift+R` reveals the current
note instead.

The tree fits the rail rather than scrolling sideways. When the open folders go
deep, each level steps in less, and a name that still does not fit is cut in
the middle, keeping its end; rest the pointer on it to read it whole. Settings ->
Appearance -> File tree chooses how the folders you are in stay in sight as the
tree scrolls, each held on its own row or folded into one trail row of names,
and whether a note shows its `.md`. Option-click a folder, or choose Focus on
This Folder from its menu, to make it the tree's root for a while; Escape shows
the whole folder again.

Drag a row onto a folder to move it, or onto a note to put it beside that note;
hold at the top or bottom edge to scroll, and over a closed folder to open it.
`Cmd`-click and `Shift`-click choose several rows to drag, move or trash
together. When Noto renames or moves a note or a folder, the links to it are
written again, each in the style it was written in, and the status line says
how many, with Undo.

After looking through a large folder, `Control+-` (`Alt+-` off macOS) or the
arrows beside the rail's search shut every folder except the ones holding the
note in front, and bring that note back into view; View -> Collapse Other
Folders does the same. A new note, from
`Cmd+N` or a folder's New Note, asks for its name on its own row at once, with
`Untitled` selected: type a name and press `Enter` to start writing in it, or
press `Escape` to keep the placeholder.

In a folder under git, the icon beside the rail's search, with a count, turns
the rail to Changes: only the notes that differ from the last commit, as one
short tree, each opened by a click and given the file tree's menu by a right
click. In a folder with a `.noto/` folder in it, Noto writes down each note you
bring to the front, and the note you followed a link from, one line each in
`.noto/events/`, for the [vault tools](https://github.com/roobli/vault) to read;
a folder without `.noto/` is never written to.

View -> Note Info (`Control+0` / `Alt+0`), or Get Info in a note's right-click menu in the tree, opens a
pane beside the page about the note in front: its folder and what git says
about it, a timeline of its commits, its History (every commit that touched
it, through renames, each opened in the diff view, where Older and Newer step
through them, Compare with Now sets one against the note as it stands, and
Restore This Version takes it back as an edit Undo reverses) and its
Properties (frontmatter, counts, dates, path). Commits that only rewrote a
tool's marked region, or changed a hundred files at once, are drawn quieter.
In a folder that keeps memory, Related lists what links to the note, what it
names without linking, what is read with it and what is about the same thing,
and Activity says who read it, what led there, which agents wrote it and
which may not read it; a folder without memory is offered it, with what would be written said
first, and a folder whose memory runs scripts runs none until they are
allowed.

Review, a page in the rail beside Changes, is the folder's queue: what agents
proposed, opened file by file in the diff view to accept or reject, and what
the tools found (links to notes that moved, fixed all at once; names a note
uses without linking, gone through one at a time with Y, N and S). What it
writes shows up in Changes to be committed as usual, Undo takes the last
write back, and a note with unsaved edits is left alone.

Settings -> Memory says which agents may read the folder and what they may
do; Add an Agent gives one a key, shown once with a setup to paste for
Claude Code or Codex, and Take Key Back stops it at its next request. Copy
Hook for Claude Code gives Claude Code a hook that says which notes it read and
wrote with its own tools, so its edits are named as its own rather than
counted as yours. A
folder's right-click menu sets it open, private or sealed.

`Cmd+/` opens Source Code Mode: the whole note as the Markdown it is saved as,
the way Typora's Command-slash does. `Cmd+Alt+/` still toggles source for the
single block under the caret, which is the escape hatch when you want to fix
one paragraph, one table or one fence without leaving the rest rendered.

Markdown input rules work as you type: `#` for a heading, `-` for a list,
`` ``` `` for a code fence. Inside code fences and Source Code Mode, `Tab` and
`Shift+Tab` batch-indent and outdent selected lines in the block's own style.
Mermaid 12 diagrams (with bundled ELK for subgraph architectures, theme-derived
semantic roles such as `:::core` and `:::store`, ER tables, block grids,
directory trees and `xychart-beta` plots) and Typora-compatible `timeline`,
`flow` and `sequence` fences render inline in a zero-privilege frame, follow
document zoom, fit wide diagrams into view by default, and open in a
pan-and-zoom `Full view` stage on `Option/Alt+click`. The syntax markers for the
block you are editing appear while you are in it and fold away when you leave,
so the document stays readable without hiding what it is made of.

## Byte-exact saving

This is the property the rest of the design is arranged around. Most editors
that render Markdown round-trip it through a serializer, so opening and saving
a file rewrites parts of it you never touched: a list marker changes, emphasis
switches from `_` to `*`, a table's padding is normalized, trailing whitespace
disappears.

Noto parses the file into blocks, records the exact source bytes of each one
along with its origin and hash, and on save writes back the recorded bytes for
every block that was not edited. Only blocks you actually changed are
serialized. A document you open and save without touching is identical to the
byte.

The same block record is what detects an external change: if the file on disk
no longer matches what was accepted, the save is refused and you are offered a
copy rather than an overwrite.

## Performance

Measured by the [benchmark workflow](.github/workflows/bench.yml) on the
packaged release build of `v0.1.1`, 19 November 2026, on a
GitHub-hosted `macos-15` runner, a virtual Apple silicon Mac. It opens four
generated documents through the workspace, the way the menu or the file tree
does, types in the middle of each and saves. Open and save are timed by the
harness driving the app; a keystroke inside the page, from the edit to the
next frame; idle lag is the longest main-thread stall after typing stops.
Median of three runs;
[the run](https://github.com/roobli/Noto/actions/runs/44548215284).

| document |     bytes | blocks |     open | keystroke | idle lag |   save |
| -------- | --------: | -----: | -------: | --------: | -------: | -----: |
| small    |    66,061 |    338 |   321 ms |   14.3 ms |    29 ms | 243 ms |
| medium   |   524,952 |  2,742 |   722 ms |   10.2 ms |    22 ms | 248 ms |
| large    | 2,097,661 | 10,982 | 1,016 ms |   14.7 ms |    29 ms | 268 ms |
| huge     | 8,389,427 | 43,970 | 3,133 ms |   30 ms   |    48 ms | 630 ms |

Up to 2 MB a note opens in about a second, a keystroke stays inside one
60 Hz frame, and a save takes about a quarter of a second. At 8 MB opening takes
about three seconds, a keystroke about two frames, and a save under two thirds
of a second. These are slower than the `v0.0.4` run on `macos-14`
([run](https://github.com/roobli/Noto/actions/runs/41792551432)), which opened
the 8 MB note in 884 ms. Two things changed at once: GitHub retired `macos-14`
on 2 November, so every run since is on a different runner image, and
`0.1.0` and `0.1.1` draw more of the page as Typora does (formulas, pictures,
timelines, wide tables, emoji and coloured words), which is more work per
block. The two have not been measured apart. On 29 September the same 8 MB document took ten seconds
to open, 86 ms a keystroke and three seconds to save
([that run](https://github.com/roobli/Noto/actions/runs/36566313564)).

These are runs on a shared virtual machine, and two runs of one build have
differed by up to 41%, so compare them only with other runs of the workflow.
Every tag gets the same run, so a release's numbers are in its run summary.
Method, corpus, profiles and the history of each fix are in
[`docs/performance/measurements.md`](docs/performance/measurements.md).

### Against Typora, 31 August 2026

Measured on a desk Mac with a clock inside each application, and with the
parser Noto used before `@roobli/md` became the default in
`v0.0.2-alpha.112`. It has not been repeated with the current engine, which
needs a Mac with Typora installed.

| document |     bytes | Noto      | Typora       |
| -------- | --------: | --------- | ------------ |
| small    |    66,061 | 268 ms    | 282 ms       |
| medium   |   524,952 | 903 ms    | 343 ms       |
| large    | 2,097,661 | 4,017 ms  | never loaded |
| huge     | 8,389,427 | 22,467 ms | never loaded |

At 66 KB the two were level. At 525 KB Typora was 2.6 times faster. At 2 MB and
above Typora did not load the document at all: its editor still reported an
empty document after three minutes, which was checked three separate ways
before being written down.

## Plugins

Plugins are explicit: each one declares the capabilities it wants, and the main
process brokers every one of them. A renderer plugin can decorate or transform
the document only if it asked for that; a service plugin gets a filesystem
grant scoped to a path, revocable, and denied everywhere else. Nothing is
ambient.

Eight plugins ship in the build, and Plugin Center installs more from a
folder, from a GitHub repository or from a marketplace
([`roobli/noto-plugins`](https://github.com/roobli/noto-plugins) by default);
those run sandboxed unless you trust one fully. Title Shift promotes and demotes heading
levels, and Markdown Padding applies CJK spacing rules; both are ports of the
author's Typora plugins. Sidenotes draws `<span class="sidenote">` notes in the
margin and writes new ones there, Changes lists the notes changed since the
last commit as a page in the rail, the first plugin to use a slot outside the
editor, History fills the Note Info pane with a note's commits and
properties, and Memory adds Related and Activity from the vault's index and
the Review page in the rail. Semantic Focus and Fixture Reader are bundled
examples, one per runtime kind, kept so that a plugin author has a working
plugin of each shape to read and so the capability broker has something that
exercises it.

Writing one is described in [docs/plugins.md](docs/plugins.md), which also
says plainly where the model stops today: an installed plugin runs in a Web
Worker with no page, no app API and no network, a capability sandbox in the
editor's process rather than a process of its own. Theming, which needs no plugin at all, is one CSS file named in
Settings; [docs/theming.md](docs/theming.md) lists what it can reach.

## Building and verifying

```sh
pnpm verify          # typecheck and the unit suite
pnpm package:e2e     # package the variant the end-to-end suite drives
pnpm test:e2e        # run that suite against the packaged app
pnpm make:release    # installers for the host platform
```

`pnpm make:release` produces disk images and zips on macOS, a setup wizard and
a portable zip on Windows, and deb, rpm and AppImage packages on Linux: Forge
packages the app, and electron-builder wraps it (`electron-builder.yml`). Signing is read from the environment, so an
unsigned local build and a signed release build take the same path: set
`NOTO_APPLE_SIGNING_IDENTITY`, and `APPLE_ID`, `APPLE_PASSWORD` and
`APPLE_TEAM_ID` to notarize, or `WINDOWS_CERTIFICATE_FILE` and
`WINDOWS_CERTIFICATE_PASSWORD` on Windows. With none of them set the build
still succeeds and is simply unsigned, which is what a contributor without
certificates needs.

The two libraries Noto is built on, [`@roobli/md`](https://github.com/roobli/md)
for Markdown and [`@roobli/vault`](https://github.com/roobli/vault) for the
folder's memory, are pinned to a commit in `package.json` and compiled on
install, so a clean checkout builds without either repository beside it. To
work on one alongside Noto, point its entry at your checkout for a while
(`"@roobli/vault": "link:../vault"`), and pin it again to the pushed commit
before the change goes up.

The end-to-end suite runs against a packaged application rather than a
development server, because the things most likely to break in an Electron app
are exactly the things a development server does not exercise: the preload
bridge, the fuses, what is inside the asar, and the application menu.

On your own machine, run what a change touches: `pnpm typecheck`, the unit
files for the code you changed (`pnpm exec vitest run tests/unit/<file>`), and
the packaged specs for the feature (`pnpm package:e2e`, then
`pnpm exec playwright test tests/e2e/<spec>`). Packaging takes about five
seconds. The whole packaged suite is the slow part: each test launches the app,
so the full run holds a core and up to a gigabyte of memory for several
minutes. Leave that sweep to CI, which runs it on macOS, Windows and Linux for
every pull request; a draft pull request is enough to start it. The unit suite
uses a quarter of the cores outside CI (`vitest.config.mts`), which finishes
within a few seconds of using all of them.

## How it is put together

The main process owns the file: reading, block records, saving, recovery, the
workspace, recent files and settings. The renderer owns the editor and never
touches the filesystem. A separate service process handles plugin filesystem
access, so a plugin's file reads are not running inside the window. The preload
bridge exposes seven narrow, versioned APIs and validates every message on both
sides.

The Markdown pipeline runs on `@roobli/md` with GFM, math and frontmatter
(micromark/mdast still supply dialect enrichment and serialization), mapped onto a
ProseMirror schema that keeps each block's original source alongside its
rendered form. That mapping is what makes both byte-exact saving and per-block
source mode possible from one representation.

Further reading lives in `docs/`: the performance measurements, the Linux
verification record, and a review of what the release build asks the operating
system for.

## License

AGPL-3.0-only. See [LICENSE](LICENSE).

Third-party dependency licenses are inventoried in
`resources/provenance/THIRD_PARTY_NOTICES.md`, regenerated with
`pnpm license:inventory`.

Typora is a behavior reference only. Noto contains no Typora code, markup,
assets, strings, themes or private protocols.
