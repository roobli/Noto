# The chrome

What surrounds the document, and why it is shaped this way. The document itself
is specified by the editor stylesheet; this covers the title bar, the rail, the
the Recent strip, the status line and Settings.

## Who this is for

One person, in the app for hours a day, writing and reading long technical notes
in Chinese with English code identifiers, inside a folder tree that is four
levels deep and has a few thousand files in it. That single fact settles most of
what follows: the more hours a day someone spends in a tool, the less decoration
it should carry and the more precision it needs. Beauty buys tolerance on first
contact and that credit does not renew. Everything here is judged by whether it
still reads well in month three.

Typora is the reference for how little chrome a writing surface needs. It is not
a reference for what Noto does, which includes a Recent strip, a plugin tier
and Settings Typora does not have.

## The one idea

**The only thing the chrome marks is where you are.** A terracotta spine, two
pixels wide, on the left edge of the current thing: the current file in the
tree, the current heading in the outline, the current block in the document.
Same colour, same width, same meaning, three places.

Everything else in the chrome is ink, muted, or hairline. No filled accent
buttons, no accent underlines on tabs, no accent borders around toggles. The
previous build spent the accent on nine unrelated things at once, which is why
none of them read as important.

Remove the spine and the app is still completely usable. That is the test an
accent has to pass.

## Layers

The chassis is editorial: a serif measure of 60 to 75 characters, generous
leading, one spacing scale, near-zero motion. The evidence is the Markdown
document, which occupies the whole canvas and needs no help. The accent is the
spine, and it is under five percent of any viewport.

## Title bar

32 pixels in the stylesheet (the prose once said 38). It carries identity, not
actions. The same restraint on every platform: one gear for Settings, Save only
when dirty, no second Plugins entry, no menu-echo buttons.

The bar has no ground of its own. The rail is a column from the top of the
window to the bottom, as a Typora or Finder sidebar is, and the bar lies across
it: above the rail the rail's ground shows, above the page the page's, and the
divide between them runs floor to ceiling. On macOS that puts the traffic
lights on the rail's head, the one place native buttons look like they belong.
A bar painted across the whole width (2026-09) put them on a band that belonged
to neither column, and the left edge read as two stacked grounds. The rail
toggle and the trail sit just right of the lights and hold that place whether
the rail is open or closed, so opening it moves nothing under the pointer.

The filename sits in the optical centre of the page at 13px in `--muted`, with
the unsaved dot beside it: over the window with the rail closed, to the rail's
right while it takes a column, as Typora centres its title over the editor.
The bar is three columns, the two control groups and the identity between
them, with the side columns kept equal while both fit. When the window is too
narrow for that, the identity gives up the width: the folder before the name is
cut short with an ellipsis, the name stays whole, and neither runs under the
controls on either side.

### System buttons and the menu — avoid them, do not merely clear them

The custom title bar is first-class on every OS. Platform chrome differs; the
product chrome does not.

| Platform | BrowserWindow | Where system buttons sit | What the renderer reserves |
| --- | --- | --- | --- |
| macOS | `titleBarStyle: 'hiddenInset'` + `trafficLightPosition` | Traffic lights on the rail's head, or the page's top left with the rail closed | `.title-left` starts 70px in, so the rail toggle and trail sit to their right, never under them, in the same place open or closed |
| Windows | `titleBarStyle: 'hidden'` + `titleBarOverlay` (height 32, paper/ink) | Caption buttons in the Window Controls Overlay on the right | `padding-right` from `env(titlebar-area-*)` (fallback ~138px) so Settings and Save are never under them |
| Linux | Same as Windows | Same overlay contract where the WM cooperates | Same right-edge reservation |

Traffic-light avoidance is macOS-only. On Windows and Linux the equivalent duty
is caption-button avoidance on the right. Drag lives on the bar
(`-webkit-app-region: drag`); controls opt out with `no-drag`. Matching Mac
restraint means the bar still does not grow extra icons to "use the space"
beside the system buttons.

On Windows and Linux the application menu is a separate menu bar (File / Edit /
…). The title bar must not grow a second Open, Find, Plugins, or Theme control
just because those items also exist in the menu — that is clutter, and it is how
the old six-button toolbar came back. Menu items stay in the menu; the title bar
keeps the short set below.

