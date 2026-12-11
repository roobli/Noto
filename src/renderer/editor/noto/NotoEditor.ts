/**
 * The editor.
 *
 * Owns a ProseMirror `EditorView` built on Noto's own schema, so every markdown
 * construct the parser produces is editable rather than frozen as source.
 *
 * Two properties are load bearing:
 *
 * - Capture is cheap. A block whose ProseMirror node is structurally identical
 *   to the one it was built from is reported using its original source text,
 *   with no serialization at all. Only blocks the user actually touched are
 *   rendered back to markdown, which is what keeps saving a large document
 *   proportional to the size of the edit rather than the size of the file.
 * - Capture is refused mid composition. An IME candidate window holds text that
 *   is not committed yet, and saving it would write a half finished word.
 */

import { triggerRange, wikiLinkText } from './wiki-trigger';
import { droppedNote } from './dropped-note';
import { tocBlockPlugin } from './toc-block';
import { footnoteHoverPlugin } from './footnote-hover';
import { closeNoteMarkCard, noteMarksPlugin, setNoteMarks, type NoteMarkView } from './note-marks-plugin';
import { sliceFromText } from './paste-text';
import { EditorState, Selection, type Plugin, type Transaction, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { closeHistory, history, redo, undo } from 'prosemirror-history';
import { dropCursor } from 'prosemirror-dropcursor';
import { notoGapCursor } from './gap-cursor';
import { notoTableEditing } from './table-editing';
import { tableContextItems, tableContextPress } from './table-context';
import { Fragment, type Node as ProseNode } from 'prosemirror-model';
import { renderedOffsetFor, type BlockPoint, type ModeAnchor } from '../../source-anchor';
import { notoSchema } from '../../../shared/markdown/v3/pm/schema';
import { blockFromSpan, blocksFromSpans, docFromSpans } from '../../../shared/markdown/v3/pm/from-mdast';
import {
  collectFootnoteDefinitionIds,
  withKnownFootnoteIds,
} from '../../../shared/markdown/v3/pm/from-engine';
import { blockToMarkdown } from '../../../shared/markdown/v3/pm/to-mdast';
import { blockSpansFromWire, parseSingleBlock, splitBlocks, type BlockSpan } from '../../../shared/markdown/v3/blocks';
import { PriorSplitCache } from '../../../shared/markdown/v3/prior-split-cache';
import {
  resolveDeferredOpenSpans,
} from '../../../shared/markdown/v3/roobli-md-adapter';
import { DeferredViewportEnrichController } from './deferred-viewport-enrich';
import type { EnrichPmWindow } from './enrich-pm-patch';
import { parseDocumentSpans } from './parse-document';
import { toLf } from '../../../shared/markdown/v3/line-endings';
import { savedSnapshotLeavesDirty } from '../../file-truth-state';
import {
  NOTO_MARKDOWN_VERSION,
  type NotoDocumentWire,
  type NotoTargetEnvelope,
  type NotoTransaction,
  type NotoTransactionWire,
  type NotoBlockOrigin,
} from '../../../shared/markdown/v3/contracts';
import { compactTransaction } from '../../../shared/markdown/v3/revision-patch';
import {
  encodeSourceBuffer,
  sourceHasFinalNewline,
  sourceSettleKind,
} from '../../source-mode-text';
import { blankLinesIn, type GapLines } from '../../../shared/markdown/v3/blank-lines';
import { blockMarkdownNow, captureMarkdown, captureStableWire, captureTransaction, effectiveOrigins, isUnwritableBlock, pinnedSource, type CaptureStats, type PristineBlock } from './capture';
import type { NotoEditorPort } from './NotoEditorPort';
import { createOriginPlugin, getBlockOrigins, rebaseOrigins, transactionKeepsTopLevelNodes } from './origin-plugin';
import { caretCatchUp } from './caret-catch-up';
import { committedTextAt, gitGutterPlugin, gitTargetAtSelection, setGitBlocks, showCommittedAtSelection, type GitRevertTarget } from './git-gutter';
import { gitRevertKind, gitRevertTransaction, type GitRevertContext } from './git-revert';
import { closeGitPopover } from './git-popover';
import type { WorkspaceGitBlocksV1 } from '../../../shared/workspace/v1/contracts';
import { notoInputRules, type InputRuleOptions } from './input-rules';
import { EDITOR_COMMANDS, insertTable, notoKeymap } from './keymap';
import { sortTasks, toggleTaskStatus, type TaskStampOptions } from './todo-manager';
import { activeNodePlugin } from './active-node-plugin';
import { containerAt, htmlContainersKey, htmlContainersPlugin, isOpen, setOpenByDefault } from './html-containers';
import { markBoundaryPlugin } from './mark-boundary';
import { pointerHoldPlugin } from './pointer-hold';
import { viewportLayoutPlugin } from './viewport-layout';
import { mergeStubAwareNodeViews, stubbingEnabled, viewportStubPlugin } from './viewport-stub';
import { taskClickPlugin, taskStampPlugin } from './task-click';
import { indexBlockPlugin } from './index-block';
import { imageFromTransfer } from './image-drop';
import { documentDomToHtml, sliceToHtml, sliceToPlainText } from './clipboard';
import { alertPlugin } from './alert-plugin';
import { imageLinePlugin } from './image-line';
import { RESCAN, typoraMarksKey, typoraMarksPlugin } from './typora-marks-plugin';
import { editorExtensions, type EditorContextItem } from './editor-extensions';
import { ALL_MARK_KINDS, type TyporaMarkKinds } from '@roobli/md/inline';
import { typewriterPlugin } from './typewriter-plugin';
import { autoPairPlugin } from './auto-pair';
import { mathEditingPlugin, mathNodeViews } from './math-view';
import { mathPairPlugin } from './math-pair';
import { mathAdjacencyPlugin } from './math-adjacency';
import { tableNodeViews } from './table-view';
import { fenceNodeViews } from './fence-view';
import type { ImageContext } from './image-source';
import { htmlNodeViews } from './html-view';
import { imageNodeViews, type Refreshable } from './image-view';
import { imageSourcePlugin, pictureAt, pictureContextItems, zoomPicture } from './image-source-edit';
import type { SearchOptions } from './search';
import {
  getSearchState,
  goToMatch,
  replaceActive,
  replaceAll,
  searchPlugin,
  selectActiveMatch,
  setSearch,
} from './search-plugin';
import { syntaxHighlightPlugin } from './highlight';
import { wikiLinkPlugin } from './wiki-link-plugin';
import { followLinkPlugin, linkEditorPlugin } from './link-plugin';
import { DocumentCounter, type DocumentCount } from './word-count';
import { fenceCodeOnly, inlineCopySlice, inlineCopyText, sliceToMarkdown } from './clipboard';
import { NO_TIDY, describeTidy, tidyIsWorthSaying, tidyPastedHtml, type PasteTidy } from './paste-clean';
import { caretPlugin } from './caret-plugin';
import { rootSpellCheck, SPELL_CHECK_RESCAN, spellCheckScopeKey, spellCheckScopePlugin } from './spell-check-scope';
import { movedKeysPlugin } from './moved-keys';
import { NO_REMAP, type KeyRemap } from '../../../shared/shortcuts/bindings';

/** A collapsible section's right-click lines: write `open`, take it away, or open or close it for now. */
const SECTION_OPEN = 'noto.section-open-default';
const SECTION_CLOSED = 'noto.section-closed-default';
const SECTION_TOGGLE = 'noto.section-toggle';

/** How long after the last keystroke the document is counted. */
/** Save captures kept unresolved at once; a commit for an older one stays dirty. */
const MAX_OPEN_CAPTURES = 8;
const COUNT_DELAY_MS = 400;

/**
 * How long one slice of counting may hold the window. The first count of a
 * long note is spread over as many slices as it needs, so no slice is a stall.
 */
const COUNT_SLICE_MS = 8;

/* The three substitutions are booleans here and functions on the rules, which
   read them each time so a change of setting reaches an editor already open. */
/** Transaction meta marking a background dialect-enrichment swap. */
const ENRICH_META = 'noto-dialect-enrich';

export interface NotoEditorOptions extends Omit<InputRuleOptions, 'smartQuotes' | 'smartDashes' | 'smartEllipsis'> {
  readonly mac: boolean;
  /** Native spell checking, which the user can turn off in settings. */
  readonly spellCheck?: boolean;
  readonly onDirtyChange?: (dirty: boolean) => void;
  /** Fired for every transaction that changed the document. */
  readonly onDocumentChanged?: () => void;
  readonly onError?: (message: string) => void;
  /**
   * The index of the top level block the caret is in, when it changes.
   *
   * The outline uses it to say which heading you are under, which is the one
   * question a list of headings is asked while you are writing rather than
   * navigating.
   */
  readonly onActiveBlockChanged?: (index: number) => void;
  /** Cmd or Ctrl clicking an ordinary `[text](address)` link. */
  readonly onFollowLink?: (href: string) => void;
  /** A markdown file dropped on the editor, which is a note to open rather than content. */
  readonly onDropNote?: (file: File) => void;
  /** The document's size, after typing has stopped rather than during it. */
  readonly onCountChanged?: (count: DocumentCount) => void;
  /** Cmd or Ctrl clicking a `[[wiki link]]`. Absent means links stay inert. */
  readonly onFollowWikiLink?: (target: string) => void;
  /** An action was chosen on a plugin's mark (`setNoteMarks`), after any text it replaces was replaced. */
  readonly onNoteMarkAction?: (key: string, action: string) => void;
  /** History of This Passage was chosen: `text` is the passage as the last commit has it. Absent, it is not offered. */
  readonly onPassageHistory?: (text: string) => void;
  /** Whether the note's folder is in git, so a note with nothing changed still has a history to follow. */
  readonly inGit?: () => boolean;
  /** Two brackets were typed, which is a reader asking which note they mean. */
  readonly onWikiTrigger?: () => void;
  /** Where relative images resolve from, and whether web images load. */
  readonly images?: ImageContext;
  readonly smartQuotes?: boolean;
  readonly smartDashes?: boolean;
  readonly smartEllipsis?: boolean;
  /**
   * Hands pasted or dropped picture bytes to main, which decides where they go.
   *
   * Absent means a picture cannot be pasted, which is what a test harness with
   * no main process wants: the paste falls through to ProseMirror's own
   * handling rather than failing.
   */
  readonly onWriteImage?: (bytes: Uint8Array) => Promise<InsertedImage | null>;
  /** Command and a bracket, when the caret is not in a list to indent. */
  readonly onWidthStep?: (direction: 1 | -1) => void;
}

/** What main says it wrote: the text for the brackets, and the alt for it. */
export interface InsertedImage {
  readonly reference: string;
  readonly alt: string;
}

/** Inputs that hold typed text, as opposed to a checkbox or a button. */
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number']);
/** Commands that only move the selection, which a read-only note still takes. */
const SELECTION_COMMANDS = new Set(['select-all', 'select-word', 'select-line', 'select-scope', 'jump-to-selection']);

/** The editor's own context item for a passage's history; a command App answers. */
export const PASSAGE_HISTORY = 'noto.passage-history';

export class NotoEditor implements NotoEditorPort {
  private view: EditorView | null = null;
  /** What tidying the rich text being pasted changed, read once by handlePaste. */
  private pasteTidy: PasteTidy = NO_TIDY;
  private document: NotoDocumentWire;
  private substitutions = { quotes: false, dashes: false, ellipsis: false };
  private typewriter = false;
  private autoPair = true;
  /** The setting; which blocks it reaches depends on the note's length. */
  private spellCheck = true;
  /** Append ` ✅ YYYY-MM-DD` when a task is checked. */
  private todoCheckTime = true;
  /** Chords switched off in the Shortcuts pane; the keymap reads it per press. */
  private disabledShortcuts: ReadonlySet<string> = new Set();
  /** The keys the reader moved, read on every press. */
  private movedKeys: KeyRemap = NO_REMAP;

  /** Which of Typora's inline marks are read; a preference, read at each scan. */
  private markKinds: TyporaMarkKinds = ALL_MARK_KINDS;
  /** The plugins the registered editor extensions put in this editor's state. */
  private extensionPlugins: readonly Plugin[] = [];
  private readonly unsubscribeExtensions: () => void;
  private activeBlock = -1;
  /** The top-level node and node count `activeBlock` was worked out at. */
  private activeAt = { index: -1, count: -1 };
  /* Bumped by every change, so a picture that arrives after the document moved
     under it is put where the caret is now rather than at a stale offset. */
  private docVersion = 0;
  /** Reading rather than writing. Nothing about the file changes with it. */
  private readOnly = false;
  /**
   * What the next save should make the file's endings and last byte.
   *
   * Held here rather than written straight through, because neither is a
   * preference and neither reaches disk on its own: they are a pending change
   * to this file that the ordinary save carries, exactly as Typora does it.
   * Null means whatever the file already is.
   */
  private target: NotoTargetEnvelope | null = null;
  /**
   * LF buffer waiting for a `mode: 'source'` save.
   *
   * Set only when Source Mode settled a change the block model cannot express
   * (gap / leading / extra trailing). Cleared on commit or when a later settle
   * no longer needs the escape. Null means capture stays on the blocks path.
   */
  private pendingSource: string | null = null;
  private imageContext: ImageContext;
  /** The pictures on screen, so a changed context can redraw them and nothing else. */
  private readonly imageViews = new Set<Refreshable>();
  private baselineDoc: ProseNode;
  private dirty = false;
  /**
   * Bumped by every real edit, including a source-mode change that does not
   * touch the block document. Background enrichment does not bump it: it
   * swaps a stand-in for the same bytes, which is not an edit.
   */
  private editVersion = 0;
  /**
   * What each save in flight captured, by capture id: the edit version, and
   * the source buffer so a source edit that lands mid-save survives.
   *
   * One entry per capture rather than a single slot, because a slot let a
   * second capture overwrite the first, and the first save's commit then
   * called edits typed between the two clean although disk never held them.
   */
  private readonly captures = new Map<number, { readonly editVersion: number; readonly source: string | null }>();
  /** The id the most recent capture got, for callers that commit without one. */
  private latestCapture: number | null = null;
  private nextCaptureId = 1;
  private readonly host: HTMLElement;
  private readonly options: NotoEditorOptions;
  /** What each accepted block looked like, keyed by block id. */
  private pristine = new Map<string, PristineBlock>();
  /**
   * Those same nodes in document order.
   *
   * Valid only while `topLevelStable` is set: an interior edit keeps every
   * untouched block as this object, so a save can skip the per-block unit.
   */
  private acceptedNodes: ProseNode[] = [];
  private topLevelStable = false;
  /**
   * Origins for the document as opened, one per top-level node. A file's
   * extra blank lines open as empty paragraphs between its blocks, which have
   * none, so this is the file's origins with gaps in it.
   */
  private openOrigins: readonly (NotoBlockOrigin | null)[] = [];
  /** The node each opened block became, by opened index. */
  private openNodes: readonly ProseNode[] = [];
  /** For each top-level node as opened, the opened index of the block at or below it. */
  private openedAt: Int32Array = new Int32Array(0);
  /**
   * The file's blank lines could not be opened as empty lines (its blocks and
   * origins disagree in number), so the save must not count them either.
   */
  private blankLinesUnopened = false;
  /**
   * Stand-in node objects from a deferred open, by opened index. Background
   * enrichment replaces one only while it is still this exact object.
   */
  private enrichSources: (ProseNode | null)[] | null = null;
  /** The opened index of each node still in `enrichSources`. */
  private enrichIndex = new Map<ProseNode, number>();
  /** Document text the deferred open's spans were split from. */
  private enrichText: string | null = null;
  /**
   * Last structural `@roobli/md` split for `replaceMarkdown`.
   */
  private readonly priorSplit = new PriorSplitCache();
  /** True while `replaceMarkdown` is dispatching, so typing invalidation skips. */
  private replaceInFlight = false;

  /**
   * @param spans Pre-parsed block spans from `parseDocumentSpans`. Open and
   *   reload produce these off the UI thread; omitting them falls back to a
   *   synchronous split, which paste and small fragment paths still use.
   */
  constructor(
    host: HTMLElement,
    document: NotoDocumentWire,
    options: NotoEditorOptions,
    spans?: readonly BlockSpan[],
  ) {
    this.document = document;
    this.options = options;
    this.host = host;
    this.spellCheck = options.spellCheck ?? true;
    this.substitutions = {
      quotes: options.smartQuotes === true,
      dashes: options.smartDashes === true,
      ellipsis: options.smartEllipsis === true,
    };
    this.imageContext = options.images ?? { documentDir: null, remote: true };

    const doc = this.buildDoc(document, spans);
    this.baselineDoc = doc;

    this.view = new EditorView(host, {
      state: EditorState.create({ doc, plugins: this.plugins(document) }),
      dispatchTransaction: (transaction) => this.apply(transaction),
      // A function of the state: a long note checks only the blocks around the
      // selection (see spell-check-scope.ts), and a note can grow into one.
      attributes: (state) => ({ spellcheck: rootSpellCheck(this.spellCheck, state) }),
      // The one place read-only is enforced for typing. The node views that
      // take pointer input have to refuse separately, because a node view's
      // own handlers never see this.
      editable: () => !this.readOnly,
      // What leaves on the clipboard is the markdown, not the words without
      // it; inside one block, only what was selected (clipboard.ts).
      transformCopied: (slice, view) => inlineCopySlice(view.state) ?? slice,
      clipboardTextSerializer: (slice, view) => inlineCopyText(view.state) ?? sliceToMarkdown(slice),
      clipboardTextParser: (text, $context) => sliceFromText(text, $context),
      // Rich text from elsewhere is tidied before it is read (paste-clean.ts).
      transformPastedHTML: (html) => {
        const { html: tidied, tidy } = tidyPastedHtml(html);
        this.pasteTidy = tidy;
        return tidied;
      },
      // Each paste starts with nothing tidied, so what the tidy reports is
      // always this paste's, even when this paste was never tidied (into code,
      // or as plain text).
      handleDOMEvents: {
        paste: () => {
          this.pasteTidy = NO_TIDY;
          return false;
        },
        // Cut takes what copy would: a fence's code, without the line break
        // into the next block that a drag over it picked up. Left as it was,
        // the clipboard would hold the code and the delete would pull the next
        // paragraph up into the fence.
        cut: (view) => {
          const code = fenceCodeOnly(view.state);
          if (code) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, code.from, code.to)));
          return false;
        },
      },
      handleTextInput: (view, from, _to, text) => {
        // The second of two brackets: asked after the transaction, since the
        // question is about the document the keystroke is making, not the one
        // it is leaving. Never handled here, so typing is untouched either way.
        if (text === '[' && view.state.doc.textBetween(Math.max(0, from - 1), from) === '[') {
          queueMicrotask(() => this.options.onWikiTrigger?.());
        }
        return false;
      },
      handlePaste: (view, event) => {
        if (this.handleTransfer(view, event.clipboardData, null)) return true;
        // Text with no richer form is markdown and is read as such here,
        // whole. Left to the library, the text would be read and then opened
        // as deep as it goes, so a pasted heading's words would land inside
        // the paragraph the caret is in. Rich text, and the editor's own
        // copies, keep the library's path.
        const data = event.clipboardData;
        if (data?.types.includes('text/html')) {
          // The library inserts it; if the tidy took anything out or turned
          // anything round, the reader is told and offered the plain text.
          const tidy = this.pasteTidy;
          this.pasteTidy = NO_TIDY;
          if (tidyIsWorthSaying(tidy)) this.offerPlainPaste(view, tidy, data.getData('text/plain'));
          return false;
        }
        if (!data) return false;
        const text = data.getData('text/plain');
        if (text.length === 0) return false;
        this.pasteText(text);
        return true;
      },
      handleDrop: (view, event) => {
        // A drop of HTML is tidied on the way in too; what the tidy found
        // belongs to the drop, and must not be read by the next paste.
        this.pasteTidy = NO_TIDY;
        const note = droppedNote((event as DragEvent).dataTransfer?.files);
        if (note && this.options.onDropNote) {
          event.preventDefault();
          this.options.onDropNote(note);
          return true;
        }
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null;
        return this.handleTransfer(view, (event as DragEvent).dataTransfer, at);
      },
      nodeViews: this.nodeViews(doc.childCount),
    });
    // A plugin switched on or off while this note is open reaches it at once.
    this.unsubscribeExtensions = editorExtensions.subscribe(() => this.reconfigureExtensions());
    // Where the caret starts, said once, so the marker is there before any
    // key is pressed. Without it the attribute exists only after something
    // has moved, and "the caret has not moved yet" reads as "there is no
    // editor" to anything waiting on it.
    this.host.dataset.caret = String(this.view.state.selection.from);
    // The first count is for the document as opened, not for a change to it.
    this.scheduleCount();
  }

  private nodeViews(childCount: number) {
    const specialised = {
      ...mathNodeViews(),
      ...fenceNodeViews(),
      ...imageNodeViews(this.imageViews, () => this.imageContext),
      ...htmlNodeViews(this.imageViews, () => this.imageContext),
      ...tableNodeViews(),
    };
    // Only mount stub-aware node views on documents that will actually stub.
    // Medium notes stay on ProseMirror's default / specialised path so this
    // layer cannot regress the size class that already sits inside a frame.
    // On large notes, specialised fences/tables/math are wrapped so stubs can
    // stand in off-viewport and remount when they enter the real window.
    if (!stubbingEnabled(childCount)) return specialised;
    return mergeStubAwareNodeViews(specialised);
  }

  private plugins(document: NotoDocumentWire): Plugin[] {
    this.extensionPlugins = editorExtensions.list().flatMap((extension) => extension.plugins());
    return [...this.corePlugins(document), ...this.extensionPlugins];
  }

  /**
   * A plugin was switched on or off: put the extensions in this editor's state
   * as they are now. The core plugins keep their instances, and so their
   * state; only the extensions' are made fresh.
   */
  private reconfigureExtensions(): void {
    const view = this.view;
    if (!view) return;
    const previous = new Set(this.extensionPlugins);
    const core = view.state.plugins.filter((plugin) => !previous.has(plugin));
    this.extensionPlugins = editorExtensions.list().flatMap((extension) => extension.plugins());
    view.updateState(view.state.reconfigure({ plugins: [...core, ...this.extensionPlugins] }));
  }

  private corePlugins(document: NotoDocumentWire): Plugin[] {
    return [
      // First of the key handlers, so every one after it sees where the caret is.
      caretCatchUp(),
      createOriginPlugin(this.openOrigins.length > 0 ? this.openOrigins : document.origins),
      // A getter, not a value: the setting can change while the editor is open
      // and the rules must follow without the editor being rebuilt.
      notoInputRules({
        smartQuotes: () => this.substitutions.quotes,
        smartDashes: () => this.substitutions.dashes,
        smartEllipsis: () => this.substitutions.ellipsis,
        autoPair: () => this.autoPair,
      }),
      // Ahead of the keymap, which would take the arrow that steps across a
      // revealed delimiter as an ordinary move.
      markBoundaryPlugin(this.options.mac),
      // Whether a press is held, so the inline source shown does not change
      // under a drag (`pointer-hold.ts`).
      pointerHoldPlugin(),
      // Ahead of the keymap too: an arrow toward a picture goes into its source.
      imageSourcePlugin(),
      movedKeysPlugin({
        mac: this.options.mac,
        remap: () => this.movedKeys,
        isDisabled: (chord) => this.disabledShortcuts.has(chord),
        resolveCommand: (id) => this.resolveEditorCommand(id),
      }),
      ...notoKeymap({
        mac: this.options.mac,
        onWidthStep: (d) => this.options.onWidthStep?.(d),
        taskStamp: this.taskStampOptions(),
        isDisabled: (chord) => this.disabledShortcuts.has(chord),
        remap: () => this.movedKeys,
      }),
      history(),
      dropCursor({ color: 'var(--accent)' }),
      notoGapCursor(),
      caretPlugin(),
      alertPlugin(),
      imageLinePlugin(),
      typoraMarksPlugin(() => this.markKinds),
      typewriterPlugin(() => this.typewriter),
      // Before the general pairing, which does not know a dollar opens maths.
      mathPairPlugin(() => this.autoPair),
      autoPairPlugin(() => this.autoPair),
      // Before the table plugin, which would otherwise take a right press on
      // selected cells as the start of a new selection.
      tableContextPress(),
      notoTableEditing(),
      activeNodePlugin(),
      // Before the viewport plugins: a closed section's blocks are hidden by
      // its decorations, and Down past a closed section is its key.
      htmlContainersPlugin(),
      viewportLayoutPlugin(),
      viewportStubPlugin(),
      spellCheckScopePlugin(() => this.spellCheck),
      taskClickPlugin(this.taskStampOptions()),
      taskStampPlugin(),

      wikiLinkPlugin({ onFollow: (target) => this.options.onFollowWikiLink?.(target) }),
      indexBlockPlugin({ onFollow: (target) => this.options.onFollowWikiLink?.(target) }),
      footnoteHoverPlugin(),
      noteMarksPlugin({ onAction: (key, action) => this.options.onNoteMarkAction?.(key, action) }),
      tocBlockPlugin({ onGo: (blockIndex) => this.focusTopLevel(blockIndex, { at: 0.1 }) }),
      linkEditorPlugin(),
      followLinkPlugin({ onFollow: (href) => this.options.onFollowLink?.(href) }),
      mathEditingPlugin(),
      mathAdjacencyPlugin(),
      searchPlugin(),
      syntaxHighlightPlugin(),
      gitGutterPlugin({ revert: {
        kind: (target) => this.gitRevertKind(target),
        revert: (target) => this.revertGitBlock(target),
      } }),
    ];
  }

  /**
   * Build the ProseMirror document and record what each block started as.
   *
   * The block markdown is recovered by splitting the text rather than being
   * sent over IPC, which keeps one copy of the file on the wire instead of two.
   * Full-document opens pass spans already produced off the UI thread; a missing
   * list still splits here so small call sites stay synchronous.
   */
  private buildDoc(document: NotoDocumentWire, spans?: readonly BlockSpan[]): ProseNode {
    const resolved = spans ?? splitBlocks(document.text).spans;
    const blocks = docFromSpans(resolved);

    this.pristine = new Map();
    blocks.forEach((node, _offset, index) => {
      const origin = document.origins[index];
      const span = resolved[index];
      if (origin && span) this.pristine.set(origin.blockId, { node, markdown: toLf(span.markdown) });
    });
    const doc = this.withBlankLines(blocks, document);
    this.rememberAccepted(doc);
    this.activeAt = { index: -1, count: -1 };

    // Seed the prior split from the open/reload spans (no extra parse).
    this.priorSplit.seedFromSpans(document.text, resolved);

    return doc;
  }

  /**
   * Open a file's extra blank lines between two blocks as empty paragraphs.
   *
   * Markdown reads any run of blank lines as one break, so three blank lines
   * before a new section used to look like one and save as one. Opened as
   * empty paragraphs, they are on the page as the lines they are: the caret
   * goes into them, Enter adds one, Backspace takes one away, undo puts it
   * back, and the save counts them (`capture.ts`). Blank lines at the very
   * start and end of the note are left alone, as before.
   */
  private withBlankLines(blocks: ProseNode, document: NotoDocumentWire): ProseNode {
    this.blankLinesUnopened = blocks.childCount !== document.origins.length;
    const lines = this.blankLinesUnopened ? () => 1 : this.gapLines();
    const children: ProseNode[] = [];
    const origins: (NotoBlockOrigin | null)[] = [];
    const nodes: ProseNode[] = [];
    const openedAt: number[] = [];
    blocks.forEach((node, _offset, index) => {
      children.push(node);
      origins.push(document.origins[index] ?? null);
      nodes.push(node);
      openedAt.push(index);
      if (index + 1 === blocks.childCount) return;
      for (let extra = lines(index) - 1; extra > 0; extra -= 1) {
        children.push(notoSchema.nodes.paragraph.create());
        origins.push(null);
        openedAt.push(index + 1);
      }
    });
    this.openOrigins = origins;
    this.openNodes = nodes;
    this.openedAt = Int32Array.from(openedAt);
    return children.length === blocks.childCount ? blocks : blocks.copy(Fragment.fromArray(children));
  }

  /** The opened index of the block a top-level node index stands at, for the background enrichment. */
  openedIndexAt(index: number): number {
    if (this.openedAt.length === 0) return index;
    return this.openedAt[Math.max(0, Math.min(index, this.openedAt.length - 1))]!;
  }

  /** Blank lines after each block of the accepted revision, read from its text once per revision. */
  private gapCache: { readonly revision: string; readonly lines: readonly number[] } | null = null;
  private gapLines(): GapLines {
    const document = this.document;
    if (this.gapCache?.revision !== document.revisionId) {
      const spans = document.spans;
      const lines = spans.map((span, ordinal) => (ordinal + 1 < spans.length ? blankLinesIn(document.text.slice(span.end, spans[ordinal + 1]!.start)) : 1));
      this.gapCache = { revision: document.revisionId, lines };
    }
    const { lines } = this.gapCache!;
    return (ordinal) => lines[ordinal] ?? 1;
  }

  private countTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Counts the document from per top-level block counts, keyed by the
   * ProseMirror node.
   *
   * An edit leaves every untouched block as the same object, so a recount after
   * typing only measures the blocks that changed. The weak cache drops counts
   * for nodes the document no longer holds.
   */
  private readonly counter = new DocumentCounter();
  private deferredEnrich: DeferredViewportEnrichController | null = null;

  /**
   * A paste or a drop that carries a picture.
   *
   * Returns true only when this took the event over. Everything else falls
   * through to ProseMirror, which handles ordinary text and HTML correctly and
   * should go on doing so.
   *
   * The write is asynchronous and the insertion happens after it, so the
   * position is captured now and used later only if the document has not moved
   * in between. That is the whole reason `docVersion` exists.
   */
  private handleTransfer(view: EditorView, data: DataTransfer | null, dropAt: number | null): boolean {
    const found = imageFromTransfer(data);
    if (!found) return false;

    const at = dropAt ?? view.state.selection.from;
    if (!this.canInsertImageAt(view, at)) {
      // Inside a fence or display maths the text is literal source and takes no
      // inline node at all, so say why rather than dropping the paste silently.
      this.options.onError?.('A picture cannot go here.');
      return true;
    }

    if (found.kind === 'remote') {
      this.insertImage({ reference: found.href, alt: '' }, at, this.docVersion);
      return true;
    }
    if (!this.options.onWriteImage) return false;

    const version = this.docVersion;
    void (async () => {
      try {
        const bytes = new Uint8Array(await found.file.arrayBuffer());
        const written = await this.options.onWriteImage?.(bytes);
        if (written) this.insertImage(written, at, version);
      } catch {
        this.options.onError?.('That picture could not be read.');
      }
    })();
    return true;
  }

  /** Whether an inline picture is allowed at `at`, which a fence does not allow. */
  private canInsertImageAt(view: EditorView, at: number): boolean {
    const $at = view.state.doc.resolve(at);
    return $at.parent.type.spec.code !== true
      && $at.parent.canReplaceWith($at.index(), $at.index(), notoSchema.nodes.image);
  }

  /**
   * Put the picture in.
   *
   * When the document changed while the bytes were being written, the captured
   * offset now points at different text, so the caret is used instead. Both are
   * better than writing into the middle of a word the reader has since typed.
   */
  private insertImage(image: InsertedImage, at: number, version: number): void {
    const view = this.view;
    if (!view) return;
    const target = version === this.docVersion ? at : view.state.selection.from;
    if (!this.canInsertImageAt(view, target)) {
      this.options.onError?.('A picture cannot go here.');
      return;
    }
    const node = notoSchema.nodes.image.create({
      src: image.reference,
      alt: image.alt,
      title: null,
      referenceType: null,
      identifier: '',
      label: '',
    });
    // Replacing the selection when the caret is where the picture goes, so
    // pasting over selected text behaves the way pasting anything else does.
    const transaction = target === view.state.selection.from
      ? view.state.tr.replaceSelectionWith(node, false)
      : view.state.tr.insert(target, node);
    view.dispatch(transaction.scrollIntoView());
    view.focus();
  }

  /**
   * Read without writing.
   *
   * The document is untouched by this: nothing is saved, nothing is marked, and
   * turning it off leaves the note exactly as it was. It exists for the times a
   * note is open to be consulted rather than written, where a stray keystroke
   * is the thing to prevent.
   */
  setReadOnly(value: boolean): void {
    if (this.readOnly === value) return;
    this.readOnly = value;
    const view = this.view;
    if (!view) return;
    // `editable` is a function the view calls, so it has to be asked again.
    view.setProps({ editable: () => !this.readOnly });
    view.dom.classList.toggle('noto-read-only', value);
  }

  get isReadOnly(): boolean {
    return this.readOnly;
  }

  /** The endings and last byte this file has, or is about to be given. */
  get envelope(): NotoTargetEnvelope {
    return this.target ?? {
      lineEnding: this.document.envelope.lineEnding,
      hasFinalNewline: this.document.envelope.hasFinalNewline,
    };
  }

  /**
   * Ask for the file to be written with different endings, or with or without
   * a final newline.
   *
   * Nothing is written now. The document is marked as having unsaved changes,
   * so the ordinary save carries it and the reader can see there is something
   * to save, which is what Typora does and is the honest presentation: this is
   * a change to the file, not a setting about the app.
   *
   * Asking for what the file already is clears the pending change rather than
   * recording a no-op, so toggling back and forth leaves nothing behind.
   */
  setEnvelope(next: Partial<NotoTargetEnvelope>): boolean {
    if (this.readOnly) return false;
    const current = this.envelope;
    const wanted: NotoTargetEnvelope = {
      lineEnding: next.lineEnding ?? current.lineEnding,
      hasFinalNewline: next.hasFinalNewline ?? current.hasFinalNewline,
    };
    const own = this.document.envelope;
    const same = wanted.lineEnding === own.lineEnding && wanted.hasFinalNewline === own.hasFinalNewline;
    const before = this.target;
    this.target = same ? null : wanted;
    if (before?.lineEnding === this.target?.lineEnding
      && before?.hasFinalNewline === this.target?.hasFinalNewline) return false;

    // Dirty for as long as the file on disk does not match what was asked for.
    // A document with no other change would otherwise offer nothing to save.
    if (this.target && !this.dirty) {
      this.dirty = true;
      this.options.onDirtyChange?.(true);
    }
    return true;
  }

  /**
   * The whole document as HTML, for export.
   *
   * From what is drawn, not from the schema: the node views have already had
   * KaTeX render the maths, Prism colour the code and mermaid draw the
   * diagrams, and none of that is recoverable from the schema alone.
   */
  documentHtml(): string | null {
    const view = this.view;
    return view ? documentDomToHtml(view.dom as HTMLElement) : null;
  }

  /** What is selected, as markdown, HTML, or the words on their own. */
  copySelection(as: 'markdown' | 'html' | 'plain'): string | null {
    const view = this.view;
    if (!view) return null;
    const slice = view.state.selection.content();
    if (slice.content.size === 0) return null;
    if (as === 'html') return sliceToHtml(slice);
    if (as === 'plain') return sliceToPlainText(slice);
    return sliceToMarkdown(slice);
  }

  /** Insert a picture main already wrote, for the Insert Image menu command. */
  insertWrittenImage(image: InsertedImage): void {
    const view = this.view;
    if (!view) return;
    this.insertImage(image, view.state.selection.from, this.docVersion);
  }

  private apply(transaction: Transaction): void {
    const view = this.view;
    if (!view) return;
    view.updateState(view.state.apply(transaction));
    // Where the caret is, on the host, so what drives the editor from outside
    // can wait for the editor to have learned of a selection the browser has
    // already moved: the two are a moment apart, and a key or a paste in that
    // moment lands where the caret was.
    this.host.dataset.caret = String(this.view?.state.selection.from ?? 0);
    this.reportActiveBlock(transaction);
    if (transaction.getMeta(ENRICH_META) !== true) this.enrichAtSelection();
    if (!transaction.docChanged) return;
    // Background enrichment swaps a stand-in for the real node of the same
    // bytes. Not an edit: not dirty, no autosave, top-level nodes keep their
    // indexes (applyDialectEnrichedSpans re-points accepted nodes itself).
    if (transaction.getMeta(ENRICH_META) === true) {
      this.docVersion += 1;
      this.scheduleCount();
      return;
    }
    // A split, merge, or inserted block moves nodes between indexes. The
    // accepted-node array would then keep the wrong block, so the save falls
    // back to the full walk until the next accept.
    if (!transactionKeepsTopLevelNodes(transaction)) this.topLevelStable = false;
    this.docVersion += 1;
    this.editVersion += 1;
    // WYSIWYG edits (and paste) diverge from the cached structural split.
    // replaceMarkdown sets replaceInFlight so its own dispatch does not clear.
    if (!this.replaceInFlight) {
      this.priorSplit.invalidate();
    }
    this.refreshDirty();
    // Every change, not only the transition into dirty. Automatic saving has to
    // debounce against typing, and a flag that flips once at the first
    // keystroke cannot tell it when typing stopped.
    this.options.onDocumentChanged?.();
    this.scheduleCount();
  }

  /**
   * Count the document once typing has stopped.
   *
   * Never on the keystroke. Counting a long note in full used to take hundreds
   * of milliseconds after every pause; the count is now per top-level block and
   * reused for blocks the edit left alone, so a one-paragraph change costs
   * about that paragraph. The timer still restarts on every change, so a burst
   * of typing costs one recount.
   */
  private scheduleCount(): void {
    if (!this.options.onCountChanged) return;
    if (this.countTimer !== null) clearTimeout(this.countTimer);
    this.countTimer = setTimeout(() => {
      this.countTimer = null;
      this.reportCount();
    }, COUNT_DELAY_MS);
  }

  /**
   * Count for at most COUNT_SLICE_MS, then yield and carry on in the next task
   * until the count is complete. A change in between restarts the delay
   * (`scheduleCount` clears this timer too); the blocks already counted stay
   * cached, so nothing is counted twice.
   */
  private reportCount(): void {
    const view = this.view;
    if (!view || !this.options.onCountChanged) return;
    const deadline = performance.now() + COUNT_SLICE_MS;
    const count = this.counter.advance(view.state.doc, () => performance.now() >= deadline);
    if (count) {
      this.options.onCountChanged(count);
      return;
    }
    this.countTimer = setTimeout(() => {
      this.countTimer = null;
      this.reportCount();
    }, 0);
  }

  /**
   * Told only when it changes: this runs on every transaction, typing included.
   *
   * Counted in written blocks, the file's blocks that the outline and Source
   * Code Mode count in, so the empty paragraphs of blank lines do not put
   * them out by one each.
   */
  private reportActiveBlock(transaction?: Transaction): void {
    const view = this.view;
    if (!view || !this.options.onActiveBlockChanged) return;
    const { doc } = view.state;
    const { $from } = view.state.selection;
    const index = $from.index(0);
    // An edit above the caret's block can empty a block or fill one, which
    // moves the count without moving the caret.
    const above = transaction?.docChanged === true && editedBefore(transaction, $from.depth > 0 ? $from.before(1) : 0);
    if (!above && index === this.activeAt.index && doc.childCount === this.activeAt.count) return;
    this.activeAt = { index, count: doc.childCount };
    const written = writtenBlocksBefore(doc, index);
    if (written === this.activeBlock) return;
    this.activeBlock = written;
    this.options.onActiveBlockChanged(written);
  }

  private refreshDirty(): void {
    const view = this.view;
    if (!view) return;
    // While clean, any document change makes it dirty without a comparison.
    // While dirty, compare so that undoing back to the saved state clears it.
    // `doc.eq` looks expensive here but is not: ProseMirror reuses the nodes an
    // edit did not touch, so comparing a document against its saved state is a
    // walk of pointer comparisons. Measured, adding a size precheck in front of
    // it changed nothing.
    // A pending change to the file's endings keeps it dirty even when the
    // document itself is back where it started: there is still something to
    // write, and it is not in the document.
    const next = this.dirty
      ? this.target !== null || this.pendingSource !== null || !view.state.doc.eq(this.baselineDoc)
        || this.pinsDiffer(view.state)
      : true;
    if (next === this.dirty) return;
    this.dirty = next;
    this.options.onDirtyChange?.(next);
  }

  /**
   * Origins for a save: the editor's, plus those pinned to a reverted block
   * or to the block an undo put back (capture.ts `pinSource`).
   */
  private saveOrigins(state: EditorState): (NotoBlockOrigin | null)[] {
    return effectiveOrigins(state.doc, getBlockOrigins(state), this.document);
  }

  /**
   * Whether a block equal in structure to the saved one is pinned to other
   * bytes: a revert to the committed version that only changes how the block
   * is written (`_a_` for `*a*`). The document then still has something to
   * save. Only asked when the document already compares equal to the saved one.
   */
  private pinsDiffer(state: EditorState): boolean {
    const origins = this.saveOrigins(state);
    let differs = false;
    state.doc.forEach((node, _offset, index) => {
      if (differs) return;
      const pin = pinnedSource(node);
      if (!pin) return;
      const origin = origins[index];
      const previous = origin ? this.pristine.get(origin.blockId) : undefined;
      if (!previous || previous.markdown !== pin.markdown) differs = true;
    });
    return differs;
  }

  get isDirty(): boolean {
    return this.dirty;
  }

  /** Host surface for `DeferredViewportEnrichController`. */
  getView(): EditorView | null {
    return this.view;
  }

  get isComposing(): boolean {
    return this.view?.composing ?? false;
  }

  get acceptedDocument(): NotoDocumentWire {
    return this.document;
  }

  /**
   * Insert text at the caret, as one undoable step.
   *
   * Used by quick open to write a wiki link. It goes through a transaction like
   * any edit, so it is undoable, it marks the document dirty, and the saved
   * bytes come from the same serializer as anything typed by hand.
   *
   * Deliberately not on `NotoEditorPort`. The port is the plugin API, and
   * inserting arbitrary text at the caret is a capability no plugin has asked
   * for; the shell holds the editor itself and does not need the port to reach
   * it.
   */
  insertText(text: string): boolean {
    const view = this.view;
    if (!view || text.length === 0) return false;
    const { from, to } = view.state.selection;
    view.dispatch(view.state.tr.insertText(text, from, to).scrollIntoView());
    view.focus();
    return true;
  }

  focus(): void {
    this.view?.focus();
  }

  /** Whether the note itself has the keys, rather than a field drawn in it. */
  hasFocus(): boolean {
    const view = this.view;
    return view !== null && view.hasFocus() && !this.fieldFocused(view);
  }

  /**
   * A press in the page around the text: in its margin, above the first block
   * or below the last. The caret goes to the nearest place in the note, and a
   * drag from there selects, as it would from inside the text. A press there
   * used to take the keys away from the note and leave no caret, which in a
   * new, empty note looked like the note would not take any.
   */
  pressAtPoint(x: number, y: number): void {
    const view = this.view;
    if (!view) return;
    const anchor = this.selectionNear(view, x, y);
    view.dispatch(view.state.tr.setSelection(anchor).scrollIntoView());
    view.focus();
    const from = anchor.anchor;
    const move = (event: MouseEvent) => {
      if (this.view !== view || from > view.state.doc.content.size) return;
      const head = this.selectionNear(view, event.clientX, event.clientY);
      const selection = TextSelection.between(view.state.doc.resolve(from), head.$head);
      if (!selection.eq(view.state.selection)) view.dispatch(view.state.tr.setSelection(selection));
    };
    const release = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', release, true);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', release, true);
  }

  /** The selection nearest a point, which may be outside the text. */
  private selectionNear(view: EditorView, x: number, y: number): Selection {
    const box = view.dom.getBoundingClientRect();
    const doc = view.state.doc;
    if (y >= box.bottom) return Selection.atEnd(doc);
    if (y <= box.top) return Selection.atStart(doc);
    const left = Math.min(Math.max(x, box.left + 1), box.right - 1);
    const pos = view.posAtCoords({ left, top: y })?.pos;
    return pos === undefined ? Selection.atEnd(doc) : Selection.near(doc.resolve(pos));
  }

  /**
   * Put the caret at the start of a written block and scroll it into view.
   *
   * Used by the outline and by leaving Source Code Mode, which count the
   * file's blocks, not the empty paragraphs between them. Moving the selection
   * rather than only scrolling means the user can keep typing where they
   * landed.
   */
  /**
   * Put the caret at the start of a written block and bring it into view.
   *
   * The outline and the [TOC] block pass `at`, so the block is placed that
   * share of the page height down from the page's top: a heading chosen from
   * the outline is read from where the eye is, not caught at the foot of the
   * page. A heading near the top of the note lands at the very top instead,
   * since there is no page above it to spare. Leaving Source Code Mode calls
   * without `at` and keeps the old bring-into-view, which puts a note back
   * where it was read rather than moving it.
   */
  focusBlock(index: number, options?: { readonly at?: number }): void {
    const view = this.view;
    if (!view || index < 0) return;
    this.focusTopLevel(topLevelOfWritten(view.state.doc, index), options);
  }

  /**
   * Where the caret is and what the eye is on, for Source Code Mode to open
   * at: the caret's place in its block, and the point at a known height below
   * the top of `scroller` (the caret when it is on screen, else what is at the
   * top of the page, so a note scrolled away from its caret does not jump).
   */
  caretAnchor(scroller: HTMLElement): ModeAnchor | null {
    this.stopHolding();
    const view = this.view;
    if (!view || !view.dom.isConnected || view.state.doc.childCount === 0) return null;
    const head = view.state.selection.head;
    const caret = renderedPointAt(view.state.doc, head);
    if (!caret) return null;
    const box = scroller.getBoundingClientRect();
    const caretTop = view.coordsAtPos(head).top - box.top;
    if (caretTop >= 0 && caretTop < scroller.clientHeight) return { caret, view: caret, y: caretTop };
    const text = view.dom.getBoundingClientRect();
    const found = view.posAtCoords({ left: text.left + Math.min(48, text.width / 2), top: Math.max(box.top, text.top) + 8 });
    const seen = found ? renderedPointAt(view.state.doc, found.pos) : null;
    if (!found || !seen) return { caret, view: caret, y: Math.min(Math.max(caretTop, 0), scroller.clientHeight / 3) };
    return { caret, view: seen, y: view.coordsAtPos(found.pos).top - box.top };
  }

  /**
   * Put the caret where Source Code Mode left it and the page where it was:
   * `anchor`'s points are in the source's terms, and its view point is
   * brought back to the same height below the top of `scroller`.
   */
  restoreAnchor(anchor: ModeAnchor, scroller: HTMLElement): void {
    const view = this.view;
    if (!view || view.state.doc.childCount === 0) return;
    const doc = view.state.doc;
    const caret = positionOfSourcePoint(doc, anchor.caret);
    const seen = positionOfSourcePoint(doc, anchor.view);
    view.dispatch(view.state.tr.setSelection(Selection.near(doc.resolve(caret))));
    view.focus();
    if (!view.dom.isConnected) return;
    const pin = (): boolean => {
      if (this.view !== view) return false;
      let top: number;
      try { top = view.coordsAtPos(Math.min(seen, view.state.doc.content.size)).top; } catch { return false; }
      const drift = top - scroller.getBoundingClientRect().top - anchor.y;
      if (Math.abs(drift) >= 0.5) scroller.scrollTop += drift;
      return true;
    };
    pin();
    this.stopHolding();
    this.stopHolding = holdPlace(view.dom, scroller, pin);
  }

  /** Ends a hold `restoreAnchor` left running; switching again must not be pulled back. */
  private stopHolding: () => void = () => {};

  /**
   * The written block at the reading line of `scroller`, a quarter of the
   * page down: the one the reader is looking at, for the outline to light
   * while the note is scrolled. A heading the outline jumps to lands at a
   * tenth of the page, above the line, so it is the one lit after the jump.
   * Null while the note is not laid out.
   */
  blockAtReadingLine(scroller: HTMLElement): number | null {
    const view = this.view;
    if (!view || !view.dom.isConnected) return null;
    const page = scroller.getBoundingClientRect();
    const text = view.dom.getBoundingClientRect();
    if (text.height === 0) return null;
    const top = Math.max(text.top + 1, Math.min(text.bottom - 1, page.top + Math.min(scroller.clientHeight * 0.25, 200)));
    const found = view.posAtCoords({ left: text.left + text.width / 2, top });
    if (!found) return null;
    const { doc } = view.state;
    const at = Math.max(0, Math.min(found.inside >= 0 ? found.inside : found.pos, doc.content.size));
    return writtenBlocksBefore(doc, Math.min(doc.resolve(at).index(0), doc.childCount - 1));
  }

  /**
   * The words selected in the note, for Find to search as it opens, as a
   * browser's and Typora's do. Only while the note itself holds the keys, so
   * a selection left behind when the find bar was focused is not taken back;
   * and only a run on one line, which is what a find field holds.
   */
  selectionForFind(): string | null {
    const view = this.view;
    if (!view || !view.hasFocus()) return null;
    const { from, to, empty } = view.state.selection;
    // The page's own selection first: a double click's word is on screen a
    // while before the editor's state has it, which still held the last one.
    const dom = view.dom.ownerDocument.getSelection();
    const onPage = dom && !dom.isCollapsed && dom.anchorNode && view.dom.contains(dom.anchorNode) ? dom.toString() : '';
    // Trimmed: a double click on Windows takes the space after the word too.
    const text = (onPage || (empty ? '' : view.state.doc.textBetween(from, to, '\n', ' '))).trim();
    if (text.trim().length === 0 || text.includes('\n') || text.length > 300) return null;
    return text;
  }

  /** The same, for a top-level node index. */
  private focusTopLevel(index: number, options?: { readonly at?: number }): void {
    const view = this.view;
    if (!view || index < 0 || index >= view.state.doc.childCount) return;
    let position = 0;
    for (let current = 0; current < index; current += 1) position += view.state.doc.child(current).nodeSize;
    const selection = Selection.near(view.state.doc.resolve(Math.min(position + 1, view.state.doc.content.size)));
    const transaction = view.state.tr.setSelection(selection);
    view.dispatch(options?.at === undefined ? transaction.scrollIntoView() : transaction);
    view.focus();
    if (options?.at !== undefined) this.revealAt(position + 1, options.at);
  }

  /**
   * Put `position` at `share` of the page's height from the page's top; at
   * the very top when the note has no room above it. The glide is quick,
   * sized by the distance and capped, because a heading jump answers a
   * choice and a long glide reads as slow; a scroll of the reader's own cuts
   * it short. Done again a moment later, since a long note draws a far block
   * as a stand-in whose real node mounts after the first scroll.
   */
  private revealAt(position: number, share: number): void {
    const view = this.view;
    if (!view) return;
    let frame = 0;
    const scrollerOf = () => view.dom.closest<HTMLElement>('.canvas-scroll') ?? view.dom.parentElement;
    const glideTo = (target: number) => {
      const scroller = scrollerOf();
      if (!scroller) return;
      cancelAnimationFrame(frame);
      const start = scroller.scrollTop;
      const delta = target - start;
      if (Math.abs(delta) < 1) return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        scroller.scrollTop = target;
        return;
      }
      const duration = Math.min(380, Math.max(180, Math.abs(delta) * 0.18));
      const began = performance.now();
      const ease = (t: number) => 1 - (1 - t) ** 3;
      scroller.addEventListener('wheel', () => cancelAnimationFrame(frame), { once: true });
      const step = (now: number) => {
        const t = Math.min(1, (now - began) / duration);
        scroller.scrollTop = start + delta * ease(t);
        if (t < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };
    const reveal = () => {
      const scroller = scrollerOf();
      if (!scroller) return;
      let top: number;
      try { top = view.coordsAtPos(position).top; } catch { return; }
      const box = scroller.getBoundingClientRect();
      glideTo(Math.max(0, scroller.scrollTop + top - box.top - box.height * share));
    };
    reveal();
    setTimeout(() => { if (this.view === view) reveal(); }, 160);
  }

  /**
   * Show the block holding the caret as raw markdown, or render it again.
   *
   * Per block rather than per document, because the point is to reach into one
   * awkward construct (a fence with odd indentation, a table you would rather
   * type than tab through) without losing the rendered view of everything else.
   *
   * Returns false when the toggle cannot be applied, which happens if the
   * hand-edited text no longer parses as exactly one block. Refusing is the
   * honest outcome: silently splitting the user's block would change the
   * document's structure behind their back.
   */
  /**
   * Run one of the block-shaping commands by name.
   *
   * The menu and the keyboard reach the same code this way: a menu item that
   * reimplemented what a binding does would be a second implementation to
   * keep in step. False when the command has nothing to do where the caret
   * is, which is what lets the caller say so rather than pretending.
   */
  /** What the editor and its plugins add to a right click at a point in the page. */
  contextItemsAt(x: number, y: number): EditorContextItem[] {
    const view = this.view;
    this.contextPassage = null;
    if (!view) return [];
    // A click outside the note (a rename field, a search box) or in a field
    // drawn inside it is not about the note: no plugin has anything there.
    const hit = globalThis.document.elementFromPoint(x, y);
    if (!hit || !view.dom.contains(hit) || this.fieldFocused(view)) return [];
    const pos = view.posAtCoords({ left: x, top: y })?.pos ?? null;
    // Reading a passage's history changes nothing, so a read-only note offers it too; last, after what edits.
    this.contextPassage = pos === null || !this.options.onPassageHistory ? null : this.passageAt(pos);
    const history: EditorContextItem[] = this.contextPassage === null ? [] : [{ title: 'History of This Passage', command: PASSAGE_HISTORY }];
    if (this.readOnly) return history;
    // A picture's zooms, when the click is on one, and the table's own lines:
    // what the click is about comes first.
    this.contextPicture = pictureAt(view.state, pos, hit);
    const pictures = pictureContextItems(view.state, pos, hit);
    // A collapsible section's summary: whether the file opens it.
    const section = containerAt(view.state, pos);
    this.contextSection = section?.opener ?? null;
    const sections: EditorContextItem[] = section ? [{
      title: section.openByDefault ? 'Start Closed (remove open)' : 'Open by Default (write open)',
      command: section.openByDefault ? SECTION_CLOSED : SECTION_OPEN,
    }, {
      title: isOpen(htmlContainersKey.getState(view.state)!, section) ? 'Close Section' : 'Open Section',
      command: SECTION_TOGGLE,
    }] : [];
    // Main shows eight at most; a picture's own lines go first, then the history, before a table's.
    const items = [...pictures, ...sections, ...tableContextItems(view.state, pos), ...editorExtensions.contextItems(view, { pos, element: hit })];
    return pictures.length > 0 ? [...pictures, ...history].slice(0, 8) : [...items, ...history].slice(0, 8);
  }

  /** The passage a right click was on, for History of This Passage when it is chosen. */
  private contextPassage: string | null = null;
  /** The picture a right click was on, for its zoom when one is chosen. */
  private contextPicture: number | null = null;
  /** The collapsible section a right click was on, by its opener. */
  private contextSection: number | null = null;

  /** The text the last commit has for the top-level block holding `pos`; null where git has none. */
  private passageAt(pos: number): string | null {
    const view = this.view;
    if (!view) return null;
    const index = view.state.doc.resolve(Math.min(pos, view.state.doc.content.size)).index(0);
    return committedTextAt(view.state, index, this.acceptedDocument, this.options.inGit?.() ?? false);
  }

  /**
   * Whether the keys belong to a text field rather than to the note: one drawn
   * inside it (a sidenote's card, a code block's language), the Source Code
   * Mode text, or a box in the window such as the find bar. Each has its own
   * undo, and the note's commands would act on the note behind it.
   */
  private fieldFocused(view: EditorView): boolean {
    const active = globalThis.document.activeElement;
    if (!(active instanceof HTMLElement) || active === view.dom) return false;
    if (active instanceof HTMLTextAreaElement) return true;
    return active instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(active.type);
  }

  runCommand(name: string): boolean {
    const view = this.view;
    if (!view) return false;
    if (name === PASSAGE_HISTORY) {
      const text = this.contextPassage ?? this.passageAt(view.state.selection.from);
      this.contextPassage = null;
      if (text === null || !this.options.onPassageHistory) return false;
      this.options.onPassageHistory(text);
      return true;
    }
    // Bold from the menu while a sidenote is being written would bold the
    // note's words behind the field, not anything in it.
    if (this.fieldFocused(view)) return false;
    if (name === SECTION_OPEN || name === SECTION_CLOSED || name === SECTION_TOGGLE) {
      const opener = this.contextSection;
      this.contextSection = null;
      if (opener === null) return false;
      if (name === SECTION_TOGGLE) {
        const found = htmlContainersKey.getState(view.state);
        const section = found?.containers.find((one) => one.opener === opener);
        if (!found || !section) return false;
        view.dispatch(view.state.tr.setMeta(htmlContainersKey, { opener, open: !isOpen(found, section) }));
        return true;
      }
      if (this.readOnly) return false;
      return setOpenByDefault(view, opener, name === SECTION_OPEN);
    }
    if (name.startsWith('noto.image-zoom-')) {
      if (this.readOnly) return false;
      const at = this.contextPicture;
      this.contextPicture = null;
      return zoomPicture(view, name, at);
    }
    // Every editor command changes the document, so read-only refuses them all
    // rather than each one having to remember to check, except the few that
    // only move the selection.
    if (this.readOnly && !SELECTION_COMMANDS.has(name)) return false;
    const command = this.resolveEditorCommand(name);
    if (!command) return false;
    const ran = command(view.state, view.dispatch, view);
    if (ran) view.focus();
    return ran;
  }

  /** Shared command lookup for both menu dispatch and moved-key shortcuts. */
  private resolveEditorCommand(name: string) {
    const stamp = this.taskStampOptions();
    return name === 'task-toggle' ? toggleTaskStatus(undefined, stamp)
      : name === 'task-complete' ? toggleTaskStatus(true, stamp)
      : name === 'task-incomplete' ? toggleTaskStatus(false, stamp)
      : name === 'sort-tasks' ? sortTasks
      : EDITOR_COMMANDS[name] ?? editorExtensions.command(name);
  }

  /** Options the check-stamp path reads on every tick. */
  private taskStampOptions(): TaskStampOptions {
    return {
      enabled: () => this.todoCheckTime,
      now: () => new Date(),
    };
  }

  toggleSourceAtSelection(): boolean {
    const view = this.view;
    if (!view) return false;
    const { $from } = view.state.selection;
    // Depth 1 is the top level block; source mode is a block level idea.
    if ($from.depth < 1) return false;
    const index = $from.index(0);
    const node = view.state.doc.child(index);

    let position = 0;
    for (let current = 0; current < index; current += 1) position += view.state.doc.child(current).nodeSize;

    const schema = view.state.schema;
    let replacement: ProseNode;
    if (node.type.name === 'source_block') {
      const markdown = node.textContent;
      const span = parseSingleBlock(markdown);
      if (!span) return false;
      replacement = blockFromSpan(span);
    } else {
      const markdown = blockToMarkdown(node);
      replacement = schema.nodes.source_block.create(
        { originalKind: node.type.name },
        markdown.length > 0 ? schema.text(markdown) : undefined,
      );
    }

    const transaction = view.state.tr.replaceWith(position, position + node.nodeSize, replacement);
    transaction.setSelection(Selection.near(transaction.doc.resolve(position + 1)));
    view.dispatch(transaction.scrollIntoView());
    view.focus();
    return true;
  }

  /** Whether the caret currently sits in a block shown as raw markdown. */
  get isSourceAtSelection(): boolean {
    const view = this.view;
    if (!view) return false;
    const { $from } = view.state.selection;
    if ($from.depth < 1) return false;
    return view.state.doc.child($from.index(0)).type.name === 'source_block';
  }

  /**
   * Point the find bar at a query.
   *
   * Returns how many matches there are and which one is current, so the shell
   * can show "3 of 17" without keeping its own copy of the document.
   */
  search(options: SearchOptions): { matches: number; active: number } {
    const view = this.view;
    if (!view) return { matches: 0, active: -1 };
    this.enrichEverywhere();
    view.dispatch(setSearch(view.state.tr, { options }));
    const state = getSearchState(view.state);
    this.revealActiveMatch();
    return { matches: state.matches.length, active: state.active };
  }

  /** Move to the next or previous match and select it. */
  goToMatch(direction: 'forward' | 'backward'): { matches: number; active: number } {
    const view = this.view;
    if (!view) return { matches: 0, active: -1 };
    view.dispatch(goToMatch(view.state.tr, direction));
    view.dispatch(selectActiveMatch(view.state, view.state.tr));
    const state = getSearchState(view.state);
    this.revealActiveMatch();
    return { matches: state.matches.length, active: state.active };
  }

  /**
   * Scroll the page to the current match.
   *
   * The find bar keeps the keys, so the document's selection is not where the
   * browser's is, and ProseMirror scrolls to a selection only when the
   * browser's selection is inside the editor: Enter, Next and Previous moved
   * the count and left the page where it was. The match is put a third of the
   * way down the page, and put there again a frame later, once a part of a
   * long note that was only a stand-in has been drawn.
   */
  private revealActiveMatch(): void {
    const view = this.view;
    if (!view) return;
    const reveal = () => {
      const state = getSearchState(view.state);
      const match = state.matches[state.active];
      if (!match) return;
      const scroller = view.dom.closest<HTMLElement>('.canvas-scroll') ?? view.dom.parentElement;
      if (!scroller) return;
      let coords: { top: number; bottom: number };
      try { coords = view.coordsAtPos(match.from); } catch { return; }
      const box = scroller.getBoundingClientRect();
      const margin = Math.min(80, box.height / 6);
      if (coords.top >= box.top + margin && coords.bottom <= box.bottom - margin) return;
      scroller.scrollTop += coords.top - (box.top + box.height / 3);
    };
    reveal();
    requestAnimationFrame(() => requestAnimationFrame(reveal));
    // A match in a long note's far part was measured against the stand-in
    // drawn there, and the real blocks mount once it scrolls into view.
    setTimeout(() => { if (this.view === view) reveal(); }, 160);
  }

  /** Replace the current match, or every match. Returns how many changed. */
  replace(replacement: string, scope: 'one' | 'all'): number {
    const view = this.view;
    if (!view) return 0;
    // Normally done when the query was set; a stand-in may have appeared since
    // (a reload), and replacing inside one would save its markdown escaped.
    this.enrichEverywhere();
    const before = getSearchState(view.state).matches.length;
    const transaction = scope === 'all'
      ? replaceAll(view.state, replacement)
      : replaceActive(view.state, replacement);
    if (!transaction) return 0;
    view.dispatch(transaction);
    return scope === 'all' ? before : 1;
  }

  /**
   * Undo or redo through ProseMirror's history.
   *
   * The application menu routes here rather than using Electron's undo role,
   * which would run the browser's undo against the contenteditable and leave
   * the editor's own history untouched.
   */
  history(direction: 'undo' | 'redo'): boolean {
    const view = this.view;
    if (!view) return false;
    // A field inside the note (a sidenote being written, a code block's
    // language) has its own undo; the menu's Undo is for what is typed there.
    if (this.fieldFocused(view)) return globalThis.document.execCommand(direction);
    const command = direction === 'undo' ? undo : redo;
    return command(view.state, view.dispatch);
  }

  /**
   * Apply settings to a live editor.
   *
   * Rebuilding the editor would apply them too, and would also throw away the
   * user's undo history and cursor, so a preference change must never cost
   * them that. Spell checking is recomputed by a transaction that changes
   * nothing in the document, and smart typography is read by the input rules on
   * each keystroke, so both take effect at once.
   */
  applySettings(settings: {
    spellCheck?: boolean;
    markHighlight?: boolean;
    markSuperscript?: boolean;
    markSubscript?: boolean;
    smartQuotes?: boolean;
    smartDashes?: boolean;
    smartEllipsis?: boolean;
    remoteImages?: boolean;
    webEmbeds?: boolean;
    typewriterMode?: boolean;
    autoPair?: boolean;
    todoCheckTime?: boolean;
    disabledShortcuts?: readonly string[];
    movedKeys?: KeyRemap;
  }): void {
    if (settings.disabledShortcuts !== undefined) {
      this.disabledShortcuts = new Set(settings.disabledShortcuts);
    }
    if (settings.movedKeys !== undefined) this.movedKeys = settings.movedKeys;
    if (settings.autoPair !== undefined) {
      this.autoPair = settings.autoPair;
    }
    if (settings.todoCheckTime !== undefined) {
      this.todoCheckTime = settings.todoCheckTime;
    }
    if (settings.typewriterMode !== undefined) {
      this.typewriter = settings.typewriterMode;
    }
    const marks = {
      highlight: settings.markHighlight ?? this.markKinds.highlight,
      superscript: settings.markSuperscript ?? this.markKinds.superscript,
      subscript: settings.markSubscript ?? this.markKinds.subscript,
    };
    const marksChanged = marks.highlight !== this.markKinds.highlight
      || marks.superscript !== this.markKinds.superscript
      || marks.subscript !== this.markKinds.subscript;
    this.markKinds = marks;
    if (settings.smartQuotes !== undefined) this.substitutions.quotes = settings.smartQuotes;
    if (settings.smartDashes !== undefined) this.substitutions.dashes = settings.smartDashes;
    if (settings.smartEllipsis !== undefined) this.substitutions.ellipsis = settings.smartEllipsis;
    const view = this.view;
    if (!view) return;
    if (marksChanged) {
      // A transaction that changes nothing, carrying the one instruction the
      // marks plugin needs: read the document again. It costs the document
      // nothing and stays out of the undo history.
      view.dispatch(view.state.tr.setMeta(typoraMarksKey, RESCAN).setMeta('addToHistory', false));
    }
    if (settings.remoteImages !== undefined && settings.remoteImages !== this.imageContext.remote) {
      this.imageContext = { ...this.imageContext, remote: settings.remoteImages };
      this.refreshImages();
    }
    if (settings.webEmbeds !== undefined && settings.webEmbeds !== (this.imageContext.embeds ?? false)) {
      this.imageContext = { ...this.imageContext, embeds: settings.webEmbeds };
      this.refreshImages();
    }
    if (settings.spellCheck === undefined || settings.spellCheck === this.spellCheck) return;
    this.spellCheck = settings.spellCheck;
    // Recomputes both the root attribute and the scoped blocks.
    view.dispatch(view.state.tr.setMeta(spellCheckScopeKey, SPELL_CHECK_RESCAN).setMeta('addToHistory', false));
  }

  /**
   * Draw the images again.
   *
   * For when what main will serve has changed under a note that is already
   * open: a folder opened after the note means a picture in a sibling folder
   * that was refused a moment ago is allowed now, and a placeholder that
   * stayed "not found" until the note was reopened would be wrong. Only the
   * images are touched; the rest of the document is not redrawn.
   */
  refreshImages(): void {
    for (const image of this.imageViews) image.refresh();
  }

  /**
   * What git says about this note's blocks against HEAD, or null for nothing.
   * A view change only: no history, no save.
   */
  setGitBlocks(event: WorkspaceGitBlocksV1 | null): void {
    const view = this.view;
    if (!view) return;
    view.dispatch(setGitBlocks(view.state.tr, event));
  }

  /**
   * The marks plugins put on the note, in place of the ones it had: found by
   * their words in the note as it stands, and drawn over it. A view change
   * only: no history, no save.
   */
  setNoteMarks(marks: readonly NoteMarkView[]): void {
    const view = this.view;
    if (!view) return;
    if (marks.length === 0) closeNoteMarkCard();
    view.dispatch(setNoteMarks(view.state.tr, marks));
  }

  /** The block at the caret as committed, for the keyboard. False when there is nothing to show. */
  showCommittedBlock(): boolean {
    const view = this.view;
    return view ? showCommittedAtSelection(view) : false;
  }

  /**
   * Revert one block to the last commit, as one undoable edit. The note is
   * then dirty and saves through the normal path; nothing here touches git.
   */
  revertGitBlock(target: GitRevertTarget): boolean {
    const view = this.view;
    if (!view) return false;
    const tr = gitRevertTransaction(view.state, target, this.revertContext(view.state));
    if (!tr) return false;
    view.dispatch(tr);
    // Closed on both sides, so typing straight after it is a step of its own.
    view.dispatch(closeHistory(view.state.tr));
    view.focus();
    return true;
  }

  private revertContext(state: EditorState): GitRevertContext {
    return { origins: this.saveOrigins(state), pristine: this.pristine, document: this.document };
  }

  /** The keyboard's revert: the block at the caret, or a deleted run beside it. */
  revertGitAtSelection(): boolean {
    const view = this.view;
    const target = view ? gitTargetAtSelection(view.state) : null;
    return target ? this.revertGitBlock(target) : false;
  }

  /** What reverting `target` would do ('restore' or 'remove'), or null when it cannot be done. */
  gitRevertKind(target: GitRevertTarget): 'restore' | 'remove' | null {
    const view = this.view;
    return view ? gitRevertKind(view.state, target, this.revertContext(view.state)) : null;
  }

  /** Drop the highlight, for when the find bar closes. */
  clearSearch(): void {
    const view = this.view;
    if (!view) return;
    view.dispatch(setSearch(view.state.tr, {
      options: { query: '', caseSensitive: false, wholeWord: false, regex: false },
    }));
  }

  /** A table of the size the dialog asked for, where the caret is. */
  insertTable(rows: number, columns: number): boolean {
    const view = this.view;
    if (!view || this.readOnly) return false;
    const ran = insertTable(rows, columns)(view.state, view.dispatch, view);
    if (ran) view.focus();
    return ran;
  }

  /**
   * Add markdown to the end of the note, as blocks of its own.
   *
   * Not a paste at the end: a paste joins the paragraph it lands in, which
   * is right for a phrase and wrong for a line appended to a note, where
   * what was meant is a new paragraph after the last one.
   */
  appendMarkdown(markdown: string): boolean {
    const view = this.view;
    if (!view || this.readOnly) return false;
    const blocks = blocksFromSpans(splitBlocks(toLf(markdown)).spans);
    if (blocks.length === 0) return false;
    const at = view.state.doc.content.size;
    const tr = view.state.tr.insert(at, blocks);
    tr.setSelection(TextSelection.near(tr.doc.resolve(tr.doc.content.size), -1));
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  /**
   * Put a wiki link where the brackets were typed.
   *
   * The brackets go with it, and so does the pair auto-pairing added, so what
   * is left is the link and nothing around it. False when the caret has moved
   * off the brackets since, which is the reader having gone elsewhere and is
   * not a failure worth saying anything about.
   */
  replaceWikiTrigger(target: string, title?: string): boolean {
    const view = this.view;
    if (!view || this.readOnly) return false;
    const { $from, empty } = view.state.selection;
    if (!empty || !$from.parent.isTextblock) return false;
    const before = $from.parent.textBetween(0, $from.parentOffset);
    const after = $from.parent.textBetween($from.parentOffset, $from.parent.content.size);
    const range = triggerRange(before, after);
    if (range === null) return false;
    const text = wikiLinkText(target, title);
    const tr = view.state.tr.insertText(text, $from.pos + range.from, $from.pos + range.to);
    view.dispatch(tr.scrollIntoView());
    view.focus();
    return true;
  }

  /**
   * After a tidied rich paste: say what was changed, with a way back to the
   * plain text. The paste is made its own undo step first, so taking it back
   * takes nothing else with it.
   */
  private offerPlainPaste(view: EditorView, tidy: PasteTidy, plain: string): void {
    view.dispatch(closeHistory(view.state.tr));
    const before = view.state.doc;
    queueMicrotask(() => {
      const after = view.state.doc;
      if (after === before) return;
      const run = () => {
        // Only while the paste is still the last thing done to the note.
        if (this.view !== view || view.state.doc !== after) return;
        if (!undo(view.state, view.dispatch)) return;
        if (!view.state.doc.eq(before)) { redo(view.state, view.dispatch); return; }
        if (plain.trim()) this.pasteText(plain);
      };
      globalThis.dispatchEvent(new CustomEvent('noto:notice', {
        detail: { message: describeTidy(tidy), action: plain.trim() ? { label: 'Paste as text', run } : undefined },
      }));
    });
  }

  /** Paste text at the caret, read as markdown: Paste as Plain Text's half. */
  pasteText(text: string): void {
    const view = this.view;
    if (!view || this.readOnly) return;
    // Spaces that do not break, and characters with no width, ride along with
    // copied text and stop a list marker or a table rule from being read. In
    // code they may be the point, so code takes the text as it came.
    if (!view.state.selection.$from.parent.type.spec.code) {
      text = text.replace(/\u00A0/g, ' ').replace(/[\u200B\uFEFF]/g, '');
    }
    const slice = sliceFromText(text, view.state.selection.$from);
    view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
    view.focus();
  }

  /** The whole document as markdown, which is what a transform plugin reads. */
  getMarkdown(): string {
    const view = this.view;
    if (!view) return '';
    return captureMarkdown({
      doc: view.state.doc,
      origins: this.saveOrigins(view.state),
      document: this.document,
      pristine: this.pristine,
    }).join('\n\n');
  }

  /**
   * Replace the document with new markdown, as one undoable step.
   *
   * Deliberately not a whole-document swap. Replacing everything would discard
   * every block's provenance, so a plugin that reformatted one line would cause
   * the entire file to be re-serialized and byte fidelity would be lost for
   * blocks nobody touched.
   *
   * Instead the unchanged blocks at the start and end are left alone and only
   * the differing middle is replaced. A transform that rewrites one heading
   * therefore touches one block, and the rest of the file still saves byte for
   * byte identical.
   *
   * Returns false when the markdown is already what the document holds.
   */
  replaceMarkdown(markdown: string): boolean {
    const view = this.view;
    if (!view) return false;

    const current = captureMarkdown({
      doc: view.state.doc,
      origins: this.saveOrigins(view.state),
      document: this.document,
      pristine: this.pristine,
    });

    const lf = toLf(markdown);
    // Incremental `@roobli/md` reparseFromText when a prior split is cached;
    // full split + reseed after typing invalidation.
    const spans = this.priorSplit.spansForReplace(lf).spans;
    const next = spans.map((span) => toLf(span.markdown));
    if (current.length === next.length && current.every((value, index) => value === next[index])) return false;

    let prefix = 0;
    const shortest = Math.min(current.length, next.length);
    while (prefix < shortest && current[prefix] === next[prefix]) prefix += 1;

    let suffix = 0;
    while (suffix < shortest - prefix
      && current[current.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix += 1;

    // Character positions of the replaced range in the ProseMirror document.
    // `current` counts written blocks only, so the empty paragraphs of blank
    // lines between them are stepped over, and kept, rather than counted.
    const doc = view.state.doc;
    const starts: number[] = [];
    const ends: number[] = [];
    doc.forEach((node, offset) => {
      if (isUnwritableBlock(node)) return;
      starts.push(offset);
      ends.push(offset + node.nodeSize);
    });
    let from = 0;
    let to = doc.content.size;
    if (starts.length === current.length && current.length > 0) {
      const last = current.length - suffix - 1;
      if (last >= prefix) {
        from = starts[prefix]!;
        to = ends[last]!;
      } else {
        from = prefix > 0 ? ends[prefix - 1]! : starts[0]!;
        to = from;
      }
    }

    const replacement = withKnownFootnoteIds(
      collectFootnoteDefinitionIds(spans),
      () => spans.slice(prefix, next.length - suffix).map(blockFromSpan),
    );
    const transaction = view.state.tr.replaceWith(from, to, replacement);
    this.replaceInFlight = true;
    try {
      view.dispatch(transaction.scrollIntoView());
    } finally {
      this.replaceInFlight = false;
    }
    return true;
  }

  /**
   * LF buffer held for a full-source save, when Source Mode took the escape.
   *
   * The source view prefers this over a block re-join so a gap-only edit is
   * still what the reader sees if they leave and re-enter before saving.
   */
  get pendingSourceMarkdown(): string | null {
    return this.pendingSource;
  }

  /**
   * Settle Source Code Mode text into the document.
   *
   * Prefers block-wise `replaceMarkdown` so untouched blocks keep provenance.
   * When the buffer's gaps (or leading / extra trailing) differ from the
   * accepted file, keeps the LF buffer for a `mode: 'source'` capture instead
   * of pretending the block model absorbed them. Final-newline-only changes
   * stay on the envelope and never take the escape.
   */
  applySourceBuffer(markdown: string): boolean {
    if (this.readOnly) return false;
    const envelopeChanged = this.setEnvelope({ hasFinalNewline: sourceHasFinalNewline(markdown) });
    const blockReplaced = this.replaceMarkdown(markdown);
    const kind = sourceSettleKind({
      blockReplaced,
      buffer: markdown,
      currentDocumentText: this.document.text,
    });

    if (kind === 'source') {
      const lf = toLf(markdown);
      if (this.pendingSource === lf) return blockReplaced || envelopeChanged;
      this.pendingSource = lf;
      this.editVersion += 1;
      if (!this.dirty) {
        this.dirty = true;
        this.options.onDirtyChange?.(true);
      }
      this.options.onDocumentChanged?.();
      return true;
    }

    if (this.pendingSource !== null) {
      this.pendingSource = null;
      this.editVersion += 1;
      // May have been dirty only for the escape; drop the mark when the
      // document and envelope are back where they started.
      if (this.dirty) {
        const view = this.view;
        const still = this.target !== null
          || (view !== null && !view.state.doc.eq(this.baselineDoc));
        if (!still) {
          this.dirty = false;
          this.options.onDirtyChange?.(false);
        }
      }
    }
    return blockReplaced || envelopeChanged;
  }

  /**
   * Plugin editor ABI. Styling only, so it cannot reach the document.
   */
  setSemanticFocus(enabled: boolean): void {
    if (enabled) this.host.dataset.semanticFocus = 'true';
    else delete this.host.dataset.semanticFocus;
  }

  undo(): void {
    const view = this.view;
    if (view) undo(view.state, view.dispatch);
  }

  redo(): void {
    const view = this.view;
    if (view) redo(view.state, view.dispatch);
  }

  /**
   * Build the transaction describing the current editor contents.
   *
   * Throws rather than returning a partial result, because a save built from a
   * document that is not ready would silently write the wrong bytes.
   */
  capture(): NotoTransaction {
    return this.captureWithStats().transaction;
  }

  /**
   * The transaction as it is sent to main.
   *
   * While every edit since the last accept stayed inside existing blocks, this
   * emits kept runs directly. Otherwise it is `compactTransaction` of the full
   * capture, which names the same blocks.
   */
  captureSave(): NotoTransactionWire {
    return this.captureSaveTicket().transaction;
  }

  /**
   * `captureSave`, plus the id this capture is known by.
   *
   * Hand the id back to `commit` or `abandonSave` for this save, so a save
   * that overlaps it can neither stand in for its capture nor clear it.
   */
  captureSaveTicket(): { captureId: number; transaction: NotoTransactionWire } {
    const view = this.view;
    if (!view) throw new Error('EDITOR_NOT_READY: the editor is not mounted');
    if (view.composing) {
      throw new Error('IME_COMPOSITION_ACTIVE: finish the current word before saving');
    }
    const transaction = this.buildSaveWire(view);
    const captureId = this.nextCaptureId;
    this.nextCaptureId += 1;
    this.captures.set(captureId, { editVersion: this.editVersion, source: this.pendingSource });
    this.latestCapture = captureId;
    // Captures nobody resolved (a caller that never committed) must not pile
    // up. Dropping the oldest is safe: a commit for a dropped id stays dirty.
    while (this.captures.size > MAX_OPEN_CAPTURES) {
      this.captures.delete(this.captures.keys().next().value as number);
    }
    return { captureId, transaction };
  }

  private buildSaveWire(view: EditorView): NotoTransactionWire {
    if (this.pendingSource !== null) return this.captureWithStats().transaction;

    const input = {
      doc: view.state.doc,
      origins: this.saveOrigins(view.state),
      document: this.document,
      pristine: this.pristine,
      envelope: this.target ?? undefined,
      gapLines: this.blankLinesUnopened ? undefined : this.gapLines(),
    };
    if (this.topLevelStable && this.acceptedNodes.length === input.doc.childCount) {
      return captureStableWire(input, this.acceptedNodes).transaction;
    }
    return compactTransaction(captureTransaction(input).transaction, this.document);
  }

  captureWithStats(): { transaction: NotoTransaction; stats: CaptureStats } {
    const view = this.view;
    if (!view) throw new Error('EDITOR_NOT_READY: the editor is not mounted');
    if (view.composing) {
      throw new Error('IME_COMPOSITION_ACTIVE: finish the current word before saving');
    }

    if (this.pendingSource !== null) {
      const lineEnding = this.envelope.lineEnding === 'mixed'
        ? this.document.envelope.lineEnding
        : this.envelope.lineEnding;
      return {
        transaction: {
          version: NOTO_MARKDOWN_VERSION,
          mode: 'source',
          documentId: this.document.documentId,
          revisionId: this.document.revisionId,
          expectedSourceSha256: this.document.envelope.sourceSha256,
          sourceBytes: encodeSourceBuffer({
            markdown: this.pendingSource,
            lineEnding,
            bom: this.document.envelope.bom,
          }),
        },
        stats: { reused: 0, serialized: view.state.doc.childCount },
      };
    }

    return captureTransaction({
      doc: view.state.doc,
      origins: this.saveOrigins(view.state),
      document: this.document,
      pristine: this.pristine,
      envelope: this.target ?? undefined,
      gapLines: this.blankLinesUnopened ? undefined : this.gapLines(),
    });
  }

  /**
   * Adopt a newly saved document as the clean baseline.
   *
   * The editor keeps the user's current content and undo history; only the
   * provenance is re-pointed, so a save never interrupts typing.
   */
  /**
   * Drop the snapshot a capture took when the save never reached main.
   *
   * Without this, a later open or reload commit would compare against a capture
   * that no longer corresponds to anything on disk.
   */
  abandonSave(captureId?: number): void {
    // With an id, only that save's capture goes: another save may still be in
    // flight. Without one, every capture goes, as before ids existed.
    if (captureId === undefined) {
      this.captures.clear();
      this.latestCapture = null;
      return;
    }
    this.captures.delete(captureId);
    if (this.latestCapture === captureId) this.latestCapture = null;
  }

  /**
   * Adopt a document main accepted.
   *
   * `captureId` names the capture this document was saved from. Without it
   * (an open or a reload) the most recent capture is used, as before.
   */
  commit(document: NotoDocumentWire, captureId?: number): void {
    const view = this.view;
    if (!view) return;

    const key = captureId ?? this.latestCapture;
    const captured = key === null ? undefined : this.captures.get(key);
    if (captureId === undefined) {
      this.captures.clear();
    } else {
      this.captures.delete(captureId);
    }
    if (key !== null && this.latestCapture === key) this.latestCapture = null;
    // A save takes a moment, and the reader can keep typing. Only a buffer that
    // did not move can be called clean: comparing the version captured by the
    // save with the one on screen now is the difference between "the file holds
    // this" and "the file holds what this used to be". A save naming a capture
    // this editor no longer holds cannot vouch for anything, so the buffer
    // stays dirty.
    const unknownCapture = captureId !== undefined && captured === undefined;
    const changedDuringSave = unknownCapture || (captured !== undefined
      && savedSnapshotLeavesDirty(captured.editVersion, this.editVersion));
    const capturedSource = captured?.source ?? null;

    this.document = document;
    // Clear the source buffer only when this save carried it. A source edit
    // that landed while the save was in flight is still waiting to be saved.
    if (!unknownCapture && this.pendingSource === capturedSource) this.pendingSource = null;
    /*
     * Clear the pending change only when this document is what it asked for.
     *
     * A save takes a moment, and a reader can choose a different ending while
     * one is in flight. Clearing unconditionally threw that choice away as the
     * older save landed, so the second choice appeared to do nothing at all.
     */
    if (this.target
      && this.target.hasFinalNewline === document.envelope.hasFinalNewline
      && (this.target.lineEnding === 'mixed' || this.target.lineEnding === document.envelope.lineEnding)) {
      this.target = null;
    }

    const alignment = alignSavedBlocks(view.state.doc, document.origins.length);
    const origins = alignment.map((block) => (block === null ? null : document.origins[block] ?? null));

    if (changedDuringSave) {
      // The buffer is ahead of the revision that just landed. Keep the
      // provenance the editor had before the save and force the next capture
      // through the full walk; the saved revision is still adopted so the next
      // save is based on what actually reached disk.
      this.topLevelStable = false;
      this.acceptedNodes = [];
    } else {
      // Slice the block text out of the accepted document rather than parsing it
      // again. Main already worked out where every block sits and sent the
      // offsets, so a save no longer costs a full parse in the renderer too.
      this.pristine = new Map();
      view.state.doc.forEach((node, _offset, index) => {
        const block = alignment[index];
        if (block === null || block === undefined) return;
        const origin = document.origins[block];
        const span = document.spans[block];
        if (!origin || !span) return;
        this.pristine.set(origin.blockId, {
          node,
          markdown: toLf(document.text.slice(span.start, span.end)),
        });
      });

      this.baselineDoc = view.state.doc;
    }

    view.dispatch(rebaseOrigins(view.state.tr, origins));

    if (changedDuringSave) {
      // The file now holds the captured revision, but the buffer still has
      // edits that this save did not carry. Report dirty again even if the flag
      // was already set, so the status line cannot call this buffer saved.
      this.dirty = true;
      this.options.onDirtyChange?.(true);
      this.options.onDocumentChanged?.();
      return;
    }

    // Rebase does not edit the document. The nodes now on screen are what the
    // file just became, so the next interior edits can take the kept-run path
    // again even if the save started from a structural change.
    this.rememberAccepted(view.state.doc);

    // A change to the file's endings that this save did not carry is still
    // waiting, so the document is not clean and the reader still has something
    // to save. Clearing regardless threw away a choice made while the save was
    // in flight, and took the Save button away with it.
    if (this.dirty && this.target === null) {
      this.dirty = false;
      this.options.onDirtyChange?.(false);
    }
  }

  /**
   * After flagged lazy open: enrich deferred stand-ins from the viewport (and
   * idle chunks) instead of one full-document remainder parse on the first
   * animation frame.
   */
  beginDeferredViewportEnrich(
    spans: readonly BlockSpan[],
    remainderFrom: number,
    onError?: (message: string) => void,
  ): void {
    this.deferredEnrich?.destroy();
    this.deferredEnrich = null;
    this.enrichSources = null;
    this.enrichIndex = new Map();
    if (!this.view || remainderFrom >= spans.length) return;
    const controller = new DeferredViewportEnrichController(this, {
      spans,
      text: this.document.text,
      remainderFrom,
      onError,
    });
    this.deferredEnrich = controller;
    const sources = new Array<ProseNode | null>(spans.length).fill(null);
    // The opened blocks, not the top-level nodes: a file's extra blank lines
    // opened as empty paragraphs between them.
    if (this.openNodes.length === spans.length) {
      for (let index = remainderFrom; index < spans.length; index += 1) {
        const node = this.openNodes[index]!;
        sources[index] = node;
        this.enrichIndex.set(node, index);
      }
    }
    this.enrichSources = sources;
    this.enrichText = this.document.text;
    controller.start();
  }

  /**
   * Apply dialect-enriched spans after a flagged lazy open.
   *
   * `spans` and `window` are indexed by the document as it was opened. Each
   * enriched block replaces its structural stand-in only while that stand-in
   * is still the very node object open created, found by identity wherever it
   * now sits. An edited, split, merged or deleted block is never that object,
   * so enrichment cannot overwrite typing, and it keeps working after a save
   * re-points the document or a structural edit shifts indexes. (Indexing by
   * position used to replace a saved edit with the text from open, and a
   * block-count change stopped enrichment for good.)
   *
   * The replacement is not an edit: it does not mark the document dirty, and
   * the clean baseline, pristine nodes and accepted nodes follow it. It runs
   * while the document is dirty too, because a stand-in left in place is raw
   * markdown shown as text, and an edit to it saved that markdown escaped. A
   * caret inside a swapped block stays inside it. No-op while composing or
   * when the editor was torn down.
   */
  applyDialectEnrichedSpans(spans: readonly BlockSpan[], window?: EnrichPmWindow): boolean {
    const view = this.view;
    if (!view || view.composing) return false;
    const sources = this.enrichSources;
    if (!sources || sources.length !== spans.length) return false;
    const from = Math.max(0, Math.min(window?.from ?? 0, spans.length));
    const to = Math.max(from, Math.min(window?.to ?? spans.length, spans.length));
    if (from >= to) return true;

    const doc = view.state.doc;
    const indexOf = new Map<ProseNode, number>();
    const offsets = new Array<number>(doc.childCount);
    let offset = 0;
    doc.forEach((node, _offset, index) => {
      indexOf.set(node, index);
      offsets[index] = offset;
      offset += node.nodeSize;
    });

    const replacements: { index: number; source: ProseNode; node: ProseNode }[] = [];
    withKnownFootnoteIds(collectFootnoteDefinitionIds(spans), () => {
      for (let opened = from; opened < to; opened += 1) {
        const source = sources[opened];
        if (!source) continue;
        sources[opened] = null;
        this.enrichIndex.delete(source);
        const index = indexOf.get(source);
        if (index === undefined) continue;
        replacements.push({ index, source, node: blockFromSpan(spans[opened]!) });
      }
    });
    // Every stand-in in the window was edited or removed: nothing to swap,
    // and nothing left to retry.
    if (replacements.length === 0) return true;

    // While dirty, the structural split no longer describes the editor.
    if (!this.dirty && this.document.text === this.enrichText) {
      this.priorSplit.seedFromSpans(this.document.text, spans);
    }

    replacements.sort((a, b) => b.index - a.index);
    const tr = view.state.tr;
    for (const { index, source, node } of replacements) {
      const at = offsets[index]!;
      tr.replaceWith(at, at + source.nodeSize, node);
    }
    keepSelectionInSwappedBlocks(tr, view.state.selection, replacements.map(({ index, source }) => ({
      from: offsets[index]!,
      size: source.nodeSize,
    })));
    tr.setMeta('addToHistory', false).setMeta(ENRICH_META, true);
    view.dispatch(tr);

    const origins = getBlockOrigins(view.state);
    const next = view.state.doc;
    const swapped = new Map<ProseNode, ProseNode>();
    for (const { index, source } of replacements) {
      const node = next.child(index);
      swapped.set(source, node);
      const origin = origins[index];
      const previous = origin ? this.pristine.get(origin.blockId) : undefined;
      // Same block, same bytes: only the node that stands for them changed.
      if (origin && previous && previous.node === source) {
        this.pristine.set(origin.blockId, { node, markdown: previous.markdown });
      }
      if (this.acceptedNodes[index] === source) this.acceptedNodes[index] = node;
    }
    if (!this.dirty) {
      // The document on screen is the baseline.
      this.baselineDoc = next;
    } else {
      // The baseline holds the same stand-ins, wherever the edits left them;
      // swap them there too, so undoing back to it still reads as clean.
      let changed = false;
      const children: ProseNode[] = [];
      this.baselineDoc.forEach((node) => {
        const replacement = swapped.get(node);
        if (replacement) changed = true;
        children.push(replacement ?? node);
      });
      if (changed) this.baselineDoc = this.baselineDoc.copy(Fragment.from(children));
    }
    return true;
  }

  /**
   * Enrich the stand-ins the selection touches, before anything can edit
   * them. An edit to a stand-in is an edit to its raw markdown shown as text,
   * which saves escaped. Called after every transaction, so it must stay cheap
   * when the selection is not in one: two map lookups.
   */
  private enrichAtSelection(): void {
    const view = this.view;
    const controller = this.deferredEnrich;
    if (!view || !controller || view.composing || this.enrichIndex.size === 0) return;
    const { $from, $to } = view.state.selection;
    const doc = view.state.doc;
    for (const index of new Set([$from.index(0), $to.index(0)])) {
      if (index >= doc.childCount) continue;
      const opened = this.enrichIndex.get(doc.child(index));
      if (opened !== undefined) controller.enrichNow(opened, opened + 1);
    }
  }

  /**
   * Enrich every remaining stand-in now. Find and replace edit text anywhere
   * in the document, so its matches must be found in, and replaced in, the
   * real nodes rather than in raw markdown shown as text.
   */
  private enrichEverywhere(): void {
    const sources = this.enrichSources;
    if (!sources || this.enrichIndex.size === 0) return;
    this.deferredEnrich?.enrichNow(0, sources.length);
  }

  /**
   * Replace the whole document, for example after an external file change.
   *
   * Parses off the UI thread the same way open does, then swaps the editor
   * state in one step once the spans are ready.
   */
  async reload(document: NotoDocumentWire): Promise<void> {
    const view = this.view;
    if (!view) return;
    let spans = blockSpansFromWire(document) ?? await parseDocumentSpans(document.text);
    const prepared = resolveDeferredOpenSpans(spans, document.text, {
      deferred: document.nodesEnrichment === 'deferred',
    });
    spans = prepared.spans as BlockSpan[];
    // A newer reload or a teardown may have landed while the worker ran.
    if (this.view !== view) return;
    this.document = document;
    this.pendingSource = null;
    const doc = this.buildDoc(document, spans);
    this.baselineDoc = doc;
    view.updateState(EditorState.create({ doc, plugins: this.plugins(document) }));
    if (this.dirty) {
      this.dirty = false;
      this.options.onDirtyChange?.(false);
    }
    if (prepared.remainderFrom !== null) {
      this.beginDeferredViewportEnrich(spans, prepared.remainderFrom);
    }
  }

  destroy(): void {
    this.unsubscribeExtensions();
    closeGitPopover();
    this.deferredEnrich?.destroy();
    this.deferredEnrich = null;
    this.enrichSources = null;
    this.enrichIndex = new Map();
    if (this.countTimer !== null) clearTimeout(this.countTimer);
    this.countTimer = null;
    this.view?.destroy();
    this.view = null;
    this.pristine = new Map();
    this.acceptedNodes = [];
    this.topLevelStable = false;
    this.priorSplit.invalidate();
  }

  private rememberAccepted(doc: ProseNode): void {
    const nodes = new Array<ProseNode>(doc.childCount);
    for (let index = 0; index < doc.childCount; index += 1) nodes[index] = doc.child(index);
    this.acceptedNodes = nodes;
    this.topLevelStable = true;
  }

  /** Enrich replaced `from..to` with new node objects for the same blocks. */
  private noteAcceptedWindow(from: number, to: number): void {
    const view = this.view;
    if (!view || view.state.doc.childCount !== this.acceptedNodes.length) return;
    for (let index = from; index < to; index += 1) {
      this.acceptedNodes[index] = view.state.doc.child(index);
    }
    this.topLevelStable = true;
  }
}

/**
 * Which saved block each top-level node is, after a save.
 *
 * Normally one to one. A save leaves out top-level blocks with nothing to
 * write (an emptied paragraph: markdown has no empty paragraph), so those
 * nodes get no block and the rest keep their order. Any other mismatch means
 * the editor cannot tell which bytes belong to which node; then no node is
 * paired, so the next save re-renders blocks rather than reusing another
 * block's bytes.
 */
/** Whether `transaction` changed anything before `pos` in the document it made. */
function editedBefore(transaction: Transaction, pos: number): boolean {
  const maps = transaction.mapping.maps;
  for (let step = 0; step < maps.length; step += 1) {
    let earliest = Infinity;
    maps[step]!.forEach((_oldStart, _oldEnd, newStart) => { earliest = Math.min(earliest, newStart); });
    if (earliest === Infinity) continue;
    if (transaction.mapping.slice(step + 1).map(earliest, -1) < pos) return true;
  }
  return false;
}

/** Top-level nodes before `index` that are written to the file, skipping empty paragraphs. */
/** Events that mean the reader has taken the page back. */
const READER_MOVES = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;

/**
 * Keep a point still while the page settles. Blocks off screen are laid out
 * lazily (`content-visibility: auto`), so a page just shown grows or shrinks
 * above the point a frame later, carrying it off the place it was put. Each
 * resize re-pins it, after layout and before paint, so the drift is never
 * drawn; the reader scrolling, pressing or typing ends the hold at once.
 */
function holdPlace(content: HTMLElement, scroller: HTMLElement, pin: () => boolean, ms = 900): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  let timer = 0;
  let stopped = false;
  /** Where the hold last left the page: a scroll to anywhere else is someone else's. */
  let expected = scroller.scrollTop;
  const observer = new ResizeObserver(() => {
    // A page no longer drawn (Source Code Mode came back in front) has no
    // place to keep, and measuring it would read zeros.
    if (content.getClientRects().length === 0 || !pin()) { stop(); return; }
    expected = scroller.scrollTop;
  });
  const onScroll = () => { if (Math.abs(scroller.scrollTop - expected) > 1) stop(); };
  function stop(): void {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    window.clearTimeout(timer);
    for (const type of READER_MOVES) scroller.removeEventListener(type, stop, true);
    scroller.removeEventListener('scroll', onScroll);
  }
  for (const type of READER_MOVES) scroller.addEventListener(type, stop, { capture: true, passive: true });
  scroller.addEventListener('scroll', onScroll, { passive: true });
  observer.observe(content);
  timer = window.setTimeout(stop, ms);
  return stop;
}

/** A top-level block's drawn characters, run together, and the document position of each. */
function renderedChars(node: ProseNode, start: number): { readonly text: string; readonly positions: readonly number[] } {
  let text = '';
  const positions: number[] = [];
  node.descendants((child, offset) => {
    if (child.isText && child.text) {
      text += child.text;
      for (let index = 0; index < child.text.length; index += 1) positions.push(start + 1 + offset + index);
    }
    return true;
  });
  return { text, positions };
}

/** The top-level block holding `pos`, and the position just before it. */
function topLevelAt(doc: ProseNode, pos: number): { readonly index: number; readonly start: number } {
  const index = Math.min(doc.resolve(Math.max(0, Math.min(pos, doc.content.size))).index(0), doc.childCount - 1);
  let start = 0;
  for (let at = 0; at < index; at += 1) start += doc.child(at).nodeSize;
  return { index, start };
}

/** Document position `pos` as a point in its written block's drawn characters. */
export function renderedPointAt(doc: ProseNode, pos: number): BlockPoint | null {
  if (doc.childCount === 0) return null;
  let { index, start } = topLevelAt(doc, pos);
  // A block that is not written (the empty line kept at the end) has no
  // place in the source; the written one before it stands in.
  while (index > 0 && isUnwritableBlock(doc.child(index))) {
    index -= 1;
    start -= doc.child(index).nodeSize;
    pos = start + doc.child(index).nodeSize - 1;
  }
  const { text, positions } = renderedChars(doc.child(index), start);
  let at = 0;
  while (at < positions.length && positions[at]! < pos) at += 1;
  const leans = at > 0 && positions[at - 1]! + 1 === pos ? 'back' : 'forward';
  return { block: writtenBlocksBefore(doc, index), text, at, leans };
}

/** The document position of a point given in a block's markdown. */
export function positionOfSourcePoint(doc: ProseNode, point: BlockPoint): number {
  const index = topLevelOfWritten(doc, point.block);
  let start = 0;
  for (let at = 0; at < index; at += 1) start += doc.child(at).nodeSize;
  const node = doc.child(index);
  const { text, positions } = renderedChars(node, start);
  if (positions.length === 0) return Selection.near(doc.resolve(Math.min(start + 1, doc.content.size))).from;
  const { at, leans } = renderedOffsetFor(text, point.text, point.at);
  if (at > 0 && (leans === 'back' || at === positions.length)) return positions[at - 1]! + 1;
  return positions[Math.min(at, positions.length - 1)]!;
}

export function writtenBlocksBefore(doc: ProseNode, index: number): number {
  let written = 0;
  const end = Math.min(index, doc.childCount);
  for (let at = 0; at < end; at += 1) if (!isUnwritableBlock(doc.child(at))) written += 1;
  return written;
}

/** The top-level node index of written block `index`, or the last node when there are fewer. */
export function topLevelOfWritten(doc: ProseNode, index: number): number {
  let written = 0;
  for (let at = 0; at < doc.childCount; at += 1) {
    if (isUnwritableBlock(doc.child(at))) continue;
    if (written === index) return at;
    written += 1;
  }
  return doc.childCount - 1;
}

export function alignSavedBlocks(doc: ProseNode, blockCount: number): (number | null)[] {
  const alignment = new Array<number | null>(doc.childCount).fill(null);
  if (doc.childCount === blockCount) {
    for (let index = 0; index < blockCount; index += 1) alignment[index] = index;
    return alignment;
  }
  let block = 0;
  let empty = 0;
  doc.forEach((node, _offset, index) => {
    if (isUnwritableBlock(node)) {
      empty += 1;
      return;
    }
    alignment[index] = block;
    block += 1;
  });
  if (block !== blockCount || doc.childCount - empty !== blockCount) alignment.fill(null);
  return alignment;
}

export { notoSchema };

/**
 * After `tr` replaced whole top-level blocks (`swapped`, positions in the
 * document before it), keep an end of `selection` that sat inside one of them
 * inside its replacement, at the same offset clamped to the new block. The
 * default mapping sends such a position past the replaced block, which moved
 * the caret out of the paragraph it was in.
 */
function keepSelectionInSwappedBlocks(
  tr: Transaction,
  selection: Selection,
  swapped: readonly { readonly from: number; readonly size: number }[],
): void {
  if (!(selection instanceof TextSelection)) return;
  const place = (pos: number): number | null => {
    for (const block of swapped) {
      if (pos <= block.from || pos >= block.from + block.size) continue;
      const start = tr.mapping.map(block.from, -1);
      const node = tr.doc.nodeAt(start);
      if (!node) return null;
      return Math.max(start + 1, Math.min(start + (pos - block.from), start + node.nodeSize - 1));
    }
    return null;
  };
  const anchor = place(selection.anchor);
  const head = place(selection.head);
  if (anchor === null && head === null) return;
  tr.setSelection(TextSelection.between(
    tr.doc.resolve(anchor ?? tr.mapping.map(selection.anchor)),
    tr.doc.resolve(head ?? tr.mapping.map(selection.head)),
  ));
}
