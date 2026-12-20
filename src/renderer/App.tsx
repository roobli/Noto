/**
 * The Noto application shell.
 *
 * One shell. The build previously carried two, `G001App` and `FileTruthApp`,
 * chosen at runtime by a bootstrap flag, with the first still wired to a
 * single-paragraph editing spike. That fork is gone along with the test-only
 * controls it hosted.
 */

import { fromLf } from '../shared/markdown/v3/line-endings';
import { sourceModeText } from './source-mode-text';
import { CommandPalette } from './CommandPalette';
import { PLAIN_FLAGS } from '../shared/search/pattern';
import type { ContentSearchFlags } from '../shared/search/content-query';
import { blockAtLine } from './source-lines';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type {
  FileTruthOpenReplyV1,
  FileTruthRecoveryRecordV1,
  FileTruthSaveOutcomeV1,
  FileTruthSaveTokenV1,
  FileTruthReloadRefusalV1,
  NotoPlatform,
} from '../shared/file-truth/v1/contracts';
import type {
  RecentFileV1, WorkspaceIndexEntryV1, WorkspaceMenuCommandV1Entry, WorkspaceTabV1,
  WorkspaceTagSummaryV1, WorkspaceTagNoteV1,
  WorkspaceCodeViewV1,
} from '../shared/workspace/v1/contracts';
import { QuickOpen, type QuickOpenMode } from './QuickOpen';
import { QuickOutline } from './QuickOutline';
import { OutlineSpine } from './OutlineSpine';
import { TrackpadSwipe } from './swipe';
import { selectRailTab, stepRailToggle, stepSearchRail, type RailState } from './rail-state';
import type { SheetWidthControl } from './sheet-width';
import { TOGGLE_CODE_WRAP } from './editor/noto/fence-view';
import { FolderEmptyState } from './FolderEmptyState';
import { useReadingAnchors } from './use-reading-anchors';
import { useFocusReturn } from './focus-return';
import { acceleratorLabel } from '../shared/commands/accelerator-label';
import { searchBoost, type FrecencyStoreV1 } from '../shared/search/v1/frecency';
import { ConfirmedOpenRecorder } from '../shared/search/v1/confirmed-open';
import type { NotoDocumentWire } from '../shared/markdown/v3/contracts';
import { materializeSaveReply } from './file-truth-save';
import { headingLineInDocument, outlineFromDocument } from './outline';
import { blockForFragment } from './heading-anchor';
import { PLUGIN_LIFECYCLE_VERSION, type PluginLifecycleSnapshot } from '../shared/plugins/lifecycle';
import { rendererProofManifest, sidenotesManifest } from '../shared/plugins/proof-manifests';
import { chordOfEvent, displayChord, normalizeChord } from '../shared/shortcuts/chord';
import { chordFor, keyRemap } from '../shared/shortcuts/bindings';
import { useMenuCommands } from './shortcuts/commands';
import { NotoCanvas } from './editor/noto/NotoCanvas';
import { CodeViewer } from './CodeViewer';
import type { DocumentCount } from './editor/noto/word-count';
import { FindBar } from './FindBar';
import { RecentStrip } from './RecentStrip';
import { TagStrip } from './TagStrip';
import { UnsavedDiff } from './UnsavedDiff';
import { InfoPane, clampInfoWidth } from './InfoPane';
import { TagBrowser, type TagBrowserView } from './TagBrowser';
import { parseTagsFromMarkdown } from '../shared/tags/parse';
import { WorkspaceRail, type RailView } from './WorkspaceRail';
import { SourceMode } from './SourceMode';
import type { ModeAnchor } from './source-anchor';
import { TableDialog } from './TableDialog';
import { ReloadConfirmDialog } from './ReloadConfirmDialog';
import { LeaveUnsavedDialog, type LeaveChoice } from './LeaveUnsavedDialog';
import { GUIDE_EDITION, Shortcuts, guideEntryForCommand, tryNeeds, type GuideTry } from './Shortcuts';
import { DebugConsole } from './DebugConsole';
import { RailFooter } from './RailFooter';
import { Settings, type SettingsSection } from './Settings';
import {
  DEFAULT_SETTINGS, clampRailWidth, stepDocZoom, stepWidthMode, type NotoSettingsV1, type TreeSortV1,
} from '../shared/settings/v1/contracts';
import type { AssetRefusalV1 } from '../shared/assets/v1/contracts';
import { copyThroughSelection } from './editor/noto/clipboard';
import type { WorkspaceEntryRefusalV1, WorkspaceExportKindV1, WorkspaceExportRefusalV1, WorkspaceGitBlocksV1, WorkspaceGitMarksV1, WorkspaceMemoryPrivacyReplyV1 } from '../shared/workspace/v1/contracts';
import { LockGlyph } from './FileTree';
import { EXPORT_PALETTE_COMMANDS } from '../shared/export/targets';
import { EMPTY_TRAIL, forget as forgetTrail, jump as jumpAlongTrail, record as recordTrail, type Trail } from './trail';
import { followedWords, undoneWords } from './relink-words';
import { wikiCandidates, wikiTargetFor } from './wiki-target';
import { wikiLinkText } from './editor/noto/wiki-trigger';
import type { NotoEditor } from './editor/noto/NotoEditor';
import {
  acceptedSaveOutcome,
  actionableFileTruthMessage,
  fileTruthActions,
  outcomeHasRecoveryEvidence,
  presentFileTruthOutcome,
  reloadNeedsConfirm,
  type FileTruthUiState,
} from './file-truth-state';
import { RendererPluginHost } from './plugins/RendererPluginHost';
import { sandboxedPlugin, trustedModulePlugin } from './plugins/sandbox/installed-plugin';
import { createRendererPluginHosts, shellPlugins } from './plugins/bundled/hosts';
import { infoPane, noteMarks, railPages, shellContext, ShellState, type DiffRequest, type Disposer, type NoteMark, type NoteMarksEntry } from './plugins/slots';
import { closeNoteMarkCard, type NoteMarkView } from './editor/noto/note-marks-plugin';
import { RendererPluginClient } from './plugins/RendererPluginClient';
import { PluginCenter } from './plugins/PluginCenter';
import { createPluginSnapshotStream } from './plugins/plugin-snapshot-stream';
import { restoreSettingsExitFocus, type PluginSnapshotAvailability } from './plugins/plugin-center-state';
import { About, copyText, openLink, runtimeInfo, type AboutView } from './about/About';
import { WhatsNew } from './about/WhatsNew';
import { UpdateCard } from './about/UpdateCard';
import { SheetBoundary } from './about/SheetBoundary';
import { insideFolder } from './inside-folder';
import { BrandMark, SeedHead, StepGlyph } from './brand/Brand';
import { BUILD, problemReportUrl, versionInfo } from '../shared/build-info';
import type { UpdateStatusV1 } from '../shared/updates/v1/contracts';

const rid = (prefix: string) => `${prefix}:${crypto.randomUUID()}`;

/** Where the edition of What Noto Can Do last opened is kept: a view of this machine's, nothing to sync. */
const GUIDE_SEEN_KEY = 'noto.guide-seen';
/** The newest build an update card has been shown for, so each is told once. */
const UPDATE_TOLD_KEY = 'noto.update-told';
/** The version that last ran, so the first launch of a new one opens What's New. */
const LAST_VERSION_KEY = 'noto.last-version';

/**
 * Why a picture was not added, said in words rather than as a code.
 *
 * Every one of these is something the reader can act on, which is the point:
 * the failure this feature has to avoid is a paste that appears to do nothing.
 */
function reloadRefusalMessage(reason: FileTruthReloadRefusalV1): string {
  if (reason === 'save-in-flight') return 'A save is in progress. Try again when it finishes.';
  if (reason === 'recovery-pending') return 'A recovery record has to be cleared before this note can be reloaded.';
  if (reason === 'parse-failed') return 'The file on disk could not be read as markdown, so nothing was changed.';
  return 'That note is not open.';
}