Icons only, at 26×26 with a 15px stroke glyph, `--muted` at rest, `--ink` on
hover, `--accent` while the surface they open is open. No borders. No fills. No
labels. Six bordered text buttons in a row is a toolbar from 2005 and it competed
with the document on every screen.

What is on it: the rail toggle, then back and forward, on the left; Settings
(the gear) and save on the right. Plugins are reached from Settings' left nav,
not a second top-bar icon — both used to open the same shell with different
default sections, which read as two modals. Back and forward walk the trail, three
notes each way, from the author's plugin of that name, and they fade rather
than vanish when there is nowhere to go, so the pair keeps its place. The
filename in the centre is preceded by the folder the note is in, and only
that folder, since a title bar is not the place to read a six-level path in
full. It is centred over the page, not over everything right of the rail:
Note Info takes a column of the title bar as it takes one of the window, so
the name moves with the page when Note Info opens. Beside the gear, `?` opens
What Noto Can Do, the guide, with a dot on it when something is new since it
was last opened. What is not on it, and where it went instead:

| Was a button | Now |
| --- | --- |
| Open… | File menu, the empty state, the tree |
| Outline | A tab inside the rail |
| Theme | Settings, under Appearance |
| Find | `Cmd+F` and the Edit menu |

**Save appears only when there is something to save.** A permanently greyed Save
is noise in a window that is saved almost all of the time, and it says nothing
when it finally lights up. The dot on the filename is the state; the icon is the
action, and it arrives with the state.

The state word itself (`Opened`, `Unsaved changes`, `Saved`) stays in the DOM as
a live region for assistive technology and is not drawn. Sighted users get the
dot. Exceptional states are not whispered here at all: they take the alert.

## Rail

One region on the left, 240px, holding Files and Outline by default rather than
three panels. Links (backlinks, outbound wiki links, related notes from the
vault graph) is opt-in from Settings → Appearance → Links in the rail, so a
fresh install reads as a writing editor rather than an Obsidian foyer. The
previous build opened Files and Outline as separate columns, so asking for both
spent 470 pixels of a 1280 pixel window on navigation.

The header is the words that are on (`Files`, `Outline`, and `Links` when
enabled), with a 1.5px rule that slides between them in 180ms. Not a bordered
segmented control: that is a component out of a kit, it repeats the panel
border it already sits inside, and its filled half becomes the second heaviest
thing in the rail. The rule moves because moving is what says the views are one
control and that you went from one to another. It is positioned by a custom
property the current view sets, so nothing is measured after paint and the
first frame is never in the wrong place.

The rail toggle in the title bar opens and closes the region; the menu items
open it on the view they name. At the right of the labels sits a search glyph
that opens in-rail content search (`Cmd+Shift+F`): a vault is entered by search
as often as by browsing, and the hand on the mouse should not have to reach for
the keyboard to do it.

`Cmd+]` and `Cmd+[` walk the page width through three modes, default, wide and
full, in a ring. Each mode is a share of the canvas beside the rail with a
ceiling: the reading column up to 860px, which is the width of Typora's page;
78% held between 1000px and 1180px, for code that runs past the column; and
everything beside the rail up to 1680px. The share is taken from the canvas
rather than the window, so the rail is already subtracted, and every mode is at
most the canvas less its gutters. The document therefore never scrolls
sideways, whatever the mode and however narrow the window; a code block that
is wider than the column scrolls inside its own box. The numbers and the ring
are the author's `wider` plugin for Typora, ported.

Its width is dragged from the right edge and remembered as a pixel width, not
as a fraction that reflows while you type. The live drag ceiling is
`floor(windowWidth × 0.35)` (minimum 190): wide enough for a six-level vault,
narrow enough that the rail cannot eat the canvas on a small window. A stored
width that outgrows a later, narrower window is clamped when applied, not left
to shove the document aside. `SETTING_RANGES.railWidth.max` is only a soft
absolute for persistence when no window width is known — not the hard drag
cap. That vault is the case that settles the floor: at six levels the indent
alone spends seventy pixels before the first character of a name, and at the
old fixed 248 five sibling folders all read `Done_TaskGro...`, which is a tree
that has stopped answering the only question it exists to answer. The drag
target is 7px wide because a 1px border is not something anyone can hit, and
arrow keys move it too, because a control that only takes a pointer is a
control some people do not have.

The width follows the pointer through a custom property written straight to the
element, and the setting is written once on release. Routing every pointer move
through React state and a settings round trip puts that whole path between the
pointer and the edge it is dragging, which is the lag that makes a resize feel
broken.

Tree rows are 32px (`--tree-row`), matching Typora's measured sidebar row so sticky offsets stay in step. No background
at rest, `--raised` on hover, and the current file gets a tint plus the spine.
The folder itself is the first row, set in ink at weight 600 with nothing to
press, and the first level hangs from it the way every deeper level hangs from
its parent: a tree whose lines began one level down read as a list with a tree
inside it. The path to the current file is sticky, which is the rule measured
from the author's own Typora theme rather than the one first guessed: each open
ancestor of the current file holds a row below its parent while its contents
scroll past, and the file's own row holds beneath them, so the top of the rail
always reads as where the file you are in lives. Other open folders scroll like
anything else, and so does the folder's own row. A stuck row spans the whole
rail, flush against the top of the scrollport, with a rule beneath it and the
corner of its own branch drawn on the row itself: as an indented box it left
the stems of every level to its left sliding past in the open, which read as
light leaking through the stack. The tree tells a stuck row from one merely
resting in place by how far the browser has displaced it from its own node.

The branch to the current file is lit. Each level on the way down draws its
stem in the accent as far as the child on the path, and the arms to those
children and to the file are in the accent too. This is the second of the
author's four guide-line schemes, "one stroke, current branch lit", and it
answers the one question a tree is asked, which branch am I in, without an
element of its own: the tree sets the lit length on each level and the
stylesheet stacks the accent stem over the quiet one.

A branch can only light up to a row that is there, so the tree opens to the
current file. A note opened from the shell, from quick open or through a link
has every folder between the root and itself expanded and loaded, and its row
is brought into view once, the first time it exists. After that the rail is
the reader's: a folder they close on the path stays closed until the file
changes, and a folder opening elsewhere never moves the rail.

The tree is set in the body serif, as Typora's sidebar is: the rail reads as
part of the page it navigates, not as a panel from another program. Folder
glyphs are filled shapes, files are outlines, and the two labels over the
tree are set as Typora sets its sidebar heading, in small capitals with no
indicator.

The tree is as wide as the rail and never scrolls sideways. It used to, the
way Typora's does, with the twisty and glyph pinned while names slid under
them; in a 1000px window a note six folders down then had about 19px for its
name, and a swipe put names under icons. Now the step per level gives up
width when the open tree is deep (30px down to 14px, `tree-fit.ts`), and a
name that still does not fit is cut in the middle, keeping its end: a start
it shares with its siblings goes first, a note's `.md` before that. A rest on
a cut row shows the whole name over the page. Settings, Appearance, File tree
chooses how the folders you are in stay in sight (a stack of held rows, or
one trail row) and whether notes show `.md`; Option-click or the row menu
makes a folder the tree's root.
Every row carries a glyph, a folder or a file, drawn inline in the title bar's
stroke style in the muted tier; they are what makes a column of names read as
files rather than as an outline, and a file row carries the twisty's width as
a spacer so the glyphs of one level line up.
The previous build drew a filled rounded rectangle in accent tint around the
current file and every open folder, so a third of the tree was orange.

### Connector lines

Both trees in the rail draw them, and they are the reason a deep tree is
readable at all: without them a four-level tree is a column of names at varying
indents and the eye has to measure pixels to see what belongs to what.

Three parts. Each level carries a 1px vertical stem as a background gradient, so
no positioning context is created and nothing is measured in script. Each row
draws a horizontal arm into that stem. The last row of a level draws a rounded
corner instead and masks the stem below it.

That last part is the whole difference. A tee on every row including the last
reads as a grid of ticks; a corner that closes the branch reads as a tree. The
technique is the one in the author's own Typora theme, which draws the same
three parts with inline SVG; here the markup is ours, so borders and a
`border-bottom-left-radius` do it without the data URIs.

Indent is 13px per level, and every row carries its full name as a tooltip,
because past four levels some names truncate at any rail width worth having.

The line colour is `--tree-line`, an ink or paper wash at 14 to 18 percent. Low
enough that a deep tree reads as texture rather than as a diagram, which is the
difference between a guide and a schematic.