/** The note's name without its extension, which is the exported page's title. */
function noteTitle(notePath: string): string {
  const base = notePath.split(/[\\/]/).pop() ?? notePath;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

function exportRefusalMessage(reason: WorkspaceExportRefusalV1, detail?: string): string {
  if (reason === 'unsaved') return 'Save the note first. This converts the file, not the screen.';
  if (reason === 'unsafe-images') {
    return `Not exported: the note names pictures outside this folder, on the web with remote images off, or too large to include${detail ? `: ${detail}` : '.'}`;
  }
  if (reason === 'pandoc-sandbox') {
    return 'This Pandoc keeps its templates on disk, where its sandbox cannot read them. Install Pandoc from pandoc.org or Homebrew.';
  }
  if (reason === 'no-pandoc') return 'That format needs Pandoc, which is not installed.';
  if (reason === 'no-document') return 'Open a note first.';
  return 'That could not be exported.';
}

function imageRefusalMessage(reason: AssetRefusalV1): string {
  if (reason === 'no-document') return 'Open a note first, and the picture goes beside it.';
  if (reason === 'unsupported-type') return 'That is not a picture Noto can show.';
  if (reason === 'too-large') return 'That picture is larger than 20MB.';
  if (reason === 'outside-root') return 'The image folder in settings is outside this folder.';
  return 'The picture could not be written.';
}

/**
 * The user's stylesheet. One sheet, replaced in place, so a theme reloaded
 * twenty times does not leave twenty sheets adopted.
 *
 * Built on first use rather than at module scope: this file is imported by unit
 * tests that read it in Node, where `CSSStyleSheet` does not exist, and a
 * constructor at the top level would make importing the shell fail there.
 */
let customThemeSheet: CSSStyleSheet | null = null;
const themeSheet = (): CSSStyleSheet => (customThemeSheet ??= new CSSStyleSheet());

/** Bundled plugins that add to the editor, and so start the moment they are switched on. */
const DRAWING_PLUGINS: ReadonlySet<string> = new Set(
  [sidenotesManifest].filter((manifest) => manifest.editorExtensions.length > 0).map((manifest) => manifest.id),
);

/**
 * The plugin a chord belongs to, and the keys as its manifest writes them,
 * among the plugins switched on. Read from the snapshots, which carry every
 * plugin main knows, so one the reader installed answers to its keys too; a
 * plugin that is off leaves its chord to the editor and the system.
 */
function enabledPluginHotkey(
  snapshots: readonly PluginLifecycleSnapshot[],
  chord: string,
  mac: boolean,
): { pluginId: string; keys: string } | null {
  for (const snapshot of snapshots) {
    if (!snapshot.desiredEnabled) continue;
    for (const hotkey of snapshot.presentation.hotkeys) {
      if (normalizeChord(hotkey.keys, 'accelerator', mac) === chord) return { pluginId: snapshot.id, keys: hotkey.keys };
    }
  }
  return null;
}

type UiState = 'Opening' | 'No document' | FileTruthUiState;

const durableRecoveryAttention =
  'A durable recovery record needs attention before this document can be clean.';

/**
 * What the file behind the document did, when it did something the reader has
 * to decide about.
 */
const externalStateMessages: Partial<Record<UiState, string>> = {
  'Changed on disk': 'Another program wrote this file. Your unsaved changes are still here, and reloading replaces them with what is on disk.',
  'File removed': 'This file is no longer on disk. What is on screen is the only copy.',
};

/** Where the rail stops being a column and lies over the document instead. */
export const RAIL_OVERLAY_MEDIA = '(max-width: 900px)';

export function exceptionalAlertPresentation(
  recoveryBarrier: boolean,
  outcome: FileTruthSaveOutcomeV1 | null,
  localMessage: string | null,
  state: UiState = 'Opened',
): { message: string } | null {
  if (outcome && outcome.status !== 'saved') return { message: outcome.message };
  if (localMessage) return { message: localMessage };
  if (recoveryBarrier) return { message: durableRecoveryAttention };
  const external = externalStateMessages[state];
  if (external) return { message: external };
  return null;
}

/**
 * Everything the shell tracks for one open document.
 *
 * Per document rather than per window, because each tab has its own accepted
 * revision and its own save token. Sharing one set of these across tabs would
 * mean saving one document against another's token, which the store would
 * rightly refuse.
 */
interface OpenDocumentState {
  readonly opened: FileTruthOpenReplyV1;
  readonly document: NotoDocumentWire;
  readonly token: FileTruthSaveTokenV1 | null;
  readonly outcome: FileTruthSaveOutcomeV1 | null;
  readonly recovery: FileTruthRecoveryRecordV1 | null;
  readonly dirty: boolean;
  readonly state: UiState;
  readonly cleanState: 'Opened' | 'Saved';
}

/**
 * How many notes stay loaded behind the one in front.
 *
 * Every note opened keeps its editor, so going back to it finds its undo
 * history, selection and scroll where they were. With the tab bar gone there
 * was no way to close one, so they piled up until main's ceiling of 24 refused
 * the next open, and from the reader's side the tree simply stopped opening
 * files. The least recently used are let go past this many, never the one in
 * front and never one with unsaved changes.
 */
/** The last save, as its toast says it. */
interface SaveToast {
  readonly key: number;
  readonly ok: boolean;
  /** A copy written elsewhere by Save a Copy, rather than the note itself. */
  readonly copy: boolean;
  /** The full path written to. */
  readonly path: string;
  /** Why it failed, when it did. */
  readonly reason: string | null;
}

/** Why a save that came back was not written, in a line. */
function refusedSaveReason(outcome: FileTruthSaveOutcomeV1): string {
  switch (outcome.status) {
    case 'external-conflict': return 'The file changed on disk after it was opened. Your edits are still here.';
    case 'stale-editor-revision': return 'The note changed while it was being saved. Save again.';
    case 'recovery-needed': return 'An earlier save left a recovery record, which has to be dealt with first.';
    case 'recovery-failed': return 'Recovering an earlier save failed. Your edits are still here.';
    case 'cleanup-failed': return 'The file was written, but cleaning up after it failed.';
    default: return 'The save was refused. Your edits are still here.';
  }
}

const KEEP_LOADED = 12;

function NotoWorkspace({ platform }: { platform: NotoPlatform }) {
  const [docs, setDocs] = useState<ReadonlyMap<string, OpenDocumentState>>(new Map());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tabs, setTabs] = useState<readonly WorkspaceTabV1[]>([]);
  /** Notes being let go for `KEEP_LOADED`, so a second tabs event does not close one twice. */
  const releasingRef = useRef(new Set<string>());
  /** A non-Markdown file shown read-only; null while editing a note. */
  const [codeView, setCodeView] = useState<WorkspaceCodeViewV1 | null>(null);
  const codeViewRef = useRef(codeView);
  codeViewRef.current = codeView;
  /** Status shown when no document is open, so it has nowhere per-document to live. */
  const [shellState, setShellState] = useState<UiState>('Opening');
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;

  const active = activeId ? docs.get(activeId) ?? null : null;
  /* Read from the menu handler, which runs outside the render that built it. */
  const docsRef = useRef(docs);
  docsRef.current = docs;
  const opened = active?.opened ?? null;
  const document = active?.document ?? null;
  const token = active?.token ?? null;
  const state: UiState = active?.state ?? shellState;

  const patchDoc = useCallback((id: string, patch: Partial<OpenDocumentState>) => {
    setDocs((current) => {
      const existing = current.get(id);
      if (!existing) return current;
      const next = new Map(current);
      next.set(id, { ...existing, ...patch });
      return next;
    });
  }, []);

  /** Route a status update to the active document, or to the empty shell. */
  const setState = useCallback((value: UiState) => {
    const id = activeIdRef.current;
    if (id) patchDoc(id, { state: value });
    else setShellState(value);
  }, [patchDoc]);

  const editorDirty = active?.dirty ?? false;
  const editorDirtyRef = useRef(false);
  const [pending, setPending] = useState(false);
  /**
   * Whether a save, a copy or a recovery is in flight, read and set in the same
   * tick. `pending` only changes on the next render, so two triggers in one
   * tick (a menu save through a stale closure, an autosave timer) both passed
   * it and captured over each other.
   */
  const fileTruthBusyRef = useRef(false);
  /** The note whose save was asked for while another save was landing. */
  const saveAgainRef = useRef<string | null>(null);
  const [recoveryBarrier, setRecoveryBarrier] = useState(false);
  const [alertDismissed, setAlertDismissed] = useState(false);
  const recoveryBarrierRef = useRef(false);
  const outcome = active?.outcome ?? null;
  const recoveryRecord = active?.recovery ?? null;
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [prefs, setPrefs] = useState<{
    open: boolean;
    section: SettingsSection;
    pluginDetailId: string | null;
    pluginDetailName: string | null;
  }>({ open: false, section: 'appearance', pluginDetailId: null, pluginDetailName: null });
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  /** Bumped to re-read a stylesheet whose contents changed but whose path did not. */
  const [themeReload, setThemeReload] = useState(0);
  const [themeProblem, setThemeProblem] = useState('');
  const [activeBlock, setActiveBlock] = useState(-1);
  /*
   * The block at the reading line while the note is scrolled, which the
   * outline lights instead of the caret's, as Typora's does: the last of the
   * two to move is the one the reader is following. Null once the caret moves.
   */
  const [scrolledBlock, setScrolledBlock] = useState<number | null>(null);
  /** When the caret last moved or the note was typed in, whose own scrolling is not the reader's. */
  const caretMovedAtRef = useRef(0);
  /** Whether something outside the window can drive it, as main reports it. */
  const [remote, setRemote] = useState<{ listening: boolean; port: number | null }>({
    listening: false, port: null,
  });
  /** The sheet of what the app can do, on the Help menu. */
  const [shortcuts, setShortcuts] = useState(false);
  /** Command id to jump to when opening the guide from Settings → Shortcuts. */
  const [guideFocusCmd, setGuideFocusCmd] = useState<string | null>(null);
  /** Read-only Developer Console sheet (`Option+Cmd+I` / `Ctrl+Alt+I`). */
  const [debugConsole, setDebugConsole] = useState(false);
  /** About Noto, at one of its views, or closed. */
  const [aboutView, setAboutView] = useState<AboutView | null>(null);
  const [whatsNew, setWhatsNew] = useState(false);
  /** What the updater last said, and whether its card is up under the title bar. */
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusV1 | null>(null);
  const [updateCard, setUpdateCard] = useState(false);
  const updateSeenRef = useRef<{ checkedAt: string | null; told: string | null }>({ checkedAt: null, told: null });
  /**
   * The edition of What Noto Can Do last opened on this machine. Anyone who
   * has not opened it since the list became the guide saw the first; what
   * came after is New, and the title bar's ? carries a dot until it is opened.
   */
  const [guideSeen, setGuideSeen] = useState<number>(() => {
    try { return Number(window.localStorage.getItem(GUIDE_SEEN_KEY)) || 1; } catch { return 1; }
  });
  const closeGuide = useCallback(() => {
    setShortcuts(false);
    setGuideFocusCmd(null);
    setGuideSeen(GUIDE_EDITION);
    try { window.localStorage.setItem(GUIDE_SEEN_KEY, String(GUIDE_EDITION)); } catch { /* Shown again next time, which is harmless. */ }
  }, []);

  /**
   * The updater's word, from main. A check the reader asked for always gets
   * the card; one Noto ran by itself gets it only when it found a build, once
   * per version, remembered so a restart does not say it again.
   */
  useEffect(() => {
    try { updateSeenRef.current.told = window.localStorage.getItem(UPDATE_TOLD_KEY); } catch { /* Nothing told yet. */ }
    const hear = (status: UpdateStatusV1) => {
      setUpdateStatus(status);
      const seen = updateSeenRef.current;
      if (status.phase === 'checking') {
        if (status.reason === 'manual') setUpdateCard(true);
        return;
      }
      if (status.checkedAt === seen.checkedAt) return;
      seen.checkedAt = status.checkedAt;
      if (status.reason === 'manual') { setUpdateCard(true); return; }
      if (status.phase === 'available' && status.availableVersion && status.availableVersion !== seen.told) {
        seen.told = status.availableVersion;
        try { window.localStorage.setItem(UPDATE_TOLD_KEY, status.availableVersion); } catch { /* Told again next time. */ }
        setUpdateCard(true);
      }
    };
    const unsubscribe = window.notoUpdates.onChanged(hear);
    // A launch check can finish before this window listens: what it found is
    // judged the same way, so its card is not lost.
    void window.notoUpdates.status({ version: 1, requestId: rid('update-status') }).then((reply) => {
      if (reply.ok) hear(reply.value);
    });
    return unsubscribe;
  }, []);

  const updateCall = useCallback((what: 'check' | 'openRelease' | 'install') => {
    void window.notoUpdates[what]({ version: 1, requestId: rid(`update-${what}`) }).then((reply) => {
      if (reply.ok) setUpdateStatus(reply.value);
    });
  }, []);

  /** The first launch of a version newer than the last one run opens What's New, once. */
  useEffect(() => {
    let last: string | null = null;
    try {
      last = window.localStorage.getItem(LAST_VERSION_KEY);
      window.localStorage.setItem(LAST_VERSION_KEY, BUILD.version);
    } catch { return; }
    if (last !== null && last !== BUILD.version && BUILD.version !== '0.0.0') setWhatsNew(true);
  }, []);
  /** Typora's Insert Table dialog, open or not. */
  const [tableDialog, setTableDialog] = useState(false);
  /** The question asked before a note with unsaved changes is left, when the reader wants to be asked. */
  const [leaveAsk, setLeaveAsk] = useState<{ readonly name: string; readonly answer: (choice: LeaveChoice) => void } | null>(null);
  /** Dirty-buffer confirm before a reload that would discard unsaved edits. */
  const [reloadConfirm, setReloadConfirm] = useState<
    { documentId: string; offerSaveCopy: boolean } | null
  >(null);
  /** Source Code Mode, Typora's Command-slash: the note as text, for every tab. */
  const [sourceMode, setSourceMode] = useState(false);
  const sourceModeRef = useRef(sourceMode);
  sourceModeRef.current = sourceMode;
  /** Pushes the source view's pending text into the document, before a save. */
  const sourceFlushRef = useRef<(() => void) | null>(null);
  /**
   * The caret and the view carried across a switch of Source Code Mode, read
   * on the side being left just before it goes: entering, from the rendered
   * note; leaving, from the source text, whose field is gone by the time its
   * unmount runs.
   */
  const sourceEnterAnchorRef = useRef<ModeAnchor | null>(null);
  const sourceLeaveAnchorRef = useRef<ModeAnchor | null>(null);
  const sourceAnchorReadRef = useRef<(() => ModeAnchor | null) | null>(null);
  const registerSourceAnchor = useCallback((read: (() => ModeAnchor | null) | null) => { sourceAnchorReadRef.current = read; }, []);
  /** Set when leaving Source Code Mode put the page back by anchor, for the reading place to yield to. */
  const sourcePlacedRef = useRef(false);
  const takeSourceLeaveAnchor = useCallback(() => {
    const anchor = sourceLeaveAnchorRef.current;
    sourceLeaveAnchorRef.current = null;
    sourceEnterAnchorRef.current = null;
    return anchor;
  }, []);
  /** Only once the anchor has actually put the page back does the reading place yield to it. */
  const markSourcePlaced = useCallback(() => { sourcePlacedRef.current = true; }, []);
  /** A note that should take the keys as soon as its editor is built: a new one just named. */
  const focusWhenReadyRef = useRef<string | null>(null);
  // Undo and Redo while Source Code Mode is open belong to its text.
  const sourceHistoryRef = useRef<((direction: 'undo' | 'redo') => boolean) | null>(null);
  // Set when a reload replaces the note under an open Source Code Mode: the
  // view about to be replaced must not put its draft of the old text back.
  const sourceStaleRef = useRef(false);
  /** Bumped when an editor is ready, so a source view can be given its editor. */
  const [editorsReady, setEditorsReady] = useState(0);
  // Counts reloads from disk, so the Source Code Mode view starts over from
  // the file's new text. A save is not one: it keeps the view, and the keys
  // typed into it, where they are.
  const [sourceReloads, setSourceReloads] = useState(0);
  const [pluginSnapshots, setPluginSnapshots] = useState<PluginLifecycleSnapshot[]>([]);
  /** Every plugin's keys, for the Shortcuts pane; rebuilt only when a snapshot changes. */
  const pluginHotkeys = useMemo(() => pluginSnapshots.map((snapshot) => ({
    id: snapshot.id,
    name: snapshot.presentation.name,
    commands: snapshot.presentation.commands,
    hotkeys: snapshot.presentation.hotkeys,
  })), [pluginSnapshots]);
  const pluginSnapshotsRef = useRef(pluginSnapshots);
  pluginSnapshotsRef.current = pluginSnapshots;

  /*
   * Shell contributions: what a switched-on plugin adds to the window rather
   * than to the editor, such as a page in the rail. They follow the plugin's
   * switch, not a note's lease, so they are there with no note open.
   */
  const [slotState] = useState(() => new ShellState());
  /** The tree's focus and whether the rail's views look past it, kept in step with the shell. */
  const [railScope, setRailScope] = useState(() => slotState.host.scope());
  useEffect(() => slotState.host.subscribe(() => setRailScope(slotState.host.scope())), [slotState]);
  const shellRunning = useRef(new Map<string, Disposer>());
  useEffect(() => {
    const enabled = new Set(pluginSnapshots.filter((snapshot) => snapshot.desiredEnabled).map((snapshot) => snapshot.id));
    for (const { manifest, plugin } of shellPlugins()) {
      const running = shellRunning.current.get(manifest.id);
      if (enabled.has(manifest.id) && !running) {
        const { context, dispose } = shellContext(manifest, slotState, railPages);
        try {
          const stop = plugin.shell!(context);
          shellRunning.current.set(manifest.id, () => {
            try { stop(); } finally { dispose(); }
          });
        } catch (error) {
          dispose();
          window.dispatchEvent(new CustomEvent('noto:notice', { detail: `${manifest.name} could not start: ${(error as Error).message}` }));
        }
      } else if (!enabled.has(manifest.id) && running) {
        shellRunning.current.delete(manifest.id);
        running();
      }
    }
  }, [pluginSnapshots, slotState]);
  useEffect(() => () => {
    for (const stop of shellRunning.current.values()) stop();
    shellRunning.current.clear();
  }, []);
  const railPageEntries = useSyncExternalStore(
    useCallback((listener: () => void) => railPages.subscribe(listener), []),
    () => railPages.list(),
  );
  /**
   * Telling the plugin host that an editor exists.
   *
   * A plugin restored as enabled sits idle until an editor appears. Two things
   * have to be true before saying so, an editor being mounted and a snapshot
   * showing a plugin waiting, and on a restart they arrive independently:
   * the editor from opening the document, the snapshots from main over IPC.
   * Announcing only from the editor's side meant that whenever the snapshots
   * were second, which under load they often are, the plugin stayed at
   * "waiting for editor" for the life of the window.
   *
   * So the editor announces if it can, and arms a one-shot if it cannot. The
   * one shot is spent on the first snapshot that follows, which is the rest of
   * the same startup. It is deliberately not left armed: a plugin the reader
   * enables later is meant to stay idle until they activate it, and an
   * announcement standing by forever would start it the moment it was enabled.
   */
  const awaitingSnapshotsRef = useRef(false);
  const announceEditorRef = useRef(() => {});
  announceEditorRef.current = () => {
    const waiting = pluginSnapshotsRef.current
      .some((snapshot) => snapshot.desiredEnabled && snapshot.lifecycle === 'enabled-idle');
    if (!waiting) {
      // Nothing to tell yet. If the snapshots simply have not landed, the next
      // batch is this same startup and gets the announcement instead.
      awaitingSnapshotsRef.current = pluginSnapshotsRef.current.length === 0;
      return;
    }
    awaitingSnapshotsRef.current = false;
    void window.notoDesktop.plugins.triggerEvent({
      version: PLUGIN_LIFECYCLE_VERSION,
      requestId: rid('editor-ready'),
      event: 'editor.ready',
    }).catch(() => { /* The plugin center reports lifecycle faults. */ });
  };
  const [pluginAvailability, setPluginAvailability] = useState<PluginSnapshotAvailability>('loading');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteWasOpen = useRef(false);
  const [recent, setRecent] = useState<readonly RecentFileV1[]>([]);
  useEffect(() => {
    setFrecency((current) => {
      let next = current;
      // Recent entries carry their own timestamp, so a fresh window starts with
      // real history rather than with everything looking equally cold.
      for (const file of recent) {
        if (next[file.path]) continue;
        next = { ...next, [file.path]: { path: file.path, count: 1, lastOpenedAt: file.openedAt } };
      }
      return next;
    });
  }, [recent]);
  const [openError, setOpenError] = useState<string | null>(null);
  /**
   * The navigation rail: one region, two views.
   *
   * Files and Outline were separate booleans opening separate columns, so
   * wanting both spent two panels' width on navigation. They answer the same
   * question and now take turns in one region.
   */
  const [rail, setRail] = useState<RailState>({ open: false, view: 'files', returnView: null });
  const railStateRef = useRef(rail);
  railStateRef.current = rail;
  const [settings, setSettings] = useState<NotoSettingsV1>(DEFAULT_SETTINGS);
  /* The menu handler is registered once, so it would otherwise close over the
     settings as they were at launch and step the width from 66 every time. */
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  /*
   * The settings as last decided here, ahead of React's render: what a change
   * is worked out from. A change used to be worked out, and written to main,
   * inside React's state updater, which React may run later than the press or
   * more than once; eight quick presses of Zoom Out then wrote stale steps and
   * the note settled at 67% rather than 50%.
   */
  const latestSettingsRef = useRef(settings);
  const adoptSettings = useCallback((next: NotoSettingsV1) => {
    latestSettingsRef.current = next;
    setSettings(next);
  }, []);
  /** Counts settings writes, so only the latest one's answer is taken. */
  const settingsWriteRef = useRef(0);
  /** The writes not yet answered, while which main's echo of an earlier one is not taken. */
  const settingsWritesInFlightRef = useRef(0);

  const [folder, setFolder] = useState<{ root: string | null; name: string | null }>({ root: null, name: null });
  /** What git says about the folder's notes, as main last sent it. */
  const [gitMarks, setGitMarks] = useState<WorkspaceGitMarksV1 | null>(null);
  /** For the editors, which ask when a right click comes rather than when they are made. */
  const gitMarksRef = useRef<WorkspaceGitMarksV1 | null>(null);
  gitMarksRef.current = gitMarks !== null && gitMarks.root === folder.root ? gitMarks : null;
  // Keyed for the tree's lookups, and only for the folder on screen: marks
  // that arrive for a folder the window has since left are not drawn.
  // The shell's slots see the same folder, note and marks the tree does.
  useEffect(() => {
    slotState.update({
      git: gitMarks ? {
        root: gitMarks.root,
        files: gitMarks.files,
        ...(gitMarks.repository !== undefined ? { repository: gitMarks.repository } : {}),
        ...(gitMarks.realRoot !== undefined ? { realRoot: gitMarks.realRoot } : {}),
      } : null,
    });
  }, [slotState, gitMarks]);
  // What the folder's access policy says, for the tree's locks and the note in front's own.
  const [privacy, setPrivacy] = useState<WorkspaceMemoryPrivacyReplyV1 | null>(null);
  const [memoryVersion, setMemoryVersion] = useState(0);
  const notePath = opened?.path ?? null;
  useEffect(() => {
    let current = true;
    void window.notoWorkspace.memoryPrivacy({ version: 1, requestId: rid('ws-privacy'), note: notePath })
      .then((result) => { if (current && result.ok) setPrivacy(result.value); })
      .catch(() => { /* No locks is the ordinary answer. */ });
    return () => { current = false; };
    // The save token: frontmatter that says `sensitivity:` counts once it is saved.
  }, [folder.root, notePath, token, memoryVersion]);
  const treePrivacyMarks = useMemo(() => {
    if (!privacy || privacy.root === null || privacy.root !== folder.root) return null;
    return { vault: privacy.vault, folders: new Map(privacy.folders.map((item) => [item.path, item.level])) };
  }, [privacy, folder.root]);
  const notePrivacy = privacy && privacy.root !== null && privacy.root === folder.root ? privacy.note : null;

  // The marks plugins put on the note in front (`note-marks-plugin.ts`): loaded once it has
  // stayed in front a moment, again when it is saved or a plugin says its marks moved.
  const [marksEntries, setMarksEntries] = useState<readonly NoteMarksEntry[]>(() => noteMarks.list());
  useEffect(() => noteMarks.subscribe(() => setMarksEntries(noteMarks.list())), []);
  const [marksVersion, setMarksVersion] = useState(0);
  useEffect(() => {
    const stops = marksEntries.map((entry) => entry.marks.changes?.(() => setMarksVersion((current) => current + 1)) ?? (() => {}));
    return () => { for (const stop of stops) stop(); };
  }, [marksEntries]);
  // Per document: a tab in the back keeps its marks drawn, and their actions must still find them.
  const shownMarksRef = useRef(new Map<string, ReadonlyMap<string, { readonly entry: NoteMarksEntry; readonly mark: NoteMark }>>());
  const noteMarkActionRef = useRef<(documentId: string, key: string, action: string) => void>(() => {});
  // A card belongs to the note it was opened on.
  useEffect(() => { closeNoteMarkCard(); }, [activeId]);
  useEffect(() => {
    const editor = activeId ? editorsRef.current.get(activeId) : undefined;
    if (!editor) return;
    if (!settings.noteMarks || notePath === null || marksEntries.length === 0) {
      shownMarksRef.current.delete(activeId!);
      editor.setNoteMarks([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void Promise.all(marksEntries.map(async (entry) => {
        try {
          return { entry, marks: await entry.marks.load(notePath, controller.signal) };
        } catch {
          // One plugin's marks failing is no reason to lose the others'.
          return { entry, marks: [] as readonly NoteMark[] };
        }
      })).then((results) => {
        if (controller.signal.aborted) return;
        const shown = new Map<string, { readonly entry: NoteMarksEntry; readonly mark: NoteMark }>();
        const views: NoteMarkView[] = [];
        for (const { entry, marks } of results) {
          for (const mark of marks) {
            const key = `${entry.key}#${mark.key}`;
            shown.set(key, { entry, mark });
            views.push({
              key, text: mark.text, before: mark.before, after: mark.after, kind: entry.marks.title, title: mark.title,
              ...(mark.detail !== undefined ? { detail: mark.detail } : {}),
              actions: mark.actions.map((action) => ({ id: action.id, label: action.label, ...(action.replace !== undefined ? { replace: action.replace } : {}) })),
            });
          }
        }
        shownMarksRef.current.set(activeId!, shown);
        editorsRef.current.get(activeId!)?.setNoteMarks(views);
      });
    }, 400);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
    // On save as well as when the memory moves: a save can bring words back that the memory never saw
    // change (Undo after Link, saved before it read the link in), so it has nothing to say about them.
    // One note's marks are a few milliseconds' work once the folder's scans are kept.
  }, [activeId, notePath, token, settings.noteMarks, marksEntries, marksVersion, editorsReady]);
  noteMarkActionRef.current = (documentId, key, actionId) => {
    const shown = shownMarksRef.current.get(documentId)?.get(key);
    const action = shown?.mark.actions.find((item) => item.id === actionId);
    if (!shown || !action?.run) return;
    void Promise.resolve().then(() => action.run!()).catch((error: unknown) => {
      // The mark has left the page; say why nothing came of it, and it comes back with the next load.
      setLocalMessage(`${shown.entry.marks.title}: ${error instanceof Error ? error.message : 'that did not work'}`);
    });
  };
  const treeGitMarks = useMemo(() => {
    if (!gitMarks || gitMarks.root === null || gitMarks.root !== folder.root || gitMarks.files.length === 0) return null;
    return { files: new Map(gitMarks.files), folders: new Set(gitMarks.folders) };
  }, [gitMarks, folder.root]);

  /*
   * The trail, from the author's plugin of that name: three notes back and
   * three forward. Recorded here, on the one thing every route to a note
   * changes, the document in front, rather than at each place a note can be
   * opened from. A step back or forward replays an open and must not record
   * itself, which the flag says.
   */
  const [trail, setTrail] = useState<Trail>(EMPTY_TRAIL);
  const replayingRef = useRef(false);
  /*
   * Frecency advances only after a confirmed open, once per transition — the
   * same contract typora-plugin-lite's ConfirmedOpenRecorder keeps. Trail
   * replay notes the front document without bumping, so a step back is not a
   * second open of the note being returned to.
   */
  const confirmedOpenRef = useRef(new ConfirmedOpenRecorder());
  const activePath = opened?.path ?? null;
  useEffect(() => {
    if (!activePath) return;
    if (replayingRef.current) {
      replayingRef.current = false;
      confirmedOpenRef.current.noteWithoutRecording(activePath);
      return;
    }
    setTrail((current) => recordTrail(current, activePath));
  }, [activePath]);
  /*
   * A note closed with Command-W leaves the trail: it is done with, and the
   * strip would otherwise go on offering it. Only notes that were open and are
   * not now are let go, so a note just opened is never caught before its tab
   * arrives.
   */
  const openPathsRef = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const open = new Set(tabs.map((tab) => tab.path));
    const closed = [...openPathsRef.current].filter((path) => !open.has(path));
    openPathsRef.current = open;
    if (closed.length > 0) setTrail((current) => closed.reduce(forgetTrail, current));
  }, [tabs]);

  /*
   * A short message, shown in the status line for a moment: from a plugin, or
   * from the editor after a paste. One with an action stays longer and shows
   * it as a button, such as the plain text in place of a tidied paste.
   */
  const [notice, setNotice] = useState<string | null>(null);
  /*
   * What the last save did, said every time: the note's name, the full path
   * it was written to, and, when it failed, why. Each save replaces the one
   * before, so saves in a row refresh one toast rather than stacking.
   */
  const [saveToast, setSaveToast] = useState<SaveToast | null>(null);
  const saveToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSave = useCallback((ok: boolean, filePath: string | null | undefined, reason: string | null = null, copy = false) => {
    if (!filePath) return;
    if (saveToastTimerRef.current !== null) clearTimeout(saveToastTimerRef.current);
    setSaveToast((last) => ({ key: (last?.key ?? 0) + 1, ok, copy, path: filePath, reason }));
    saveToastTimerRef.current = setTimeout(() => { saveToastTimerRef.current = null; setSaveToast(null); }, ok ? 2800 : 8000);
  }, []);
  useEffect(() => () => { if (saveToastTimerRef.current !== null) clearTimeout(saveToastTimerRef.current); }, []);
  const [noticeAction, setNoticeAction] = useState<{ label: string; run: () => void } | null>(null);
  /** The action is about the session, not the note in front (Undo of a discard closes that note). */
  const noticeLastsRef = useRef(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onNotice = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      const message = typeof detail === 'string' ? detail
        : detail && typeof (detail as { message?: unknown }).message === 'string' ? (detail as { message: string }).message : '';
      if (message.length === 0) return;
      const action = typeof detail === 'object' && detail !== null ? (detail as { action?: { label: string; run: () => void } }).action : undefined;
      setNotice(message);
      setNoticeAction(action && typeof action.run === 'function' ? action : null);
      noticeLastsRef.current = typeof detail === 'object' && detail !== null && (detail as { lasting?: unknown }).lasting === true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { setNotice(null); setNoticeAction(null); }, action ? 9000 : 2600);
    };
    window.addEventListener('noto:notice', onNotice);
    return () => {
      window.removeEventListener('noto:notice', onNotice);
      if (timer) clearTimeout(timer);
    };
  }, []);
  // A move's links, written again in main, are said in the status line with a way back.
  useEffect(() => window.notoWorkspace.onLinksFollowed((event) => {
    const undo = {
      label: 'Undo',
      run: () => {
        void window.notoWorkspace.undoLinks({ version: 1, requestId: rid('undo-links'), pass: event.pass }).then((result) => {
          if (result.ok) window.dispatchEvent(new CustomEvent('noto:notice', { detail: undoneWords(result.value) }));
        });
      },
    };
    window.dispatchEvent(new CustomEvent('noto:notice', { detail: { message: followedWords(event), ...(event.pass > 0 ? { action: undo } : {}) } }));
  }), []);
  // A notice's action is about the note on screen when it was raised: once
  // another note, or Source Code Mode, is in front, the button would act on
  // a note the reader is not looking at.
  useEffect(() => {
    if (!noticeLastsRef.current) setNoticeAction(null);
  }, [activeId, sourceMode]);
  /**
   * Quick open, and whether it was opened by typing two brackets.
   *
   * When it was, choosing a note writes the link where the brackets are
   * rather than at the caret, and Escape leaves the brackets alone: the
   * reader may have meant to type them.
   */
  const [quickOpen, setQuickOpen] = useState<{ open: boolean; mode: QuickOpenMode; linking?: boolean }>(
    { open: false, mode: 'files' },
  );
  const [quickOutline, setQuickOutline] = useState<{ open: boolean; initialQuery: string; fromQuickOpen: boolean }>(
    { open: false, initialQuery: '', fromQuickOpen: false },
  );
  const quickOutlineWasOpen = useRef(false);
  useEffect(() => {
    if (quickOutline.open) { quickOutlineWasOpen.current = true; return; }
    if (!quickOutlineWasOpen.current) return;
    quickOutlineWasOpen.current = false;
    const activeEl = globalThis.document.activeElement;
    if (activeEl === null || activeEl === globalThis.document.body) editorRef.current?.focus();
  }, [quickOutline.open]);
  const [tagBrowser, setTagBrowser] = useState<{
    open: boolean;
    view: TagBrowserView;
    tags: readonly WorkspaceTagSummaryV1[];
    loading: boolean;
    truncated: boolean;
  }>({ open: false, view: { kind: 'tags' }, tags: [], loading: false, truncated: false });
  /** The notes that carry a tag, for the tag browser's right pane. */
  const loadTagNotes = useCallback(async (tag: string): Promise<readonly WorkspaceTagNoteV1[]> => {
    const reply = await window.notoWorkspace.notesByTag({ version: 1, requestId: rid('notes-by-tag'), tag });
    return reply.ok ? reply.value.notes : [];
  }, []);
  const [noteTags, setNoteTags] = useState<string[]>([]);

  const [recentFolders, setRecentFolders] = useState<readonly RecentFileV1[]>([]);
  const [folderMenu, setFolderMenu] = useState(false);
  /* The editor is constructed once per document and keeps the callbacks it was
     given, so a handler that closes over state has to be reached through a ref
     or it answers with whatever that state was at construction. Following a
     link resolved against an empty index for exactly this reason. */
  const followWikiLinkRef = useRef<(target: string) => void>(() => {});
  const followLinkRef = useRef<(href: string) => void>(() => {});
  /** A content-search query waiting for its document to arrive. */
  const pendingMatchRef = useRef<{ readonly path: string; readonly query: string; readonly line?: number | null } | null>(null);
  const ensureFileIndexRef = useRef<() => Promise<void>>(async () => {});
  const openPathRef = useRef<(filePath: string, from?: string | null) => Promise<void>>(async () => {});
  const refreshRecentFoldersRef = useRef<() => void>(() => {});
  const [fileIndex, setFileIndex] = useState<{
    entries: readonly WorkspaceIndexEntryV1[]; truncated: boolean;
  }>({ entries: [], truncated: false });
  /**
   * How often and how recently each file is opened.
   *
   * Kept in the renderer and seeded from the recent list main already persists,
   * rather than given a store of its own. A second persisted file would be a
   * second thing to migrate and to keep in step with the first, for a ranking
   * signal that is allowed to be approximate.
   */
  const [frecency, setFrecency] = useState<FrecencyStoreV1>({});
  /** The size of the document in front, or null before it has been counted. */
  const [count, setCount] = useState<DocumentCount | null>(null);
  /* Through a ref, as the follow handlers are: a node view is built once for a
     document and keeps whatever it was given, so a value captured at
     construction never changes again when the tab in front does. */
  const countRef = useRef<(documentId: string, next: DocumentCount) => void>(() => {});

  const editorsRef = useRef<Map<string, NotoEditor>>(new Map());
  /**
   * The unsaved changes on view: the note's text as saved and as it stood
   * when the view opened. Read once: while the view is up the page under it
   * is inert, and a save, which would make the reading stale, closes it.
   *
   * The current text is the note as Source Mode shows it, which is what a
   * save writes: a spacing edit Source Mode holds and the file's last line are
   * in it, where the blocks alone would say nothing had changed.
   */
  const [unsavedDiffView, setUnsavedDiffView] = useState<{ serial: number; documentId: string; saved: string; current: string } | null>(null);
  const unsavedDiffSerial = useRef(0);
  /** The note in front as the editor holds it, unsaved edits and Source Code Mode's draft included. */
  const currentNoteText = useCallback((): string | null => {
    const id = activeIdRef.current;
    const entry = id ? docsRef.current.get(id) : undefined;
    const editor = id ? editorsRef.current.get(id) : undefined;
    if (!entry || !editor) return null;
    return sourceModeText({
      dirty: editor.isDirty,
      fileText: entry.document.text,
      reconstructed: editor.getMarkdown(),
      hasFinalNewline: editor.envelope.hasFinalNewline,
      pendingSource: editor.pendingSourceMarkdown,
    });
  }, []);
  /**
   * Let go of a note whose file was deleted on disk: its tab closes and main
   * keeps the text, as it would be written, for the rest of the session.
   * Undo in the status line, or Reopen Closed File later, writes it back
   * where it was and opens it. `closed` is the same, done on the reader's
   * standing instruction for a note with nothing unsaved.
   */
  const discardRemovedRef = useRef<(documentId: string, why: 'discarded' | 'closed') => void>(() => {});
  discardRemovedRef.current = (documentId, why) => {
    const entry = docsRef.current.get(documentId);
    const editor = editorsRef.current.get(documentId);
    if (!entry || !editor || entry.state !== 'File removed') return;
    const filePath = entry.opened.path;
    const text = sourceModeText({
      dirty: editor.isDirty,
      fileText: entry.document.text,
      reconstructed: editor.getMarkdown(),
      hasFinalNewline: editor.envelope.hasFinalNewline,
      pendingSource: editor.pendingSourceMarkdown,
    });
    const crlf = editor.envelope.lineEnding === 'crlf' ? text.replace(/\r?\n/g, '\r\n') : text;
    const written = entry.document.envelope.bom === 'utf8' ? `\uFEFF${crlf}` : crlf;
    const name = filePath.split(/[\\/]/).pop() ?? filePath;
    void window.notoWorkspace.closeTab({ version: 1, requestId: rid('tab-discard'), path: filePath, keep: written })
      .then((result) => {
        if (!result.ok) {
          setLocalMessage(`${name} could not be closed: ${result.error.message}`);
          return;
        }
        window.dispatchEvent(new CustomEvent('noto:notice', {
          detail: {
            message: why === 'closed' ? `Closed ${name}: deleted on disk` : `Discarded ${name}`,
            lasting: true,
            action: { label: 'Undo', run: () => { void openPathRef.current(filePath); } },
          },
        }));
      });
  };
  /**
   * Two versions of the note in front, opened by a plugin (History, from the
   * info pane), in the same view as the unsaved changes. One view at a time:
   * opening either closes the other.
   */
  const [versionDiff, setVersionDiff] = useState<{ serial: number; pluginId: string; documentId: string | null; request: DiffRequest } | null>(null);
  const versionDiffRef = useRef(versionDiff);
  versionDiffRef.current = versionDiff;
  const focusAfterDiffRef = useRef(false);
  const closeVersionDiff = useCallback((byReader: boolean) => {
    const open = versionDiffRef.current;
    if (!open) return;
    setVersionDiff(null);
    if (byReader) open.request.onClose?.();
  }, []);
  const openUnsavedDiff = useCallback(() => {
    const id = activeIdRef.current;
    const entry = id ? docsRef.current.get(id) : undefined;
    const current = currentNoteText();
    if (!id || !entry || current === null) return;
    closeVersionDiff(true);
    unsavedDiffSerial.current += 1;
    setUnsavedDiffView({
      serial: unsavedDiffSerial.current,
      documentId: id,
      saved: entry.document.text,
      current,
    });
  }, [currentNoteText, closeVersionDiff]);
  // A view of one note's changes does not outlive a switch to another note.
  useEffect(() => {
    setUnsavedDiffView((view) => (view && view.documentId !== activeId ? null : view));
    if (versionDiffRef.current && versionDiffRef.current.documentId !== activeId) closeVersionDiff(false);
  }, [activeId, closeVersionDiff]);
  // Saved while on view, by Save or by autosave: nothing is unsaved any more,
  // and what the view shows is stale.
  useEffect(() => {
    if (!editorDirty) setUnsavedDiffView(null);
  }, [editorDirty]);
  // The page under the view takes no focus and no input while it is up, so
  // Tab cannot walk into the note and change it behind the reading.
  useEffect(() => {
    const canvas = globalThis.document.getElementById('document-canvas');
    if (!canvas) return undefined;
    canvas.inert = unsavedDiffView !== null || versionDiff !== null;
    // A version taken back while the diff was up: the note has the keys once
    // the page can take them again, so Undo is the note's.
    if (!canvas.inert && focusAfterDiffRef.current) {
      focusAfterDiffRef.current = false;
      editorRef.current?.focus();
    }
    return () => { canvas.inert = false; };
  }, [unsavedDiffView, versionDiff]);
  /** The last git gutter per document, for an editor that mounts after it arrived. */
  const gitBlocksRef = useRef<Map<string, WorkspaceGitBlocksV1>>(new Map());
  /** Bumped when a gutter arrives, so the palette offers its command only where there is one. */
  const [gitBlocksVersion, setGitBlocksVersion] = useState(0);
  /** Always the editor of the document in front, so call sites stay unchanged. */
  const editorRef = useRef<NotoEditor | null>(null);
  const pluginHostRef = useRef<ReadonlyMap<string, RendererPluginHost> | null>(null);
  const pluginClientRef = useRef<RendererPluginClient | null>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  /** Show a rail view, opening the rail if it is closed, and returning to
   *  `files` when a view stepped to from `files` is toggled off again. */
  const toggleRail = useCallback((view: RailView) => {
    setRail((current) => stepRailToggle(current, view));
  }, []);
  /* Below 900px the rail is an overlay on the document rather than a column
     beside it (noto-editor.scss), so like any overlay it gives way to a press
     anywhere else. The toggle is left out, so it can close the rail itself, and
     so are dialogs and menus, which may have been opened from the rail. */
  useEffect(() => {
    if (!rail.open) return;
    const narrow = window.matchMedia(RAIL_OVERLAY_MEDIA);
    const onPointerDown = (event: PointerEvent) => {
      if (!narrow.matches) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('.workspace-rail, [data-testid="sidebar-toggle"], [role="dialog"], [role="menu"]')) return;
      setRail((current) => ({ ...current, open: false }));
    };
    // Escape puts it away too, unless something inside the rail used the key
    // (a search box clearing, a selection let go), and gives the keys to the note.
    const onKeyDown = (event: KeyboardEvent) => {
      if (!narrow.matches || event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[role="dialog"], [role="menu"]')) return;
      setRail((current) => ({ ...current, open: false }));
      editorRef.current?.focus();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [rail.open]);
  /** A pick in the rail laid over a narrow window puts the rail away, so the page it opened is in view (daily-use audit, finding 14). */
  const putOverlayRailAway = useCallback(() => {
    if (window.matchMedia(RAIL_OVERLAY_MEDIA).matches) setRail((current) => (current.open ? { ...current, open: false } : current));
  }, []);
  const openSettings = useCallback((section: SettingsSection) => {
    setQuickOpen((current) => ({ ...current, open: false }));
    setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
    setPaletteOpen(false);
    setTagBrowser((current) => ({ ...current, open: false }));
    setShortcuts(false);
    setPrefs((current) => {
      const closing = current.open && current.section === section && current.pluginDetailId === null;
      if (closing) {
        // Gear click is already focused; keep it so the chord stays on chrome.
        restoreSettingsExitFocus(null, settingsButtonRef.current);
        return { open: false, section, pluginDetailId: null, pluginDetailName: null };
      }
      return { open: true, section, pluginDetailId: null, pluginDetailName: null };
    });
  }, []);
  const [find, setFind] = useState<{ open: boolean; replace: boolean; query?: string; seed?: number }>(
    { open: false, replace: false },
  );
  const findRef = useRef(find);
  findRef.current = find;
  /*
   * The last search that was actually run, so Find Next can repeat it.
   *
   * The bar owns these while it is open; this remembers what it last asked for
   * so the stepping commands mean the same search after it has been closed.
   */
  const findOptionsRef = useRef({ caseSensitive: false, wholeWord: false, regex: false });
  /** The last query the find bar ran, for Find Next and Previous with the bar closed. */
  const lastQueryRef = useRef('');
  const cleanStateRef = useRef<'Opened' | 'Saved'>('Opened');
  const dirtyDocumentIds = useMemo(
    () => new Set([...docs.values()].filter((doc) => doc.dirty).map((doc) => doc.document.documentId)),
    [docs],
  );
  if (!pluginHostRef.current) pluginHostRef.current = createRendererPluginHosts();

  /*
   * The editor came up before the snapshots did, so this batch is the one that
   * gets told. Watched as state rather than by wrapping the stream's own
   * writer, which stays the single thing that writes snapshot state.
   */
  useEffect(() => {
    if (!awaitingSnapshotsRef.current) return;
    if (pluginSnapshots.length === 0) return;
    awaitingSnapshotsRef.current = false;
    announceEditorRef.current();
  }, [pluginSnapshots]);

  /*
   * A plugin that changes how notes are drawn starts as soon as it is switched
   * on while a note is open. Left idle like a plugin of commands, Sidenotes
   * turned back on would draw nothing until the next note opened, which reads
   * as the switch not working.
   */
  useEffect(() => {
    if (!editorRef.current) return;
    const drawingWaits = pluginSnapshots.some((snapshot) => snapshot.desiredEnabled
      && snapshot.lifecycle === 'enabled-idle' && DRAWING_PLUGINS.has(snapshot.id));
    if (drawingWaits) announceEditorRef.current();
  }, [pluginSnapshots]);

  const pluginSnapshot = pluginSnapshots.find((snapshot) => snapshot.id === rendererProofManifest.id);
  const filename = useMemo(() => opened?.path.split(/[\\/]/).at(-1) ?? 'No document', [opened]);
  // The containing folder, shortened to a leading tilde inside the home
  // directory, which is where documents nearly always are and where the
  // absolute prefix is pure noise.
  const containingFolder = useMemo(() => {
    if (!opened) return '';
    // Cut at the last separator rather than splitting and rejoining. Rejoining
    // on '/' would rewrite a Windows path into a shape the platform does not
    // use, and would leave it unable to match a home directory spelled with
    // backslashes, so the shortening below would never fire there.
    const cut = Math.max(opened.path.lastIndexOf('/'), opened.path.lastIndexOf('\\'));
    const directory = cut > 0 ? opened.path.slice(0, cut) : opened.path;
    const home = window.notoPlatform?.home;
    return home && directory.startsWith(home) ? `~${directory.slice(home.length)}` : directory;
  }, [opened]);

  /*
   * The breadcrumb over the document: where the note is, then its name.
   *
   * Inside an open folder the path is relative to the folder, which is the
   * frame the reader is already in; outside one it is the shortened folder.
   * Only the folder the note is in is shown, since a title bar is not the
   * place to read a six-level path in full, and the name must never give way
   * to it.
   */
  const crumbs = useMemo((): readonly string[] => {
    if (!opened) return [];
    const cut = Math.max(opened.path.lastIndexOf('/'), opened.path.lastIndexOf('\\'));
    const directory = cut > 0 ? opened.path.slice(0, cut) : '';
    const root = folder.root;
    const inside = root !== null && (directory === root || directory.startsWith(`${root}/`) || directory.startsWith(`${root}\\`));
    const shown = inside ? `${folder.name ?? ''}${directory.slice(root.length)}` : containingFolder;
    const segments = shown.split(/[\\/]/).filter((segment) => segment.length > 0);
    return segments.slice(-1);
  }, [opened, folder, containingFolder]);

  const updateRecoveryBarrier = (value: boolean) => {
    recoveryBarrierRef.current = value;
    setRecoveryBarrier(value);
  };

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = settings.theme === 'system' ? (media.matches ? 'dark' : 'light') : settings.theme;
      setTheme(resolved);
      const changed = globalThis.document.documentElement.dataset.theme !== resolved;
      globalThis.document.documentElement.dataset.theme = resolved;
      globalThis.document.documentElement.style.colorScheme = resolved;
      // A `<picture>` in a note picks its source by the theme.
      if (changed) for (const editor of editorsRef.current.values()) editor.refreshImages();
    };
    apply();
    // Following the system means reacting when it changes, not only at launch.
    if (settings.theme !== 'system') return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings.theme]);

  /**
   * Document typography as custom properties on the root, and the page width
   * as an attribute.
   *
   * Size and leading are numbers the reader owns, so they go in as values. The
   * width is a mode, because the pixels it resolves to depend on the canvas,
   * and the stylesheet is the one place that knows the canvas: it computes
   * each mode as a share of the width beside the rail, capped, and never more
   * than the canvas itself. See `WIDTH_MODES`.
   */
  useEffect(() => {
    const root = globalThis.document.documentElement;
    /*
     * The interface is zoomed as a whole by main (`uiScale`), as a browser
     * zooms a page. The document's text and the sidebar's names are held to
     * the sizes set for them by dividing by that zoom, so each is set on its
     * own: a larger interface is not a larger page.
     */
    const zoom = settings.uiScale > 0 ? settings.uiScale : 1;
    root.style.setProperty('--ui-scale', String(zoom));
    // The note's own zoom multiplies its text and its measure, as a browser's
    // does a page; `--doc-scale` carries it to sizes set in pixels inside the note.
    const docZoom = settings.docZoom > 0 ? settings.docZoom : 1;
    root.style.setProperty('--doc-zoom', String(docZoom));
    root.style.setProperty('--doc-font-size', `${(settings.fontSize * docZoom) / zoom}px`);
    root.style.setProperty('--doc-scale', String((settings.fontSize * docZoom) / 15 / zoom));
    root.style.setProperty('--rail-font-size', `${settings.railFontSize / zoom}px`);
    root.style.setProperty('--rail-scale', String(settings.railFontSize / 14 / zoom));
    // A family leads its stack as a name and a comma; names with quotes are refused at the settings boundary.
    const lead = (name: string, family: string) => {
      if (family) root.style.setProperty(name, `"${family}",`);
      else root.style.removeProperty(name);
    };
    lead('--ui-lead', settings.uiFontFamily);
    lead('--rail-lead', settings.railFontFamily);
    root.style.setProperty('--doc-line-height', `${settings.lineHeight}`);
    root.dataset.widthMode = settings.widthMode;
    root.dataset.proseFace = settings.proseFace;
    if (settings.proseFontFamily) {
      root.dataset.proseFont = 'custom';
      // Quote the family for CSS; names with quotes are refused at the settings boundary.
      root.style.setProperty('--prose-font-family', `"${settings.proseFontFamily}"`);
    } else {
      delete root.dataset.proseFont;
      root.style.removeProperty('--prose-font-family');
    }
    root.dataset.codeLineNumbers = settings.codeLineNumbers ? 'on' : 'off';
    root.dataset.codeWrap = settings.codeWrap ? 'on' : 'off';
    root.dataset.sheetWidth = String(settings.sheetWidth);
    root.dataset.codeIndentGuides = settings.codeIndentGuides ? 'on' : 'off';
    root.dataset.codeTabMarkers = settings.codeTabMarkers ? 'on' : 'off';
    root.dataset.timelines = settings.timelines ? 'on' : 'off';
    root.dataset.diagramFit = settings.diagramFit ? 'on' : 'off';
    root.dataset.focusMode = settings.focusMode ? 'on' : 'off';
    root.dataset.gitMarks = settings.gitMarks ? 'on' : 'off';
  }, [settings.fontSize, settings.docZoom, settings.uiScale, settings.railFontSize, settings.uiFontFamily, settings.railFontFamily,
    settings.lineHeight, settings.widthMode, settings.proseFace, settings.proseFontFamily,
    settings.codeLineNumbers, settings.codeWrap, settings.sheetWidth, settings.codeIndentGuides, settings.codeTabMarkers,
    settings.timelines, settings.diagramFit, settings.focusMode, settings.gitMarks]);

  /**
   * The user's own stylesheet, layered over the theme.
   *
   * Injected as a single style element that is replaced wholesale on every
   * change, because a stylesheet appended twice is a stylesheet that fights
   * itself. Main reads the file; the renderer never touches the filesystem.
   */
  useEffect(() => {
    const root = globalThis.document;
    let active = true;
    /*
     * A constructed stylesheet, not a `<style>` element.
     *
     * The renderer's Content Security Policy is `style-src 'self'`, which
     * refuses an inline style element outright: the element appears in the DOM
     * and the browser simply declines to apply it, which is a failure with no
     * symptom except the theme not working. A stylesheet built by script is not
     * parsed from markup and is not covered by that directive, so the policy
     * stays exactly as strict as it was. Adopted sheets also come last in the
     * cascade, which is half of why a custom theme can override anything.
     */
    const apply = (css: string) => {
      if (!active) return;
      const sheet = themeSheet();
      const sheets = root.adoptedStyleSheets.filter((existing) => existing !== sheet);
      if (!css) { root.adoptedStyleSheets = sheets; return; }
      try {
        sheet.replaceSync(css);
      } catch {
        setThemeProblem('That stylesheet could not be parsed.');
        root.adoptedStyleSheets = sheets;
        return;
      }
      root.adoptedStyleSheets = [...sheets, sheet];
    };
    if (!settings.customCssPath) { apply(''); return () => { active = false; }; }
    void window.notoSettings.readThemeCss({ version: 1, requestId: rid('theme-css') })
      .then((result) => {
        if (!active) return;
        apply(result.ok ? result.value.css : '');
        setThemeProblem(result.ok ? result.value.problem : 'The stylesheet could not be read.');
      })
      .catch(() => { apply(''); setThemeProblem('The stylesheet could not be read.'); });
    return () => { active = false; };
  }, [settings.customCssPath, themeReload]);

  // Read once at startup, then follow any change main publishes.
  useEffect(() => {
    let active = true;
    void window.notoSettings.read({ version: 1, requestId: rid('settings-read') })
      .then((result) => {
        if (!active || !result.ok) return;
        adoptSettings(result.value.settings);
        if (result.value.settings.sidebarOnLaunch) setRail({ open: true, view: 'files' });
      });
    const unsubscribe = window.notoSettings.onChanged((event) => {
      // While this window's own writes are landing, the echo of an earlier one
      // would put back a value the reader has already moved past; the answer
      // to the last write is what is taken then.
      if (active && settingsWritesInFlightRef.current === 0) adoptSettings(event.settings);
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  /** Window width for the live rail ceiling (35% of screen). */
  const [viewportWidth, setViewportWidth] = useState(() => (
    typeof window !== 'undefined' ? window.innerWidth : 0
  ));
  useEffect(() => {
    // A column the window's width moves (the rail's ceiling, the pane's) goes
    // there at once, as under a drag: eased, the rail, whose own width is
    // already the new one, lay over the page until the column caught up.
    let settle: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      const shell = window.document.querySelector('.app-shell');
      shell?.classList.add('is-resizing-window');
      if (settle !== null) clearTimeout(settle);
      settle = setTimeout(() => { settle = null; shell?.classList.remove('is-resizing-window'); }, 200);
      setViewportWidth(window.innerWidth);
    };
    setViewportWidth(window.innerWidth);
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('resize', sync);
      if (settle !== null) clearTimeout(settle);
    };
  }, []);
  /** Applied rail width: clamp a stored value that outgrew a narrower window. */
  const appliedRailWidth = clampRailWidth(settings.railWidth, viewportWidth);
  const appliedInfoWidth = clampInfoWidth(settings.infoWidth, viewportWidth);

  const changeSettings = useCallback((
    patch: Partial<NotoSettingsV1> | ((current: NotoSettingsV1) => Partial<NotoSettingsV1>),
  ) => {
    // Applied locally at once so the control responds, then confirmed by main,
    // which is the value that survives a restart. Patches may be derived from
    // the latest state (page-width ring) so a second chord before React
    // re-renders does not re-read a stale settingsRef.
    const current = latestSettingsRef.current;
    const resolved = typeof patch === 'function' ? patch(current) : patch;
    adoptSettings({ ...current, ...resolved });
    // Only the latest write's answer is taken: two presses of a key in a
    // row write twice, and the first answer arriving after the second
    // press used to put the first value back, losing the second.
    settingsWriteRef.current += 1;
    settingsWritesInFlightRef.current += 1;
    const written = settingsWriteRef.current;
    void window.notoSettings.write({ version: 1, requestId: rid('settings-write'), patch: resolved })
      .then((result) => { if (result.ok && written === settingsWriteRef.current) adoptSettings(result.value.settings); })
      .finally(() => { settingsWritesInFlightRef.current -= 1; });
  }, [adoptSettings]);

  // A code block's Wrap button asks for the setting View > Wrap Lines in Code Blocks flips.
  useEffect(() => {
    const toggle = () => changeSettings((current) => ({ codeWrap: !current.codeWrap }));
    window.addEventListener(TOGGLE_CODE_WRAP, toggle);
    return () => window.removeEventListener(TOGGLE_CODE_WRAP, toggle);
  }, [changeSettings]);

  // The menu's commands and the keys the reader moved among them: the editor
  // answers the moved keys, and the palette's own key below follows its own.
  const keyedCommands = useMenuCommands();
  const movedKeys = useMemo(() => keyRemap(keyedCommands ?? [], settings.shortcutKeys), [keyedCommands, settings.shortcutKeys]);
  const commandChord = useCallback((id: string, fallback: string): string | null => {
    const command = keyedCommands?.find((candidate) => candidate.id === id);
    return command ? chordFor(command, settings.shortcutKeys) : fallback;
  }, [keyedCommands, settings.shortcutKeys]);
  // The key as the reader's platform writes it, or nothing when it has none.
  const keyLabel = (chord: string | null) => (chord ? displayChord(chord, platform === 'darwin') : '');
  const commandChordRef = useRef(commandChord);
  commandChordRef.current = commandChord;

  // The width every sheet is drawn at, which ⌘[ and ⌘] step in any of them.
  const sheetWidth = useMemo<SheetWidthControl>(() => ({
    width: settings.sheetWidth,
    onWidth: (width) => changeSettings({ sheetWidth: width }),
    disabled: settings.disabledShortcuts,
    mac: platform === 'darwin',
  }), [settings.sheetWidth, settings.disabledShortcuts, changeSettings, platform]);

  useEffect(() => {
    const client = new RendererPluginClient(pluginHostRef.current!, window.notoDesktop.plugins, (pluginId) => {
      // A plugin the reader installed: sandboxed in a worker unless it is
      // trusted fully, and either way gated by its own manifest.
      const install = pluginSnapshotsRef.current.find((snapshot) => snapshot.id === pluginId)?.presentation.install;
      if (!install) return undefined;
      const plugin = install.trust === 'full'
        ? trustedModulePlugin(install.codeUrl, install.manifest.name)
        : sandboxedPlugin(install.codeUrl, install.manifest.name);
      return new RendererPluginHost(() => undefined, { manifest: install.manifest, plugin });
    });
    pluginClientRef.current = client;
    // The snapshots may be the second of the two to arrive, so every update
    // asks again whether there is now an editor for a waiting plugin.
    const stream = createPluginSnapshotStream(setPluginSnapshots);
    let active = true;
    let authoritative = false;
    const unsubscribe = window.notoDesktop.plugins.onSnapshots((event) => {
      if (!stream.push(event.snapshots)) return;
      authoritative = true;
      setPluginAvailability('ready');
    });
    client.start();
    void window.notoDesktop.plugins.getSnapshots({
      version: PLUGIN_LIFECYCLE_VERSION,
      requestId: rid('plugins-get'),
    }).then((result) => {
      if (!active) return;
      if (result.ok) {
        if (stream.bootstrap(result.value.snapshots)) {
          authoritative = true;
          setPluginAvailability('ready');
        }
      } else if (!authoritative) setPluginAvailability('unavailable');
    }).catch(() => {
      if (active && !authoritative) setPluginAvailability('unavailable');
    });
    return () => {
      active = false;
      stream.close();
      unsubscribe();
      void client.dispose();
      if (pluginClientRef.current === client) pluginClientRef.current = null;
    };
  }, []);

  /**
   * Plugin hotkeys and the command palette.
   *
   * Hotkeys are read from the bundled manifests rather than hard coded, so a
   * plugin declaring a binding is enough to make it work. Dispatch goes to
   * main, which owns the manifest and decides whether the plugin may run; the
   * renderer never invokes plugin code directly.
   */
  useEffect(() => {
    const mac = platform === 'darwin';
    const onKeyDown = (event: KeyboardEvent) => {
      const chord = chordOfEvent(event, mac);
      if (!chord) return;
      // Switched off in the Shortcuts pane: the press is not this app's.
      if (settingsRef.current.disabledShortcuts.includes(chord)) return;
      // The palette's own chord, which the View menu holds too. On macOS the
      // menu answers first and this never runs; elsewhere, and for a press
      // a test synthesises, this is the way in. It was Command-K, which the
      // Format menu's Hyperlink has held since the palette moved.
      if (chord === commandChordRef.current('command-palette', 'Mod+Shift+P')) {
        event.preventDefault();
        // Same reason as the menu path: preferences is modal, and its scrim
        // would sit over the palette and swallow every click on a command.
        setPrefs((current) => ({ ...current, open: false }));
        setQuickOpen((current) => ({ ...current, open: false }));
        setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
        setTagBrowser((current) => ({ ...current, open: false }));
        setShortcuts(false);
        setPaletteOpen((current) => !current);
        return;
      }
      // A plugin that is off leaves its chord to the editor and the system:
      // Title Shift's Shift-Command-Up is also how macOS selects to the top,
      // and that went dead for everyone, plugin on or not.
      const owner = enabledPluginHotkey(pluginSnapshotsRef.current, chord, mac);
      if (!owner) return;
      event.preventDefault();
      void window.notoDesktop.plugins.triggerHotkey({
        version: PLUGIN_LIFECYCLE_VERSION,
        requestId: rid('plugin-hotkey'),
        keys: owner.keys,
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [platform]);

  /*
   * The palette owns the keyboard while it is open (`CommandPalette`); closing
   * it, by any route, hands the focus back to the document unless something
   * else, an export's save dialog or a plugin, has already taken it.
   */
  useEffect(() => {
    if (paletteOpen) { paletteWasOpen.current = true; return; }
    if (!paletteWasOpen.current) return;
    paletteWasOpen.current = false;
    const active = globalThis.document.activeElement;
    if (active === null || active === globalThis.document.body) editorRef.current?.focus();
  }, [paletteOpen]);
  const closePalette = useCallback(() => setPaletteOpen(false), []);

  const executePluginCommand = useCallback((pluginId: string, commandId: string) => {
    void window.notoDesktop.plugins.executeCommand({
      version: PLUGIN_LIFECYCLE_VERSION,
      requestId: rid('plugin-command'),
      pluginId,
      commandId,
    });
    setPaletteOpen(false);
    queueMicrotask(() => editorRef.current?.focus());
  }, []);

  /** Adopt a document that main has opened, from any entry point. */
  const adopt = useCallback((reply: FileTruthOpenReplyV1) => {
    const id = reply.document.documentId;
    const status: UiState = reply.initialOutcome
      ? 'Recovery failed'
      : reply.recovery ? 'Recovery needed' : 'Opened';

    setDocs((current) => {
      // Re-activating a document already open keeps the state it has built up,
      // including its save token and whether it has unsaved changes. Adopting
      // the original open reply again would hand back a token the store has
      // since replaced, and the next save would be refused as stale.
      if (current.has(id)) return current;
      const next = new Map(current);
      next.set(id, {
        opened: reply,
        document: reply.document,
        token: reply.saveToken,
        outcome: reply.initialOutcome,
        recovery: reply.recovery,
        dirty: false,
        state: status,
        cleanState: 'Opened',
      });
      return next;
    });

    setActiveId(id);
    activeIdRef.current = id;
    setLocalMessage(null);
    editorDirtyRef.current = false;
    updateRecoveryBarrier(Boolean(reply.recovery || reply.initialOutcome));
    cleanStateRef.current = 'Opened';
  }, []);

  /**
   * Subscribe before asking.
   *
   * A document named on the command line is opened by main as soon as the page
   * loads, which can land before or after this component mounts. Subscribing
   * first and then querying covers both orderings without a race.
   */
  useEffect(() => {
    let active = true;
    const unsubscribe = window.notoWorkspace.onDocumentOpened((event) => {
      if (active) {
        setCodeView(null);
        adopt(event.opened);
      }
    });
    const unsubscribeCode = window.notoWorkspace.onCodeViewChanged((event) => {
      if (active) {
        setCodeView(event.codeView);
        // Source Code Mode is for a markdown note; a read-only code pane
        // replaces it, so the mode does not stay armed underneath.
        if (event.codeView) setSourceMode(false);
      }
    });
    /*
     * The file behind a document moved under it.
     *
     * A rebase is the quiet case and needs no reader at all: the bytes are the
     * same and only the file's identity moved, which a git checkout or a touch
     * does, so the new save token is taken and a standing conflict, if the
     * reader hit one, is cleared because it no longer applies.
     *
     * A change is only taken silently when nothing is unsaved. A note with
     * unsaved changes is never replaced without being asked, whatever the
     * setting says.
     */
    const unsubscribeExternal = window.notoFileTruth.onExternalChange((event) => {
      if (!active) return;
      // A clean note deleted on disk closes by itself when asked to. Decided
      // here, once, rather than in the updater below, which React may run
      // twice; done after the render that marks it removed.
      if (event.kind === 'missing') {
        const before = docsRef.current.get(event.documentId);
        if (before && !before.dirty && settingsRef.current.closeRemovedNotes) {
          setTimeout(() => discardRemovedRef.current(event.documentId, 'closed'), 0);
        }
      }
      setDocs((current) => {
        const existing = current.get(event.documentId);
        if (!existing) return current;
        const next = new Map(current);
        if (event.kind === 'rebased') {
          next.set(event.documentId, {
            ...existing,
            token: event.saveToken ?? existing.token,
            state: existing.state === 'External conflict' ? existing.cleanState : existing.state,
            outcome: existing.state === 'External conflict' ? null : existing.outcome,
          });
          return next;
        }
        if (event.kind === 'missing') {
          next.set(event.documentId, { ...existing, state: 'File removed' });
          return next;
        }
        if (!existing.dirty && settingsRef.current.reloadExternalChanges) {
          void reloadFromDiskRef.current(event.documentId);
          return current;
        }
        next.set(event.documentId, { ...existing, state: 'Changed on disk' });
        return next;
      });
    });
    const unsubscribeTree = window.notoWorkspace.onTreeChanged((event) => {
      if (!active) return;
      // Main names the folders whose listings may have changed when it knows; the tree reads only those.
      setTreeVersion((current) => ({ token: current.token + 1, only: event.directories }));
      // What quick open and wiki links match against is stale too. Main walks
      // again only when the change was structural; otherwise this is its cache.
      void ensureFileIndexRef.current();
    });
    const unsubscribeGit = window.notoWorkspace.onGitMarksChanged((event) => {
      if (active) setGitMarks(event);
    });
    // The folder's memory opened or took in new reads: whatever asked it asks again.
    const unsubscribeMemory = window.notoWorkspace.onMemoryChanged(() => {
      slotState.memoryMoved();
      setMemoryVersion((current) => current + 1);
    });
    const unsubscribeGitBlocks = window.notoWorkspace.onGitBlocksChanged((event) => {
      if (!active) return;
      gitBlocksRef.current.set(event.documentId, event);
      editorsRef.current.get(event.documentId)?.setGitBlocks(event);
      setGitBlocksVersion((current) => current + 1);
    });
    // Marks for a folder opened before this page could listen.
    void window.notoWorkspace.gitMarks({ version: 1, requestId: rid('ws-git') })
      .then((result) => { if (active && result.ok) setGitMarks((current) => current ?? result.value); })
      .catch(() => { /* No marks is the ordinary answer. */ });
    const unsubscribeRename = window.notoWorkspace.onRenameRow((event) => {
      if (active) beginNamingRef.current(event.path, event.intent);
    });
    const unsubscribeTabs = window.notoWorkspace.onTabsChanged((event) => {
      if (!active) return;
      setTabs(event.tabs);
      // Main owns which documents exist, so anything it no longer lists has
      // been closed and its editor should be released.
      const live = new Set(event.tabs.map((tab) => tab.documentId));
      // A note renamed or moved keeps its document, and main lists it at its
      // new path. The path it was opened at is what the title bar, links and
      // exports read, so it follows. Compared with the last list rather than
      // with the open reply, which may spell the same file another way.
      const moved = new Map<string, string>();
      for (const tab of event.tabs) {
        const before = tabPathsRef.current.get(tab.documentId);
        if (before !== undefined && before !== tab.path) moved.set(tab.documentId, tab.path);
      }
      tabPathsRef.current = new Map(event.tabs.map((tab) => [tab.documentId, tab.path]));
      setDocs((current) => {
        if ([...current.keys()].every((id) => live.has(id) && !moved.has(id))) return current;
        const next = new Map<string, OpenDocumentState>();
        for (const [id, doc] of current) {
          if (!live.has(id)) continue;
          const path = moved.get(id);
          next.set(id, path === undefined ? doc : { ...doc, opened: { ...doc.opened, path } });
        }
        return next;
      });
      for (const id of [...editorsRef.current.keys()]) {
        if (!live.has(id)) editorsRef.current.delete(id);
      }
      const activeTab = event.tabs.find((tab) => tab.active) ?? null;
      setActiveId(activeTab?.documentId ?? null);
      activeIdRef.current = activeTab?.documentId ?? null;

      // Past `KEEP_LOADED`, let go of the notes least recently in front that
      // hold nothing unsaved. Done here, on every change to what is open, so
      // a note opened by main (a recent file, the command line, Finder) is
      // counted as surely as one opened from the tree.
      const listed = new Set(event.tabs.map((tab) => tab.path));
      for (const path of releasingRef.current) if (!listed.has(path)) releasingRef.current.delete(path);
      const excess = event.tabs.length - releasingRef.current.size - KEEP_LOADED;
      if (excess > 0) {
        const idle = event.tabs
          .filter((tab) => !tab.active && !releasingRef.current.has(tab.path)
            && !(docsRef.current.get(tab.documentId)?.dirty ?? false))
          .sort((a, b) => a.activatedAt - b.activatedAt)
          .slice(0, excess);
        for (const tab of idle) {
          releasingRef.current.add(tab.path);
          void window.notoWorkspace.closeTab({ version: 1, requestId: rid('tab-release'), path: tab.path, release: true });
        }
      }
    });
    const adoptFolder = (event: { root: string | null; name: string | null; chosen?: boolean }) => {
      setFolder({ root: event.root, name: event.name });
      // A new folder changes what main will serve as an image, so notes that
      // are already open draw theirs again rather than keeping a stale refusal.
      editorsRef.current.forEach((editor) => editor.refreshImages());
      if (event.root && event.chosen) setRail({ open: true, view: 'files' });
      // Every route into a folder ends here, including the menu item, which
      // does not go through the renderer's own handler at all.
      refreshRecentFoldersRef.current();
      // Not awaited: the walk is a background job and the window stays live
      // through it. Following a wiki link needs the same index quick open does,
      // and it has no moment of its own to ask for it.
      void ensureFileIndexRef.current();
    };
    const unsubscribeFolder = window.notoWorkspace.onFolderChanged((event) => {
      if (active) adoptFolder(event);
    });
    // A folder named on the command line opens before this page can listen,
    // so ask, the way the document is asked for below.
    void window.notoWorkspace.folder({ version: 1, requestId: rid('ws-folder') })
      .then((result) => {
        if (active && result.ok && result.value.root) adoptFolder(result.value);
      })
      .catch(() => { /* Nothing to adopt is the ordinary answer. */ });
    const unsubscribeClosed = window.notoWorkspace.onDocumentClosed(() => {
      if (!active) return;
      setActiveId(null);
      activeIdRef.current = null;
      setShellState('No document');
    });

    const open = async () => {
      try {
        const result = await window.notoFileTruth.open({ version: 1, requestId: rid('ft-open') });
        if (!active) return;
        if (!result.ok) {
          // No document yet is the ordinary first-run state, not a failure.
          setState('No document');
          return;
        }
        adopt(result.value);
      } catch (error) {
        if (!active) return;
        updateRecoveryBarrier(true);
        setPending(false);
        setLocalMessage(actionableFileTruthMessage(error, 'The document could not be opened.'));
        setState('Save failed');
      }
    };
    void open();
    return () => {
      active = false;
      unsubscribe();
      unsubscribeCode();
      unsubscribeExternal();
      unsubscribeTree();
      unsubscribeGit();
      unsubscribeGitBlocks();
      unsubscribeMemory();
      unsubscribeRename();
      unsubscribeTabs();
      unsubscribeFolder();
      unsubscribeClosed();
    };
  }, [adopt]);

  // Keep the active editor reference pointing at the document in front, so
  // every command in this component keeps working without knowing about tabs.
  useEffect(() => {
    editorRef.current = activeId ? editorsRef.current.get(activeId) ?? null : null;
    if (active) {
      editorDirtyRef.current = active.dirty;
      cleanStateRef.current = active.cleanState;
    }
    const pending = pendingMatchRef.current;
    const editor = editorRef.current;
    if (pending && editor && active?.opened.path === pending.path) {
      pendingMatchRef.current = null;
      if (typeof pending.line === 'number' && pending.line >= 1) {
        editor.focusBlock(blockAtLine(editor.getMarkdown(), pending.line), { at: 0.3 });
      }
      if (pending.query.length > 0) {
        setFind((current) => ({ open: true, replace: false, query: pending.query, seed: (current.seed ?? 0) + 1 }));
      }
    }
  }, [activeId, docs, active]);

  /* A sheet over the page gives the keys back when it closes (`focus-return.ts`). */
  const focusNoteInFront = () => {
    const editor = editorRef.current;
    if (!editor) return false;
    editor.focus();
    return true;
  };
  useFocusReturn(shortcuts, focusNoteInFront);
  useFocusReturn(debugConsole, focusNoteInFront);
  useFocusReturn(tableDialog, focusNoteInFront);

  useEffect(() => {
    caretMovedAtRef.current = performance.now();
    setScrolledBlock(null);
  }, [activeBlock, activeId]);
  useEffect(() => {
    const canvas = globalThis.document.getElementById('document-canvas');
    if (!canvas) return undefined;
    let frame = 0;
    // A turn of the wheel is the reader's, however soon after typing it comes.
    // Timed against the caret alone, a quick turn right after a keystroke was
    // over inside the quarter second the caret's own scrolling is given, and
    // the outline stayed on the caret's section for the whole scroll.
    let wheeledAt = -Infinity;
    const onWheel = () => { wheeledAt = performance.now(); };
    const onScroll = () => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        // The page brought along by the caret or by typing is not a scroll of the
        // reader's, unless the reader has turned the wheel since.
        const caretMovedAt = caretMovedAtRef.current;
        if (performance.now() - caretMovedAt < 250 && wheeledAt < caretMovedAt) return;
        const block = editorRef.current?.blockAtReadingLine(canvas) ?? null;
        if (block !== null) setScrolledBlock(block);
      });
    };
    canvas.addEventListener('wheel', onWheel, { passive: true });
    canvas.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('scroll', onScroll);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [activeId]);

  /* Each note keeps its place in the shared page (daily-use audit, finding 7). */
  useReadingAnchors({
    canvasId: 'document-canvas',
    activeId,
    activePath: active?.opened.path ?? null,
    editors: editorsRef,
    editorsReady,
    paused: sourceMode || codeView !== null,
    jumping: () => pendingMatchRef.current !== null,
    placedOnReturn: () => {
      const placed = sourcePlacedRef.current;
      sourcePlacedRef.current = false;
      return placed;
    },
  });

  /** The folders opened before, refreshed whenever one is. */
  const refreshRecentFolders = useCallback(() => {
    void window.notoWorkspace.recentFolders({ version: 1, requestId: rid('recent-folders') })
      .then((result) => { if (result.ok) setRecentFolders(result.value.files); });
  }, []);

  refreshRecentFoldersRef.current = refreshRecentFolders;
  useEffect(refreshRecentFolders, [refreshRecentFolders]);

  const chooseFolder = useCallback(() => {
    void window.notoWorkspace.openFolder({ version: 1, requestId: rid('folder-open') })
      .then((result) => {
        if (result.ok) setFolder({ root: result.value.root, name: result.value.name });
        refreshRecentFolders();
      });
  }, [refreshRecentFolders]);

  const openRecentFolder = useCallback((target: string) => {
    void window.notoWorkspace.openRecentFolder({
      version: 1, requestId: rid('folder-recent'), path: target,
    }).then((result) => {
      if (result.ok) setFolder({ root: result.value.root, name: result.value.name });
      // Whether it opened or had vanished, the list has moved on either way.
      refreshRecentFolders();
    });
  }, [refreshRecentFolders]);

  const listFolder = useCallback(async (directory: string) => {
    const result = await window.notoWorkspace.listFolder({
      version: 1, requestId: rid('folder-list'), path: directory,
    });
    if (!result.ok) throw new Error(result.error.message);
    return result.value.entries;
  }, []);

  const openFromTree = useCallback((filePath: string) => {
    // Same confirmed-open path as Quick Open: frecency only advances when this
    // succeeds, and a failed tree click does not pollute the ranking.
    void openPathRef.current(filePath);
    putOverlayRailAway();
  }, [putOverlayRailAway]);

  const closeTab = useCallback((filePath: string) => {
    void window.notoWorkspace.closeTab({ version: 1, requestId: rid('tab-close'), path: filePath });
  }, []);

  useEffect(() => {
    void window.notoWorkspace.recent({ version: 1, requestId: rid('recent') })
      .then((result) => { if (result.ok) setRecent(result.value.files); })
      .catch(() => setRecent([]));
  }, [document]);

  /** Record an outcome against the active document. */
  const setOutcome = (value: FileTruthSaveOutcomeV1 | null) => {
    const id = activeIdRef.current;
    if (id) patchDoc(id, { outcome: value });
  };

  const present = (
    value: FileTruthSaveOutcomeV1,
    captureId?: number,
    target?: { readonly id: string | null; readonly editor: NotoEditor | null },
  ) => {
    // The document this save belongs to, not whichever note is in front now. A
    // save that finishes after the reader moved to another note must land on
    // its own document: reading the active id here gave the other note this
    // one's token and clean baseline, so its real edits looked saved.
    const id = target ? target.id : activeIdRef.current;
    const inFront = id === activeIdRef.current;
    const editor = target ? target.editor : editorRef.current;
    const barrier = outcomeHasRecoveryEvidence(value);
    if (id) {
      patchDoc(id, {
        outcome: value,
        ...('recovery' in value && value.recovery
          ? { recovery: value.recovery }
          : !barrier && value.status === 'saved' ? { recovery: null } : {}),
      });
    }
    setPending(false);
    // The shell shows the note in front; a note behind it keeps its result in
    // its own record and shows it when it comes forward.
    if (inFront) {
      updateRecoveryBarrier(barrier);
      setLocalMessage(null);
    }
    const shown = barrier && value.status === 'copy-saved'
      ? (state === 'Recovery failed' || state === 'Cleanup failed' ? state : 'Recovery needed')
      : presentFileTruthOutcome(value).state;
    if (id) patchDoc(id, { state: shown });
    else setState(shown);

    const accepted = acceptedSaveOutcome(value);
    if (accepted && id) {
      patchDoc(id, { token: accepted.saveToken, document: accepted.document, cleanState: 'Saved' });
      // Record the new clean state before committing. `commit` reports the
      // editor clean, and that callback reads `cleanStateRef`; setting it
      // afterwards would relabel a successful save as merely "Opened".
      if (inFront) cleanStateRef.current = 'Saved';
      // Adopt the saved document as the clean baseline without disturbing the
      // caret or the undo history, in the editor the save was taken from.
      editor?.commit(accepted.document, captureId);
    }
  };

  /**
   * Automatic saving.
   *
   * Debounced against typing rather than fired once the document turns dirty,
   * because a save costs between 226 ms and several seconds depending on the
   * document, and saving mid-word on a large file would stall the very typing
   * that triggered it.
   *
   * It refuses in exactly the cases the Save button is refused: a save already
   * in flight, a recovery record standing, a file that changed underneath us.
   * Automatic saving must not be a way to reach a path the manual one guards,
   * and an external conflict resolved automatically is data loss nobody
   * watched happen.
   */
  const saveRef = useRef<(targetId?: string) => Promise<void>>(async () => {});
  // Autosave debounce without setState on every keystroke: a typingTick state
  // re-rendered the whole shell (~React commit) on the caret-in-viewport path.
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteTagsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alertRef = useRef<HTMLElement>(null);
  const clearAutoSaveTimer = useCallback(() => {
    if (autoSaveTimerRef.current !== null) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  }, []);
  const scheduleAutoSave = useCallback(() => {
    if (!settings.autoSave || !editorDirty || pending) return;
    if (recoveryBarrier || state === 'External conflict' || state === 'Stale editor revision') return;
    clearAutoSaveTimer();
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void saveRef.current();
    }, settings.autoSaveDelayMs);
  }, [
    settings.autoSave,
    settings.autoSaveDelayMs,
    editorDirty,
    pending,
    recoveryBarrier,
    state,
    clearAutoSaveTimer,
  ]);
  const bumpTyping = useCallback(() => {
    scheduleAutoSave();
  }, [scheduleAutoSave]);

  useEffect(() => {
    scheduleAutoSave();
    return () => clearAutoSaveTimer();
  }, [scheduleAutoSave, clearAutoSaveTimer]);

  const scheduleNoteTags = useCallback((documentId: string) => {
    if (!settings.fileTags) return;
    if (noteTagsTimerRef.current !== null) clearTimeout(noteTagsTimerRef.current);
    noteTagsTimerRef.current = setTimeout(() => {
      noteTagsTimerRef.current = null;
      if (documentId !== activeIdRef.current) return;
      const markdown = editorsRef.current.get(documentId)?.getMarkdown() ?? '';
      setNoteTags(parseTagsFromMarkdown(markdown));
    }, 200);
  }, [settings.fileTags]);

  useEffect(() => () => {
    if (noteTagsTimerRef.current !== null) clearTimeout(noteTagsTimerRef.current);
  }, []);

  /**
   * Save a note: the one in front, or `targetId`, one that is loaded behind it
   * (a note just left). Everything is read for that note, its editor and its
   * save token, so a save started as the reader moves on lands on its own note.
   */
  const save = async (targetId?: string, options?: { readonly force?: boolean }) => {
    // Captured with the editor: the reply may come back after the reader has
    // moved to another note, and must land on this one.
    const documentId = targetId ?? activeIdRef.current;
    const inFront = documentId === activeIdRef.current;
    const editor = documentId ? editorsRef.current.get(documentId) ?? (inFront ? editorRef.current : null) : editorRef.current;
    const token = documentId ? docsRef.current.get(documentId)?.token ?? null : null;
    const savedPath = documentId ? docsRef.current.get(documentId)?.opened.path ?? null : null;
    const mark = (value: UiState) => { if (documentId) patchDoc(documentId, { state: value }); else setState(value); };
    // Text still settling in the source view goes into the document first,
    // so a save a moment after typing there writes what is on screen.
    if (inFront) sourceFlushRef.current?.();
    if (!editor || !token) return;
    // The editor's own word on being dirty, because the flush above may have
    // just made it so and the state this closure holds is from before.
    const dirty = (inFront && editorDirty) || editor.isDirty;
    // A save asked for while one is landing is kept, not dropped: it runs once
    // that one has landed, if there is still something to save. Checked and
    // set before anything is captured, so a second trigger in the same tick
    // finds the first one and waits for it.
    if (pending || fileTruthBusyRef.current) {
      if (dirty && documentId) saveAgainRef.current = documentId;
      return;
    }
    // Restore writes a note whose file was deleted even with nothing unsaved:
    // the store recreates the path from what it accepted last.
    if (!dirty && options?.force !== true) return;
    fileTruthBusyRef.current = true;
    let capture: ReturnType<NotoEditor['captureSaveTicket']>;
    let base: NotoDocumentWire;
    try {
      capture = editor.captureSaveTicket();
      // The revision the transaction was captured against, which a saved
      // revision comes back as a patch to.
      base = editor.acceptedDocument;
    } catch (error) {
      // Nothing was captured, so there is nothing of this save to abandon.
      fileTruthBusyRef.current = false;
      const message = actionableFileTruthMessage(error, 'The editor refused this save. Finish the current word, then save again.');
      if (inFront) setLocalMessage(message);
      toastSave(false, savedPath, message);
      mark('Unsaved changes');
      return;
    }
    try {
      setPending(true);
      mark('Saving');
      const reply = await window.notoFileTruth.save({
        version: 1,
        requestId: rid('ft-save'),
        candidate: { version: 3, saveToken: token, transaction: capture.transaction },
      });
      const result = await materializeSaveReply(reply, base, async (revisionId) => {
        const whole = await window.notoFileTruth.document({
          version: 1, requestId: rid('ft-document'), documentId: base.documentId, revisionId,
        });
        return whole.ok ? whole.value : null;
      });
      const failed = (message: string) => {
        editor.abandonSave(capture.captureId);
        setPending(false);
        if (documentId) patchDoc(documentId, { outcome: null, state: 'Save failed' });
        if (documentId === activeIdRef.current) setLocalMessage(message);
        toastSave(false, savedPath, message);
      };
      if (!result.ok) {
        failed(actionableFileTruthMessage(result.error.message, 'The save transport failed. Your edits are still here.'));
        return;
      }
      // A refusal (a conflict, another transaction) never commits, and this
      // capture is done with either way.
      const accepted = acceptedSaveOutcome(result.value) !== null;
      if (!accepted) editor.abandonSave(capture.captureId);
      present(result.value, capture.captureId, { id: documentId, editor });
      toastSave(accepted, savedPath, accepted ? null : refusedSaveReason(result.value));
    } catch (error) {
      editor.abandonSave(capture.captureId);
      setPending(false);
      if (documentId) patchDoc(documentId, { outcome: null, state: 'Save failed' });
      const message = actionableFileTruthMessage(error, 'The save transport failed. Your edits are still here.');
      if (documentId === activeIdRef.current) {
        updateRecoveryBarrier(true);
        setLocalMessage(message);
      }
      toastSave(false, savedPath, message);
    } finally {
      fileTruthBusyRef.current = false;
    }
  };

  const recover = async () => {
    if (fileTruthBusyRef.current) return;
    fileTruthBusyRef.current = true;
    try {
      setPending(true);
      const result = await window.notoFileTruth.recover({ version: 1, requestId: rid('ft-recover') });
      if (!result.ok) {
        setPending(false);
        setLocalMessage(actionableFileTruthMessage(result.error.message, 'Recovery transport failed. Evidence remains on disk.'));
        setState('Recovery failed');
        return;
      }
      present(result.value);
    } catch (error) {
      setPending(false);
      setOutcome(null);
      updateRecoveryBarrier(true);
      setLocalMessage(actionableFileTruthMessage(error, 'Recovery transport failed. Evidence remains on disk.'));
      setState('Recovery failed');
    } finally {
      fileTruthBusyRef.current = false;
    }
  };

  saveRef.current = save;

  // The save that waited for another to land, now that it has: on its own
  // note, in front or not, and not past a refusal (a conflict, a recovery
  // record, a failed write), which waits for the person as the first save did.
  useEffect(() => {
    if (pending || saveAgainRef.current === null) return;
    const again = saveAgainRef.current;
    saveAgainRef.current = null;
    const held = docsRef.current.get(again);
    if (!held) return;
    if (again === activeIdRef.current && recoveryBarrier) return;
    if (held.recovery || held.state === 'External conflict' || held.state === 'Stale editor revision' || held.state === 'Save failed') return;
    void saveRef.current(again);
  }, [pending, recoveryBarrier, state]);

  const saveCopy = async (): Promise<boolean> => {
    const editor = editorRef.current;
    if (!editor || !token || !opened) return false;

    // Ask where to put it. The menu item says "Save a Copy…", and the ellipsis
    // is a promise that the user gets to choose. This used to write
    // `<name>.md.noto-copy.md` beside the original without asking, which is
    // both a surprise and a file nobody wanted.
    const chosen = await window.notoWorkspace.saveAsDialog({
      version: 1,
      requestId: rid('save-as-dialog'),
    });
    if (!chosen.ok || chosen.value.token === null) return false;

    if (fileTruthBusyRef.current) return false;
    fileTruthBusyRef.current = true;
    let copyCapture: number | null = null;
    setPending(true);
    try {
      const { captureId, transaction } = editor.captureSaveTicket();
      copyCapture = captureId;
      const result = await window.notoFileTruth.saveCopy({
        version: 1,
        requestId: rid('ft-copy'),
        destinationToken: chosen.value.token,
        candidate: { version: 3, saveToken: token, transaction },
      });
      if (!result.ok) {
        setPending(false);
        const message = actionableFileTruthMessage(result.error.message, 'Save a copy failed. The original is unchanged.');
        setLocalMessage(message);
        toastSave(false, chosen.value.path, message, true);
        setState('Save failed');
        return false;
      }
      present(result.value);
      const copied = result.value.status === 'copy-saved';
      toastSave(copied, copied && result.value.status === 'copy-saved' ? result.value.destinationPath : chosen.value.path,
        copied ? null : refusedSaveReason(result.value), true);
      return copied;
    } catch (error) {
      setPending(false);
      setOutcome(null);
      const message = actionableFileTruthMessage(error, 'Save a copy failed. The original is unchanged.');
      setLocalMessage(message);
      toastSave(false, chosen.value.path, message, true);
      setState('Save failed');
      return false;
    } finally {
      // A copy never becomes the clean baseline, so its capture is dropped.
      if (copyCapture !== null) editor.abandonSave(copyCapture);
      fileTruthBusyRef.current = false;
    }
  };

  /*
   * Opening a note does not ask about the unsaved one in front. It used to,
   * from when opening replaced the document, with a prompt that said the
   * changes would be lost. Each note keeps its own editor now, and one with
   * unsaved changes is never let go (see `KEEP_LOADED`), so nothing is lost
   * and the prompt only stood between the reader and the next note.
   */

  const openWithDialog = useCallback(async () => {
    setOpenError(null);
    try {
      const result = await window.notoWorkspace.openDialog({ version: 1, requestId: rid('open-dialog') });
      // A dismissed dialog reports ok with a null document; nothing to do.
      if (!result.ok) setOpenError(actionableFileTruthMessage(result.error.message, 'That file could not be opened.'));
    } catch (error) {
      setOpenError(actionableFileTruthMessage(error, 'That file could not be opened.'));
    }
  }, []);

  /**
   * Before the note in front is left for another file: its unsaved changes are
   * saved, or, when the reader asked to be asked, saved, put back as on disk,
   * or kept by staying. A note is never left behind as a draft, which a change
   * on disk, a return to it or a quit would each have to reckon with. Resolves
   * false when the reader stays.
   */
  /** Set while a note is being settled before it is left, so a second leave waits its turn rather than asking twice. */
  const leavingRef = useRef(false);
  /** The notes settled on the way out, so the watch on the front below does not settle them again. */
  const settledRef = useRef(new Set<string>());

  /**
   * Save a note, or put it back as it is on disk, or bring it back to the
   * front: what the reader chose for a note being left. Resolves whether the
   * note is settled, nothing of it left unsaved.
   */
  const settleNote = useCallback(async (id: string, choice: LeaveChoice): Promise<boolean> => {
    const editor = editorsRef.current.get(id);
    if (!editor) return true;
    if (choice === 'cancel') return false;
    // A save already landing is waited for, so this one is not parked behind
    // it and forgotten once the note is no longer in front.
    for (let waited = 0; fileTruthBusyRef.current && waited < 200; waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (choice === 'discard') await reloadFromDiskRef.current(id);
    else await saveRef.current(id);
    return !editor.isDirty;
  }, []);
  const settleNoteRef = useRef(settleNote);
  settleNoteRef.current = settleNote;

  const askAboutLeaving = (name: string): Promise<LeaveChoice> => new Promise<LeaveChoice>((resolve) => {
    setLeaveAsk({ name, answer: (choice) => { setLeaveAsk(null); resolve(choice); } });
  });

  const nameOfDocument = (id: string) => {
    const where = docsRef.current.get(id)?.opened.path ?? '';
    return where.split(/[\\/]/).pop() ?? where;
  };

  const leaveNoteInFront = useCallback(async (target: string | null): Promise<boolean> => {
    // One leave at a time: a second one, from a key pressed while the first
    // is asking or saving, waits for the reader to come back to it.
    if (leavingRef.current) return false;
    const id = activeIdRef.current;
    const doc = id ? docsRef.current.get(id) : undefined;
    const editor = id ? editorsRef.current.get(id) : undefined;
    sourceFlushRef.current?.();
    if (!id || !doc || !editor || !editor.isDirty) return true;
    if (target !== null && doc.opened.path === target) return true;
    leavingRef.current = true;
    try {
      clearAutoSaveTimer();
      const choice = settingsRef.current.leaveUnsaved === 'ask' ? await askAboutLeaving(nameOfDocument(id)) : 'save';
      // Something else came to the front while the question was up (a menu
      // item, a file from Finder); the watch on the front settles it.
      if (activeIdRef.current !== id) return false;
      if (choice === 'cancel') {
        editor.focus();
        return false;
      }
      settledRef.current.add(id);
      const settled = await settleNoteRef.current(id, choice);
      if (!settled) {
        settledRef.current.delete(id);
        // Refused or failed: the note stays in front with its changes, and says why.
        window.dispatchEvent(new CustomEvent('noto:notice', { detail: `"${nameOfDocument(id)}" could not be saved, so it stays open with its changes.` }));
        editor.focus();
        return false;
      }
      return true;
    } finally {
      leavingRef.current = false;
    }
  }, [clearAutoSaveTimer]);
  const leaveNoteInFrontRef = useRef(leaveNoteInFront);
  leaveNoteInFrontRef.current = leaveNoteInFront;

  /*
   * A note left by a way that did not ask first: New Note, Open, Open Recent,
   * Reopen Closed, a file from Finder or the command line, all opened by main.
   * Its changes are saved now, or, when the reader asked to be asked, the
   * question comes now, and Cancel brings the note back to the front.
   */
  const lastFrontRef = useRef<string | null>(null);
  useEffect(() => {
    const left = lastFrontRef.current;
    const front = codeView ? null : activeId;
    lastFrontRef.current = front;
    if (left === null || left === front) return;
    if (settledRef.current.delete(left)) return;
    const editor = editorsRef.current.get(left);
    if (!editor || !editor.isDirty || !docsRef.current.has(left)) return;
    void (async () => {
      const choice = settingsRef.current.leaveUnsaved === 'ask' ? await askAboutLeaving(nameOfDocument(left)) : 'save';
      if (choice === 'cancel') {
        const where = docsRef.current.get(left)?.opened.path;
        if (where) void window.notoWorkspace.activateTab({ version: 1, requestId: rid('tab-activate'), path: where });
        return;
      }
      if (!(await settleNoteRef.current(left, choice))) {
        window.dispatchEvent(new CustomEvent('noto:notice', { detail: `"${nameOfDocument(left)}" could not be saved; its changes are kept, and it is in the recent notes.` }));
      }
    })();
  }, [activeId, codeView]);

  const openPath = useCallback(async (filePath: string, from?: string | null, options?: { readonly caret?: boolean }) => {
    setOpenError(null);
    if (!(await leaveNoteInFrontRef.current(filePath))) return;
    // An automatic save waiting on the note being left goes now. Its timer was
    // cleared when the note left the front, so a note left within the delay
    // stayed unsaved; the save captures its own note and lands there.
    if (autoSaveTimerRef.current !== null) {
      clearAutoSaveTimer();
      void saveRef.current();
    }
    try {
      const result = await window.notoWorkspace.openPath({ version: 1, requestId: rid('open-path'), path: filePath, ...(from ? { from } : {}) });
      if (!result.ok) {
        // A replay that failed is over, and a note that cannot be opened is
        // not somewhere the trail should offer again.
        replayingRef.current = false;
        setTrail((current) => forgetTrail(current, filePath));
        const message = actionableFileTruthMessage(result.error.message, 'That file could not be opened.');
        setOpenError(message);
        // The error above is drawn only on the empty page. With a note open
        // it said nothing, and a file that would not open looked like a
        // click that had not landed; the status line says it instead.
        window.dispatchEvent(new CustomEvent('noto:notice', { detail: message }));
        return;
      }
      if ('codeView' in result.value) {
        setCodeView(result.value.codeView);
        setSourceMode(false);
        return;
      }
      if (options?.caret && result.value.opened) {
        caretWantedRef.current = { id: result.value.opened.documentId, tries: 0 };
        takeWantedCaretRef.current();
      }
      // Counted only after the host confirms the open, and only once per
      // transition: a failed open never reaches here, opening the note
      // already in front does not bump again, and a trail step notes the
      // front document without treating the replay as a second open.
      if (replayingRef.current) {
        confirmedOpenRef.current.noteWithoutRecording(filePath);
      } else {
        setFrecency((current) => {
          const now = Date.now();
          return confirmedOpenRef.current.recordAfterSuccessfulOpen(current, filePath, now).store;
        });
      }
    } catch (error) {
      replayingRef.current = false;
      setOpenError(actionableFileTruthMessage(error, 'That file could not be opened.'));
    }
  }, []);
  /**
   * The folder the info pane is about instead of the note, from Get Info on a
   * folder in the tree. Choosing a note, opening another folder, closing the
   * pane or bringing one of its tabs forward turns it back to the note.
   */
  const [infoFolder, setInfoFolder] = useState<string | null>(null);
  openPathRef.current = openPath;

  /*
   * The note a chooser opened wants the caret once it is in front and its
   * editor exists. Quick Open used to hand focus back to the editor that was
   * in front before, which is still the old note's while the new one opens,
   * and a hidden editor that keeps the focus still takes keys: what was typed
   * next went into the note just left, out of sight. Now nothing has the keys
   * for that moment, and the note takes them as soon as it is drawn. Tried
   * again on the next frame until it has them, since its slot can still be
   * hidden when it is first in front.
   */
  const caretWantedRef = useRef<{ readonly id: string; tries: number } | null>(null);
  const takeWantedCaret = () => {
    const wanted = caretWantedRef.current;
    if (wanted === null || wanted.id !== activeIdRef.current) return;
    const editor = editorsRef.current.get(wanted.id);
    if (!editor) return;
    // Something else took the keys in the meantime, or it never drew: the reader has moved on.
    const elsewhere = globalThis.document.activeElement;
    if (wanted.tries >= 30 || (elsewhere !== null && elsewhere !== globalThis.document.body && !editor.hasFocus())) {
      caretWantedRef.current = null;
      return;
    }
    wanted.tries += 1;
    editor.focus();
    if (editor.hasFocus()) { caretWantedRef.current = null; return; }
    requestAnimationFrame(() => takeWantedCaretRef.current());
  };
  const takeWantedCaretRef = useRef(takeWantedCaret);
  takeWantedCaretRef.current = takeWantedCaret;
  useEffect(() => { takeWantedCaretRef.current(); }, [activeId, editorsReady]);
  /** Set while Quick Open closes on a note it opened, so closing does not give the keys back to the note in front. */
  const quickChoseRef = useRef(false);
  useEffect(() => {
    // A note chosen from a plugin turns a folder's info back to the note, the one in front too.
    slotState.setOpener((filePath) => { setInfoFolder(null); void openPathRef.current(filePath); });
  }, [slotState]);
  // What the info pane's tabs reach through their host: git's history of a
  // note, the note's text, taking a version back, and the diff view.
  useEffect(() => {
    slotState.setGitReader({
      passage: async (filePath, text) => {
        const result = await window.notoWorkspace.notePassage({ version: 1, requestId: rid('note-passage'), path: filePath, text });
        if (!result.ok) return null;
        const { version: _version, ...passage } = result.value;
        return passage;
      },
      history: async (filePath) => {
        const result = await window.notoWorkspace.noteHistory({ version: 1, requestId: rid('note-history'), path: filePath });
        if (!result.ok) return null;
        const { version: _version, ...history } = result.value;
        return history;
      },
      version: async (filePath, commit, at) => {
        const result = await window.notoWorkspace.noteVersion({ version: 1, requestId: rid('note-version'), path: filePath, commit, at });
        return result.ok ? result.value.text : null;
      },
      folder: async (folderPath) => {
        const result = await window.notoWorkspace.folderHistory({ version: 1, requestId: rid('folder-history'), path: folderPath });
        if (!result.ok) return null;
        const { version: _version, ...history } = result.value;
        return history;
      },
      scope: async (scope, back) => {
        const result = await window.notoWorkspace.gitScope({ version: 1, requestId: rid('git-scope'), scope, back });
        if (!result.ok) return null;
        const { version: _version, ...answer } = result.value;
        return answer;
      },
      scopeTexts: async (filePath, scope, back) => {
        const result = await window.notoWorkspace.gitScopeDiff({ version: 1, requestId: rid('git-scope-diff'), path: filePath, scope, back });
        if (!result.ok) return null;
        const { version: _version, ...texts } = result.value;
        return texts;
      },
    });
    slotState.setMemoryBackend({
      about: async (filePath) => {
        const result = await window.notoWorkspace.noteMemory({ version: 1, requestId: rid('note-memory'), path: filePath });
        if (!result.ok) return null;
        const { version: _version, ...answer } = result.value;
        return answer;
      },
      keep: async () => {
        const result = await window.notoWorkspace.keepMemory({ version: 1, requestId: rid('keep-memory') });
        return result.ok ? result.value.outcome : 'failed';
      },
      trust: async () => {
        const result = await window.notoWorkspace.trustMemory({ version: 1, requestId: rid('trust-memory') });
        return result.ok && result.value.trusted;
      },
      ask: async (cue, note) => {
        const result = await window.notoWorkspace.memoryAsk({ version: 1, requestId: rid('memory-ask'), cue, note });
        if (!result.ok) return null;
        const { version: _version, ...answer } = result.value;
        return answer;
      },
      folder: async (folderPath) => {
        const result = await window.notoWorkspace.folderMemory({ version: 1, requestId: rid('folder-memory'), path: folderPath });
        if (!result.ok) return null;
        const { version: _version, ...answer } = result.value;
        return answer;
      },
    });
    slotState.setReviewer(async (action) => {
      const result = await window.notoWorkspace.memoryReview({ version: 1, requestId: rid('memory-review'), action });
      if (!result.ok) return { state: 'unavailable', value: null, error: null };
      const { version: _version, ...answer } = result.value;
      return answer;
    });
    slotState.setEditorAccess({
      text: () => (slotState.settledNote() === slotState.host.activeNote() ? currentNoteText() : null),
      replace: (text) => {
        const editor = editorRef.current;
        // Only the note the pane is about, and not under Source Code Mode, whose text would win on its way out.
        if (!editor || sourceModeRef.current || slotState.settledNote() !== slotState.host.activeNote()) return false;
        const open = versionDiffRef.current;
        if (open && open.documentId !== activeIdRef.current) return false;
        if (currentNoteText() === text) return true;
        const done = editor.applySourceBuffer(text);
        // Under an open diff the page is inert and cannot take focus; it is given once the view goes.
        if (done && versionDiffRef.current) focusAfterDiffRef.current = true;
        else if (done) editor.focus();
        return done;
      },
    });
    slotState.setDiffPresenter((request, pluginId) => {
      const open = versionDiffRef.current;
      if (request === null) {
        if (open && open.pluginId === pluginId) closeVersionDiff(false);
        return;
      }
      setUnsavedDiffView(null);
      setVersionDiff({ serial: (open?.serial ?? 0) + 1, pluginId, documentId: activeIdRef.current, request });
    });
  }, [slotState, currentNoteText, closeVersionDiff]);
  /** A tab of the info pane to bring forward, and what to show in it. */
  const [infoReveal, setInfoReveal] = useState<{ key: string; reveal?: string; serial: number } | null>(null);
  const infoSerial = useRef(0);
  useEffect(() => {
    slotState.setTabShower((key, reveal) => {
      setInfoFolder(null);
      changeSettings({ infoOpen: true, infoTab: key });
      infoSerial.current += 1;
      setInfoReveal({ key, reveal, serial: infoSerial.current });
    });
  }, [slotState, changeSettings]);
  useEffect(() => {
    slotState.update({ folder: folder.root, active: active?.opened.path ?? null });
  }, [slotState, folder.root, active]);
  useEffect(() => window.notoWorkspace.onShowFolderInfo((event) => {
    setInfoFolder(event.path);
    changeSettings({ infoOpen: true });
  }), [changeSettings]);
  useEffect(() => slotState.onSettledNote(() => setInfoFolder(null)), [slotState]);
  useEffect(() => { setInfoFolder(null); }, [folder.root]);
  useEffect(() => { if (!settings.infoOpen) setInfoFolder(null); }, [settings.infoOpen]);

  /** Steps along the trail (negative is back), replayed as an open so nothing records it. */
  const stepTrail = useCallback((offset: number) => {
    const step = jumpAlongTrail(trail, offset);
    if (!step) return;
    // Settled before the trail moves, so staying on the note leaves the trail where it was.
    void leaveNoteInFrontRef.current(step.target).then((leave) => {
      if (!leave) return;
      replayingRef.current = true;
      setTrail(step.trail);
      void openPath(step.target);
    });
  }, [trail, openPath]);
  const stepTrailRef = useRef(stepTrail);
  stepTrailRef.current = stepTrail;

  /**
   * The file index, fetched once per folder.
   *
   * On opening quick open rather than on opening the folder: someone who never
   * searches never pays for the walk, and someone who does waits once.
   */
  const ensureFileIndex = useCallback(async () => {
    try {
      const result = await window.notoWorkspace.fileIndex({ version: 1, requestId: rid('file-index') });
      if (result.ok) setFileIndex({ entries: result.value.entries, truncated: result.value.truncated });
    } catch {
      // A failed index leaves quick open searching nothing, which its own empty
      // state already explains. It is not worth an alert over the document.
      setFileIndex({ entries: [], truncated: false });
    }
  }, []);
  ensureFileIndexRef.current = ensureFileIndex;
  /* The empty page of an open folder offers its index note, which it finds in the index. */
  const showsFolderEmpty = folder.root !== null && active === null && codeView === null;
  useEffect(() => { if (showsFolderEmpty) void ensureFileIndex(); }, [showsFolderEmpty, folder.root, ensureFileIndex]);

  /**
   * Resolve a `[[wiki link]]` against the index.
   *
   * Exact relative path first, then basename with and without the extension,
   * which is the order that makes `[[00_索引]]` find the one in this folder
   * rather than the eleven others with that name. Ambiguity falls back to
   * frecency, on the grounds that the note you keep opening is the one you
   * meant.
   */
  const followWikiLink = useCallback((target: string) => {
    const here = active?.opened.path ?? null;
    const root = folder.root;
    const fromRelative = here !== null && root !== null && here.startsWith(root)
      ? here.slice(root.length).replace(/^[\\/]+/, '')
      : null;
    const matches = wikiCandidates(target, fromRelative, fileIndex.entries);
    if (matches.length === 0) {
      setLocalMessage(`No note in this folder is called “${target}”.`);
      return;
    }
    // The first is the one the path points at, which is not a matter of
    // taste. Only a bare name that several notes answer to is decided by
    // frecency, on the grounds that the one you keep opening is the one you
    // meant, and the resolver has already put the nearest of them first.
    const now = Date.now();
    const best = matches.length === 1 ? matches[0] : matches.slice(0, 1).concat(
      matches.slice(1).filter((entry) =>
        searchBoost(frecency, entry.path, now) > searchBoost(frecency, matches[0].path, now)),
    ).reduce((chosen, entry) => (
      searchBoost(frecency, entry.path, now) > searchBoost(frecency, chosen.path, now) ? entry : chosen
    ));
    // Where it was reached from goes with it: a link followed is the strongest
    // sign that two notes belong together.
    void openPath(best.path, here);
  }, [active, folder.root, fileIndex.entries, frecency, openPath]);
  followWikiLinkRef.current = followWikiLink;

  /**
   * Follow an ordinary `[text](address)` link.
   *
   * A page on the web goes to the browser, through main, which checks the
   * scheme again before handing anything to the operating system. Anything
   * else is treated as a note in this folder and resolved the way a wiki link
   * is, by relative path and then by name, so `./chapters/one.md` and `one.md`
   * both land. A bare `#fragment` is a place in this note: a heading by its
   * slug or its text, or an anchor the note placed (`heading-anchor.ts`), and
   * the caret goes there as the outline puts it. Another note's fragment is
   * dropped for now; opening the right note is most of the way there.
   */
  const followLink = useCallback((href: string) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
      void window.notoWorkspace.openExternal({
        version: 1, requestId: rid('open-external'), url: href,
      }).then((result) => {
        if (result.ok && result.value.opened) return;
        setLocalMessage('That link is not one Noto opens.');
      });
      return;
    }
    const withoutFragment = href.split('#')[0];
    if (withoutFragment.length === 0) {
      const blocks = document ? document.spans.map((span) => document.text.slice(span.start, span.end)) : [];
      const block = document ? blockForFragment(href.slice(1), outlineFromDocument(document), blocks) : null;
      if (block === null) {
        setLocalMessage(`Nothing in this note is called “${href.slice(1)}”.`);
        return;
      }
      editorRef.current?.focusBlock(block, { at: 0.1 });
      return;
    }
    let target = withoutFragment;
    try {
      target = decodeURIComponent(withoutFragment);
    } catch {
      // A malformed escape is not worth refusing over; the raw text may match.
    }
    followWikiLink(target.replace(/^\.\//, ''));
  }, [followWikiLink, document]);
  followLinkRef.current = followLink;

  /**
   * Ask main for the menu on a tree row.
   *
   * The path only names the row; main resolves it, checks it is inside the
   * open folder and draws the menu itself, so nothing the menu does runs here.
   */
  const showTreeMenu = useCallback((rowPath: string, kind: 'file' | 'directory', also?: readonly string[]) => {
    void window.notoWorkspace.treeMenu({
      version: 1, requestId: rid('tree-menu'), path: rowPath, kind, ...(also && also.length > 0 ? { also } : {}),
    });
  }, []);
  // The same menu for a row a plugin's page draws.
  useEffect(() => { slotState.setFileMenu(showTreeMenu); }, [showTreeMenu]);
  countRef.current = (documentId, next) => {
    if (documentId === activeIdRef.current) setCount(next);
  };


  // The note's tags come from its frontmatter. Re-read when the note in front
  // changes or when a keystroke could have edited the YAML: the chips are a
  // view of the file, not a second store.
  useEffect(() => {
    if (!settings.fileTags) {
      setNoteTags([]);
      return;
    }
    const markdown = editorRef.current?.getMarkdown()
      ?? active?.opened.document.text
      ?? '';
    setNoteTags(parseTagsFromMarkdown(markdown));
  }, [settings.fileTags, active?.opened.path, active?.document.revisionId, editorsReady]);


  const openTagBrowser = useCallback(async (tag?: string) => {
    if (!settings.fileTags) return;
    setPrefs((current) => ({ ...current, open: false }));
    setQuickOpen((current) => ({ ...current, open: false }));
    setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
    setPaletteOpen(false);
    setShortcuts(false);
    setTagBrowser((current) => ({ ...current, open: true, view: tag ? { kind: 'notes', tag } : { kind: 'tags' }, loading: true }));
    const index = await window.notoWorkspace.tagIndex({ version: 1, requestId: rid('tag-index') });
    setTagBrowser((current) => ({
      ...current,
      tags: index.ok ? index.value.tags : [],
      truncated: index.ok ? index.value.truncated : false,
      loading: false,
    }));
  }, [settings.fileTags]);

  const searchContent = useCallback(async (
    query: string,
    flags: ContentSearchFlags = PLAIN_FLAGS,
    scope = '',
    limits: { readonly maxPerFile?: number; readonly maxFiles?: number } = {},
  ) => {
    const result = await window.notoWorkspace.searchContent({
      version: 1,
      requestId: rid('search-content'),
      query,
      scope,
      caseSensitive: flags.caseSensitive,
      wholeWord: flags.wholeWord,
      regex: flags.regex,
      ...(flags.smartCase !== undefined ? { smartCase: flags.smartCase } : {}),
      ...(flags.extended !== undefined ? { extended: flags.extended } : {}),
      ...(limits.maxPerFile !== undefined ? { maxPerFile: limits.maxPerFile } : {}),
      ...(limits.maxFiles !== undefined ? { maxFiles: limits.maxFiles } : {}),
    });
    return result.ok
      ? {
        matches: result.value.matches,
        truncated: result.value.truncated,
        timedOut: result.value.timedOut,
        invalidPattern: result.value.invalidPattern,
        engine: result.value.engine,
      }
      : null;
  }, []);

  /**
   * Open a note at what was found in it.
   *
   * When a 1-based `lineNumber` is supplied (from `:Rg` line-level results or
   * a clicked sidebar line), the editor jumps straight to the block containing
   * that line first, then opens the find bar so the match on that line is
   * highlighted and active. Works equally when the target note is newly opened,
   * in a background tab, or already in front.
   */
  const openMatch = useCallback((filePath: string, query: string, lineNumber?: number | null) => {
    // Already active in front: jump right away on the next frame (after Quick Open closes).
    const currentPath = active?.opened.path ?? null;
    if (currentPath === filePath && editorRef.current) {
      const editor = editorRef.current;
      requestAnimationFrame(() => {
        if (typeof lineNumber === 'number' && lineNumber >= 1) {
          editor.focusBlock(blockAtLine(editor.getMarkdown(), lineNumber), { at: 0.3 });
        }
        if (query.length > 0) {
          setFind((current) => ({ open: true, replace: false, query, seed: (current.seed ?? 0) + 1 }));
        }
      });
      return;
    }
    void leaveNoteInFrontRef.current(filePath).then((leave) => {
      if (!leave) return;
      pendingMatchRef.current = { path: filePath, query, line: lineNumber ?? null };
      void openPath(filePath);
    });
  }, [active?.opened.path, openPath]);

  /** The link text for a note, relative to the one being edited. */
  const insertWikiLink = useCallback((entry: WorkspaceIndexEntryV1, atTrigger = false) => {
    const editor = editorRef.current;
    if (!editor) return;
    // Note-relative target via wikiTargetFor (same arithmetic apply-graph and
    // MOC authors use), with |title when the shown name differs from the path.
    const here = active?.opened.path ?? null;
    const root = folder.root;
    const fromRelative = here !== null && root !== null && here.startsWith(root)
      ? here.slice(root.length).replace(/^[\\/]+/, '').replace(/\\/g, '/')
      : entry.relativePath;
    const target = wikiTargetFor(entry.relativePath, fromRelative);
    const title = entry.name.replace(/\.md$/i, '');
    // Typed brackets are replaced by the link; a link asked for from quick
    // open goes in at the caret, where there are no brackets to replace.
    if (atTrigger && editor.replaceWikiTrigger(target, title)) return;
    editor.insertText(wikiLinkText(target, title));
  }, [active?.opened.path, folder.root]);

  /**
   * A document reported that its unsaved state changed.
   *
   * Attributed to the document that raised it rather than to whichever tab is
   * in front, so a background document cannot relabel the one being read.
   */
  /**
   * A picture pasted or dropped into the document.
   *
   * The renderer has bytes and no idea where they should go. Main decides the
   * folder, the name and the text to insert, and this either hands back what it
   * said or reports why it refused. Null means nothing is inserted, and the
   * reader has already been told why.
   */
  const writeImage = useCallback(async (bytes: Uint8Array) => {
    const result = await window.notoAssets.write({ version: 1, requestId: rid('image'), bytes });
    if (!result.ok) {
      setLocalMessage(actionableFileTruthMessage(result.error.message, 'The picture could not be added.'));
      return null;
    }
    if (result.value.written) {
      // Written, but not where the setting asked: say so, and use the copy.
      const upload = result.value.upload;
      if (upload && !upload.ok) {
        setLocalMessage(upload.reason === 'unreachable'
          ? 'PicGo.app is not running, so the picture was kept beside the note instead.'
          : `PicGo did not take the picture (${upload.detail ?? upload.reason}), so it was kept beside the note.`);
      }
      return result.value;
    }
    setLocalMessage(imageRefusalMessage(result.value.reason));
    return null;
  }, []);

  /**
   * Read the file again and take what it says now.
   *
   * The document keeps its identity across this, so the editor is not torn down
   * and rebuilt: the caret, the scroll position and the undo history all
   * survive. `replaceMarkdown` changes only the blocks that actually differ, in
   * one undoable step, so taking somebody else's edit can be undone like any
   * other change, and the blocks that did not move keep their pristine
   * provenance so the next save is still byte for byte.
   */
  const reloadFromDisk = useCallback(async (documentId: string) => {
    const result = await window.notoFileTruth.reload({
      version: 1, requestId: rid('reload'), documentId,
    });
    if (!result.ok) {
      setLocalMessage(actionableFileTruthMessage(result.error.message, 'The note could not be reloaded.'));
      return;
    }
    const outcome = result.value;
    if (outcome.status === 'unchanged') {
      // The file is as it was last accepted, but a reload the reader asked
      // for over unsaved edits is a discard. Keeping them while the status
      // said "Opened" was the one answer that was wrong either way.
      const editor = editorsRef.current.get(documentId);
      if (editor?.isDirty) {
        const accepted = editor.acceptedDocument;
        sourceStaleRef.current = true;
        editor.replaceMarkdown(accepted.text);
        editor.commit(accepted);
        setSourceReloads((count) => count + 1);
      }
      patchDoc(documentId, { state: cleanStateRef.current, outcome: null, dirty: false });
      setLocalMessage(null);
      return;
    }
    if (outcome.status === 'missing') {
      patchDoc(documentId, { state: 'File removed' });
      setLocalMessage('That file is no longer on disk. What is on screen is the only copy.');
      return;
    }
    if (outcome.status === 'refused') {
      setLocalMessage(reloadRefusalMessage(outcome.reason));
      return;
    }
    const editor = editorsRef.current.get(documentId);
    sourceStaleRef.current = true;
    editor?.replaceMarkdown(outcome.opened.document.text);
    editor?.commit(outcome.opened.document);
    setSourceReloads((count) => count + 1);
    patchDoc(documentId, {
      opened: outcome.opened,
      document: outcome.opened.document,
      token: outcome.opened.saveToken,
      outcome: null,
      recovery: null,
      dirty: false,
      state: 'Opened',
    });
    setLocalMessage(null);
  }, [patchDoc]);
  const reloadFromDiskRef = useRef(reloadFromDisk);
  reloadFromDiskRef.current = reloadFromDisk;

  /**
   * Ask before a dirty buffer is replaced. Clean notes reload at once; dirty
   * ones get a confirm that names the discard and offers a copy first. The
   * silent external-change path calls `reloadFromDisk` directly and never
   * reaches here, because it only runs when the buffer is clean.
   */
  const requestReloadFromDisk = useCallback((documentId: string) => {
    const existing = docsRef.current.get(documentId);
    const dirty = existing?.dirty === true;
    if (!reloadNeedsConfirm(dirty)) {
      void reloadFromDisk(documentId);
      return;
    }
    setReloadConfirm({ documentId, offerSaveCopy: true });
  }, [reloadFromDisk]);
  const requestReloadFromDiskRef = useRef(requestReloadFromDisk);
  requestReloadFromDiskRef.current = requestReloadFromDisk;

  /**
   * One step round the ring of page widths.
   *
   * Reached from the View menu and from Command and a bracket, which the editor
   * offers when the caret is not in a list, so the two cannot drift apart.
   */
  const stepWidth = useCallback((direction: 1 | -1) => {
    changeSettings((current) => ({ widthMode: stepWidthMode(current.widthMode, direction) }));
  }, [changeSettings]);
  const stepWidthRef = useRef(stepWidth);
  stepWidthRef.current = stepWidth;

  /** Reading rather than writing, for the status line to say so. */
  const [readOnly, setReadOnly] = useState(false);

  /** The row wearing a name field, put there by the row menu or a new note in main. */
  const [treeEditing, setTreeEditing] = useState<
    { path: string; intent: 'rename' | 'new-folder' | 'new-note' } | null
  >(null);
  /** The latest edit asked for, ahead of the render that shows it. */
  const treeEditingRef = useRef<typeof treeEditing>(null);
  /** Where main last listed each open document; see the tabs listener. */
  const tabPathsRef = useRef(new Map<string, string>());
  /** The rail as it was before a new note opened it to be named, if it did. */
  const railBeforeNamingRef = useRef<{ open: boolean; view: RailView } | null>(null);
  /**
   * Put a name field in the tree at `path`: on the row for a rename, under it
   * for something new. A row is named where it sits in the file tree, so the
   * tree has to be on screen: for a note just made, and for a rename or a new
   * folder asked for from a page in the rail or the menu. The rail is put back
   * as it was once the name is given.
   */
  const beginNaming = (path: string, intent: 'rename' | 'new-folder' | 'new-note') => {
    const next = { path, intent };
    treeEditingRef.current = next;
    setTreeEditing(next);
    const rail = railStateRef.current;
    if (!(rail.open && rail.view === 'files')) {
      railBeforeNamingRef.current = rail;
      setRail({ open: true, view: 'files' });
    }
  };
  const beginNamingRef = useRef(beginNaming);
  beginNamingRef.current = beginNaming;
  /** Bumped whenever something in the tree moved, so listings are read again: those in `only`, or all of them. */
  const [treeVersion, setTreeVersion] = useState<{ token: number; only: readonly string[] | null }>({ token: 0, only: null });

  // Turning the viewer off dismisses a code file and refreshes the tree so
  // non-Markdown rows disappear again.
  useEffect(() => {
    if (!settings.codeViewer) setCodeView(null);
    setTreeVersion((current) => ({ token: current.token + 1, only: null }));
  }, [settings.codeViewer]);

  /** Bumped to shut every folder but the current note's, which the tree watches for. */
  const [treeCollapse, setTreeCollapse] = useState(0);
  /** The folder the tree is focused on, which Changes and Quick Open follow; null for the whole open folder. */
  const [treeFocused, setTreeFocused] = useState<string | null>(null);
  const onTreeFocusChange = useCallback((folder: string | null) => {
    setTreeFocused(folder);
    slotState.update({ focused: folder });
  }, [slotState]);
  /** Bumped by Alt-Command-A with Quick Open in front. */
  const [quickWide, setQuickWide] = useState(0);
  /** A folder the tree should focus on, asked for from its row menu; the token tells one ask from the next. */
  const [treeFocus, setTreeFocus] = useState<{ readonly path: string; readonly token: number } | null>(null);
  useEffect(() => window.notoWorkspace.onFocusFolder((event) => {
    setTreeFocus((current) => ({ path: event.path, token: (current?.token ?? 0) + 1 }));
  }), []);

  /**
   * What to say when an action on a row did nothing.
   *
   * Every one of these is something the reader can act on, which is the point
   * of naming them separately rather than reporting a single failure.
   */
  const entryRefusalMessage = (reason: WorkspaceEntryRefusalV1): string => {
    if (reason === 'exists') return 'Something here is already called that.';
    if (reason === 'bad-name') return 'That name cannot be used for a file.';
    if (reason === 'busy') return 'That note is saving. Try again in a moment.';
    if (reason === 'trash-failed') return 'The system trash refused it. Nothing was deleted.';
    if (reason === 'outside-root') return 'That is no longer inside the open folder.';
    if (reason === 'no-folder') return 'Open a folder first.';
    return 'That did not work, and nothing was changed.';
  };

  /** What Quick Open makes from a name nothing matched: a note or a folder, in the folder it is narrowed to. */
  const makeFromQuickOpen = async (
    action: { readonly kind: 'new-note' | 'new-folder'; readonly name: string },
    scope: string,
  ): Promise<{ readonly made: string } | { readonly refused: string }> => {
    const root = folder.root;
    if (!root) return { refused: 'Open a folder first.' };
    const separator = root.includes('\\') ? '\\' : '/';
    const target = scope.length > 0 ? [root.replace(/[\\/]+$/, ''), ...scope.split('/')].join(separator) : root;
    const result = await window.notoWorkspace.manageEntry({
      version: 1, requestId: rid('entry'), action: action.kind, target, name: action.name, destination: null,
    });
    if (!result.ok) return { refused: actionableFileTruthMessage(result.error.message, 'That could not be made.') };
    return result.value.done ? { made: result.value.path } : { refused: entryRefusalMessage(result.value.reason) };
  };

  const finishTreeEdit = useCallback((name: string | null) => {
    const editing = treeEditing;
    // A second new note can arrive while the first is still being named. The
    // field that finishes speaks for its own edit only: it does not clear the
    // newer one, and the rail and the caret wait for the last.
    const latest = treeEditingRef.current === editing;
    if (latest) {
      treeEditingRef.current = null;
      setTreeEditing(null);
      // A rail turned to the files only for the name goes back as it was.
      const before = railBeforeNamingRef.current;
      railBeforeNamingRef.current = null;
      if (before) setRail(before);
    }
    if (editing?.intent === 'new-note' && latest) {
      // The note was made to be written in, named or not: the caret goes to it.
      // The new note's own editor, which may not be built yet: then it takes
      // the keys when it is, rather than the note that was in front before.
      const target = activeIdRef.current;
      queueMicrotask(() => {
        const editor = target ? editorsRef.current.get(target) : undefined;
        if (editor) editor.focus();
        else focusWhenReadyRef.current = target;
      });
    }
    if (!editing || name === null) return;
    void window.notoWorkspace.manageEntry({
      version: 1,
      requestId: rid('entry'),
      action: editing.intent === 'new-folder' ? 'new-folder' : 'rename',
      target: editing.path,
      name,
      destination: null,
    }).then((result) => {
      if (!result.ok) {
        setLocalMessage(actionableFileTruthMessage(result.error.message, 'That did not work.'));
        return;
      }
      if (!result.value.done) setLocalMessage(entryRefusalMessage(result.value.reason));
    });
  }, [treeEditing]);

  /** A row dragged onto a folder: main moves it and the tree hears about it. */
  const moveEntryInto = useCallback((source: string, destination: string): Promise<void> => {
    return window.notoWorkspace.manageEntry({
      version: 1,
      requestId: rid('entry'),
      action: 'move-into',
      target: source,
      name: null,
      destination,
    }).then((result) => {
      if (!result.ok) {
        setLocalMessage(actionableFileTruthMessage(result.error.message, 'That could not be moved.'));
        return;
      }
      if (!result.value.done) setLocalMessage(entryRefusalMessage(result.value.reason));
    });
  }, []);

  /*
   * Every loaded note with unsaved changes, for main to ask about on Close
   * Tab, on closing the window and on quitting. Sent when the set changes,
   * which is when a note turns dirty or clean, not on every keystroke.
   */
  const unsavedKeyRef = useRef('');
  useEffect(() => {
    const paths = [...docs.values()].filter((doc) => doc.dirty).map((doc) => doc.opened.path).sort();
    const key = paths.join('\n');
    if (key === unsavedKeyRef.current) return;
    unsavedKeyRef.current = key;
    window.notoWorkspace.reportUnsaved({ version: 1, paths });
  }, [docs]);

  const onDocumentDirtyChange = useCallback((documentId: string, dirty: boolean) => {
    // Main is told too: it holds the file, the renderer holds the edits, and
    // the remote control has to be able to say which is ahead.
    if (documentId === activeIdRef.current) {
      window.notoWorkspace.reportDirty({ version: 1, dirty });
    }
    setDocs((current) => {
      const existing = current.get(documentId);
      if (!existing || existing.dirty === dirty) return current;
      const next = new Map(current);
      next.set(documentId, {
        ...existing,
        dirty,
        outcome: !dirty && !recoveryBarrierRef.current ? null : existing.outcome,
        state: recoveryBarrierRef.current
          ? existing.state
          : dirty ? 'Unsaved changes' : existing.cleanState,
      });
      return next;
    });

    if (documentId !== activeIdRef.current) return;
    editorDirtyRef.current = dirty;
    if (!dirty && !recoveryBarrierRef.current) setLocalMessage(null);
  }, []);

  /** Esc / Done / Cmd+, leave Settings for the document: focus the editor so
   *  the next keystroke types. With no note open, the gear keeps the chord. */
  const closeSettings = useCallback(() => {
    setPrefs((current) => ({ ...current, open: false, pluginDetailId: null, pluginDetailName: null }));
    restoreSettingsExitFocus(editorRef.current, settingsButtonRef.current);
  }, []);

  /**
   * Menu commands arrive from main because only the renderer knows the editor's
   * contents. Keep this list aligned with `WorkspaceMenuCommandV1`.
   */
  // A right click: main asks what the plugins under the pointer offer, then
  // sends back the one chosen as an editor command for the note in front.
  useEffect(() => window.notoWorkspace.onContextRequest((event) => {
    window.notoWorkspace.replyContext({
      version: 1,
      requestId: event.requestId,
      items: editorRef.current?.contextItemsAt(event.x, event.y) ?? [],
    });
  }), []);
  useEffect(() => window.notoWorkspace.onContextCommand((event) => {
    editorRef.current?.runCommand(event.command);
  }), []);

  // Main asks for the note as the editor holds it, which is the only copy
  // that includes unsaved changes.
  useEffect(() => window.notoWorkspace.onTextRequest((event) => {
    const editor = editorRef.current;
    // What the file would hold if it were saved now, not what the editor
    // holds internally: the same line endings and the same last line. A
    // caller comparing this against the file when nothing is dirty must see
    // no difference, or the two sources are not comparable at all.
    const markdown = editor === null
      ? null
      : fromLf(
        editor.getMarkdown() + (editor.envelope.hasFinalNewline ? '\n' : ''),
        editor.envelope.lineEnding === 'crlf' ? 'crlf' : 'lf',
      );
    window.notoWorkspace.replyText({ version: 1, requestId: event.requestId, markdown });
  }), []);

  useEffect(() => {
    const stop = window.notoWorkspace.onRemoteChanged((event) => {
      setRemote({ listening: event.listening, port: event.port });
    });
    // Asked once as well as listened for, since it may already be on when
    // this window opens.
    void window.notoSettings.remoteStatus({ version: 1, requestId: rid('remote-status') })
      .then((result) => {
        if (result.ok) setRemote({ listening: result.value.listening, port: result.value.port });
      });
    return stop;
  }, []);

  useEffect(() => window.notoWorkspace.onPasteText((event) => {
    // A paste lands at the caret; an append becomes blocks of its own after
    // the last one, which is what "add this to the note" means.
    if (event.at === 'end') editorRef.current?.appendMarkdown(event.text);
    else editorRef.current?.pasteText(event.text);
  }), []);

  /**
   * Write the note in front out as something else.
   *
   * Shared by the File menu and the command palette so the two cannot drift:
   * both ask main the same way, with the editor's own markup for the formats
   * Noto renders and nothing for the ones Pandoc converts from the file.
   */
  const exportNote = useCallback((target: WorkspaceExportKindV1) => {
    const editor = editorRef.current;
    const current = docsRef.current.get(activeIdRef.current ?? '') ?? null;
    if (!editor || !current) { setLocalMessage('Open a note first.'); return; }
    const rendered = target === 'pdf' || target === 'html' || target === 'html-plain';
    void window.notoWorkspace.exportRendered({
      version: 1,
      requestId: rid('export'),
      target,
      html: rendered ? editor.documentHtml() : null,
      title: noteTitle(current.opened.path),
      dirty: current.dirty,
    }).then((result) => {
      if (!result.ok) {
        setLocalMessage(actionableFileTruthMessage(result.error.message, 'That could not be exported.'));
        return;
      }
      if (result.value.exported) {
        setLocalMessage(`Exported to ${result.value.path.split('/').pop() ?? 'the file'}.`);
        return;
      }
      if (result.value.reason !== 'cancelled') {
        setLocalMessage(exportRefusalMessage(result.value.reason, result.value.detail));
      }
    });
  }, []);

  useEffect(() => window.notoWorkspace.onMenuCommand((event) => {
    switch (event.command) {
      case 'save':
        void save();
        break;
      case 'save-and-close': {
        // Close Tab asked first and the reader chose Save: close only once
        // the note is saved, so a refused save leaves it open with its edits.
        const closing = activeIdRef.current;
        const path = closing ? docsRef.current.get(closing)?.opened.path ?? null : null;
        void save().then(() => {
          const editor = closing ? editorsRef.current.get(closing) : undefined;
          // The editor's own word, which a save that committed has already changed.
          if (path && editor && !editor.isDirty) closeTab(path);
        });
        break;
      }
      case 'save-as':
        void saveCopy();
        break;
      case 'reveal-document':
        void window.notoWorkspace.reveal({
          version: 1, requestId: rid('reveal'), target: 'document',
        });
        break;
      case 'navigate-back':
        stepTrailRef.current(-1);
        break;
      case 'navigate-forward':
        stepTrailRef.current(1);
        break;
      case 'browse-tags':
        void openTagBrowser();
        break;
      case 'quick-open':
        // Settings is modal and would sit over it, for the same reason the
        // command palette dismisses it.
        setPrefs((current) => ({ ...current, open: false }));
        setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
        setPaletteOpen(false);
        setTagBrowser((current) => ({ ...current, open: false }));
        setShortcuts(false);
        void ensureFileIndex();
        setQuickOpen((current) => ({ open: !(current.open && current.mode === 'files'), mode: 'files' }));
        break;
      case 'quick-outline':
        if (!editorRef.current || codeViewRef.current !== null || sourceModeRef.current) {
          setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
          if (!editorRef.current || codeViewRef.current !== null) setLocalMessage('Open a note first.');
          break;
        }
        setPrefs((current) => ({ ...current, open: false }));
        setQuickOpen((current) => ({ ...current, open: false }));
        setPaletteOpen(false);
        setTagBrowser((current) => ({ ...current, open: false }));
        setShortcuts(false);
        setDebugConsole(false);
        setQuickOutline((current) => ({ open: !current.open, initialQuery: '', fromQuickOpen: false }));
        break;
      case 'search-content': {
        setPrefs((current) => ({ ...current, open: false }));
        setQuickOpen((current) => ({ ...current, open: false }));
        setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
        const searchFocused = globalThis.document.activeElement?.getAttribute('data-testid') === 'search-input';
        const { next, refocusSearch } = stepSearchRail(railStateRef.current, searchFocused);
        setRail(next);
        if (refocusSearch) {
          queueMicrotask(() => {
            globalThis.document.querySelector<HTMLInputElement>('[data-testid="search-input"]')?.focus();
          });
        }
        break;
      }
      case 'command-palette':
        // Settings is modal, so leaving it open would put its scrim over the
        // palette and swallow every click on a command. Asking for a command to
        // run against the document is also a statement that you are done with
        // preferences.
        setPrefs((current) => ({ ...current, open: false }));
        setQuickOpen((current) => ({ ...current, open: false }));
        setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
        setTagBrowser((current) => ({ ...current, open: false }));
        setShortcuts(false);
        setPaletteOpen((current) => !current);
        break;
      // Every block and table command runs the editor's own code, so the menu
      // and the keyboard never drift apart.
      case 'block-paragraph': case 'block-heading-1': case 'block-heading-2':
      case 'block-heading-3': case 'block-heading-4': case 'block-heading-5':
      case 'block-heading-6': case 'block-heading-up': case 'block-heading-down':
      case 'block-code': case 'block-math': case 'block-quote':
      case 'block-ordered-list': case 'block-bullet-list': case 'block-task-list':
      case 'block-rule': case 'mark-underline': case 'mark-highlight': case 'mark-math':
      case 'select-scope': case 'insert-comment': case 'indent-more': case 'indent-less':
      case 'table-row-above': case 'table-row-below':
      case 'table-column-before': case 'table-column-after':
      case 'table-row-delete': case 'table-column-delete': case 'table-delete':
      case 'move-up': case 'move-down':
      case 'table-row-up': case 'table-row-down':
      case 'move-column-left': case 'move-column-right':
      case 'task-toggle': case 'task-complete': case 'task-incomplete': case 'sort-tasks':
      case 'insert-link': case 'clear-format':
      case 'table-prettify': case 'table-copy':
      case 'insert-footnote': case 'insert-toc':
      case 'insert-frontmatter': case 'insert-link-reference':
      case 'block-alert-note': case 'block-alert-tip': case 'block-alert-important':
      case 'block-alert-warning': case 'block-alert-caution':
      case 'table-align-left': case 'table-align-center': case 'table-align-right': case 'table-align-none':
      case 'select-word': case 'select-line': case 'jump-to-selection':
      case 'mark-strong': case 'mark-emphasis': case 'mark-code': case 'mark-strike':
        if (!editorRef.current?.runCommand(event.command)) {
          setLocalMessage('That does not apply where the cursor is.');
        }
        break;
      case 'line-endings-lf': case 'line-endings-crlf': case 'toggle-final-newline': {
        const editor = editorRef.current;
        if (!editor) { setLocalMessage('Open a note first.'); break; }
        const changed = event.command === 'toggle-final-newline'
          ? editor.setEnvelope({ hasFinalNewline: !editor.envelope.hasFinalNewline })
          : editor.setEnvelope({ lineEnding: event.command === 'line-endings-lf' ? 'lf' : 'crlf' });
        // Nothing is written yet, and a reader who chose an ending and saw no
        // change at all would reasonably think the menu did nothing.
        if (changed) {
          setLocalMessage(editor.envelope.hasFinalNewline || event.command !== 'toggle-final-newline'
            ? 'Saved with that from now on. Save to write it.'
            : 'The file will no longer end with a newline. Save to write it.');
        }
        break;
      }
      case 'export-pdf': case 'export-html': case 'export-html-plain':
      case 'export-docx': case 'export-odt': case 'export-rtf': case 'export-epub':
      case 'export-latex': case 'export-mediawiki': case 'export-rst':
      case 'export-textile': case 'export-opml': {
        exportNote(event.command.slice('export-'.length) as WorkspaceExportKindV1);
        break;
      }
      case 'toggle-always-on-top':
        void changeSettings({ alwaysOnTop: !settings.alwaysOnTop });
        break;
      case 'toggle-read-only': {
        const editor = editorRef.current;
        if (!editor) break;
        const next = !editor.isReadOnly;
        editor.setReadOnly(next);
        setReadOnly(next);
        setLocalMessage(next
          ? 'Read-only. Nothing you type will change this note.'
          : null);
        break;
      }
      case 'copy-as-markdown': case 'copy-as-html': case 'copy-as-plain': {
        const as = event.command === 'copy-as-html' ? 'html'
          : event.command === 'copy-as-plain' ? 'plain' : 'markdown';
        const copied = editorRef.current?.copySelection(as) ?? null;
        if (copied === null) {
          setLocalMessage('Select something first.');
          break;
        }
        if (!copyThroughSelection(copied)) setLocalMessage('The clipboard refused it.');
        break;
      }
      case 'reload-from-disk': {
        const id = activeIdRef.current;
        if (id) requestReloadFromDiskRef.current(id);
        else setLocalMessage('Open a note first.');
        break;
      }
      case 'insert-image':
        void window.notoAssets.pick({ version: 1, requestId: rid('pick-image') })
          .then((result) => {
            if (!result.ok) {
              setLocalMessage(actionableFileTruthMessage(result.error.message, 'The picture could not be added.'));
              return;
            }
            if (result.value.written) {
              editorRef.current?.insertWrittenImage(result.value);
              return;
            }
            if (result.value.reason === 'cancelled') return;
            setLocalMessage(imageRefusalMessage(result.value.reason));
          });
        break;
      case 'new-file':
        void window.notoWorkspace.newFile({ version: 1, requestId: rid('new-file') })
          .then((result) => {
            if (result.ok && result.value.created) return;
            setLocalMessage(result.ok
              ? 'Open a folder first, and the new note goes in it.'
              : actionableFileTruthMessage(result.error.message, 'The note could not be made.'));
          });
        break;
      case 'new-folder': {
        // Beside the note in front, as New Note puts a note; the open folder otherwise.
        const root = folder.root;
        if (!root) { setLocalMessage('Open a folder first, and the new folder goes in it.'); break; }
        const note = active?.opened.path ?? null;
        const inside = note !== null && (note.startsWith(`${root}/`) || note.startsWith(`${root}\\`));
        beginNaming(inside ? note.replace(/[\\/][^\\/]*$/, '') : root, 'new-folder');
        break;
      }
      case 'toggle-focus-mode':
        changeSettings({ focusMode: !settings.focusMode });
        break;
      case 'toggle-note-marks':
        changeSettings({ noteMarks: !settings.noteMarks });
        break;
      case 'toggle-git-marks':
        changeSettings({ gitMarks: !settings.gitMarks });
        break;
      case 'toggle-code-wrap':
        changeSettings({ codeWrap: !settings.codeWrap });
        break;
      case 'toggle-typewriter':
        changeSettings({ typewriterMode: !settings.typewriterMode });
        break;
      case 'toggle-outline':
        toggleRail('outline');
        break;
      case 'toggle-changes': {
        const changesSnap = pluginSnapshotsRef.current.find((snap) => snap.id === 'dev.lr00rl.noto.changes');
        if (changesSnap && !changesSnap.desiredEnabled) {
          void window.notoDesktop.plugins.enable({
            version: PLUGIN_LIFECYCLE_VERSION,
            requestId: rid('plugin-enable-changes'),
            pluginId: 'dev.lr00rl.noto.changes',
          });
        }
        toggleRail('page:dev.lr00rl.noto.changes:changes');
        break;
      }
      case 'toggle-note-info':
        changeSettings({ infoOpen: !settings.infoOpen });
        break;
      case 'show-note-info':
        setInfoFolder(null);
        changeSettings({ infoOpen: true });
        break;
      case 'tree-sort-name': case 'tree-sort-name-desc':
      case 'tree-sort-modified': case 'tree-sort-modified-old':
        changeSettings({ treeSort: event.command.slice('tree-sort-'.length) as TreeSortV1 });
        // The order is main's, so the tree has to ask again to see it.
        setTreeVersion((current) => ({ token: current.token + 1, only: null }));
        break;
      // About and What's New are one sheet at a time, so one Escape closes one.
      case 'about':
        setWhatsNew(false);
        setAboutView((current) => (current === 'about' ? null : 'about'));
        break;
      case 'open-source-licenses':
        setWhatsNew(false);
        setAboutView('components');
        break;
      case 'whats-new':
        setAboutView(null);
        setWhatsNew((open) => !open);
        break;
      case 'keyboard-shortcuts':
        openSettings('shortcuts');
        break;
      case 'copy-version-info': {
        void copyText(versionInfo(runtimeInfo()))
          .then((done) => setLocalMessage(done ? 'Version info copied.' : 'Could not copy the version info. About Noto shows it to select.'));
        break;
      }
      case 'report-problem':
        openLink(problemReportUrl(versionInfo(runtimeInfo())));
        break;
      case 'shortcuts':
        setPrefs((current) => ({ ...current, open: false }));
        setQuickOpen((current) => ({ ...current, open: false }));
        setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
        setPaletteOpen(false);
        setTagBrowser((current) => ({ ...current, open: false }));
        setShortcuts((open) => !open);
        break;
      case 'toggle-debug-console':
        setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
        setDebugConsole((open) => !open);
        break;
      case 'scope-whole-vault': {
        // The view in front between the tree's focus and the whole vault:
        // Quick Open while it is open, else the views in the rail.
        if (quickOpen.open) {
          setQuickWide((current) => current + 1);
          break;
        }
        const scope = slotState.host.scope();
        if (scope.focus === null) {
          window.dispatchEvent(new CustomEvent('noto:notice', { detail: 'The tree is not focused on a folder, so everything is in view already.' }));
          break;
        }
        slotState.host.setScopeWide(!scope.wide);
        window.dispatchEvent(new CustomEvent('noto:notice', {
          detail: scope.wide
            ? `Changes and Search in Notes are back inside ${scope.focus.split(/[\\/]/).filter(Boolean).pop() ?? scope.focus}.`
            : 'Changes and Search in Notes look at the whole vault. The tree keeps its focus.',
        }));
        break;
      }
      case 'tree-collapse-all':
        setRail((current) => ({ ...current, open: true, view: 'files', returnView: null }));
        setTreeCollapse((current) => current + 1);
        break;
      case 'source-code-mode':
        setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
        if (editorRef.current) {
          const scroller = window.document.getElementById('document-canvas');
          if (sourceModeRef.current) {
            sourceLeaveAnchorRef.current = sourceAnchorReadRef.current?.() ?? null;
          } else {
            sourceEnterAnchorRef.current = scroller ? editorRef.current.caretAnchor(scroller) : null;
          }
          setSourceMode((current) => !current);
        }
        break;
      case 'table-insert':
        // Typora asks how big first.
        if (editorRef.current) setTableDialog(true);
        else setLocalMessage('Open a note first.');
        break;
      case 'toggle-source':
        if (sourceMode) break;
        // Refusing means the hand-edited text no longer parses as one block.
        if (editorRef.current && !editorRef.current.toggleSourceAtSelection()) {
          setLocalMessage('That source edit is no longer a single block, so it cannot be rendered yet.');
        }
        break;
      case 'select-all': {
        // The note's own Select All while the note has the keys; anywhere
        // else, the browser's, which selects within the field that has them.
        const editor = editorRef.current;
        if (sourceMode || codeView || !editor?.hasFocus() || !editor.runCommand('select-all')) {
          window.document.execCommand('selectAll');
        }
        break;
      }
      case 'undo':
      case 'redo':
        // Source Code Mode's own history while it is open, unless another
        // field (find, a rename, the palette) has the keys: that field's
        // undo is the one meant, and the note's editor hands it on.
        if (sourceHistoryRef.current && !otherFieldFocused()) sourceHistoryRef.current(event.command);
        else editorRef.current?.history(event.command);
        break;
      case 'settings':
        // Cmd+, again is muscle memory for leave: toggle closed from any section.
        if (prefsRef.current.open) closeSettings();
        else {
          setQuickOpen((current) => ({ ...current, open: false }));
          setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
          setPaletteOpen(false);
          setTagBrowser((current) => ({ ...current, open: false }));
          setShortcuts(false);
          setPrefs({ open: true, section: 'appearance', pluginDetailId: null, pluginDetailName: null });
        }
        break;
      case 'toggle-sidebar':
        toggleRail('files');
        break;
      // Three modes in a ring, as in the plugin this is ported from: the chord
      // changes the shape of the page in one press and never lands on nothing.
      case 'widen':
        stepWidthRef.current(1);
        break;
      case 'text-larger': case 'text-smaller': case 'text-default': {
        // The note's zoom, in a browser's steps; Actual Size is the text size set.
        // Derived from the latest settings, so a key held down steps once a press.
        const step = (now: number) => (event.command === 'text-default' ? 1 : stepDocZoom(now, event.command === 'text-larger' ? 1 : -1));
        const next = step(latestSettingsRef.current.docZoom);
        changeSettings((current) => ({ docZoom: step(current.docZoom) }));
        window.dispatchEvent(new CustomEvent('noto:notice', { detail: `Zoom ${Math.round(next * 100)}%` }));
        break;
      }
      case 'narrow':
        stepWidthRef.current(-1);
        break;
      case 'find-next': case 'find-previous': {
        const editor = editorRef.current;
        if (!editor) break;
        /*
         * Stepping without the bar holding focus, which is the whole point.
         *
         * A search that was never run has nothing to step through, so the last
         * query is run first. That is also what makes this work after the bar
         * has been closed: closing it clears the highlights but not the query.
         */
        const query = lastQueryRef.current || (findRef.current.query ?? '');
        if (query.length === 0) {
          setFind((current) => ({ ...current, open: true }));
          break;
        }
        const outcome = editor.search({ query, ...findOptionsRef.current });
        if (outcome.matches === 0) {
          setLocalMessage('No matches.');
          break;
        }
        editor.goToMatch(event.command === 'find-next' ? 'forward' : 'backward');
        break;
      }
      case 'find':
      case 'find-replace': {
        setPrefs((current) => ({ ...current, open: false }));
        // Selected words are searched for at once; the field only opens empty-handed without them.
        const selected = sourceModeRef.current ? null : editorRef.current?.selectionForFind() ?? null;
        const replace = event.command === 'find-replace';
        setFind((current) => (selected === null
          ? { open: true, replace }
          : { open: true, replace, query: selected, seed: (current.seed ?? 0) + 1 }));
        break;
      }
      default:
        break;
    }
  }));

  /**
   * Built-in export first, then whatever active plugins offer.
   *
   * Export is the largest Typora habit that used to live only in the File menu,
   * so a reader who reaches for the palette looking for it finds it. Plugin
   * commands keep their own source label underneath.
   */
  /** The application menu's commands, read each time the palette opens so what is on or off is current. */
  const [menuCommands, setMenuCommands] = useState<readonly WorkspaceMenuCommandV1Entry[]>([]);
  useEffect(() => {
    if (!paletteOpen) return;
    let current = true;
    void window.notoWorkspace.menuCommands({ version: 1, requestId: rid('menu-commands') }).then((reply) => {
      if (current && reply.ok) setMenuCommands(reply.value.commands);
    });
    return () => { current = false; };
  }, [paletteOpen]);
  const paletteCommands = useMemo(() => {
    const builtin = EXPORT_PALETTE_COMMANDS.map((command) => ({
      key: `export:${command.target}`,
      testId: `palette-export-${command.target}`,
      kind: 'export' as const,
      target: command.target,
      title: command.title,
      source: command.source,
    }));
    const plugins = pluginSnapshots
      .filter((snapshot) => snapshot.lifecycle === 'active')
      .flatMap((snapshot) => {
        return snapshot.presentation.commands.map((command) => ({
          key: `${snapshot.id}:${command.id}`,
          testId: undefined,
          kind: 'plugin' as const,
          pluginId: snapshot.id,
          commandId: command.id,
          title: command.title,
          source: snapshot.presentation.name,
        }));
      });
    // The keyboard's way to the git gutter's popover, offered only while the
    // note in front has something in its gutter.
    const gutter = activeId ? gitBlocksRef.current.get(activeId) : undefined;
    const git = gutter && (gutter.blocks.length > 0 || gutter.deleted.length > 0)
      ? [{
        key: 'git:show-committed',
        testId: 'palette-git-show-committed',
        kind: 'git' as const,
        title: 'Show Block as Committed',
        source: 'Git',
      }, {
        // An editor transaction, undoable, saved like any edit.
        key: 'git:revert',
        testId: 'palette-git-revert',
        kind: 'git' as const,
        title: 'Revert Block to Committed',
        source: 'Git',
      }]
      : [];
    // Offered while the note in front has unsaved changes, as its name is.
    const unsaved = editorDirty
      ? [{ key: 'diff:unsaved', testId: 'palette-unsaved-diff', kind: 'diff' as const, title: 'Show Unsaved Changes', source: 'File' }]
      : [];
    const info = [{
      key: 'info:toggle', testId: 'palette-note-info', kind: 'info' as const,
      title: settings.infoOpen ? 'Hide Note Info' : 'Show Note Info', source: 'View',
    }];
    // Every command the menu holds, with its keys, as the menu has it now
    // (`menu-commands.ts`). Its exports are left to the built-in ones above,
    // which name themselves in full (Export PDF rather than PDF under Export).
    const mac = platform === 'darwin';
    const menu = menuCommands
      // Note Info is offered above as Show or Hide Note Info, which says which it will do.
      .filter((command) => command.enabled && command.id !== 'command-palette' && command.id !== 'toggle-note-info' && !command.id.startsWith('export-'))
      .map((command) => ({
        key: `menu:${command.id}`,
        testId: 'palette-menu-command',
        kind: 'menu' as const,
        menuId: command.id,
        title: command.title,
        source: command.path,
        keys: command.accelerator ? acceleratorLabel(command.accelerator, mac) : null,
        on: command.checked,
      }));
    return [...builtin, ...unsaved, ...info, ...git, ...menu, ...plugins];
  }, [pluginSnapshots, activeId, gitBlocksVersion, editorDirty, settings.infoOpen, menuCommands, platform]);
  const paletteCommandByKey = useMemo(
    () => new Map(paletteCommands.map((command) => [command.key, command])),
    [paletteCommands],
  );

  const outline = useMemo(() => (document ? outlineFromDocument(document) : []), [document]);
  /**
   * The heading the caret is under, which is the one question a list of
   * headings is asked while you are writing rather than navigating. The
   * nearest heading at or before the block, since a paragraph belongs to the
   * heading above it.
   */
  const currentHeading = useMemo(() => {
    const at = scrolledBlock ?? activeBlock;
    let found = -1;
    for (const entry of outline) {
      if (entry.blockIndex <= at) found = entry.blockIndex;
      else break;
    }
    return found;
  }, [outline, activeBlock, scrolledBlock]);

  const actions = state === 'Opening' || state === 'No document'
    ? []
    : fileTruthActions(state, editorDirty, recoveryBarrier);
  const saveBlocked = recoveryBarrier || state === 'External conflict' || state === 'Stale editor revision';
  const alert = exceptionalAlertPresentation(recoveryBarrier, outcome, localMessage, state);
  useEffect(() => {
    setAlertDismissed(false);
  }, [state, outcome]);
  useEffect(() => {
    if (alert && !alertDismissed) alertRef.current?.focus();
  }, [state, alert?.message, alertDismissed]);
  const nextTheme = theme === 'light' ? 'dark' : 'light';
  /* Every platform has the idea and none of them share a name for it, so the
     label says the one the reader will recognise on their own machine. */
  const fileManagerName = platform === 'darwin' ? 'Finder'
    : platform === 'win32' ? 'File Explorer' : 'the file manager';

  /** Quick Open's preview of a note: its opening, or the lines around a match in it. */
  const previewNote = useCallback((filePath: string, line: number | null) => window.notoWorkspace.notePreview({
    version: 1, requestId: rid('note-preview'), path: filePath, line,
  }).then((reply) => (reply.ok ? reply.value : null)), []);

  /** What a Try It in What Noto Can Do leads to: the same as its menu command, or the place it is. */
  const tryGuide = (action: GuideTry) => {
    setPrefs((current) => ({ ...current, open: false }));
    switch (action) {
      case 'note-info': setInfoFolder(null); changeSettings({ infoOpen: true }); break;
      case 'note-history': slotState.showTab('dev.lr00rl.noto.history:history'); break;
      case 'ask': slotState.showTab('dev.lr00rl.noto.memory:related', 'ask'); break;
      case 'review': setRail({ open: true, view: 'page:dev.lr00rl.noto.memory:review' }); break;
      case 'changes': setRail({ open: true, view: 'page:dev.lr00rl.noto.changes:changes' }); break;
      case 'folder-info': {
        // The folder of the note in front, or the open folder itself.
        const note = active?.opened.path ?? null;
        const root = folder.root;
        const where = note && root && note.startsWith(root) ? note.replace(/[\\/][^\\/]*$/, '') : root;
        if (where) { setInfoFolder(where); changeSettings({ infoOpen: true }); }
        break;
      }
      case 'settings-memory': openSettings('memory'); break;
      case 'quick-outline':
        closeGuide();
        if (document && codeView === null && !sourceMode) {
          setQuickOutline({ open: true, initialQuery: '', fromQuickOpen: false });
        }
        break;
      case 'outline': setRail({ open: true, view: 'outline', returnView: null }); break;
      case 'search': setRail({ open: true, view: 'search' }); break;
      case 'quick-open': void ensureFileIndex(); setQuickOpen({ open: true, mode: 'files' }); break;
      case 'palette': setPaletteOpen(true); break;
    }
  };

  return (
    <div className="app-shell"
      // Only macOS puts window controls over the page, so only macOS needs the
      // title bar to leave room for them. The value is the one bootstrap
      // validated, which the shell already has.
      data-platform={platform}
      data-rail={rail.open ? 'open' : undefined}
      data-testid="noto-app" data-file-state={state}
      /* The open rail's width: the shell's first column, and the title bar's,
         so the filename can be centred over the page. */
      style={{
        '--shell-rail': rail.open ? `${appliedRailWidth}px` : '0px',
        '--shell-info': settings.infoOpen ? `${appliedInfoWidth}px` : '0px',
      } as CSSProperties}
      data-plugin-lifecycle={pluginSnapshot?.lifecycle ?? 'disabled'}
      data-plugin-registrations={pluginSnapshot?.rendererRegistrations ?? 0}>
      <a className="skip-link" href="#document-canvas">Skip to document</a>

      {/* Identity, not actions.
          Six bordered text buttons in a row read as a toolbar and competed with
          the document on every screen. What is left is the filename where a
          window title belongs and icons that stay quiet until they are wanted.
          Open moved to the File menu and the empty state, Outline into the
          rail, Theme into Settings, Find to its shortcut. */}
      {/* A column of its own, floor to ceiling, as Typora and Finder have it:
          the traffic lights and the toggle sit on its head, and the title bar
          lies across it without a ground of its own. */}
      {/* Mounted while closed, hidden, so the tree keeps the folder focused on. */}
          <WorkspaceRail
            open={rail.open}
            search={{
              onSearch: searchContent,
              focus: folder.root && railScope.focus && insideFolder(railScope.focus, folder.root)
                ? {
                    scope: railScope.focus.slice(folder.root.length).replace(/^[\\/]+/, '').replace(/\\/g, '/'),
                    name: railScope.focus.split(/[\\/]/).filter(Boolean).pop() ?? railScope.focus,
                    wide: railScope.wide,
                    onWide: (wide: boolean) => slotState.host.setScopeWide(wide),
                  }
                : null,
              onOpenMatch: (...match: Parameters<typeof openMatch>) => { putOverlayRailAway(); return openMatch(...match); },
              currentPath: active?.opened.path ?? null,
              onClose: () => setRail({ open: true, view: 'files', returnView: null }),
            }}
            view={rail.view}
            mac={platform === 'darwin'}
            pages={railPageEntries}
            onView={(view) => setRail((current) => selectRailTab(current, view))}
            width={appliedRailWidth}
            onResize={(railWidth) => changeSettings({ railWidth: clampRailWidth(railWidth, window.innerWidth) })}
            outline={outline}
            currentHeading={currentHeading}
            onGoToBlock={(blockIndex) => { editorRef.current?.focusBlock(blockIndex, { at: 0.1 }); putOverlayRailAway(); }}
            tree={{
              vaultMenu: (
                <RailFooter
                  folderName={folder.name}
                  folderPath={folder.root}
                  recentFolders={recentFolders}
                  open={folderMenu}
                  onToggle={() => setFolderMenu((current) => !current)}
                  onClose={() => setFolderMenu(false)}
                  onChooseFolder={chooseFolder}
                  onOpenRecentFolder={openRecentFolder}
                  onRefresh={() => { void ensureFileIndex(); setFolder((current) => ({ ...current })); }}
                  fileManagerName={fileManagerName}
                  onReveal={() => { void window.notoWorkspace.reveal({
                    version: 1, requestId: rid('reveal'), target: 'folder',
                  }); }}
                />
              ),
              root: folder.root,
              rootName: folder.name,
              activePath: codeView?.path ?? opened?.path ?? null,
              list: listFolder,
              onOpenFile: openFromTree,
              onRowMenu: showTreeMenu,
              onRename: (rowPath) => beginNamingRef.current(rowPath, 'rename'),
              onChooseFolder: chooseFolder,
              onMoveEntry: moveEntryInto,
              editing: treeEditing,
              onEditingDone: finishTreeEdit,
              reloadToken: treeVersion.token,
              reloadOnly: treeVersion.only,
              collapseToken: treeCollapse,
              gitMarks: treeGitMarks,
              privacyMarks: treePrivacyMarks,
              heldFolders: settings.treeHeld,
              noteExtensions: settings.treeNoteExtensions,
              focusRequest: treeFocus,
              onFocusChange: onTreeFocusChange,
            }}
            onCollapseTree={() => setTreeCollapse((current) => current + 1)}
          />

      <header className="titlebar">
        <div className="title-left">
          <button type="button" className="icon-button" data-testid="sidebar-toggle"
            aria-pressed={rail.open} aria-label={rail.open ? 'Hide the rail' : 'Show the rail'}
            title={rail.open ? 'Hide the rail' : 'Show the rail'}
            onClick={() => setRail((current) => ({ open: !current.open, view: current.view, returnView: null }))}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.75" />
              <path d="M6.25 2.75v10.5" />
            </svg>
          </button>
          {/* Back and forward along the trail: three notes each way, from the
              author's plugin. Beside the rail toggle, where an editor's
              navigation lives, rather than floating over the page. */}
          <button type="button" className="icon-button title-nav" data-testid="nav-back"
            disabled={trail.back.length === 0} aria-label="Back" title="Back (⌘⌥←)"
            onClick={() => stepTrail(-1)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.25 5.25 8 10 12.75" /></svg>
          </button>
          <button type="button" className="icon-button title-nav" data-testid="nav-forward"
            disabled={trail.forward.length === 0} aria-label="Forward" title="Forward (⌘⌥→)"
            onClick={() => stepTrail(1)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.25 10.75 8 6 12.75" /></svg>
          </button>
        </div>

        <div className="document-identity" data-testid="document-identity">
          {crumbs.map((crumb, index) => (
            <span key={`${index}-${crumb}`} className="crumb">{crumb}</span>
          ))}
          {/* Whether there is work to lose is the one thing worth seeing
              without reading. It is also the whole save affordance when the
              document is clean, since the Save icon is not drawn then. While
              there is work to lose, the name and its dot are one button that
              shows what that work is. */}
          {opened && editorDirty ? (
            <button type="button" className="document-name" data-testid="document-name"
              title={`Show the unsaved changes to ${filename}`}
              aria-label={`${filename}, unsaved. Show the changes`}
              onClick={openUnsavedDiff}>
              <strong className={state === 'File removed' ? 'is-gone' : undefined}>{filename}</strong>
              <span className="unsaved-dot" data-testid="unsaved-dot" aria-hidden="true" />
            </button>
          ) : (
            <strong title={opened?.path} className={state === 'File removed' ? 'is-gone' : undefined}
              aria-label={opened ? `${filename}. ${opened.path}${state === 'File removed' ? ', deleted on disk' : ''}` : filename}>{filename}</strong>
          )}
        </div>

        {/* Not drawn. The dot carries this for sighted readers and the alert
            carries the exceptional states; this stays so the live region still
            announces them. */}
        <span className="file-state" data-testid="file-state" aria-live="polite">{state}</span>

        <div className="title-actions">
          {/* What Noto can do, a press away rather than only in the Help menu,
              with a dot while it holds something not yet seen. */}
          {/* A newer build, found by a check: the step, and its version. */}
          {(updateStatus?.phase === 'available' || updateStatus?.phase === 'downloaded') && updateStatus.availableVersion && (
            <button type="button" className="update-chip" data-testid="update-chip"
              aria-expanded={updateCard} title={`Noto ${updateStatus.availableVersion} is out`}
              onClick={() => setUpdateCard((open) => !open)}>
              <StepGlyph />{updateStatus.availableVersion}
            </button>
          )}
          <button type="button" className={guideSeen < GUIDE_EDITION ? 'icon-button guide-toggle has-news' : 'icon-button guide-toggle'}
            data-testid="guide-toggle" aria-expanded={shortcuts}
            aria-label={guideSeen < GUIDE_EDITION ? 'What Noto can do, with new things' : 'What Noto can do'}
            title={guideSeen < GUIDE_EDITION ? 'What Noto can do: new things since you last looked' : 'What Noto can do'}
            onClick={() => (shortcuts ? closeGuide() : setShortcuts(true))}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" r="6.1" />
              <path d="M6.2 6.3a1.9 1.9 0 0 1 3.7.6c0 1.3-1.9 1.6-1.9 2.9" />
              <circle cx="8" cy="11.6" r="0.55" className="guide-dot-fill" />
            </svg>
          </button>
          <button ref={settingsButtonRef} type="button" className="icon-button" data-testid="settings-toggle"
            aria-expanded={prefs.open}
            aria-controls="settings-panel"
            aria-label="Settings" title="Settings"
            onClick={() => openSettings('appearance')}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" r="2.1" />
              <path d="M8 1.4v1.6M8 13v1.6M14.6 8H13M3 8H1.4M12.7 3.3l-1.1 1.1M4.4 11.6l-1.1 1.1M12.7 12.7l-1.1-1.1M4.4 4.4 3.3 3.3" />
            </svg>
          </button>
          {/* Drawn only when there is something to save. A permanently greyed
              Save is noise in a window that is saved almost all of the time,
              and it says nothing when it finally lights up. */}
          {(editorDirty || state === 'Save failed') && (
            <button type="button" className="icon-button is-live" data-testid="save-button"
              aria-label={state === 'Save failed' ? 'Retry save' : 'Save'}
              title={state === 'Save failed' ? 'Retry save' : 'Save'}
              disabled={pending || saveBlocked}
              onClick={() => void save()}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3.4 2.4h7l3.2 3.2v8h-11z" />
                <path d="M5.4 2.4v3.9h5V2.4M5.4 13.6V9.4h5.2v4.2" />
              </svg>
            </button>
          )}
        </div>
      </header>
      {updateCard && updateStatus && aboutView === null && (
        <SheetBoundary name="The update card" onFault={() => setUpdateCard(false)}>
          <UpdateCard status={updateStatus} onClose={() => setUpdateCard(false)} onCheck={() => updateCall('check')}
            onDownload={() => updateCall('openRelease')} onInstall={() => updateCall('install')} />
        </SheetBoundary>
      )}

      <Settings
        mac={platform === 'darwin'}
        pluginHotkeys={pluginHotkeys}
        open={prefs.open}
        section={prefs.section}
        onSection={(section) => setPrefs({ open: true, section, pluginDetailId: null, pluginDetailName: null })}
        settings={settings}
        onChange={changeSettings}
        onClose={closeSettings}
        pluginDetailId={prefs.pluginDetailId}
        onPluginDetailClear={() => setPrefs((current) => ({
          ...current, pluginDetailId: null, pluginDetailName: null,
        }))}
        pluginDetailName={prefs.pluginDetailName}
        themeProblem={themeProblem}
        onReloadCss={() => setThemeReload((current) => current + 1)}
        inGuide={(commandId) => guideEntryForCommand(commandId, platform === 'darwin') !== null}
        onShowInGuide={(commandId) => {
          closeSettings();
          setGuideFocusCmd(commandId);
          setShortcuts(true);
        }}
        plugins={(
          <PluginCenter api={window.notoDesktop} snapshots={pluginSnapshots}
            availability={pluginAvailability} open
            detailId={prefs.pluginDetailId}
            onOpenDetail={(pluginId, pluginName) => setPrefs((current) => ({
              ...current, open: true, section: 'plugins',
              pluginDetailId: pluginId, pluginDetailName: pluginName,
            }))}
          />
        )}
      />

      <div
        className={`workspace-layout ${rail.open ? 'has-rail' : ''}`}
        data-source-mode={sourceMode ? 'on' : undefined}
      >
        {shortcuts && <Shortcuts mac={platform === 'darwin'} sheet={sheetWidth} seen={guideSeen} onClose={closeGuide} onTry={tryGuide}
          shortcutKeys={settings.shortcutKeys}
          disabledShortcuts={settings.disabledShortcuts}
          plugins={pluginHotkeys}
          onKeyChange={(change) => changeSettings({ shortcutKeys: change.keys, disabledShortcuts: change.disabled })}
          focusCommandId={guideFocusCmd}
          onOpenShortcutsSettings={() => openSettings('shortcuts')}
          unavailable={(action) => tryNeeds(action, { folder: folder.root !== null, note: active !== null })} />}
        {debugConsole && <DebugConsole sheet={sheetWidth} onClose={() => setDebugConsole(false)} />}
        {aboutView && (
          <SheetBoundary name="About Noto" onFault={() => setAboutView(null)}>
            <About view={aboutView} way={settings.appIcon} night={theme === 'dark'} status={updateStatus}
              onView={setAboutView} onClose={() => setAboutView(null)} onCheck={() => updateCall('check')}
              onDownload={() => updateCall('openRelease')} onInstall={() => updateCall('install')}
              onWhatsNew={() => { setAboutView(null); setWhatsNew(true); }} />
          </SheetBoundary>
        )}
        {whatsNew && (
          <SheetBoundary name="What's New" onFault={() => setWhatsNew(false)}>
            <WhatsNew mac={platform === 'darwin'} onClose={() => setWhatsNew(false)}
              onShowMe={(entryId) => { setWhatsNew(false); setGuideFocusCmd(`entry:${entryId}`); setShortcuts(true); }} />
          </SheetBoundary>
        )}
        {leaveAsk && <LeaveUnsavedDialog name={leaveAsk.name} onChoose={leaveAsk.answer} />}
        {reloadConfirm && (
          <ReloadConfirmDialog
            offerSaveCopy={reloadConfirm.offerSaveCopy}
            onCancel={() => {
              setReloadConfirm(null);
              editorRef.current?.focus();
            }}
            onReload={() => {
              const id = reloadConfirm.documentId;
              setReloadConfirm(null);
              void reloadFromDisk(id);
            }}
            onSaveCopy={() => {
              const id = reloadConfirm.documentId;
              setReloadConfirm(null);
              void (async () => {
                const kept = await saveCopy();
                // Work is on the copy now; take the disk version into the
                // original path without asking again.
                if (kept) void reloadFromDisk(id);
                else editorRef.current?.focus();
              })();
            }}
          />
        )}

        {tableDialog && (
          <TableDialog
            onClose={() => { setTableDialog(false); editorRef.current?.focus(); }}
            onInsert={(rows, columns) => {
              setTableDialog(false);
              if (!editorRef.current?.insertTable(rows, columns)) {
                setLocalMessage('A table cannot go where the cursor is.');
              }
            }}
          />
        )}
        {/* A sibling of the canvas rather than a child of it, so opening find
            overlays the document instead of pushing every line down. */}
        {document && (
          <FindBar
            open={find.open}
            showReplace={find.replace}
            initialQuery={find.query}
            seed={find.seed}
            onSearch={(options) => {
              const { query, ...rest } = options;
              findOptionsRef.current = rest;
              // Kept aside for Find Next with the bar closed. Not written back
              // into the bar's own query: echoed as its initial query, a search
              // that landed after the next keystroke put the bar back to what it
              // said before, and the last letter typed was lost.
              lastQueryRef.current = query;
              return editorRef.current?.search(options) ?? { matches: 0, active: -1 };
            }}
            onGo={(direction) => editorRef.current?.goToMatch(direction) ?? { matches: 0, active: -1 }}
            onReplace={(replacement, scope) => editorRef.current?.replace(replacement, scope) ?? 0}
            onClose={() => {
              editorRef.current?.clearSearch();
              setFind({ open: false, replace: false });
              editorRef.current?.focus();
            }}
          />
        )}

        <main
          id="document-canvas"
          className="canvas-scroll"
          tabIndex={-1}
          aria-label="Document canvas"
          onMouseDown={(event) => {
            // A press in the page around the text (its margins, above the
            // first block, below the last) puts the caret in the note, at the
            // nearest place, instead of taking the keys away from it.
            if (event.button !== 0 || sourceMode || codeView) return;
            const canvas = event.currentTarget;
            if (event.clientX >= canvas.getBoundingClientRect().left + canvas.clientWidth) return;
            const target = event.target as Element;
            if (target.closest('.ProseMirror, a, button, input, textarea, select, [role="button"], [contenteditable="true"], .noto-git-gutter, .tag-strip, .file-truth-alert')) return;
            const editor = editorRef.current;
            if (!editor) return;
            event.preventDefault();
            editor.pressAtPoint(event.clientX, event.clientY);
          }}
        >
          {codeView ? <CodeViewer view={codeView} /> : null}
          {/* Every open document keeps its editor mounted, with only the
              active one visible. Unmounting the others would destroy their
              undo history, selection and scroll position, so returning to a
              tab would lose the work in progress there. */}
          {[...docs.values()].map((doc) => (
            <div
              key={doc.document.documentId}
              className="canvas-slot"
              hidden={codeView !== null || doc.document.documentId !== activeId}
              aria-hidden={codeView !== null || doc.document.documentId !== activeId}
            >
              {sourceMode && doc.document.documentId === activeId && editorsRef.current.get(doc.document.documentId) && (
                // It writes the note while it renders, and a block that cannot be
                // written must cost this view, not the window with the unsaved words in it.
                <SheetBoundary name="Source Code Mode" onFault={() => setSourceMode(false)}>
                  <SourceModeView
                    key={`${doc.document.documentId}:${sourceReloads}:${editorsReady}`}
                    editor={editorsRef.current.get(doc.document.documentId)!}
                    fileText={doc.document.text}
                    startBlock={activeBlock}
                    start={sourceEnterAnchorRef.current}
                    registerAnchor={registerSourceAnchor}
                    takeLeaveAnchor={takeSourceLeaveAnchor}
                    onPlaced={markSourcePlaced}
                    registerFlush={(flush) => { sourceFlushRef.current = flush; }}
                    registerHistory={(step) => { sourceHistoryRef.current = step; }}
                    stale={sourceStaleRef}
                  />
                </SheetBoundary>
              )}
              <div hidden={sourceMode} className="canvas-rendered">
              {settings.fileTags && doc.document.documentId === activeId && (
                <TagStrip tags={noteTags} onTag={(tag) => { void openTagBrowser(tag); }} />
              )}
              <NotoCanvas
                document={doc.document}
                mac={platform === 'darwin'}
                smartQuotes={settings.smartQuotes}
                smartDashes={settings.smartDashes}
                smartEllipsis={settings.smartEllipsis}
                spellCheck={settings.spellCheck}
                documentPath={doc.opened.path}
                remoteImages={settings.remoteImages}
                webEmbeds={settings.webEmbeds}
                disabledShortcuts={settings.disabledShortcuts}
                movedKeys={movedKeys}
                typewriterMode={settings.typewriterMode}
                autoPair={settings.autoPair}
                todoCheckTime={settings.todoCheckTime}
                markHighlight={settings.markHighlight}
                markSuperscript={settings.markSuperscript}
                markSubscript={settings.markSubscript}
                onActiveBlockChanged={setActiveBlock}
                onDirtyChange={(dirty) => onDocumentDirtyChange(doc.document.documentId, dirty)}
                onDocumentChanged={() => {
                  if (doc.document.documentId === activeIdRef.current) {
                    caretMovedAtRef.current = performance.now();
                    bumpTyping();
                    scheduleNoteTags(doc.document.documentId);
                  }
                }}
                onFollowWikiLink={(target) => followWikiLinkRef.current(target)}
                onNoteMarkAction={(key, action) => noteMarkActionRef.current(doc.document.documentId, key, action)}
                // History opened on its tab, told the passage: it lists only the commits that changed those lines.
                onPassageHistory={(text) => slotState.showTab('dev.lr00rl.noto.history:history', `passage:${text}`)}
                inGit={() => gitMarksRef.current?.repository === true}
                onWikiTrigger={() => {
                  // Only where there is something to choose from: an empty
                  // index would open a palette with nothing in it.
                  void ensureFileIndex();
                  setQuickOpen({ open: true, mode: 'files', linking: true });
                }}
                onFollowLink={(href) => followLinkRef.current(href)}
                onDropNote={(file) => {
                  // The renderer never names a path itself; the bridge reads
                  // the file's from the browser and main opens it.
                  const target = window.notoWorkspace.pathForFile(file);
                  if (target) void openPath(target);
                  else setLocalMessage('That file could not be located.');
                }}
                onCountChanged={(next) => countRef.current(doc.document.documentId, next)}
                onWriteImage={writeImage}
                onWidthStep={(direction) => stepWidthRef.current(direction)}
                onReady={(editor) => {
                  editorsRef.current.set(doc.document.documentId, editor);
                  if (focusWhenReadyRef.current === doc.document.documentId) {
                    focusWhenReadyRef.current = null;
                    queueMicrotask(() => editor.focus());
                  }
                  const gitBlocks = gitBlocksRef.current.get(doc.document.documentId);
                  if (gitBlocks) editor.setGitBlocks(gitBlocks);
                  setEditorsReady((count) => count + 1);
                  if (doc.document.documentId === activeIdRef.current) {
                    editorRef.current = editor;
                    pluginClientRef.current?.attachAdapter(editor);
                    // An editor exists now, which is the event enabled
                    // plugins wait for. Announced by the effect below rather
                    // than from here, because the editor and the plugin
                    // snapshots arrive independently and either can be second.
                    announceEditorRef.current();
                    // A content result was what opened this document, so show
                    // the reader what they searched for rather than the top of
                    // a file they now have to scan by eye.
                    const pending = pendingMatchRef.current;
                    if (pending && pending.path === doc.opened.path) {
                      pendingMatchRef.current = null;
                      if (typeof pending.line === 'number' && pending.line >= 1) {
                        editor.focusBlock(blockAtLine(editor.getMarkdown(), pending.line), { at: 0.3 });
                      }
                      if (pending.query.length > 0) {
                        setFind((current) => ({ open: true, replace: false, query: pending.query, seed: (current.seed ?? 0) + 1 }));
                      }
                    }
                  }
                }}
                onTeardown={(editor) => {
                  editorsRef.current.delete(doc.document.documentId);
                  if (editorRef.current !== editor) return;
                  // Detach before dropping the reference, so a plugin can never
                  // hold a port whose editor is already gone.
                  void pluginClientRef.current?.detachAdapter();
                  editorRef.current = null;
                }}
                onError={(message) => {
                  setLocalMessage(actionableFileTruthMessage(message, 'The editor failed to start.'));
                  setState('Save failed');
                }}
              />
              </div>
            </div>
          ))}
          {document || codeView
            ? null
            : state === 'Opening'
              ? <div className="opening-state"><SeedHead count={21} size={28} growing />Starting…</div>
              : folder.root !== null
                ? <FolderEmptyState
                    name={folder.name ?? folder.root}
                    root={folder.root}
                    recent={recent}
                    entries={fileIndex.entries}
                    onOpen={(filePath) => void openPath(filePath, null, { caret: true })}
                    onNewNote={() => void window.notoWorkspace.newFile({ version: 1, requestId: rid('new-file') })}
                    onQuickOpen={() => { void ensureFileIndex(); setQuickOpen({ open: true, mode: 'files' }); }}
                    onOpenFolder={chooseFolder}
                    quickOpenKey={keyLabel(commandChord('quick-open', 'Mod+P'))}
                    newNoteKey={keyLabel(commandChord('new-file', 'Mod+N'))}
                  />
              : <section className="empty-state" data-testid="empty-state">
                  <BrandMark way={settings.appIcon} night={theme === 'dark'} size={76} motion="once" className="empty-mark" label="Noto" />
                  <p className="empty-lead">Open a folder or a file.</p>
                  <div className="empty-actions">
                    <button type="button" className="primary" data-testid="empty-open-folder"
                      onClick={chooseFolder}>Open folder…</button>
                    <button type="button" data-testid="empty-open"
                      onClick={() => void openWithDialog()}>Open file…</button>
                  </div>
                  {openError && <p role="alert" className="empty-error">{openError}</p>}
                  {recent.length > 0 && (
                    <div className="recent-list" data-testid="empty-recent">
                      <span className="recent-label">Recent</span>
                      {recent.slice(0, 5).map((file) => (
                        <button key={file.path} type="button" className="recent-row" title={file.path}
                          onClick={() => void openPath(file.path)}>
                          {file.name}
                        </button>
                      ))}
                    </div>
                  )}
                </section>}
        </main>
        {/* Two fingers across a Mac trackpad: back and forward along the trail. */}
        <TrackpadSwipe trail={trail} step={stepTrail} />
        <OutlineSpine
          canvasId="document-canvas"
          activeId={activeId}
          outline={outline}
          currentHeading={currentHeading}
          hidden={
            !document
            || codeView !== null
            || sourceMode
            || find.open
            || (rail.open && rail.view === 'outline')
            || unsavedDiffView !== null
            || versionDiff !== null
          }
          onGoToBlock={(blockIndex) => { editorRef.current?.focusBlock(blockIndex, { at: 0.1 }); }}
        />
        {unsavedDiffView && (
          <UnsavedDiff
            key={unsavedDiffView.serial}
            fileName={filename}
            saved={unsavedDiffView.saved}
            current={unsavedDiffView.current}
            layout={settings.diffLayout}
            onLayout={(diffLayout) => changeSettings({ diffLayout })}
            onClose={() => {
              setUnsavedDiffView(null);
              focusAfterDiffRef.current = true;
            }}
          />
        )}
        {versionDiff && (
          <UnsavedDiff
            key={`version-${versionDiff.serial}`}
            fileName={filename}
            saved={versionDiff.request.before.text}
            current={versionDiff.request.after.text}
            layout={settings.diffLayout}
            onLayout={(diffLayout) => changeSettings({ diffLayout })}
            versions={{
              title: versionDiff.request.title,
              detail: versionDiff.request.detail,
              beforeLabel: versionDiff.request.before.label,
              afterLabel: versionDiff.request.after.label,
              actions: versionDiff.request.actions,
              keys: versionDiff.request.keys,
              position: versionDiff.request.position,
            }}
            onClose={() => {
              closeVersionDiff(true);
              focusAfterDiffRef.current = true;
            }}
          />
        )}
      </div>

      {settings.infoOpen && (
        <InfoPane
          registry={infoPane}
          state={slotState}
          width={appliedInfoWidth}
          tab={settings.infoTab}
          reveal={infoReveal}
          onTab={(infoTab) => changeSettings({ infoTab })}
          onResize={(infoWidth) => changeSettings({ infoWidth: clampInfoWidth(infoWidth, window.innerWidth) })}
          onClose={() => {
            changeSettings({ infoOpen: false });
            editorRef.current?.focus();
          }}
          folderInfo={infoFolder}
          onLeaveFolder={() => setInfoFolder(null)}
        />
      )}

      <TagBrowser
        sheet={sheetWidth}
        open={tagBrowser.open}
        view={tagBrowser.view}
        tags={tagBrowser.tags}
        loading={tagBrowser.loading}
        truncated={tagBrowser.truncated}
        loadNotes={loadTagNotes}
        onOpenNote={(path) => {
          setTagBrowser((current) => ({ ...current, open: false }));
          void openPath(path, null, { caret: true });
        }}
        onClose={() => {
          setTagBrowser((current) => ({ ...current, open: false }));
          editorRef.current?.focus();
        }}
      />

      <QuickOpen
        open={quickOpen.open}
        focusScope={folder.root && treeFocused && insideFolder(treeFocused, folder.root)
          ? treeFocused.slice(folder.root.length).replace(/^[\\/]+/, '').replace(/\\/g, '/')
          : ''}
        wideToken={quickWide}
        disabledShortcuts={settings.disabledShortcuts}
        mode={quickOpen.mode}
        onMode={(mode) => setQuickOpen({ open: true, mode })}
        onSearchContent={(query, scope, flags, limits) => searchContent(query, flags ?? PLAIN_FLAGS, scope, limits)}
        onOpenMatch={openMatch}
        sheet={sheetWidth}
        entries={fileIndex.entries}
        frecency={frecency}
        truncated={fileIndex.truncated}
        canInsertLink={document !== null}
        onOpenFile={(filePath) => { quickChoseRef.current = true; void openPath(filePath, null, { caret: true }); }}
        onInsertLink={(entry) => insertWikiLink(entry, quickOpen.linking === true)}
        onPreview={previewNote}
        split={settings.quickOpenSplit}
        onSplit={(quickOpenSplit) => changeSettings({ quickOpenSplit })}
        previewView={settings.quickOpenPreview}
        onPreviewView={(quickOpenPreview) => changeSettings({ quickOpenPreview })}
        onMake={folder.root ? makeFromQuickOpen : undefined}
        folderName={folder.root ? folder.root.split(/[\\/]/).filter(Boolean).pop() ?? '' : ''}
        linking={quickOpen.linking === true}
        outline={outline}
        currentHeading={currentHeading}
        activeNoteTarget={opened && document !== null && codeView === null ? {
          path: opened.path,
          name: filename,
          relativePath: folder.root && opened.path.startsWith(folder.root)
            ? opened.path.slice(folder.root.length).replace(/^[\\/]+/, '').replace(/\\/g, '/')
            : filename,
        } : null}
        headingLine={document ? (blockIndex) => headingLineInDocument(document, blockIndex) : undefined}
        onGoToBlock={document !== null && codeView === null && !sourceMode ? (blockIndex) => {
          editorRef.current?.focusBlock(blockIndex, { at: 0.1 });
        } : undefined}
        onClose={() => {
          setQuickOpen((current) => ({ ...current, open: false }));
          // Closed without a choice, the keys go back where they were; on a note it opened, that note takes them.
          if (!quickChoseRef.current) editorRef.current?.focus();
          else (globalThis.document.activeElement as HTMLElement | null)?.blur();
          quickChoseRef.current = false;
        }}
      />

      <QuickOutline
        open={quickOutline.open}
        outline={outline}
        currentHeading={currentHeading}
        initialQuery={quickOutline.initialQuery}
        fromQuickOpen={quickOutline.fromQuickOpen}
        sheet={sheetWidth}
        onBackToQuickOpen={() => {
          setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
          void ensureFileIndex();
          setQuickOpen({ open: true, mode: 'files' });
        }}
        onGoToBlock={(blockIndex) => {
          editorRef.current?.focusBlock(blockIndex, { at: 0.1 });
        }}
        onClose={() => {
          setQuickOutline({ open: false, initialQuery: '', fromQuickOpen: false });
          editorRef.current?.focus();
        }}
      />

      {paletteOpen && (
        <CommandPalette
          sheet={sheetWidth}
          commands={paletteCommands}
          onClose={closePalette}
          onRun={(command) => {
            const chosen = paletteCommandByKey.get(command.key);
            setPaletteOpen(false);
            if (!chosen) return;
            if (chosen.kind === 'export') exportNote(chosen.target);
            else if (chosen.kind === 'diff') openUnsavedDiff();
            else if (chosen.kind === 'info') changeSettings({ infoOpen: !settings.infoOpen });
            else if (chosen.kind === 'menu') {
              void window.notoWorkspace.runMenuCommand({ version: 1, requestId: rid('menu-run'), id: chosen.menuId });
            }
            else if (chosen.kind === 'git') {
              const done = chosen.key === 'git:revert'
                ? editorRef.current?.revertGitAtSelection()
                : editorRef.current?.showCommittedBlock();
              if (!done) editorRef.current?.focus();
            }
            else executePluginCommand(chosen.pluginId, chosen.commandId);
          }}
        />
      )}

      {alert && !alertDismissed && (
        <section ref={alertRef} tabIndex={-1}
          className={`file-truth-alert alert-${state.toLowerCase().replaceAll(' ', '-')}`}
          role="alert" data-testid="file-truth-alert">
          <strong>{state}</strong>
          <p>{alert.message}</p>
          {recoveryRecord && (
            <p className="recovery-record">
              Recovery record {recoveryRecord.attemptId.slice(0, 12)} at {recoveryRecord.stage}. Retry
              recovery verifies the accepted bytes and then clears this durable evidence.
            </p>
          )}
          <div className="file-truth-actions">
            {actions.includes('restore') && (
              <button type="button" className="is-primary" data-testid="restore-removed" disabled={pending} onClick={() => void save(undefined, { force: true })}>Restore</button>
            )}
            {actions.includes('retry-recovery') && <button type="button" disabled={pending} onClick={() => void recover()}>Retry recovery</button>}
            {actions.includes('retry-save') && <button type="button" disabled={pending} onClick={() => void save()}>Retry save</button>}
            {actions.includes('reload') && (
              <button type="button" data-testid="reload-from-disk" disabled={pending}
                onClick={() => { const id = activeIdRef.current; if (id) requestReloadFromDisk(id); }}>
                Reload from disk
              </button>
            )}
            {actions.includes('save-copy') && <button type="button" disabled={pending} onClick={() => void saveCopy()}>Save a copy</button>}
            <button type="button" data-testid="dismiss-file-truth-alert"
              onClick={() => { setAlertDismissed(true); editorRef.current?.focus(); }}>
              Keep editing
            </button>
            {actions.includes('discard') && (
              <button type="button" className="is-discard" data-testid="discard-removed" disabled={pending}
                onClick={() => { const id = activeIdRef.current; if (id) discardRemovedRef.current(id, 'discarded'); }}>
                Discard
              </button>
            )}
          </div>
          {outcome?.status === 'copy-saved' && <p>The original is unchanged. Your current edits are still unsaved.</p>}
        </section>
      )}

      {/* What Noto says it did, said once to a screen reader. The visible
          lines are remounted to fade in again, and a live region that is
          remounted is not announced, so the announcing is done here, by one
          element that stays on the page. */}
      <p className="announcer" role="status" aria-live="polite" aria-atomic="true" data-testid="announcer">{notice ?? ''}</p>

      {saveToast && (
        <div key={saveToast.key} className={saveToast.ok ? 'save-toast' : 'save-toast is-failed'}
          role={saveToast.ok ? 'status' : 'alert'} data-testid="save-toast" data-ok={saveToast.ok ? 'true' : 'false'}
          onClick={() => setSaveToast(null)}>
          <span className="save-toast-mark" aria-hidden="true">{saveToast.ok ? '\u2713' : '!'}</span>
          <span className="save-toast-body">
            <span className="save-toast-title">
              {saveToast.ok ? (saveToast.copy ? 'Saved a copy as ' : 'Saved ') : (saveToast.copy ? 'Could not save a copy as ' : 'Could not save ')}
              <strong>{saveToast.path.split(/[\\/]/).pop()}</strong>
            </span>
            <span className="save-toast-path" data-testid="save-toast-path">to {saveToast.path}</span>
            {saveToast.reason && <span className="save-toast-reason">{saveToast.reason}</span>}
          </span>
        </div>
      )}

      {/* Where the file lives, and what state it is in.
          Deliberately not the file name: the title bar already shows that, and
          repeating it in the corner spends the only other line the window has
          on something the reader has already read. The containing folder is
          what the title bar cannot tell them, and the full path is on hover. */}
      {/* With no note open there is no status line, but what the folder did
          (a move whose links followed, say) still has to be said, and undone. */}
      {!opened && notice && (
        <footer className="operational-status is-bare">
          <span key={notice} className="status-message is-notice" data-testid="status-notice">{notice}</span>
          {noticeAction && (
            <button type="button" className="status-notice-action" data-testid="status-notice-action"
              onClick={() => { const action = noticeAction; setNotice(null); setNoticeAction(null); action.run(); }}>
              {noticeAction.label}
            </button>
          )}
        </footer>
      )}
      {opened && (
        <footer className={readOnly ? 'operational-status has-flag' : 'operational-status'}>
          <RecentStrip trail={trail} tabs={tabs} dirty={dirtyDocumentIds} onJump={stepTrail} />
          <span className="status-path" title={opened.path}>{containingFolder}</span>
          {/* Only the resting states. Every other state is already on the title
              bar, and an unsaved document was announcing itself three times at
              once: the dot on the name, the word beside the actions, and this.
              What this line adds is the fidelity promise, which nothing else
              says. */}
          {/* Keyed on what it says, so React remounts the line whenever the
              message changes and the fade starts again. The line says its
              piece and then recedes: a promise that is always on screen stops
              being read, and the window is quieter for its absence. */}
          {/* Read-only is a mode with no other sign on screen, and a reader
              whose typing does nothing needs to be told why rather than
              concluding the app is broken. */}
          {(readOnly || remote.listening || notePrivacy) && (
            <span className="status-flags">
              {readOnly && <span className="status-flag" data-testid="read-only-flag">Read-only</span>}
              {/* Only when the note's own frontmatter is what makes it private: a
                  note under a locked folder has the folder's lock in the tree. */}
              {notePrivacy && (
                <span className="status-flag status-privacy" data-testid="privacy-flag" data-privacy={notePrivacy.level}
                  title={notePrivacy.level === 'sealed'
                    ? 'Sealed by its own frontmatter: no agent reads this note.'
                    : `Private by its own frontmatter, though its folder is ${notePrivacy.folder}: only agents allowed private notes read it.`}>
                  <LockGlyph level={notePrivacy.level} />
                  {notePrivacy.level === 'sealed' ? 'Sealed' : 'Private'}
                </span>
              )}
              {/* Something outside this window can drive it, and a reader must
                  never have to wonder whether that is so. */}
              {remote.listening && (
                <button
                  type="button"
                  className="status-flag status-remote"
                  data-testid="remote-flag"
                  title={`Listening on http://127.0.0.1:${remote.port ?? ''}. Press to open the Remote settings.`}
                  onClick={() => openSettings('remote')}
                >
                  Remote
                </button>
              )}
            </span>
          )}
          <span key={notice ?? state} className={notice ? 'status-message is-notice' : 'status-message'}
            data-testid={notice ? 'status-notice' : undefined}>
            {notice ?? (state === 'Opened' ? 'Exact source preserved' : state === 'Saved' ? 'Exact source saved' : '')}
          </span>
          {notice && noticeAction && (
            <button type="button" className="status-notice-action" data-testid="status-notice-action"
              onClick={() => { const action = noticeAction; setNotice(null); setNoticeAction(null); action.run(); }}>
              {noticeAction.label}
            </button>
          )}
          {/* The one number a writer looks for, at the end of the line where
              nothing else competes with it. Counted after typing stops, so it
              settles a moment behind the words rather than flickering under
              them. */}
          {/* The note's zoom, while it is not the size set, as a browser's
              address bar shows its own; a press sets it back. */}
          <div className="status-end">
          {Math.abs(settings.docZoom - 1) > 0.005 && (
            <button type="button" className="status-zoom" data-testid="status-zoom"
              title="Zoomed with Command and plus or minus. Press to go back to 100%, the text size set in Settings."
              onClick={() => changeSettings({ docZoom: 1 })}>
              {Math.round(settings.docZoom * 100)}%
            </button>
          )}
          {count !== null && (
            // Typora's word count opens on a click to the rest of the numbers.
            // A disclosure rather than a dialog: it is a glance, and the
            // browser opens and closes it without a line of script.
            <details className="count-disclosure">
              <summary className="status-count" data-testid="status-count"
                title="Words, characters and lines">
                {count.words.toLocaleString()} {count.words === 1 ? 'word' : 'words'}
              </summary>
              <dl className="count-popover" data-testid="count-popover">
                <dt>Words</dt><dd>{count.words.toLocaleString()}</dd>
                <dt>Characters</dt><dd>{count.characters.toLocaleString()}</dd>
                <dt>Without spaces</dt><dd>{count.charactersNoSpaces.toLocaleString()}</dd>
                <dt>Lines</dt><dd>{count.lines.toLocaleString()}</dd>
                <dt>Paragraphs</dt><dd>{count.blocks.toLocaleString()}</dd>
              </dl>
            </details>
          )}
          </div>
        </footer>
      )}
    </div>
  );
}

export function BootstrapFailure({ message }: { message: string }) {
  const actionable = actionableFileTruthMessage(message, 'Noto could not start safely.');
  return (
    <main className="opening-state" data-testid="bootstrap-failure" role="alert">
      <strong>Noto could not start safely.</strong>
      <p>{actionable}</p>
      <p>No document was opened and no save was attempted.</p>
    </main>
  );
}

/** Whether a text field other than Source Code Mode's own has the keys. */
function otherFieldFocused(): boolean {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement) return !active.classList.contains('noto-source-input');
  return active instanceof HTMLInputElement
    && ['text', 'search', 'url', 'email', 'tel', 'password', 'number'].includes(active.type);
}

/** The source view over one editor: reads its text once, settles block-wise or via source escape. */
function SourceModeView({ editor, fileText, startBlock, start, registerAnchor, takeLeaveAnchor, onPlaced, registerFlush, registerHistory, stale }: {
  editor: NotoEditor;
  fileText: string;
  startBlock: number;
  start: ModeAnchor | null;
  registerAnchor: (read: (() => ModeAnchor | null) | null) => void;
  takeLeaveAnchor: () => ModeAnchor | null;
  onPlaced: () => void;
  registerFlush: (flush: (() => void) | null) => void;
  registerHistory: (step: ((direction: 'undo' | 'redo') => boolean) | null) => void;
  /** True once a reload has replaced the note this view was opened on. */
  stale: { current: boolean };
}) {
  // This view opens on the text as it is now, reloaded or not. React runs the
  // replaced view's passive unmount (where its draft would go in) before any
  // passive mount, so by now that draft has already been dropped.
  useEffect(() => {
    stale.current = false;
  }, [stale]);
  const initial = useMemo(() => sourceModeText({
    dirty: editor.isDirty,
    fileText,
    reconstructed: editor.getMarkdown(),
    hasFinalNewline: editor.envelope.hasFinalNewline,
    pendingSource: editor.pendingSourceMarkdown,
  }), [editor, fileText]);
  return (
    <SourceMode
      initialText={initial}
      startBlock={Math.max(0, startBlock)}
      start={start}
      registerAnchor={registerAnchor}
      apply={(markdown) => !stale.current && editor.applySourceBuffer(markdown)}
      onLeave={(block) => {
        // The caret back on the character it was on and the page at the
        // height it was; a block index is all there is when the mode was left
        // some other way (another note, the code viewer).
        const anchor = takeLeaveAnchor();
        const scroller = window.document.getElementById('document-canvas');
        if (anchor && scroller && editor.restoreAnchor(anchor, scroller)) onPlaced();
        else editor.focusBlock(block);
      }}
      registerFlush={registerFlush}
      registerHistory={registerHistory}
    />
  );
}

export function App() {
  const [boot, setBoot] = useState<{ platform: NotoPlatform; error: string | null } | null>(null);

  useEffect(() => {
    let active = true;
    void window.notoFileTruth.bootstrap({ version: 1, requestId: rid('ft-bootstrap') })
      .then((result) => {
        if (!active) return;
        setBoot(result.ok
          ? { platform: result.value.platform, error: null }
          : { platform: 'linux', error: result.error.message });
      })
      .catch((error) => {
        if (active) {
          setBoot({
            platform: 'linux',
            error: error instanceof Error ? error.message : 'Bootstrap transport failed.',
          });
        }
      });
    return () => { active = false; };
  }, []);

  if (boot === null) return <div className="opening-state">Starting Noto…</div>;
  if (boot.error) return <BootstrapFailure message={boot.error} />;
  return <NotoWorkspace platform={boot.platform} />;
}