### Indicators are bars, not inset shadows

`box-shadow: inset 2px 0 0` on a element with a border radius follows that
radius: it comes out thick in the middle and pinched to nothing at both ends, a
crescent rather than a bar. Every "you are here" mark in the app is its own
absolutely positioned element with its own 1px radius and a 5px inset top and
bottom, so it is a straight bar with round caps and looks like a decision.

## The trail, in the status bar

There was a tab bar. It was a row of chrome across the top of every screen, the
loudest thing in the window, and it was doing a job nobody asked for: managing
a set of open documents. What is actually wanted is a way back to the note you
were just in.

It became a row of note names, most recently used first, and that row moved
under the reader: every switch put the note pressed at the front and shifted
the rest, and the note in front repeated the title bar. Now it draws the trail
that the title bar's arrows, `Cmd+Alt+Left` and `Cmd+Alt+Right`, and a
two-finger swipe all walk, three notes each way, as marks rather than names: a
hollow ring for each note behind, a filled pill in the accent for the one in
front, a fainter ring for each note ahead. Going back or forward slides the
pill; the marks never reorder. A note is on the trail once. Resting on a mark
names its note beside the marks, a press goes there, and a note with unsaved
edits has its ring in the accent. Closing a note with `Cmd+W` takes it off.

## Vault row (folder actions)

There is no rail footer bar. The folder names itself on the tree's first row,
and the folder's actions live on an ellipsis on that row — shown to the pointer,
to the keyboard, and while its own menu is open. The menu holds open another
folder, refresh, reveal in the file manager, and the folders opened before.
That answers "which folder", which is asked far less often than "which note"
and belongs on the container rather than in a second chrome strip.

Recent folders are the same store as recent documents, instantiated twice: a
folder is a path with a name and a timestamp exactly as a document is.

Reveal takes a kind, not a path. Main already knows which folder is open and
which document is in front, so the renderer names `folder` or `document` and
nothing else; a request carrying a path is refused outright. That keeps the one
capability in the workspace API that reaches outside the app to "open the file
manager at something this window is already showing you", which is small enough
to reason about. The label follows the platform, because Finder, File Explorer
and file manager are three names for the idea and only one of them is true on
any given machine. Before this, moving between two vaults meant walking the
file dialog to the same place every time.

## Status line

28px, `--muted`, 11px. The containing folder on the left, shortened to a leading
tilde inside the home directory, with the full path on hover. The fidelity line
on the right, which is the one thing in the window that says the file is being
kept byte for byte, and which nothing else says.

Not the filename: the title bar has it, and repeating it spends the only other
line the window has on something already read.

## Settings

A full-page Settings shell (Cursor-style), reached from the gear or `Cmd+,`.
Left categories, right content: Appearance, Editor, Markdown, Images, then
Remote and Plugins quieter at the bottom. It is one surface, not a floating
720×560 three-tab dialog and not a second Plugins modal from the title bar.
The empty state is only Open folder / Open file and one short line. Recent may
sit below as a quiet name list; it does not out-shout the buttons. No Plugins,
Remote, or graph pitch on that screen. The title bar likewise does not promote
Remote or Plugins.

The shell has the main window's frame. A title-bar row runs the width of the
window and drags it, with Done as a pill in a 52px bar that has air above and
below it, clear of the caption buttons on Windows and Linux. The window's floor
is the panel tone. The categories are a slab inset from the window's edges,
below the traffic lights, with the search field at its top and "changes apply at
once" said once, at its foot; a column glued to the window's edge read as held
in. The pane is held to a 760px measure and centred, with its scroll bar at the
window's edge. Each pane opens on its own glyph drawn large in a ring of soft
light, the one ornament, then its name and one line about it.

Settings sit in groups lifted off the floor as cards in the tone every floating
surface uses. Everything in a pane starts at the card's edge, and everything
inside a card, or said about one, at a single 20px inset. A group's name takes
the uppercase voice Note Info's groups use, and what a group is for sits under
its name rather than as a paragraph over the pane. Editor's switches sit in
three groups, Writing, Code blocks and Files, because fourteen in a row read as
a list nobody finished sorting. Appearance opens on a small page set in the
theme, face, size, line height and width chosen below it, which follows each
control as it moves, and draws its choices as pictures: the theme's paper, `Aa
文` in each face, the column at each width. Its File tree group chooses how the
folders you are in stay in sight (a stack of held rows or one trail row) and
whether a note's row shows `.md`. Memory lists each agent as a row with its
initial, ends the list with Add an Agent, and keeps Copy Hook for Claude Code
in a row of its own.

`Esc`, Done, or `Cmd+,` again leaves immediately for the document. Focus returns
to the editor when a note is open so the next keystroke types; with nothing open
it returns to the gear.

Inside a card, rows are parted by a hairline; between cards, by space alone.
A line under every setting on an open page drew a table where there was only a
list, and a card is what makes a group read as one thing.

Appearance is a glance: theme, text size, line height, document font, page
width, and a custom stylesheet path. Colour theming is that CSS file — not a
row of independent colour dials. Window chrome switches (rail on launch, Links
in the rail, always on top) sit under a Window group below the glance surface.
Text size and line height are sliders with the value beside them in its own
units, because a slider alone hides the number and a number field alone turns
finding a comfortable line height into typing and re-typing. Page width is the
same three-way control as the theme, since it is three modes rather than a
number and the pixels each mode resolves to depend on the canvas; the hint
under the label names the chord that walks them.

Range inputs are painted rather than left alone. A bare one uses the operating
system's accent colour, which is neither this app's accent nor anything the
palette knows about: a strip of macOS blue in a warm paper window.

The custom stylesheet is a path, not a text area: a theme is a file you keep
open in your own editor and reload, and a picker would make you find it again
every time. It is committed on blur or Enter rather than per keystroke, so a
half-typed path is never written and never reported unreadable.

Two things make that stylesheet actually able to retheme the app. The palette
lives in a `@layer`, because an unlayered rule beats a layered one whatever its
specificity, and without that a user's `:root { --accent: … }` would silently
lose to the theme's `:root[data-theme='light']`. And the stylesheet is applied
as a constructed sheet through `adoptedStyleSheets` rather than as a `<style>`
element, because the renderer's `style-src 'self'` refuses inline style elements
outright: the element appears in the DOM and the browser declines to apply it,
a failure whose only symptom is the theme not working. A sheet built by script
is not parsed from markup, so the policy stays exactly as strict as it was.

Plugins live here because they are configuration, not a workspace panel. They
had a right sidebar of their own that pushed the document sideways whenever it
opened, and it read as a debug console: `Disabled` in bold, a paragraph of
capability jargon, and a full-width `Enable` slab, four times over. As a
Settings section each plugin is a list row; opening one drills into
`Plugins › name` for detail and debug. Diagnostics stay collapsed behind a
disclosure, because that is what they are.

Copy in this surface is written for the person using the editor. "Editor
decoration only. No filesystem access." is a capability declaration and belongs
in the manifest, not on screen. What the reader needs is what the plugin does.

## Saving automatically

Off by default, and debounced against typing rather than fired when the document
turns dirty. A save costs between 226 ms and several seconds depending on the
document, so saving mid-word on a large file would stall the very typing that
triggered it.

It refuses in exactly the cases the Save button refuses: a save already in
flight, a recovery record standing, a file changed underneath us. Automatic
saving must not reach a path the manual one guards, and an external conflict
resolved automatically is data loss nobody watched happen.

## What the chrome must never do

Move the document sideways when a panel opens is unavoidable with a rail, but
nothing else may. Panels do not float over text. Controls do not appear and
disappear on hover except the tab close. Nothing animates on load. The accent
never appears twice in one region.

## The furniture, and how little of it there is

Typora spends the top of its window on the file's name and nothing else. Noto
keeps a title bar of 32px because it has a few controls that must stay
reachable, and that is the whole of its permanent furniture. The rail has no
footer: the folder names itself on the tree's first row, and the folder's
actions are an ellipsis on that row, shown to the pointer and to the keyboard
and while its own menu is open. The strip along the foot carries the recent
notes and one line of state, and that line fades once it has been read, so
the foot is empty at rest.

The title bar carries the rail's ground above the rail, the page's above the
page and Note Info's above Note Info, so the divide between each column runs
from the top of the window to the bottom rather than being cut across by a
band.
