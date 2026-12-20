/**
 * Owns which documents are open, and which one is in front.
 *
 * A file-truth store knows how to open, save and recover exactly one document
 * safely, so each open document gets its own. That is what makes tabs safe
 * rather than merely convenient: two documents never share a save token, a
 * recovery journal, or an accepted revision. Recovery artifacts are already
 * keyed by a hash of the document's path, so the stores can share one root.
 *
 * This is also the single place an open can be started from, whether the
 * request came from the menu, the renderer, the dock, or a file association.
 */

import { GraphCache, linksForNote } from './note-graph';
import { buildTagIndex, notesForTag, type TagIndex } from './tag-index';
import path from 'node:path';
import { access, cp, lstat, mkdir, open as openFile, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { BrowserWindow, Menu, clipboard, dialog, shell, type MenuItemConstructorOptions } from 'electron';
import { FILE_TRUTH_CHANNELS, type FileTruthOpenReplyV1 } from '../../shared/file-truth/v1/contracts';
import { NOTE_PREVIEW_MAX, openableExternalUrl } from '../../shared/workspace/v1/validate';
import { fenceAfter } from '../../shared/markdown-fence';
import {
  NOTO_WORKSPACE_VERSION,
  WORKSPACE_CHANNELS,
  type WorkspaceTabV1,
  type WorkspaceFolderEventV1,
  type WorkspaceNewFileReplyV1,
  type WorkspaceTreeMenuReplyV1,
  type WorkspaceOpenExternalReplyV1,
  type WorkspaceLinksReplyV1,
  type WorkspaceNoteHistoryReplyV1,
  type WorkspaceNotePassageReplyV1,
  type WorkspaceFolderHistoryReplyV1,
  type WorkspaceGitScopeDiffReplyV1,
  type WorkspaceGitScopeReplyV1,
  type WorkspaceGitScopeV1,
  type WorkspaceFolderMemoryReplyV1,
  type WorkspaceUndoLinksReplyV1,
  type WorkspaceNoteMemoryReplyV1,
  type WorkspaceKeepMemoryReplyV1,
  type WorkspaceTrustMemoryReplyV1,
  type WorkspaceReviewActionV1,
  type WorkspaceReviewReplyV1,
  type WorkspaceAgentActionV1,
  type WorkspaceAgentsReplyV1,
  type WorkspaceMemoryAskReplyV1,
  type WorkspaceMemoryFolderActionV1,
  type WorkspaceMemoryFolderReplyV1,
  type WorkspaceMemoryPrivacyReplyV1,
  type WorkspaceNoteVersionReplyV1,
  type WorkspaceNotePreviewReplyV1,
  type WorkspaceTagIndexReplyV1,
  type WorkspaceNotesByTagReplyV1,
  type WorkspaceCodeViewV1,
} from '../../shared/workspace/v1/contracts';
import type {
  WorkspaceEntryActionV1,
  WorkspaceEntryRefusalV1,
  WorkspaceEntryReplyV1,
  WorkspaceExportReplyV1,
  WorkspaceExportKindV1,
  WorkspaceContentReplyV1, WorkspaceIndexReplyV1, WorkspaceRevealReplyV1, WorkspaceRevealTargetV1,
} from '../../shared/workspace/v1/contracts';
import type { StructuredLogger } from '../logger';
import type { FileTruthStoreV1 } from '../file-truth/v1/file-truth-store';
import type { RecentFiles } from './recent-files';
import { isEditableFile, listDirectory, type FileTreeEntryV1, isInside, type TreeSortV1 } from './file-tree';
import { isPictureFileName, languageFor, isViewableCodeFile } from '../../shared/code-viewer/languages';
import { isProbablyBinary } from '../../shared/code-viewer/binary';
import { CODE_VIEW_MAX_BYTES, CODE_VIEW_MAX_LINES } from '../../shared/code-viewer/limits';
import { standaloneHtml } from '../../shared/export/document-html';
import { inlineImages } from './inline-images';
import { resolveAssetPath } from '../protocol/asset-guard';
import { isPageFile, toPageUrl } from '../../shared/assets/v1/page';
import type { PageRoot } from '../protocol/serve-page';
import { readResolvedAsset } from '../protocol/asset-read';
import { CopyDestinations } from '../file-truth/v1/copy-destinations';
import { buildSelectionMenu, buildTreeRowMenu, buildVaultRowMenu, type TreeRowActions, trashLabel } from './tree-row-menu';
import {
  findPandoc,
  importDocument,
  IMPORTABLE_EXTENSIONS,
  runPandoc,
  type ImportOutcome,
} from './import-document';
import {
  exportShape,
  exportThroughPandoc,
  needsPandoc,
  type ExportOutcome,
  type ExportTarget,
} from './export-document';
import {
  duplicateName,
  isEntryName,
  renamedFileName,
} from '../../shared/workspace/v1/entry-names';
import { buildFileIndex } from './file-index';
import { GitMarks, defaultGitRunner, findGit } from './git-marks';
import { GitScopeReader } from './git-scope';
import { NoteHistoryReader, systemBatchGit } from './git-history';
import { MemoryHost, insideFolder, type MemoryWorker, type ReviewRequest } from './memory-host';
import { applyRelink, linksInto, planRelink, undoRelink, type RelinkNote, type RelinkSources } from './relink-moves';
import { memoryScripts, type FolderList, type MemoryTrust } from './memory-trust';
import { sizeWords } from '../../shared/size-words';
import { addAgent, agentList, folderSensitivity, noteSensitivity, privacyMarks, revokeAgent, setFolderSensitivity } from '@roobli/vault/policy';
import { VaultWatcher, classifyTouched, inspectTouched } from './vault-watcher';
import { gitBlockDiff } from './git-blocks';
import type { WorkspaceGitBlocksV1 } from '../../shared/workspace/v1/contracts';
import type { ContentSearchFlags } from '../../shared/search/content-query';
import { searchContent } from './content-search';

const MARKDOWN_FILTERS = [
  { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'txt'] },
  { name: 'All files', extensions: ['*'] },
];

interface OpenDocument {
  readonly store: FileTruthStoreV1;
  readonly opened: FileTruthOpenReplyV1;
  /** Rises each time this document is brought forward. See `WorkspaceTabV1`. */
  activatedAt: number;
}

/**
 * How many documents may be open at once, so a stray loop cannot exhaust
 * handles. The window keeps a working set well under this (`KEEP_LOADED` in the
 * renderer), so only notes with unsaved changes can bring it this close.
 */
export const MAX_TABS = 24;

/** Past this many, a change names no folders and the window reads every listing again. */
const CHANGED_LISTINGS_MAX = 500;
/** What Quick Open's preview reads of a note's opening: a screen of it, never the whole of a long one. */
const PREVIEW_BYTES = 6144;
/** The largest note a match far down in it is shown from. */
const PREVIEW_SCAN_BYTES = 4 * 1024 * 1024;
/** Lines shown above a match, and in all, around it. */
const PREVIEW_BEFORE = 4;
const PREVIEW_LINES = 28;

/**
 * The folders whose listings a change on disk may have touched, spelled as the
 * window spells them: each changed path's folder, and the path itself in case
 * it is a folder that came, went or was replaced. Hidden paths change nothing
 * shown. Null when there are too many to be worth naming.
 */
export function changedListings(root: string, touched: readonly string[]): string[] | null {
  const folders = new Set<string>();
  for (const relative of touched) {
    if (relative.split('/').some((segment) => segment.startsWith('.'))) continue;
    const parent = path.posix.dirname(relative);
    folders.add(parent === '.' ? root : path.join(root, ...parent.split('/')));
    folders.add(path.join(root, ...relative.split('/')));
    if (folders.size > CHANGED_LISTINGS_MAX) return null;
  }
  return [...folders];
}

/** Moves closer together than this (rows dropped at once) have their links followed in one pass. */
const RELINK_SETTLE_MS = 150;

/**
 * What an open produced, inside main.
 *
 * Carries the whole document because main keeps it per tab. The IPC reply is
 * narrower (`WorkspaceOpenReplyV1` only names the note); the document reaches
 * the renderer once, on `documentOpened`.
 */
export type WorkspaceSessionOpenV1 =
  | { readonly version: typeof NOTO_WORKSPACE_VERSION; readonly opened: FileTruthOpenReplyV1 }
  | { readonly version: typeof NOTO_WORKSPACE_VERSION; readonly codeView: WorkspaceCodeViewV1 };

/** What keeping memory writes, said in main's question before anything is. */
const KEPT_FILES = [
  ['brain.yaml', 'how notes are sorted into kinds; yours to edit'],
  ['access.yaml', 'which agents may read what; none may until you add one'],
  ['.gitignore', 'keeps the index out of git'],
  ['index.sqlite', 'the index of the notes, rebuilt whenever it is missing'],
  ['events/', 'a line for each note you open, to learn what is read together'],
] as const;

export class WorkspaceSession {
  /** Keyed by resolved path: opening the same file twice reuses its tab. */
  private readonly documents = new Map<string, OpenDocument>();
  /* Counts activations rather than reading a clock, so nothing depends on the
     machine's time being monotonic or even correct. */
  private activations = 0;
  private activePath: string | null = null;
  /** Path shown in the read-only code viewer, when one is open. */
  private codeViewPath: string | null = null;
  /** The folder shown in the sidebar, and the boundary for every listing. */
  private folderRoot: string | null = null;

  /** Paths closed in this session, most recent last. */
  private closed: string[] = [];
  /**
   * Notes closed after their file was deleted on disk, by path, with the text
   * they had as it would be written. Kept for the session: Undo and Reopen
   * Closed File write one back where it was and open it. Never written
   * anywhere until then.
   */
  private discarded = new Map<string, string>();
  /** Write-backs under way, by path. */
  private readonly puttingBack = new Map<string, Promise<void>>();

  /** The vault's graph, read once per version of its file. */
  private readonly graphCache = new GraphCache();
  /** The folder's memory, once main is given a way to start it; see `useMemory`. */
  private memory: MemoryHost | null = null;
  private memoryTrust: MemoryTrust | null = null;
  /** The vault's command line shipped with Noto, for an agent's MCP setup. */
  private memoryCli: string | null = null;
  /** Folders whose read record is not kept on this computer, by real path. */
  private unrecorded: FolderList | null = null;
  /** A Stop Keeping Memory sheet is open: a second press does not stack another. */
  private turningOff = false;
  /** One reader for the window, so a note's history is walked once until HEAD moves. */
  /** What changed at each git scope, for Changes. */
  private readonly scopes = new GitScopeReader(
    defaultGitRunner,
    (relativePath) => isEditableFile(relativePath) || (this.codeViewer() && isViewableCodeFile(relativePath)),
  );
  private readonly history = new NoteHistoryReader(
    defaultGitRunner,
    async () => { const binary = await findGit(); return binary === null ? null : systemBatchGit(binary); },
  );

  /**
   * Whether the reader asked for the current folder.
   *
   * Remembered rather than passed each time, because the state is re-sent to a
   * renderer that has just finished loading, and a replay that forgot this
   * would leave the rail shut on a folder the reader opened by name.
   */
  private folderChosen = false;
  private indexCache: { root: string; reply: WorkspaceIndexReplyV1 } | null = null;
  /** Rises at every invalidation, so a walk that began before one does not write its stale answer back. */
  private indexGeneration = 0;
  /**
   * Which files differ from the last commit, when the folder is in a git
   * repository. Read-only, and absent rather than an error everywhere else.
   * The files the tree lists count, the code and pages the viewer opens as
   * well as the notes: a new `.html` beside a note is as much a change as the
   * note. A repository's other files are not shown, so they are not marked.
   */
  private readonly git = new GitMarks({
    publish: (event) => this.send(WORKSPACE_CHANNELS.gitMarksChanged, event),
    keep: (relativePath) => isEditableFile(relativePath) || (this.codeViewer() && isViewableCodeFile(relativePath)),
    log: (event, fields) => this.logger.log(event, fields ?? {}),
    // Whatever made the tree's marks stale made the gutter stale too.
    onRefresh: () => this.scheduleGutter(),
  });
  /**
   * The open folder as it changes on disk, from Noto or from anything else.
   * Settled batches only; see `followDisk` for what they decide.
   */
  private readonly vaultWatcher = new VaultWatcher({
    onSettled: (touched) => { void this.followDisk(touched); },
    log: (event, fields) => this.logger.log(event, fields ?? {}),
  });
  /** Folder-relative paths of every row the tree has been sent since the last structural change. */
  private readonly listed = new Set<string>();
  private gutterTimer: ReturnType<typeof setTimeout> | null = null;
  /** Rises per gutter run, so an answer for a note no longer in front is dropped. */
  private gutterRun = 0;
  private lastGutter: WorkspaceGitBlocksV1 | null = null;
  private tagIndexCache: { root: string; index: TagIndex } | null = null;

  constructor(
    private readonly createStore: () => FileTruthStoreV1,
    private readonly recent: RecentFiles,
    private readonly getWindow: () => BrowserWindow | null,
    private readonly logger: StructuredLogger,
    /** The folders opened before, in the same shape as the recent documents:
     *  the list is a list of paths either way, so it is the same store. */
    private readonly recentFolders?: RecentFiles,
    /** How the tree is ordered, read at each listing so a change shows at once. */
    private readonly treeSort: () => TreeSortV1 = () => 'name',
    /** Whether non-Markdown text/code files open in the read-only viewer. */
    private readonly codeViewer: () => boolean = () => true,
    /** The remote-images setting, which a Pandoc export honours too. */
    private readonly remoteImages: () => boolean = () => false,
  ) {}

  get current(): FileTruthOpenReplyV1 | null {
    return this.activePath ? this.documents.get(this.activePath)?.opened ?? null : null;
  }

  /** The folder open now, which the remote control reports and never changes. */
  get folder(): string | null {
    return this.folderRoot;
  }

  get currentPath(): string | null {
    return this.activePath;
  }

  /**
   * Where images may be read from: the open folder, and the folder the note
   * in front is in. The same containment the file tree enforces, so a note
   * can show what sits beside it and nothing that does not.
   */
  /**
   * The folders a local web page may be served from, while one is in front:
   * the open folder for a page inside it, or the page's own folder for one
   * opened from outside. Nothing is served while no page shows. Asked per
   * request.
   */
  pageRoots(): PageRoot[] {
    const page = this.codeViewPath;
    if (page === null || !isPageFile(page)) return [];
    const root = this.pageRootOf(page);
    return [{ id: this.pageRootId(root), root }];
  }

  /** A random name for each folder pages are served from, so an address says nothing of the disk. */
  private readonly pageRootIds = new Map<string, string>();

  private pageRootId(root: string): string {
    let id = this.pageRootIds.get(root);
    if (!id) {
      id = randomUUID().replace(/-/g, '');
      this.pageRootIds.set(root, id);
    }
    return id;
  }

  private pageRootOf(page: string): string {
    const folder = this.folderRoot === null ? null : path.resolve(this.folderRoot);
    return folder !== null && isInside(folder, page) ? folder : path.dirname(page);
  }

  /** Where a web page is served as a page. */
  private pageUrlFor(resolved: string): string | null {
    if (!isPageFile(resolved)) return null;
    const root = this.pageRootOf(resolved);
    return toPageUrl(this.pageRootId(root), path.relative(root, resolved));
  }

  imageRoots(): string[] {
    // A picture opened from outside the folder is shown from its own folder.
    const roots = [this.folderRoot, this.activePath ? path.dirname(this.activePath) : null,
      this.codeViewPath && isPictureFileName(this.codeViewPath) ? path.dirname(this.codeViewPath) : null];
    return roots.filter((root): root is string => root !== null);
  }

  /** The store owning a document, so a save is routed to the right one. */
  storeForDocument(documentId: string): FileTruthStoreV1 | null {
    for (const document of this.documents.values()) {
      if (document.opened.document.documentId === documentId) return document.store;
    }
    return null;
  }

  /** The store for whichever document is in front. */
  activeStore(): FileTruthStoreV1 | null {
    return this.activePath ? this.documents.get(this.activePath)?.store ?? null : null;
  }

  tabs(): WorkspaceTabV1[] {
    return [...this.documents.entries()].map(([filePath, document]) => ({
      path: filePath,
      name: path.basename(filePath),
      documentId: document.opened.document.documentId,
      active: filePath === this.activePath,
      activatedAt: document.activatedAt,
    }));
  }

  /**
   * Open a file, or bring it to the front if it is already open.
   *
   * A failed open leaves the other tabs alone; the caller decides how to report
   * it. Nothing is remembered as recent unless the open actually succeeded.
   */
  async openPath(filePath: string): Promise<WorkspaceSessionOpenV1> {
    // A path a person typed, as Quick Open takes one, may start at the home folder; a shell would have spelled it out.
    const resolved = path.resolve(/^~(?:[\\/]|$)/.test(filePath) ? path.join(homedir(), filePath.slice(1)) : filePath);
    await this.putBackDiscarded(resolved);
    /*
     * Notes go through file-truth. Everything else the code viewer recognises
     * opens read-only, without a markdown parse and without a save token, so
     * the bytes on disk cannot be rewritten as prose. Anything else is still
     * refused — that is what stopped a `.ts` being opened as a note.
     */
    if (isEditableFile(resolved)) {
      this.clearCodeView();
      const opened = await this.openMarkdownPath(resolved);
      return { version: NOTO_WORKSPACE_VERSION, opened };
    }
    if (this.codeViewer() && isViewableCodeFile(resolved)) {
      const codeView = await this.loadCodeView(resolved);
      this.publishCodeView(codeView);
      if (this.folderRoot === null) await this.adoptFolder(path.dirname(resolved), false);
      await this.recent.remember(resolved);
      this.applyWindowTitle(resolved);
      this.logger.log('workspace_code_view_opened', { pathTag: pathTag(resolved), openCount: this.documents.size });
      return { version: NOTO_WORKSPACE_VERSION, codeView };
    }
    throw new Error(
      `Noto edits Markdown, and ${path.basename(resolved)} is not a Markdown file.`,
    );
  }

  /** Open a Markdown note the way openPath always has. */
  private async openMarkdownPath(resolved: string): Promise<FileTruthOpenReplyV1> {
    const existing = this.documents.get(resolved);
    if (existing) {
      this.activate(resolved);
      // Logged too, so every press on a row leaves a line saying which note
      // it brought forward, not only the presses that loaded one.
      this.logger.log('workspace_document_shown', { pathTag: pathTag(resolved), openCount: this.documents.size });
      return existing.opened;
    }

    // A second open of the same note while the first is still reading it (a
    // double click on a slow disk, a row and Quick Open together) waits for
    // the first. Each used to make its own store; the later one replaced the
    // earlier in the map, which was never closed and kept watching the file,
    // so the next save looked like another program's change.
    const inFlight = this.opening.get(resolved);
    if (inFlight) return inFlight;
    const loading = this.loadMarkdownPath(resolved);
    this.opening.set(resolved, loading);
    try {
      return await loading;
    } finally {
      this.opening.delete(resolved);
    }
  }

  /** Opens of a note that have not finished, by resolved path. */
  private readonly opening = new Map<string, Promise<FileTruthOpenReplyV1>>();

  private async loadMarkdownPath(resolved: string): Promise<FileTruthOpenReplyV1> {
    if (this.documents.size >= MAX_TABS) {
      throw new Error('Too many documents are open. Close one before opening another.');
    }

    const store = this.createStore();
    let opened: FileTruthOpenReplyV1;
    try {
      opened = await store.open(resolved);
    } catch (cause) {
      store.close();
      throw cause;
    }

    store.onExternalChange = (event) => {
      // Another program wrote the note; git may see it differently now.
      this.git.refresh();
      this.send(FILE_TRUTH_CHANNELS.externalChange, {
        version: 1,
        documentId: opened.document.documentId,
        kind: event.kind,
        saveToken: event.saveToken,
      });
    };

    this.activations += 1;
    this.documents.set(resolved, { store, opened, activatedAt: this.activations });
    this.activePath = resolved;
    if (this.folderRoot === null) await this.adoptFolder(path.dirname(resolved), false);
    await this.recent.remember(opened.path);
    this.logger.log('workspace_document_opened', {
      pathTag: pathTag(resolved),
      hasRecovery: opened.recovery !== null,
      openCount: this.documents.size,
    });
    this.publish(opened);
    this.publishTabs();
    this.applyWindowTitle(opened.path);
    return opened;
  }

  /** Read a non-Markdown file for the read-only viewer. Never writes. */
  private async loadCodeView(resolved: string): Promise<WorkspaceCodeViewV1> {
    const name = path.basename(resolved);
    const language = languageFor(name) ?? '';
    // A picture is shown as itself, read by the window from the asset
    // protocol; there is no text to send.
    if (isPictureFileName(name)) {
      return { path: resolved, name, language: 'image', content: '', truncated: false, notice: null, pageUrl: null };
    }
    try {
      const info = await stat(resolved);
      if (info.size > CODE_VIEW_MAX_BYTES) {
        return {
          path: resolved, name, language, content: '', truncated: false, pageUrl: null,
          notice: `This file is ${info.size.toLocaleString()} bytes, over the ${CODE_VIEW_MAX_BYTES.toLocaleString()}-byte preview limit.`,
        };
      }
      const raw = await readFile(resolved);
      const text = raw.toString('utf8');
      if (isProbablyBinary(text)) {
        return {
          path: resolved, name, language, content: '', truncated: false, pageUrl: null,
          notice: 'This looks like a binary file, so it is not shown as text.',
        };
      }
      const lines = text.split('\n');
      if (lines.length > CODE_VIEW_MAX_LINES) {
        const kept = lines.slice(0, CODE_VIEW_MAX_LINES).join('\n');
        return {
          path: resolved, name, language, content: kept, truncated: true, pageUrl: this.pageUrlFor(resolved),
          notice: `Showing the first ${CODE_VIEW_MAX_LINES.toLocaleString()} lines of ${lines.length.toLocaleString()}.`,
        };
      }
      return { path: resolved, name, language, content: text, truncated: false, notice: null, pageUrl: this.pageUrlFor(resolved) };
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : 'The file could not be read.';
      return {
        path: resolved, name, language, content: '', truncated: false, pageUrl: null,
        notice: reason,
      };
    }
  }

  private publishCodeView(codeView: WorkspaceCodeViewV1 | null): void {
    this.codeViewPath = codeView?.path ?? null;
    this.send(WORKSPACE_CHANNELS.codeViewChanged, {
      version: NOTO_WORKSPACE_VERSION,
      codeView,
    });
  }

  /** Hide the code viewer, if one is showing. */
  clearCodeView(): void {
    if (this.codeViewPath === null) return;
    this.publishCodeView(null);
  }


  /** Bring an already open document to the front. */
  activate(filePath: string): FileTruthOpenReplyV1 | null {
    const resolved = path.resolve(filePath);
    const document = this.documents.get(resolved);
    if (!document) return null;

    this.clearCodeView();
    this.activations += 1;
    document.activatedAt = this.activations;
    this.activePath = resolved;
    this.publish(document.opened);
    this.publishTabs();
    this.applyWindowTitle(resolved);
    // A successful bring-to-front is still a recent visit: File > Recent and
    // the empty-state list should agree with the strip along the bottom.
    void this.recent.remember(resolved).catch(() => {});
    return document.opened;
  }

  /**
   * Write a discarded note back where it was, when it is asked for again and
   * nothing has taken its place: a file made there since is never replaced.
   */
  private putBackDiscarded(resolved: string): Promise<void> {
    // One write per path at a time: Undo and a click on the row together
    // would otherwise both find the path free and the second would fail.
    const running = this.puttingBack.get(resolved);
    if (running) return running;
    const work = this.writeBackDiscarded(resolved).finally(() => this.puttingBack.delete(resolved));
    this.puttingBack.set(resolved, work);
    return work;
  }

  private async writeBackDiscarded(resolved: string): Promise<void> {
    const text = this.discarded.get(resolved);
    if (text === undefined) return;
    try {
      await access(resolved);
      // Something has taken the place since: it is never replaced.
      this.discarded.delete(resolved);
      return;
    } catch {
      // Still gone: written back below.
    }
    try {
      await mkdir(path.dirname(resolved), { recursive: true });
      await writeFile(resolved, text, { encoding: 'utf8', flag: 'wx' });
      this.discarded.delete(resolved);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
      // Made there in the moment between: the file there wins, as above.
      if (code === 'EEXIST') {
        this.discarded.delete(resolved);
        return;
      }
      // Kept for another try; the open goes on and says what it finds.
      this.logger.log('discarded_write_back_failed', { code });
    }
  }

  /**
   * Open the file closed most recently that still exists, Typora's Reopen
   * Closed File. Null when there is none, which the menu says nothing about:
   * the item simply does nothing, as Typora's does.
   */
  async reopenClosed(): Promise<FileTruthOpenReplyV1 | null> {
    while (this.closed.length > 0) {
      const candidate = this.closed.pop()!;
      try {
        await this.putBackDiscarded(candidate);
        await access(candidate);
      } catch {
        continue;
      }
      let opened: WorkspaceSessionOpenV1;
      try {
        opened = await this.openPath(candidate);
      } catch (cause) {
        // Still closed, so still offered the next time.
        this.closed.push(candidate);
        throw cause;
      }
      return 'codeView' in opened ? null : opened.opened;
    }
    return null;
  }

  /**
   * Close a document and release its store.
   *
   * The neighbour to the left becomes active, which is what every tabbed editor
   * does and what the eye expects. Closing the last tab leaves the empty state
   * rather than quitting, so an accidental close is not destructive.
   */
  close(filePath: string, options: { readonly remember?: boolean; readonly keep?: string } = {}): void {
    const resolved = path.resolve(filePath);
    const document = this.documents.get(resolved);
    if (!document) return;
    if (options.keep !== undefined) this.discarded.set(resolved, options.keep);

    const order = [...this.documents.keys()];
    const index = order.indexOf(resolved);
    document.store.close();
    this.documents.delete(resolved);
    // Remembered for Reopen Closed File, most recent last, each path once;
    // not a note the renderer let go of by itself.
    if (options.remember !== false) {
      this.closed = [...this.closed.filter((known) => known !== resolved), resolved].slice(-20);
    }

    // Only a close that changes what is in front says so. Closing a note
    // behind it, which the window now does on its own to keep a working set,
    // used to publish the note in front again as if it had just opened: the
    // window took back its original open reply and could raise a recovery
    // prompt that had long been answered.
    if (this.activePath === resolved) {
      const neighbour = order[index - 1] ?? order[index + 1] ?? null;
      this.activePath = neighbour && this.documents.has(neighbour) ? neighbour : null;
      const next = this.activePath ? this.documents.get(this.activePath) : null;
      if (next) {
        this.publish(next.opened);
        this.applyWindowTitle(next.opened.path);
      } else {
        this.publishClosed();
        this.applyEmptyTitle();
      }
    }
    this.logger.log('workspace_document_closed', { openCount: this.documents.size });
    this.publishTabs();
  }

  /** Release every store, for shutdown. */
  closeAll(): void {
    this.git.close();
    this.vaultWatcher.close();
    this.memory?.dispose();
    if (this.gutterTimer !== null) clearTimeout(this.gutterTimer);
    for (const document of this.documents.values()) document.store.close();
    this.documents.clear();
    this.activePath = null;
  }

  /** Ask the user for a file. Returns null when the dialog is dismissed. */
  async openWithDialog(): Promise<FileTruthOpenReplyV1 | null> {
    const window = this.getWindow();
    const result = window
      ? await dialog.showOpenDialog(window, this.openOptions())
      : await dialog.showOpenDialog(this.openOptions());
    if (result.canceled || result.filePaths.length === 0) return null;

    let last: FileTruthOpenReplyV1 | null = null;
    for (const filePath of result.filePaths) {
      const opened = await this.openPath(filePath);
      if (!('codeView' in opened)) last = opened.opened;
    }
    return last;
  }

  /**
   * Ask the user for a folder to show in the sidebar.
   *
   * The chosen folder becomes the boundary for every later listing, so a
   * dismissed dialog leaves the previous one in place rather than clearing it.
   */
  async openFolderWithDialog(): Promise<WorkspaceFolderEventV1> {
    const window = this.getWindow();
    const options = {
      title: 'Open a folder',
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
    };
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return this.folderEvent();

    return this.adoptFolder(path.resolve(result.filePaths[0]));
  }

  /**
   * Switch to a folder already known to be one, without the dialog.
   *
   * The recent list is the caller, and it only ever names a folder this app
   * opened before. It is still resolved and checked, because a folder can be
   * renamed or removed between one launch and the next and the honest answer
   * then is to leave the current one alone.
   */
  async openFolderPath(target: string, chosen = true): Promise<WorkspaceFolderEventV1> {
    const resolved = path.resolve(target);
    try {
      if (!(await stat(resolved)).isDirectory()) return this.folderEvent();
    } catch {
      // Gone since it was last opened. Forgetting it is the recent list's job.
      await this.recentFolders?.forget(resolved);
      return this.folderEvent();
    }
    return this.adoptFolder(resolved, chosen);
  }

  private async adoptFolder(root: string, chosen = true): Promise<WorkspaceFolderEventV1> {
    this.folderRoot = root;
    // Moves gathered in the last folder are that folder's: none follows into this one.
    if (this.pendingTimer !== null) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    this.pendingMoves = [];
    this.relinked = null;
    this.folderChosen = chosen;
    if (this.memory) {
      const memory = this.memory;
      void realpath(root).then((real) => { if (this.folderRoot === root) memory.setFolder(real); }, () => memory.setFolder(null));
    }
    // A new folder invalidates the old index rather than serving it stale.
    this.indexCache = null;
    this.tagIndexCache = null;
    this.listed.clear();
    this.vaultWatcher.open(root);
    // Not awaited: a status is a background read, and the folder shows without it.
    void this.git.open(root);
    await this.recentFolders?.remember(root);
    this.logger.log('workspace_folder_opened', {});
    const event = this.folderEvent();
    this.send(WORKSPACE_CHANNELS.folderChanged, event);
    return event;
  }

  /**
   * Draw the menu for a row of the file tree.
   *
   * The renderer names the row; everything the menu does runs here, where the
   * filesystem is. The path is resolved through any symlink and checked
   * against the open folder first, because a renderer naming a path is a
   * renderer asking about somewhere, and only somewhere inside the folder the
   * reader opened is an answerable question.
   */
  async treeMenu(target: string, kind: 'file' | 'directory', also: readonly string[] = []): Promise<WorkspaceTreeMenuReplyV1> {
    const window = this.getWindow();
    const root = this.folderRoot;
    if (!window || root === null) return { version: NOTO_WORKSPACE_VERSION, accepted: false };

    let real: string;
    let realRoot: string;
    try {
      real = await realpath(path.resolve(target));
      realRoot = await realpath(root);
    } catch {
      return { version: NOTO_WORKSPACE_VERSION, accepted: false };
    }
    if (!isInside(realRoot, real)) {
      this.logger.log('tree_menu_refused', {});
      return { version: NOTO_WORKSPACE_VERSION, accepted: false };
    }

    // The open folder's own row: its info and what can be made in it, and nothing that would remove it.
    if (real === realRoot) {
      const own = buildVaultRowMenu(real, {
        newNote: (target) => { void this.newFile(target).catch(() => {}); },
        // Named as the window names the folder: the vault's row is drawn under that name, not under its real path.
        newFolder: () => this.send(WORKSPACE_CHANNELS.renameRow, { version: NOTO_WORKSPACE_VERSION, path: root, intent: 'new-folder' }),
        info: () => this.send(WORKSPACE_CHANNELS.showFolderInfo, { version: NOTO_WORKSPACE_VERSION, path: path.resolve(target) }),
        reveal: (target) => shell.showItemInFolder(target),
        copyPath: (target) => clipboard.writeText(target),
      });
      setImmediate(() => Menu.buildFromTemplate(own).popup({ window }));
      return { version: NOTO_WORKSPACE_VERSION, accepted: true };
    }

    // Several rows chosen together: one menu for all of them, each checked as the one pressed was.
    if (also.length > 0) {
      const chosen = [real];
      for (const other of also) {
        const resolved = await realpath(path.resolve(other)).catch(() => null);
        if (resolved && resolved !== realRoot && isInside(realRoot, resolved) && !chosen.includes(resolved)) chosen.push(resolved);
      }
      // A row inside a chosen folder goes with the folder.
      const top = chosen.filter((entry) => !chosen.some((other) => other !== entry && isInside(other, entry)));
      if (top.length > 1) {
        const many = buildSelectionMenu(top.length, {
          move: () => { void this.moveManyWithDialog(top); },
          trash: () => { void this.confirmTrashMany(top); },
          copyPaths: () => clipboard.writeText(top.join('\n')),
        });
        setImmediate(() => Menu.buildFromTemplate(many).popup({ window }));
        return { version: NOTO_WORKSPACE_VERSION, accepted: true };
      }
    }

    const items = buildTreeRowMenu(real, kind, {
      open: (target) => { void this.openPath(target).catch(() => {}); },
      // Opened first, so the pane has the note to be about; then the window shows it.
      info: (chosen) => {
        // A folder is not opened: the pane turns to it, and turns back when a note is chosen.
        // It is named as the window named it, which may reach the folder through a link.
        if (kind === 'directory') {
          this.send(WORKSPACE_CHANNELS.showFolderInfo, { version: NOTO_WORKSPACE_VERSION, path: path.resolve(target) });
          return;
        }
        void this.openPath(chosen).then(() => {
          this.send(WORKSPACE_CHANNELS.menuCommand, { version: NOTO_WORKSPACE_VERSION, command: 'show-note-info' });
        }).catch(() => {});
      },
      // The directory has already been resolved and checked against the open
      // folder above, so the note goes where the reader pressed and nowhere
      // else.
      newNote: (target) => { void this.newFile(target).catch(() => {}); },
      newFolder: (target) => this.send(WORKSPACE_CHANNELS.renameRow, {
        version: NOTO_WORKSPACE_VERSION, path: target, intent: 'new-folder',
      }),
      // The field belongs on the row, so main asks the renderer for the name
      // rather than inventing a dialog for it.
      rename: (target) => this.send(WORKSPACE_CHANNELS.renameRow, {
        version: NOTO_WORKSPACE_VERSION, path: target, intent: 'rename',
      }),
      duplicate: (target) => { void this.manageEntry({ action: 'duplicate', target, name: null }); },
      move: (target) => { void this.manageEntry({ action: 'move', target, name: null }); },
      trash: (target, kind) => { void this.confirmTrash(target, kind); },
      reveal: (target) => shell.showItemInFolder(target),
      copyPath: (target) => clipboard.writeText(target),
      // Named as the window named it, as Get Info names a folder, so the tree finds its own row.
      ...(kind === 'directory' ? {
        privacy: await this.folderPrivacy(real),
        focus: () => this.send(WORKSPACE_CHANNELS.focusFolder, { version: NOTO_WORKSPACE_VERSION, path: path.resolve(target) }),
      } : {}),
    });
    setImmediate(() => Menu.buildFromTemplate(items).popup({ window }));
    return { version: NOTO_WORKSPACE_VERSION, accepted: true };
  }


  /**
   * A folder's privacy in a folder that keeps memory, for its menu: the level
   * it has now, and a way to set it in `.noto/access.yaml`. Undefined for the
   * folder itself, outside memory, or when the file cannot be read.
   */
  private async folderPrivacy(real: string): Promise<TreeRowActions['privacy']> {
    const root = this.memory?.folder() ?? null;
    if (root === null || !(await stat(path.join(root, '.noto')).then(() => true, () => false))) return undefined;
    const rel = insideFolder(root, real);
    if (rel === null) return undefined;
    try {
      const { level } = folderSensitivity(root, rel);
      return {
        level,
        set: (next) => {
          try {
            setFolderSensitivity(root, rel, next);
            this.logger.log('memory_privacy_set', { level: next });
            this.send(WORKSPACE_CHANNELS.memoryChanged, { version: NOTO_WORKSPACE_VERSION });
          } catch (error) {
            this.logger.log('memory_privacy_not_set', { level: next });
            // The policy says why in words for the person: which part to change by hand.
            const window = this.getWindow();
            if (window) {
              void dialog.showMessageBox(window, {
                type: 'warning', buttons: ['OK'],
                message: `"${path.basename(real)}" was left as it was.`,
                detail: (error as Error).message,
              });
            }
          }
        },
      };
    } catch {
      // A dot folder, or a name the policy cannot hold: no Privacy for it.
      return undefined;
    }
  }

  /**
   * Rename, duplicate, trash, or make a folder.
   *
   * One method because all four share the part that matters: the target is
   * resolved through every symbolic link and checked against the open folder at
   * the moment the action runs, not when the menu was built. A row can go stale
   * between the two, and acting on a stale row is how a delete lands somewhere
   * nobody meant.
   *
   * The renderer sends a name, never a path. Main joins it to a parent it
   * resolved itself, so there is no string from outside anywhere in the
   * destination.
   */
  async manageEntry(request: {
    action: WorkspaceEntryActionV1;
    target: string;
    name: string | null;
    /** Only `move-into` has one; the callers inside main leave it out. */
    destination?: string | null;
  }): Promise<WorkspaceEntryReplyV1> {
    // The open folder itself is a place to make things in, though never one to rename, move or trash.
    const makes = request.action === 'new-folder' || request.action === 'new-note';
    const real = await this.inRoot(request.target, makes);
    if (real === null) {
      this.logger.log('entry_action_refused', { action: request.action, reason: 'outside-root' });
      return this.refuse(this.folderRoot === null ? 'no-folder' : 'outside-root');
    }

    if (request.action === 'rename') return this.renameEntry(real, request.name);
    if (request.action === 'duplicate') return this.duplicateEntry(real);
    if (request.action === 'new-folder') return this.newFolder(real, request.name);
    if (request.action === 'new-note') return this.newNote(real, request.name);
    if (request.action === 'move') return this.moveEntry(real);
    if (request.action === 'move-into') return this.moveInto(real, request.destination ?? null);
    return this.trashEntry(real);
  }

  /**
   * Ask before moving something to the trash.
   *
   * The one action here that cannot be undone from inside the app, so it is
   * the one that asks. A message box rather than something in the page because
   * it must not be dismissible by a stray keystroke aimed at the document.
   */
  /** Loaded notes with unsaved changes, as the renderer last reported them. */
  private unsavedPaths: readonly string[] = [];

  setUnsavedPaths(paths: readonly string[]): void {
    this.unsavedPaths = paths;
  }

  private async confirmTrash(target: string, kind: 'file' | 'directory'): Promise<void> {
    const window = this.getWindow();
    if (!window) return;
    const name = path.basename(target);
    // Trashing closes the notes it takes with it, edits and all, so the
    // question says so when any of them has edits nobody saved.
    const losing = this.unsavedPaths.filter((open) => open === target || isInside(target, open)).length;
    // What would be left leading nowhere, said before it is: links do not follow a note into the trash.
    const realRoot = this.folderRoot === null ? null : await realpath(this.folderRoot).catch(() => null);
    const into = realRoot === null ? { notes: 0, links: 0 } : await linksInto(realRoot, target, this.linkSources()).catch(() => ({ notes: 0, links: 0 }));
    const linked = into.notes === 0 ? ''
      : ` ${into.notes === 1 ? 'One note links' : `${into.notes} notes link`} to ${kind === 'directory' ? 'what is in it' : 'it'}; ${into.links === 1 ? 'that link' : 'those links'} will lead nowhere until it is put back.`;
    const answer = await dialog.showMessageBox(window, {
      type: 'warning',
      buttons: [trashLabel(process.platform), 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: kind === 'directory'
        ? `Move the folder "${name}" and everything in it to the trash?`
        : `Move "${name}" to the trash?`,
      detail: (losing === 0
        ? 'You can put it back from there.'
        : kind === 'file'
          ? 'It has unsaved changes, which are lost: the trash keeps only what was saved.'
          : `${losing === 1 ? 'A note' : `${losing} notes`} in it ${losing === 1 ? 'has' : 'have'} unsaved changes, which are lost: the trash keeps only what was saved.`) + linked,
    });
    if (answer.response !== 0) return;
    await this.manageEntry({ action: 'trash', target, name: null });
  }

  /**
   * Move several rows to one folder chosen in the system's dialog, each checked
   * as one row is; their links follow in one pass. What could not go is said
   * once, with why.
   */
  private async moveManyWithDialog(reals: readonly string[]): Promise<void> {
    const window = this.getWindow();
    if (!window || reals.length === 0) return;
    const chosen = await dialog.showOpenDialog(window, {
      title: `Move ${reals.length} items to`,
      defaultPath: path.dirname(reals[0]!),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (chosen.canceled || chosen.filePaths.length === 0) return;
    const destination = await this.inRoot(chosen.filePaths[0]!, true);
    if (destination === null) return;
    const left: string[] = [];
    for (const real of reals) {
      const reply = await this.moveInto(real, destination);
      if (!reply.done) left.push(path.basename(real));
    }
    this.logger.log('entries_moved', { moved: reals.length - left.length, left: left.length });
    if (left.length > 0) {
      await dialog.showMessageBox(window, {
        type: 'info',
        message: `${left.length === 1 ? 'One item' : `${left.length} items`} stayed where ${left.length === 1 ? 'it was' : 'they were'}.`,
        detail: `${left.slice(0, 6).join(', ')}${left.length > 6 ? ', and more' : ''}: the name is taken there, a note has unsaved changes, or a folder would go inside itself.`,
      });
    }
  }

  /** Ask once before moving several rows to the trash, saying what is lost and what would lead nowhere. */
  private async confirmTrashMany(reals: readonly string[]): Promise<void> {
    const window = this.getWindow();
    if (!window || reals.length === 0) return;
    const losing = this.unsavedPaths.filter((open) => reals.some((real) => open === real || isInside(real, open))).length;
    const realRoot = this.folderRoot === null ? null : await realpath(this.folderRoot).catch(() => null);
    const into = realRoot === null ? { notes: 0, links: 0 } : await linksInto(realRoot, reals, this.linkSources()).catch(() => ({ notes: 0, links: 0 }));
    const parts = [losing === 0 ? 'You can put them back from there.'
      : `${losing === 1 ? 'A note' : `${losing} notes`} among them ${losing === 1 ? 'has' : 'have'} unsaved changes, which are lost.`];
    if (into.notes > 0) parts.push(`${into.notes === 1 ? 'One note links' : `${into.notes} notes link`} to them; ${into.links === 1 ? 'that link' : 'those links'} will lead nowhere until they are put back.`);
    const answer = await dialog.showMessageBox(window, {
      type: 'warning',
      buttons: [`Move ${reals.length} Items to ${trashLabel(process.platform).replace(/^Move to /, '')}`, 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `Move ${reals.length} items to the trash?`,
      detail: parts.join(' '),
    });
    if (answer.response !== 0) return;
    for (const real of reals) await this.manageEntry({ action: 'trash', target: real, name: null });
  }

  /**
   * A note whose history may be read: one inside the open folder, or one the
   * reader opened on its own, with no folder around it. Null for anything else.
   */
  private async readableNote(target: string): Promise<string | null> {
    const inside = await this.inRoot(target);
    if (inside !== null) return inside;
    const resolved = path.resolve(target);
    if (!this.documents.has(resolved)) return null;
    return realpath(resolved).catch(() => null);
  }

  /** The links written after the last move, to take back while nothing has changed them since; `pass` names it to Undo. */
  private relinked: { root: string; pass: number; notes: readonly RelinkNote[] } | null = null;
  private relinkPass = 0;
  /** One move's links after another's, never two at once over the same notes. */
  private relinking: Promise<void> = Promise.resolve();
  /** Moves made in a burst (several rows dropped at once), gathered into one pass, one notice and one Undo. */
  private pendingMoves: { from: string; to: string }[] = [];
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;

  /** The folder's index, when its memory is open, to name the notes worth reading for a move. */
  private linkSources(): RelinkSources | undefined {
    const memory = this.memory;
    return memory ? (words) => memory.linkSources(words) : undefined;
  }

  /** Real paths of the notes with unsaved edits in the window: never written under. */
  private async busyReal(): Promise<Set<string>> {
    return new Set(await Promise.all(this.unsavedPaths.map((open) => realpath(open).catch(() => open))));
  }

  /**
   * Write again the links a move broke (`relink-moves.ts`), and say so with a
   * way back. Moves that come within `RELINK_SETTLE_MS` of each other are one
   * pass; a row moved and moved again is one move, from where it was first.
   */
  private followLinks(moves: readonly { from: string; to: string }[]): void {
    for (const move of moves) {
      // Moved again: one move, from where it was first.
      const earlier = this.pendingMoves.find((pending) => pending.to === move.from);
      if (earlier) { earlier.to = move.to; continue; }
      // Moved from inside a folder that just moved: from where it was before the folder went.
      const inside = this.pendingMoves.find((pending) => isInside(pending.to, move.from));
      this.pendingMoves.push(inside ? { from: path.join(inside.from, path.relative(inside.to, move.from)), to: move.to } : { ...move });
    }
    if (this.pendingTimer !== null) clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => this.flushMoves(), RELINK_SETTLE_MS);
  }

  private flushMoves(): void {
    if (this.pendingTimer !== null) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    const moves = this.pendingMoves.filter((move) => move.from !== move.to);
    this.pendingMoves = [];
    if (moves.length === 0) return;
    this.relinking = this.relinking.then(async () => {
      const root = this.folderRoot;
      if (root === null) return;
      const realRoot = await realpath(root).catch(() => null);
      if (realRoot === null) return;
      const started = Date.now();
      const plan = await planRelink(realRoot, moves, await this.busyReal(), this.linkSources());
      const outcome = await applyRelink(realRoot, plan);
      const pass = ++this.relinkPass;
      // A pass that wrote nothing leaves the last one's Undo as it was.
      if (outcome.written.length > 0) this.relinked = { root: realRoot, pass, notes: outcome.written };
      const links = outcome.written.reduce((sum, note) => sum + note.links, 0);
      const held = plan.busy.length;
      const left = outcome.changed.length;
      this.logger.log('links_followed', { notes: outcome.written.length, links, held, left, ms: Date.now() - started });
      if (outcome.written.length > 0 || held > 0 || left > 0) {
        this.send(WORKSPACE_CHANNELS.linksFollowed, {
          version: NOTO_WORKSPACE_VERSION, pass: outcome.written.length > 0 ? pass : 0, notes: outcome.written.length, links, held, left,
        });
      }
    }).catch((error: unknown) => {
      this.logger.log('links_follow_failed', { reason: (error as Error).message });
    });
  }

  /**
   * Take back the links pass `pass` wrote, wherever nothing has changed them
   * since. Only the last pass that wrote anything can be: the notice for an
   * older one has nothing left to take back. In the same queue as the passes,
   * so it never writes a note a pass is writing.
   */
  async undoLinks(pass: number): Promise<WorkspaceUndoLinksReplyV1> {
    const nothing = { version: NOTO_WORKSPACE_VERSION, restored: 0, kept: 0 } as const;
    let reply: WorkspaceUndoLinksReplyV1 = nothing;
    this.relinking = this.relinking.then(async () => {
      const last = this.relinked;
      if (last === null || last.pass !== pass || last.root !== await realpath(this.folderRoot ?? '').catch(() => null)) return;
      this.relinked = null;
      const { restored, kept } = await undoRelink(last.root, last.notes);
      this.logger.log('links_follow_undone', { restored, kept });
      reply = { version: NOTO_WORKSPACE_VERSION, restored, kept };
    }).catch(() => {});
    await this.relinking;
    return reply;
  }

  /** A folder whose info may be read: the open one, or one inside it, by its real path. Null for anything else. */
  private async readableFolder(target: string): Promise<string | null> {
    const real = await this.inRoot(target, true);
    if (real === null) return null;
    return (await stat(real).catch(() => null))?.isDirectory() ? real : null;
  }

  /** The real path, if it is inside the open folder. Null for anything else. */
  private async inRoot(target: string, allowRoot = false): Promise<string | null> {
    const root = this.folderRoot;
    if (root === null) return null;
    try {
      const real = await realpath(path.resolve(target));
      const realRoot = await realpath(root);
      if (!isInside(realRoot, real)) return null;
      // The root itself is not a row, and renaming or trashing the folder the
      // window is showing is not something a row menu should be able to do.
      // It is a perfectly good destination for a move, though.
      return allowRoot || real !== realRoot ? real : null;
    } catch {
      return null;
    }
  }

  private refuse(reason: WorkspaceEntryRefusalV1): WorkspaceEntryReplyV1 {
    return { version: NOTO_WORKSPACE_VERSION, done: false, reason };
  }

  /**
   * Something in the folder was made, moved or removed by Noto itself. The
   * tree re-lists at once, which marks the new path as listed, and the watcher
   * then judged the same change not structural; Quick Open and wiki links kept
   * answering without a new note or a duplicate until something else moved.
   */
  private invalidateFolderCaches(): void {
    this.indexCache = null;
    this.tagIndexCache = null;
    this.indexGeneration += 1;
  }

  private done(target: string): WorkspaceEntryReplyV1 {
    this.invalidateFolderCaches();
    this.send(WORKSPACE_CHANNELS.treeChanged, { version: NOTO_WORKSPACE_VERSION });
    this.git.refresh();
    return { version: NOTO_WORKSPACE_VERSION, done: true, path: target };
  }

  private async renameEntry(real: string, typed: string | null): Promise<WorkspaceEntryReplyV1> {
    if (!isEntryName(typed)) return this.refuse('bad-name');
    // A leading dot hides an entry from the tree, so a rename to `.draft`
    // would make the note vanish exactly as a lost one does.
    if (typed.startsWith('.')) return this.refuse('bad-name');
    const parent = path.dirname(real);
    const current = path.basename(real);
    const isDirectory = (await stat(real)).isDirectory();
    // A note renamed to something without an extension it can be opened by
    // would vanish from a tree that lists only those, so it keeps the one it had.
    const showCode = this.codeViewer();
    const name = isDirectory ? typed : renamedFileName(typed, current, (extension) =>
      isEditableFile(`x${extension}`) || (showCode && isViewableCodeFile(`x${extension}`)));
    if (name === current) return this.done(real);

    const destination = path.join(parent, name);
    if (await this.occupied(destination, real)) return this.refuse('exists');
    if (this.busyUnder(real)) return this.refuse('busy');

    try {
      // A pass still writing the last move's links reads the folder as it was: let it finish first.
      await this.relinking;
      await rename(real, destination);
    } catch {
      return this.refuse('failed');
    }
    await this.followMove(real, destination);
    this.logger.log('entry_renamed', { directory: isDirectory });
    return this.done(destination);
  }

  /**
   * Move a file or folder somewhere else in the vault.
   *
   * The destination is chosen with the system's folder dialog, and then checked
   * against the open folder like every other path: the dialog can reach the
   * whole disk and only the part inside the vault is a place this may write.
   *
   * A folder cannot be moved into itself or into anything under it, which is
   * the one move that would leave a piece of the tree pointing at nothing.
   * `isInside` answers both, since it is true for a folder and itself.
   */
  /**
   * Move something into a folder the reader dragged it onto.
   *
   * The same checks the dialog's move makes, and one more: a drop back into
   * the folder something already lives in is not a refusal, it is nothing,
   * which is what a short drag usually means.
   */
  private async moveInto(real: string, destination: string | null): Promise<WorkspaceEntryReplyV1> {
    if (destination === null) return this.refuse('failed');
    const folder = await this.inRoot(destination, true);
    if (folder === null) return this.refuse('outside-root');
    if (folder === real || isInside(real, folder)) return this.refuse('into-itself');

    const target = path.join(folder, path.basename(real));
    if (target === real) return this.done(real);
    if (await this.occupied(target, real)) return this.refuse('exists');
    if (this.busyUnder(real)) return this.refuse('busy');

    try {
      // A pass still writing the last move's links reads the folder as it was: let it finish first.
      await this.relinking;
      await rename(real, target);
    } catch {
      return this.refuse('failed');
    }
    await this.followMove(real, target);
    this.logger.log('entry_moved', { by: 'drag' });
    return this.done(target);
  }

  private async moveEntry(real: string): Promise<WorkspaceEntryReplyV1> {
    const window = this.getWindow();
    const options = {
      title: 'Move to',
      defaultPath: path.dirname(real),
      properties: ['openDirectory' as const, 'createDirectory' as const],
    };
    const chosen = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    if (chosen.canceled || chosen.filePaths.length === 0) return this.done(real);

    const destination = await this.inRoot(chosen.filePaths[0], true);
    if (destination === null) return this.refuse('outside-root');
    if (isInside(real, destination)) return this.refuse('into-itself');

    const target = path.join(destination, path.basename(real));
    if (target === real) return this.done(real);
    if (await this.occupied(target, real)) return this.refuse('exists');
    if (this.busyUnder(real)) return this.refuse('busy');

    try {
      // A pass still writing the last move's links reads the folder as it was: let it finish first.
      await this.relinking;
      await rename(real, target);
    } catch {
      return this.refuse('failed');
    }
    await this.followMove(real, target);
    this.logger.log('entry_moved', {});
    return this.done(target);
  }

  private async duplicateEntry(real: string): Promise<WorkspaceEntryReplyV1> {
    const parent = path.dirname(real);
    let taken: Set<string>;
    try {
      taken = new Set(await readdir(parent));
    } catch {
      return this.refuse('failed');
    }
    const destination = path.join(parent, duplicateName(path.basename(real), taken));
    try {
      // Recursive so a folder brings what is in it, and `force: false` so a
      // name that appeared between the listing and now is an error, not a
      // silent overwrite.
      await cp(real, destination, { recursive: true, force: false, errorOnExist: true });
    } catch {
      return this.refuse('failed');
    }
    this.logger.log('entry_duplicated', {});
    return this.done(destination);
  }

  private async newFolder(real: string, typed: string | null): Promise<WorkspaceEntryReplyV1> {
    // A leading dot hides a folder from the tree, as it does a renamed note.
    if (!isEntryName(typed) || typed.startsWith('.')) return this.refuse('bad-name');
    let inside = real;
    try {
      if (!(await stat(real)).isDirectory()) inside = path.dirname(real);
    } catch {
      return this.refuse('failed');
    }
    const destination = path.join(inside, typed);
    try {
      // Not recursive: this makes one folder, and a name that already exists
      // is an answer rather than something to quietly accept.
      await mkdir(destination);
    } catch (cause) {
      return this.refuse((cause as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'failed');
    }
    this.logger.log('folder_created', {});
    return this.done(destination);
  }

  /**
   * Make an empty note under the name the reader typed.
   *
   * What Quick Open makes from a name nothing matched, and then opens as it
   * opens any note it found. The name gets `.md` unless it already ends in an
   * extension Noto opens, by the rule a rename uses, so `ideas` and
   * `Meeting 3.5` become notes the tree can show. A name already taken is an
   * answer, never an overwrite.
   */
  private async newNote(real: string, typed: string | null): Promise<WorkspaceEntryReplyV1> {
    if (!isEntryName(typed) || typed.startsWith('.')) return this.refuse('bad-name');
    const name = renamedFileName(typed, 'Untitled.md', (extension) => isEditableFile(`x${extension}`));
    if (!isEntryName(name)) return this.refuse('bad-name');
    let inside = real;
    try {
      if (!(await stat(real)).isDirectory()) inside = path.dirname(real);
    } catch {
      return this.refuse('failed');
    }
    const target = path.join(inside, name);
    try {
      await writeFile(target, '', { encoding: 'utf8', flag: 'wx' });
    } catch (cause) {
      return this.refuse((cause as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'failed');
    }
    this.logger.log('workspace_note_created', { pathTag: pathTag(target) });
    return this.done(target);
  }

  /**
   * Move to the system trash, never delete.
   *
   * `shell.trashItem` and no fallback. A permanent delete offered when the
   * trash is unavailable, which is what Typora does, turns the one action with
   * no undo into the one the reader reaches for when they are already
   * frustrated that the first attempt failed.
   */
  private async trashEntry(real: string): Promise<WorkspaceEntryReplyV1> {
    if (this.busyUnder(real)) return this.refuse('busy');
    try {
      await shell.trashItem(real);
    } catch {
      this.logger.log('entry_trash_failed', {});
      return this.refuse('trash-failed');
    }
    // Anything open from under it has no file any more, so its tab goes.
    for (const openPath of [...this.documents.keys()]) {
      if (openPath === real || isInside(real, openPath)) this.close(openPath);
    }
    this.logger.log('entry_trashed', {});
    return this.done(real);
  }

  /** Whether anything open under `real` is mid-save or holding recovery evidence. */
  private busyUnder(real: string): boolean {
    for (const [openPath, document] of this.documents) {
      if (openPath !== real && !isInside(real, openPath)) continue;
      if (document.store.busy) return true;
    }
    return false;
  }

  /**
   * Whether something already stands at `destination` that is not `source`.
   *
   * A case-only rename on a case-insensitive filesystem finds the source
   * itself standing at the destination, which is not a collision, so the two
   * are compared by the filesystem object they name rather than by their paths.
   */
  private async occupied(destination: string, source: string): Promise<boolean> {
    try {
      const [there, here] = await Promise.all([stat(destination), stat(source)]);
      return !(there.dev === here.dev && there.ino === here.ino);
    } catch {
      return false;
    }
  }

  /**
   * Re-point every open document that lived under a path that just moved.
   *
   * The map is rebuilt in order rather than having entries deleted and
   * re-inserted, because insertion order decides which neighbour `close` falls
   * back to and reordering it would move the reader to a different tab.
   *
   * The open reply moves with the store. It is what bringing the note forward
   * again hands back and what the window title is read from, so leaving it at
   * the old path kept a renamed note called by its old name in the title bar.
   */
  private async followMove(from: string, to: string): Promise<void> {
    // The links that reached it by its old place follow it, after the move has answered.
    this.followLinks([{ from, to }]);
    const moved = [...this.documents.keys()].filter((openPath) => openPath === from || isInside(from, openPath));
    if (moved.length === 0) return;

    const rebuilt = new Map<string, OpenDocument>();
    let activeMoved = false;
    for (const [openPath, document] of this.documents) {
      if (!moved.includes(openPath)) {
        rebuilt.set(openPath, document);
        continue;
      }
      const next = openPath === from ? to : path.join(to, path.relative(from, openPath));
      document.store.adoptPath(next);
      rebuilt.set(next, { ...document, opened: { ...document.opened, path: next } });
      if (this.activePath === openPath) {
        this.activePath = next;
        activeMoved = true;
      }
    }
    this.documents.clear();
    for (const [openPath, document] of rebuilt) this.documents.set(openPath, document);
    if (activeMoved && this.activePath !== null) this.applyWindowTitle(this.activePath);
    this.publishTabs();
    await this.recent.remember(this.activePath ?? to).catch(() => {});
  }

  /**
   * Write out the document as Noto draws it: a page, or a printed page.
   *
   * These two come from the renderer rather than from Pandoc because what they
   * are for is how the note looks, which Pandoc has never seen. The markup
   * arrives already serialized; main adds the stylesheet, chooses the file and,
   * for a PDF, prints it in a window nobody sees.
   */
  async exportRendered(request: {
    target: WorkspaceExportKindV1;
    html: string | null;
    title: string;
    dirty: boolean;
  }): Promise<WorkspaceExportReplyV1> {
    const note = this.activePath;
    if (note === null) return { version: NOTO_WORKSPACE_VERSION, exported: false, reason: 'no-document' };

    if (needsPandoc(request.target)) {
      const outcome = await this.exportThroughPandoc(request.target, request.dirty);
      return outcome.exported
        ? { version: NOTO_WORKSPACE_VERSION, exported: true, path: outcome.path }
        : outcome.reason === 'unsafe-images' && outcome.detail
          ? { version: NOTO_WORKSPACE_VERSION, exported: false, reason: outcome.reason, detail: outcome.detail }
          : { version: NOTO_WORKSPACE_VERSION, exported: false, reason: outcome.reason };
    }
    if (request.html === null) {
      return { version: NOTO_WORKSPACE_VERSION, exported: false, reason: 'failed' };
    }

    const extension = request.target === 'pdf' ? 'pdf' : 'html';
    const destination = await this.chooseDestination(
      `${request.title}.${extension}`,
      extension === 'pdf' ? 'PDF' : 'Web page',
      extension,
    );
    if (destination === null) return { version: NOTO_WORKSPACE_VERSION, exported: false, reason: 'cancelled' };

    // The pictures travel inside the file. The addresses in the markdown are
    // relative to the note, which is right in the note and wrong everywhere
    // else, and a PDF is printed from a temporary directory where a relative
    // address resolves to nothing at all.
    const body = await inlineImages(request.html, {
      noteDirectory: path.dirname(note),
      read: readResolvedAsset,
      // Export reads the same files the asset protocol would serve: inside a
      // session root, after every symbolic link in the path has been followed.
      resolve: (absolute) => resolveAssetPath(absolute, { roots: this.imageRoots(), realpath }),
    });
    const page = standaloneHtml({
      title: request.title,
      body,
      styled: request.target !== 'html-plain',
    });

    try {
      if (request.target === 'html' || request.target === 'html-plain') {
        await writeFile(destination, page, 'utf8');
      } else {
        await this.printPage(page, destination);
      }
    } catch (cause) {
      this.logger.log('export_failed', {
        target: request.target,
        code: cause instanceof Error ? cause.message.split(':', 1)[0] : 'EXPORT_FAILED',
      });
      return { version: NOTO_WORKSPACE_VERSION, exported: false, reason: 'failed' };
    }
    this.logger.log('exported', { target: request.target });
    return { version: NOTO_WORKSPACE_VERSION, exported: true, path: destination };
  }

  /**
   * Print a page to PDF in a window that is never shown.
   *
   * The page is written to a temporary file and loaded from it rather than
   * handed over as a data URL: a whole document of markup makes a URL megabytes
   * long, and every layer between here and Chromium has its own opinion about
   * how long a URL may be.
   *
   * The window has no preload and no node integration. It is rendering markup
   * built from the reader's own note, which is not hostile, but a window with
   * nothing in it cannot be made to do anything either way.
   */
  private async printPage(page: string, destination: string): Promise<void> {
    const scratch = path.join(tmpdir(), `noto-export-${randomUUID()}.html`);
    const printer = new BrowserWindow({
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        javascript: false,
        webSecurity: true,
      },
    });
    try {
      await writeFile(scratch, page, 'utf8');
      await printer.loadFile(scratch);
      const pdf = await printer.webContents.printToPDF({
        printBackground: true,
        // A4 with the margins a document is read with rather than the browser's
        // own, which leaves a printed note swimming in white.
        pageSize: 'A4',
        margins: { top: 0.6, bottom: 0.6, left: 0.7, right: 0.7 },
      });
      await writeFile(destination, pdf);
    } finally {
      printer.destroy();
      await rm(scratch, { force: true }).catch(() => {});
    }
  }

  /** A save dialog for an exported file, which is never a note. */
  private async chooseDestination(name: string, filterName: string, extension: string): Promise<string | null> {
    const window = this.getWindow();
    const options = {
      title: 'Export',
      defaultPath: this.folderRoot ? path.join(this.folderRoot, name) : name,
      filters: [{ name: filterName, extensions: [extension] }],
    };
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options);
    return result.canceled || !result.filePath ? null : result.filePath;
  }

  /**
   * Convert the note in front into a document format, through Pandoc.
   *
   * The file on disk is what is converted, not the screen, so a note with
   * unsaved changes is refused rather than quietly exported at its last saved
   * version: that is the kind of wrong nobody notices until after they have
   * sent it to somebody. `dirty` comes from the renderer, which is where the
   * knowledge of unsaved work lives.
   */
  async exportThroughPandoc(target: ExportTarget, dirty: boolean): Promise<ExportOutcome> {
    const outcome = await exportThroughPandoc(target, {
      notePath: this.activePath,
      dirty,
      choose: (suggested) => this.chooseDestination(
        suggested, exportShape(target).label, exportShape(target).extension,
      ),
      findPandoc: () => findPandoc(),
      run: runPandoc,
      images: {
        roots: this.imageRoots(),
        remoteImages: this.remoteImages(),
        resolve: (absolute) => resolveAssetPath(absolute, { roots: this.imageRoots(), realpath }),
        exists: (absolute) => lstat(absolute).then(() => true, () => false),
        read: readResolvedAsset,
      },
    });
    this.logger.log(outcome.exported ? 'exported' : 'export_refused',
      { target, reason: outcome.exported ? 'ok' : outcome.reason });
    return outcome;
  }

  /**
   * Convert a document that is not markdown and open the result.
   *
   * The note lands in the open folder, so it is in the vault and visible in the
   * tree the moment it arrives, rather than beside a file the reader picked
   * from somewhere else entirely.
   */
  async importDocument(): Promise<ImportOutcome> {
    const window = this.getWindow();
    const outcome = await importDocument({
      folder: this.folderRoot,
      choose: async () => {
        const options = {
          title: 'Import',
          properties: ['openFile' as const],
          filters: [{ name: 'Documents', extensions: [...IMPORTABLE_EXTENSIONS] }],
        };
        const result = window
          ? await dialog.showOpenDialog(window, options)
          : await dialog.showOpenDialog(options);
        return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
      },
      findPandoc: () => findPandoc(),
      run: runPandoc,
    });
    if (outcome.imported) {
      this.logger.log('document_imported', {});
      await this.openPath(outcome.path);
      this.invalidateFolderCaches();
      this.send(WORKSPACE_CHANNELS.treeChanged, { version: NOTO_WORKSPACE_VERSION });
      this.git.refresh();
    } else {
      this.logger.log('document_import_refused', { reason: outcome.reason });
    }
    return outcome;
  }

  /**
   * Make a new note and open it.
   *
   * Where it goes is decided here rather than asked for: the folder that is
   * open, or failing that the folder the note in front came from. A request
   * that could name its own path would be a request to write anywhere this
   * process can reach, and the renderer is the least trusted side of it.
   *
   * The name is the first free one, and the file is created with the flag that
   * fails if something is already there, so a note is never written over even
   * if one appears between the check and the write. It is only a placeholder:
   * the renderer is asked for the real name on the note's row at once, as a
   * file manager asks for one, and giving none keeps it.
   */
  async newFile(inside?: string): Promise<WorkspaceNewFileReplyV1> {
    // Beside the note in front when there is one inside the folder: that is
    // where the reader is working, and a note made at the root of a deep
    // vault was dragged down to it by hand. The root otherwise.
    const beside = this.activePath !== null && (this.folderRoot === null || isInside(this.folderRoot, this.activePath))
      ? path.dirname(this.activePath)
      : null;
    const directory = inside ?? beside ?? this.folderRoot;
    if (directory === null) return { version: NOTO_WORKSPACE_VERSION, created: false, path: null };

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const name = attempt === 0 ? 'Untitled.md' : `Untitled ${attempt + 1}.md`;
      const target = path.join(directory, name);
      try {
        await writeFile(target, '', { encoding: 'utf8', flag: 'wx' });
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw cause;
      }
      await this.openPath(target);
      this.invalidateFolderCaches();
      this.git.refresh();
      this.send(WORKSPACE_CHANNELS.treeChanged, { version: NOTO_WORKSPACE_VERSION });
      // Only when the tree will draw a row at this spelling of the path. One
      // reached through a link, spelled differently from the open folder,
      // would leave the renderer waiting on a row that never comes.
      if (this.folderRoot !== null && isInside(this.folderRoot, target)) {
        this.send(WORKSPACE_CHANNELS.renameRow, {
          version: NOTO_WORKSPACE_VERSION, path: target, intent: 'new-note',
        });
      }
      this.logger.log('workspace_note_created', { pathTag: pathTag(target) });
      return { version: NOTO_WORKSPACE_VERSION, created: true, path: target };
    }
    throw new Error('A hundred notes here are already called Untitled.');
  }

  /**
   * Hand a link in a note to the browser.
   *
   * What is opened is the normalised URL this check returns, never the string
   * that arrived: the parser here and the one the operating system opens with
   * do not have to agree, and checking one string while opening another is
   * how that difference becomes a bug.
   *
   * The scheme is checked here as well as in the renderer and the preload,
   * because this is the side that calls `shell.openExternal`, and that hands
   * the string to the operating system, which will launch a handler for any
   * scheme the machine knows. The URL came out of somebody's file: it is
   * exactly the kind of input this boundary exists for. The renderer having
   * checked it already is not a reason to skip checking it here, it is the
   * reason there are three checks.
   */
  openExternal(url: string): WorkspaceOpenExternalReplyV1 {
    const safe = openableExternalUrl(url);
    if (safe === null) {
      this.logger.log('external_link_refused', { length: url.length });
      return { version: NOTO_WORKSPACE_VERSION, opened: false };
    }
    // The normalised form, never the string that arrived.
    void shell.openExternal(safe);
    this.logger.log('external_link_opened', {});
    return { version: NOTO_WORKSPACE_VERSION, opened: true };
  }

  /**
   * Show the folder, or the document in front, in the system file manager.
   *
   * The path is taken from this session rather than from the request, so the
   * caller chooses between two things it can already see and cannot name a
   * third. `showItemInFolder` reveals a path by selecting it inside its parent,
   * which is what "reveal" means on every platform that has the idea.
   */
  reveal(target: WorkspaceRevealTargetV1): WorkspaceRevealReplyV1 {
    if (target === 'viewed-in-browser') {
      // A web page in the viewer, given to the system's browser: the one that
      // can run what the viewer will not (module scripts, a page's own fetch).
      const page = this.codeViewPath;
      if (page === null || !isPageFile(page)) return { version: NOTO_WORKSPACE_VERSION, revealed: false };
      void shell.openPath(page);
      this.logger.log('workspace_page_opened_in_browser', {});
      return { version: NOTO_WORKSPACE_VERSION, revealed: true };
    }
    const path = target === 'folder' ? this.folderRoot : this.activePath;
    if (!path) return { version: NOTO_WORKSPACE_VERSION, revealed: false };
    shell.showItemInFolder(path);
    this.logger.log('workspace_revealed', { target });
    return { version: NOTO_WORKSPACE_VERSION, revealed: true };
  }

  /**
   * Search inside the notes of the current folder.
   *
   * Scans the same index quick open ranks, so the two agree about which files
   * exist and neither can find something the other cannot.
   */
  async searchContent(
    query: string,
    flags: ContentSearchFlags,
    scope = '',
    limits: { readonly maxPerFile?: number; readonly maxFiles?: number } = {},
  ): Promise<WorkspaceContentReplyV1> {
    const index = await this.fileIndex();
    const within = scope.length === 0
      ? index.entries
      : index.entries.filter((entry) => entry.relativePath.startsWith(`${scope}/`));
    return searchContent(within, query, flags, {
      ...(this.folderRoot ? { rootDir: this.folderRoot, scope } : {}),
      ...limits,
    });
  }

  /** Entries inside a directory of the chosen folder. */
  /**
   * The whole openable file list for the current folder.
   *
   * Cached against the root, because the walk is the expensive part and the
   * renderer asks for it whenever quick open is first used. It is dropped when
   * the folder changes rather than kept warm for a folder nobody is in.
   */
  /**
   * What the vault's note-assistant graph knows about one note.
   *
   * The note has to be inside the open folder, since the graph's paths are
   * relative to it; a note from elsewhere is simply not known.
   */
  /** Tell the renderer its listing is stale, without saying what changed. */
  /**
   * Read the folder again from scratch: every listing, the quick open index
   * and the git marks. The watcher does this by itself when the folder
   * changes; this is the same work on request, for a change it could not see
   * (a network drive, a folder mounted after it opened).
   */
  refreshFolder(): void {
    if (!this.folderRoot) return;
    this.invalidateFolderCaches();
    this.listed.clear();
    this.logger.log('workspace_folder_refreshed', {});
    this.announceTreeChanged();
  }

  announceTreeChanged(directories: readonly string[] | null = null): void {
    // A rename or new note can change which tags exist; drop the scan so the
    // next Browse Tags sees the vault as it is now.
    this.tagIndexCache = null;
    this.send(WORKSPACE_CHANNELS.treeChanged, directories === null
      ? { version: NOTO_WORKSPACE_VERSION }
      : { version: NOTO_WORKSPACE_VERSION, directories });
    // A rename, a trash or a new note changes what git reports.
    this.git.refresh();
  }

  /** The git marks as main holds them. Never runs git itself. */
  gitMarks() {
    return this.git.current();
  }

  /**
   * Something on disk may differ from what git last said: a save landed, or
   * the window came back from another program that may have committed.
   * Debounced inside, so callers need not be careful how often they say so.
   */
  refreshGitMarks(): void {
    this.git.refresh();
  }


  /**
   * Every tag the open vault's notes declare, with how many notes carry each.
   *
   * Built once per folder from the same file index quick open uses, and kept
   * until the folder changes. The scan only reads frontmatter, so it stays
   * cheaper than a content search of the same vault.
   */
  async tagIndex(): Promise<WorkspaceTagIndexReplyV1> {
    const empty = (): WorkspaceTagIndexReplyV1 => ({
      version: NOTO_WORKSPACE_VERSION, tags: [], truncated: false,
    });
    if (!this.folderRoot) return empty();
    const index = await this.ensureTagIndex();
    return {
      version: NOTO_WORKSPACE_VERSION,
      tags: index.tags.map((entry) => ({ tag: entry.tag, count: entry.notes.length })),
      truncated: index.truncated,
    };
  }

  /** Notes that carry one tag, matched case-insensitively. */
  async notesByTag(tag: string): Promise<WorkspaceNotesByTagReplyV1> {
    if (!this.folderRoot) {
      return { version: NOTO_WORKSPACE_VERSION, tag, notes: [] };
    }
    const index = await this.ensureTagIndex();
    const notes = notesForTag(index, tag).map((note) => ({
      path: note.path,
      relativePath: note.relativePath,
      title: note.title,
    }));
    // Prefer the spelling the index first saw, so the panel's heading matches the chips.
    const canonical = index.tags.find((entry) => entry.tag.toLowerCase() === tag.toLowerCase())?.tag ?? tag;
    return { version: NOTO_WORKSPACE_VERSION, tag: canonical, notes };
  }

  private async ensureTagIndex(): Promise<TagIndex> {
    if (this.tagIndexCache?.root === this.folderRoot) return this.tagIndexCache.index;
    const files = await this.fileIndex();
    const index = await buildTagIndex(files.entries);
    if (this.folderRoot) this.tagIndexCache = { root: this.folderRoot, index };
    return index;
  }

  /**
   * Give the session a way to start the memory's worker, the record of
   * which folders may run their memory's scripts, the command line an agent's
   * setup runs, and which folders keep no read record. Main does, once, at
   * startup.
   */
  useMemory({ startWorker, trust, cli = null, unrecorded = null }: {
    readonly startWorker: () => MemoryWorker;
    readonly trust: MemoryTrust;
    readonly cli?: string | null;
    readonly unrecorded?: FolderList | null;
  }): void {
    this.memory?.dispose();
    this.memoryTrust = trust;
    this.memoryCli = cli;
    this.unrecorded = unrecorded;
    this.memory = new MemoryHost({
      startWorker,
      mayOpen: (root) => trust.mayOpen(root),
      onChanged: () => this.send(WORKSPACE_CHANNELS.memoryChanged, { version: NOTO_WORKSPACE_VERSION }),
      log: (event, fields) => this.logger.log(event, fields),
    });
    const root = this.folderRoot;
    if (root) void realpath(root).then((real) => this.memory?.setFolder(real), () => {});
  }

  /**
   * Begin keeping memory for the open folder, once the person has read what
   * will be written and said yes. Main asks, in a sheet of its own, so a
   * plugin that calls this cannot say yes for them.
   */
  async keepMemory(): Promise<WorkspaceKeepMemoryReplyV1> {
    const reply = (outcome: WorkspaceKeepMemoryReplyV1['outcome'], made: readonly string[] = []): WorkspaceKeepMemoryReplyV1 => ({
      version: NOTO_WORKSPACE_VERSION, outcome, made,
    });
    const memory = this.memory;
    const root = memory?.folder() ?? null;
    const window = this.getWindow();
    if (!memory || root === null || !window) return reply('failed');
    // A folder that keeps memory already is opened (or asked about its
    // scripts) instead; nothing about it is Noto's to have made.
    if (await stat(path.join(root, '.noto')).then(() => true, () => false)) {
      this.send(WORKSPACE_CHANNELS.memoryChanged, { version: NOTO_WORKSPACE_VERSION });
      return reply('made');
    }
    const answer = await dialog.showMessageBox(window, {
      type: 'question',
      buttons: ['Keep Memory', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: `Keep memory for "${path.basename(root)}"?`,
      detail: [
        'Noto will make a .noto folder in it with:',
        '',
        ...KEPT_FILES.map(([file, why]) => `${file}: ${why}`),
        '',
        'Nothing is sent anywhere. Deleting the .noto folder turns all of it off.',
      ].join('\n'),
    });
    if (answer.response !== 0) return reply('cancelled');
    const made = await memory.keep();
    this.logger.log('memory_keep', { outcome: made === null ? 'failed' : 'made', files: made?.length ?? 0 });
    if (made === null) return reply('failed');
    // Noto wrote all of it, so nothing in it came from somewhere else.
    this.memoryTrust?.trust(root);
    return reply('made', made);
  }

  /**
   * Let the open folder's memory run the scripts in its `.noto/scripts`,
   * once the person has seen them named and said yes; see `memory-trust.ts`.
   */
  async trustMemory(): Promise<WorkspaceTrustMemoryReplyV1> {
    const reply = (trusted: boolean): WorkspaceTrustMemoryReplyV1 => ({ version: NOTO_WORKSPACE_VERSION, trusted });
    const trust = this.memoryTrust;
    const root = this.memory?.folder() ?? null;
    const window = this.getWindow();
    if (!trust || root === null || !window) return reply(false);
    if (trust.mayOpen(root)) return reply(true);
    const scripts = memoryScripts(root);
    const shown = scripts.slice(0, 12);
    const answer = await dialog.showMessageBox(window, {
      type: 'warning',
      buttons: ['Run Scripts', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `Let the memory of "${path.basename(root)}" run its scripts?`,
      detail: [
        `It runs ${scripts.length === 1 ? 'this script' : `these ${scripts.length} scripts`} from .noto/scripts when it reads the notes:`,
        '',
        ...shown,
        ...(scripts.length > shown.length ? [`and ${scripts.length - shown.length} more`] : []),
        '',
        'A script can do anything a program on this computer can. Allow them only if you wrote them or trust where the folder came from. History and Properties work without them.',
      ].join('\n'),
    });
    if (answer.response !== 0) return reply(false);
    trust.trust(root);
    this.logger.log('memory_trusted', { scripts: scripts.length });
    this.send(WORKSPACE_CHANNELS.memoryChanged, { version: NOTO_WORKSPACE_VERSION });
    return reply(true);
  }

  /**
   * The folder's agents (Settings → Memory → Agents), and adding one or
   * taking a key back. Both change who may read the folder, so main asks the
   * person in a sheet of its own, saying what the agent will be able to do,
   * before anything is written; a plugin that calls this cannot say yes.
   * `.noto/access.yaml` is changed line by line, keeping its comments, and a
   * running MCP server reads it again before its next answer.
   */
  async memoryAgents(action: WorkspaceAgentActionV1): Promise<WorkspaceAgentsReplyV1> {
    const root = this.memory?.folder() ?? null;
    const reply = (fields: Partial<WorkspaceAgentsReplyV1>): WorkspaceAgentsReplyV1 => ({
      version: NOTO_WORKSPACE_VERSION, state: 'ok', outcome: 'done', error: null, agents: [], key: null,
      setup: root && this.memoryCli ? { script: this.memoryCli, root } : null, ...fields,
    });
    if (root === null) return reply({ state: 'outside', setup: null });
    if (!(await stat(path.join(root, '.noto')).then(() => true, () => false))) return reply({ state: 'no-memory', setup: null });
    const window = this.getWindow();
    let key: string | null = null;
    let outcome: WorkspaceAgentsReplyV1['outcome'] = 'done';
    let error: string | null = null;
    try {
      if (action.kind === 'add') {
        if (!window) return reply({ outcome: 'failed', error: 'There is no window to ask in.' });
        // The agent's server opens this memory as Noto does, scripts and all, but with no one there to ask.
        const scripts = memoryScripts(root);
        if (scripts.length > 0 && !this.memoryTrust?.mayOpen(root)) {
          return reply({ outcome: 'failed', error: `This folder's memory runs scripts you have not allowed yet (${scripts.join(', ')}), and an agent's server would run them too. Allow them from Note Info first.` });
        }
        const writeIn = action.writeIn?.replace(/\/+$/, '') ?? null;
        const answer = await dialog.showMessageBox(window, {
          type: 'question',
          buttons: ['Add Agent', 'Cancel'],
          // A held or second press of Return after the form must not be the yes.
          defaultId: 1,
          cancelId: 1,
          message: `Give "${action.name}" a key to "${path.basename(root)}"?`,
          detail: [
            action.reads === 'private' ? 'It may read open and private notes, never sealed ones.' : 'It may read open notes only.',
            action.may === 'read' ? 'It may read and search.'
              : action.may === 'propose' ? 'It may also propose changes, which wait in Review for you.'
                : `It may also write directly in the folder "${writeIn}"; everywhere else it proposes.`,
            ...(scripts.length > 0 ? [`Its server runs this folder's scripts, as Noto does: ${scripts.join(', ')}.`] : []),
            '',
            'The key is shown once. You can take it back at any time in Settings → Memory.',
          ].join('\n'),
        });
        if (answer.response !== 0) outcome = 'cancelled';
        else {
          key = addAgent(root, { name: action.name, reads: action.reads, may: action.may, ...(action.writeIn ? { writeIn: action.writeIn } : {}) }).key;
          this.logger.log('memory_agent_added', { reads: action.reads, may: action.may });
        }
      } else if (action.kind === 'revoke') {
        if (!window) return reply({ outcome: 'failed', error: 'There is no window to ask in.' });
        const anyone = action.name === 'default';
        const answer = await dialog.showMessageBox(window, {
          type: 'warning',
          buttons: [anyone ? 'Turn Off' : 'Take Key Back', 'Cancel'],
          defaultId: 1,
          cancelId: 1,
          message: anyone ? `Let no agent without a key read "${path.basename(root)}"?` : `Take "${action.name}"'s key back?`,
          detail: anyone
            ? 'Only agents you gave a key will read the folder.'
            : 'It stops reading the folder at its next request. You can add it again with a new key.',
        });
        if (answer.response !== 0) outcome = 'cancelled';
        else {
          if (!revokeAgent(root, action.name)) throw new Error(`There is no agent named "${action.name}" in .noto/access.yaml.`);
          this.logger.log('memory_agent_revoked', { anyone });
        }
      }
    } catch (failure) {
      outcome = 'failed';
      error = (failure as Error).message;
    }
    if (outcome === 'done' && action.kind !== 'list') this.send(WORKSPACE_CHANNELS.memoryChanged, { version: NOTO_WORKSPACE_VERSION });
    const readers = new Map((await this.memory!.readers() ?? []).map((row) => [row.actor, row]));
    const agents = agentList(root).map((agent) => ({
      name: agent.name, keys: agent.keys, reads: agent.reads, verbs: [...agent.verbs], writes: [...agent.writes],
      revoked: agent.revoked, implicit: agent.implicit,
      lastRead: readers.get(agent.name)?.last ?? null, readCount: readers.get(agent.name)?.count ?? 0,
    }));
    return reply({ outcome, error, agents, key });
  }

  /** Whether opening a note in the folder at `root` (the tree's root) is written in its read record. */
  recordsReads(root: string): boolean {
    const real = root === this.folderRoot ? this.memory?.folder() ?? root : root;
    return !(this.unrecorded?.has(real) ?? false);
  }

  /**
   * What `.noto/access.yaml` says, for the window to draw: the folders given
   * a level by name, the folder's own default, and whether the note in front
   * is made private by its own frontmatter. From the files alone: the index
   * is not opened, so this is asked on every note brought to the front.
   */
  async memoryPrivacy(note: string | null): Promise<WorkspaceMemoryPrivacyReplyV1> {
    const none: WorkspaceMemoryPrivacyReplyV1 = { version: NOTO_WORKSPACE_VERSION, root: null, vault: 'open', folders: [], note: null };
    const root = this.memory?.folder() ?? null;
    const tree = this.folderRoot;
    if (root === null || tree === null || !(await stat(path.join(root, '.noto')).then(() => true, () => false))) return none;
    try {
      const marks = privacyMarks(root);
      let front: WorkspaceMemoryPrivacyReplyV1['note'] = null;
      const real = note === null ? null : await realpath(note).catch(() => null);
      const rel = real === null ? null : insideFolder(root, real);
      // A note: a regular Markdown file, never any file the window names.
      if (rel !== null && /\.(md|markdown)$/i.test(rel) && (await stat(real!).then((info) => info.isFile(), () => false))) {
        const own = noteSensitivity(root, rel);
        if (own.stricter && (own.own === 'private' || own.own === 'sealed') && own.folder !== 'sealed') front = { level: own.own, folder: own.folder };
      }
      return {
        version: NOTO_WORKSPACE_VERSION,
        root: tree,
        vault: marks.default,
        // Under the real folder, where the tree's rows are: under the window's
        // name for it, a folder opened through a link wore no locks.
        folders: marks.folders.map((item) => ({ path: path.join(root, ...item.folder.split('/')), level: item.level })),
        note: front,
      };
    } catch {
      return none;
    }
  }

  /**
   * The open folder's memory itself, for Settings → Memory: what its index
   * holds, building it again, whether this computer keeps its read record,
   * and stopping keeping memory, which moves `.noto` to the Trash once main's
   * own sheet has said what is in it.
   */
  async memoryFolder(action: WorkspaceMemoryFolderActionV1): Promise<WorkspaceMemoryFolderReplyV1> {
    const memory = this.memory;
    const root = memory?.folder() ?? null;
    const reply = (fields: Partial<WorkspaceMemoryFolderReplyV1>): WorkspaceMemoryFolderReplyV1 => ({
      version: NOTO_WORKSPACE_VERSION, state: 'outside', outcome: 'done', error: null, index: null,
      recording: root === null || !(this.unrecorded?.has(root) ?? false), ...fields,
    });
    if (!memory || root === null) return reply({});
    const noto = path.join(root, '.noto');
    if (!(await stat(noto).then(() => true, () => false))) return reply({ state: 'no-memory' });
    let outcome: WorkspaceMemoryFolderReplyV1['outcome'] = 'done';
    let error: string | null = null;
    try {
      if (action.kind === 'record') {
        if (action.on) this.unrecorded?.delete(root);
        else this.unrecorded?.add(root);
        this.logger.log('memory_record_set', { on: action.on });
      } else if (action.kind === 'rebuild') {
        if (memoryScripts(root).length > 0 && !this.memoryTrust?.mayOpen(root)) {
          outcome = 'failed';
          error = "This folder's memory runs scripts you have not allowed yet. Allow them from Note Info first.";
        } else {
          // It runs on; the window hears when it is done, and asks again.
          void memory.rebuild().then((done) => this.logger.log('memory_rebuild', { done }));
        }
      } else if (action.kind === 'turn-off') {
        const window = this.getWindow();
        if (!window) return reply({ outcome: 'failed', error: 'There is no window to ask in.' });
        if (this.turningOff) return reply({ outcome: 'cancelled' });
        // The Trash would take the link and leave what it points to: say so rather than claim otherwise.
        if ((await lstat(noto)).isSymbolicLink()) {
          return reply({ outcome: 'failed', error: "This folder's .noto is a link to another place. Remove the link by hand to stop keeping memory here." });
        }
        this.turningOff = true;
        try {
          const answer = await dialog.showMessageBox(window, {
            type: 'warning',
            buttons: ['Move to Trash', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
            message: `Stop keeping memory for "${path.basename(root)}"?`,
            detail: [
              'Noto moves the folder\'s .noto folder to the Trash. In it:',
              ...(await memoryContents(root)).map((line) => `  ${line}`),
              '',
              'Agents stop reading the folder at their next request. Your notes are not touched, and putting .noto back from the Trash turns all of it on again.',
            ].join('\n'),
          });
          if (answer.response !== 0) outcome = 'cancelled';
          // What the sheet described must still be what is there: the same folder, its .noto still in it.
          else if (memory.folder() !== root || !(await stat(noto).then(() => true, () => false))) {
            outcome = 'failed';
            error = 'The folder changed while the sheet was open; nothing was moved.';
          } else if (!(await memory.turnOff(root, async (folder) => { await shell.trashItem(folder); }))) {
            outcome = 'failed';
            error = 'The folder changed while its memory closed; nothing was moved.';
          } else {
            // Kept memory again later, the folder starts with the read record on.
            this.unrecorded?.delete(root);
            this.logger.log('memory_turned_off', {});
            this.send(WORKSPACE_CHANNELS.memoryChanged, { version: NOTO_WORKSPACE_VERSION });
            return reply({ state: 'no-memory' });
          }
        } finally {
          this.turningOff = false;
        }
      }
    } catch (failure) {
      outcome = 'failed';
      error = (failure as Error).message;
    }
    if (outcome === 'done' && action.kind === 'record') this.send(WORKSPACE_CHANNELS.memoryChanged, { version: NOTO_WORKSPACE_VERSION });
    const status = await memory.status();
    return reply({ state: status.state, index: status.index, outcome, error });
  }

  /** A question of the folder's memory in words; see `memory-host.ts`. `note` is the note in front, on disk, or null. */
  async memoryAsk(cue: string, note: string | null): Promise<WorkspaceMemoryAskReplyV1> {
    const memory = this.memory;
    if (!memory) return { version: NOTO_WORKSPACE_VERSION, state: 'unavailable', value: null };
    const root = memory.folder();
    const real = note === null ? null : await realpath(note).catch(() => null);
    const rel = real === null || root === null ? null : insideFolder(root, real);
    const outcome = await memory.recall(cue.trim(), rel);
    this.logger.log('memory_ask', { state: outcome.state, items: outcome.value?.items.length ?? 0 });
    return { version: NOTO_WORKSPACE_VERSION, ...outcome };
  }

  /**
   * Review's question of the folder's memory; see `memory-host.ts`. Accepting,
   * linking and taking a write back are told which notes have unsaved edits
   * in the window, and leave those alone: a write under them would be lost
   * or would lose them. Anything that wrote tells the window to ask again.
   */
  async memoryReview(action: WorkspaceReviewActionV1): Promise<WorkspaceReviewReplyV1> {
    const memory = this.memory;
    if (!memory) return { version: NOTO_WORKSPACE_VERSION, state: 'unavailable', value: null, error: null };
    const root = memory.folder();
    // Named from the real folder, as the vault names notes. The window may have
    // opened the folder through a link or a Windows short name, and a note
    // open in it has its real path, so against the window's name for the
    // folder an open note was outside it and nothing was left alone.
    // NFC: macOS may spell a name with its accents apart where git puts them together.
    const busy = root === null ? [] : [...await this.busyReal()].flatMap((open) => {
      const rel = insideFolder(root, open);
      return rel === null ? [] : [rel.normalize('NFC')];
    });
    let request: ReviewRequest;
    if (action.kind === 'mentions') {
      // The note in front by its path on disk, as the vault names it; one outside the folder has none.
      const real = await realpath(action.note).catch(() => null);
      const rel = real === null || root === null ? null : insideFolder(root, real);
      if (rel === null) return { version: NOTO_WORKSPACE_VERSION, state: 'outside', value: null, error: null };
      request = { kind: 'mentions', rel };
    } else {
      request = action.kind === 'accept' || action.kind === 'link' || action.kind === 'undo' ? { ...action, busy } : action;
    }
    const outcome = await memory.review(request);
    // A write that timed out may still have landed: the window asks again either way.
    const writes = ['accept', 'reject', 'link', 'dismiss', 'undismiss', 'undo'].includes(action.kind);
    if (writes) this.send(WORKSPACE_CHANNELS.memoryChanged, { version: NOTO_WORKSPACE_VERSION });
    this.logger.log('memory_review', { action: action.kind, state: outcome.state });
    return { version: NOTO_WORKSPACE_VERSION, state: outcome.state, value: outcome.value as WorkspaceReviewReplyV1['value'], error: outcome.error };
  }

  /** What the folder's memory knows about a note; see `memory-host.ts`. */
  async noteMemory(target: string): Promise<WorkspaceNoteMemoryReplyV1> {
    const real = await this.readableNote(target);
    if (real === null || this.memory === null) {
      return { version: NOTO_WORKSPACE_VERSION, state: real === null ? 'outside' : 'unavailable', memory: null };
    }
    return this.memory.about(real);
  }

  /** What changed in the open folder at one scope; see `git-scope.ts`. */
  async gitScope(scope: WorkspaceGitScopeV1, back: number): Promise<WorkspaceGitScopeReplyV1> {
    const root = this.folderRoot;
    if (root === null) {
      return { version: NOTO_WORKSPACE_VERSION, state: 'not-git', scope, back, files: [], commit: null, more: false, truncated: false, total: null, nearby: [] };
    }
    const started = Date.now();
    const reply = await this.scopes.files(root, scope, back);
    this.logger.log('git_scope', { scope, back, outcome: reply.state, files: reply.files.length, ms: Date.now() - started });
    return reply;
  }

  /** A note's two texts at one scope; only a note the scope lists under the open folder is read. */
  async gitScopeDiff(target: string, scope: WorkspaceGitScopeV1, back: number): Promise<WorkspaceGitScopeDiffReplyV1> {
    const none: WorkspaceGitScopeDiffReplyV1 = { version: NOTO_WORKSPACE_VERSION, found: false, before: null, after: null, beforeLabel: '', afterLabel: '' };
    const root = this.folderRoot;
    if (root === null) return none;
    // A deleted note has no real path to resolve; its folder does.
    const real = await realpath(path.dirname(path.resolve(target))).then((folder) => path.join(folder, path.basename(target))).catch(() => null);
    return real === null ? none : this.scopes.texts(root, real, scope, back);
  }

  /** The newest commits under a folder; see `git-history.ts`. */
  async folderHistory(target: string): Promise<WorkspaceFolderHistoryReplyV1> {
    const real = await this.readableFolder(target);
    if (real === null) return { version: NOTO_WORKSPACE_VERSION, state: 'outside', commits: [] };
    const started = Date.now();
    const reply = await this.history.folder(real);
    this.logger.log('folder_history', { outcome: reply.state, commits: reply.commits.length, ms: Date.now() - started });
    return reply;
  }

  /** What the folder's memory knows about a folder in it; see `memory-host.ts`. */
  async folderMemory(target: string): Promise<WorkspaceFolderMemoryReplyV1> {
    const real = await this.readableFolder(target);
    if (real === null || this.memory === null) {
      return { version: NOTO_WORKSPACE_VERSION, state: real === null ? 'outside' : 'unavailable', memory: null };
    }
    return this.memory.aboutFolder(real);
  }

  /** Which of a note's commits changed one passage of it; see `git-history.ts`. */
  async notePassage(target: string, text: string): Promise<WorkspaceNotePassageReplyV1> {
    const real = await this.readableNote(target);
    if (real === null) return { version: NOTO_WORKSPACE_VERSION, state: 'outside', lines: null, commits: [] };
    const started = Date.now();
    const reply = await this.history.passage(real, text);
    this.logger.log('note_passage', { outcome: reply.state, commits: reply.commits.length, ms: Date.now() - started });
    return reply;
  }

  /** A note's commits, following renames; see `git-history.ts`. */
  async noteHistory(target: string): Promise<WorkspaceNoteHistoryReplyV1> {
    const real = await this.readableNote(target);
    if (real === null) {
      return { version: NOTO_WORKSPACE_VERSION, state: 'outside', commits: [], more: false, uncommitted: null, file: null };
    }
    const started = Date.now();
    const reply = await this.history.history(real);
    this.logger.log('note_history', { outcome: reply.state, commits: reply.commits.length, ms: Date.now() - started });
    return reply;
  }

  /**
   * Quick Open's preview: the opening of a note in the open folder, or the
   * lines around a match in it. Only a few kilobytes are read for an opening;
   * a match far down is found in a file no bigger than PREVIEW_SCAN_BYTES. A
   * file outside the folder, or not a note, gets nothing.
   */
  async notePreview(target: string, line: number | null): Promise<WorkspaceNotePreviewReplyV1> {
    const none: WorkspaceNotePreviewReplyV1 = { version: NOTO_WORKSPACE_VERSION, text: null, from: 1, modified: null, fence: null };
    const real = await this.inRoot(target);
    if (real === null || !/\.(md|markdown|mdown|mkd|txt)$/i.test(real)) return none;
    try {
      const info = await stat(real);
      if (!info.isFile()) return none;
      if (line === null) {
        const handle = await openFile(real, 'r');
        try {
          const buffer = Buffer.alloc(Math.min(PREVIEW_BYTES, info.size));
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
          // A character cut at the end of the read is dropped, not shown as a replacement mark.
          const text = buffer.subarray(0, bytesRead).toString('utf8').replace(/\uFFFD+$/, '');
          return { version: NOTO_WORKSPACE_VERSION, text: text.slice(0, NOTE_PREVIEW_MAX), from: 1, modified: info.mtimeMs, fence: null };
        } finally {
          await handle.close();
        }
      }
      if (info.size > PREVIEW_SCAN_BYTES) return none;
      const lines = (await readFile(real, 'utf8')).split('\n');
      const from = Math.max(1, Math.min(line, lines.length) - PREVIEW_BEFORE);
      const text = lines.slice(from - 1, from - 1 + PREVIEW_LINES).join('\n').slice(0, NOTE_PREVIEW_MAX);
      const open = fenceAfter(lines.slice(0, from - 1));
      const fence = open ? open.char.repeat(Math.min(open.length, 32)) : null;
      return { version: NOTO_WORKSPACE_VERSION, text, from, modified: info.mtimeMs, fence };
    } catch {
      return none;
    }
  }

  async noteVersion(target: string, commit: string, at: string): Promise<WorkspaceNoteVersionReplyV1> {
    const real = await this.readableNote(target);
    const text = real === null ? null : await this.history.version(real, commit, at);
    return { version: NOTO_WORKSPACE_VERSION, text };
  }

  async noteLinks(target: string): Promise<WorkspaceLinksReplyV1> {
    const empty = (available: boolean, known: boolean, generatedAt: string | null = null): WorkspaceLinksReplyV1 => ({
      version: NOTO_WORKSPACE_VERSION, available, known, generatedAt, backlinks: [], links: [], related: [],
    });
    const root = this.folderRoot;
    if (!root) {
      this.logger.log('note_links', { outcome: 'no-folder' });
      return empty(false, false);
    }
    const graph = await this.graphCache.graphFor(root);
    if (!graph) {
      this.logger.log('note_links', { outcome: 'no-graph' });
      return empty(false, false);
    }
    let realRoot: string;
    let real: string;
    try {
      realRoot = await realpath(root);
      real = await realpath(path.resolve(target));
    } catch {
      return empty(true, false, graph.generatedAt);
    }
    if (!isInside(realRoot, real)) {
      this.logger.log('note_links', { outcome: 'outside' });
      return empty(true, false, graph.generatedAt);
    }
    const relative = path.relative(realRoot, real).split(path.sep).join('/');
    const { known, links: found } = linksForNote(graph, relative);
    const absolute = (link: { relativePath: string; title: string }) => ({
      path: path.join(root, ...link.relativePath.split('/')),
      relativePath: link.relativePath,
      title: link.title,
    });
    if (!known) {
      const derived = found.backlinks.length + found.related.length;
      this.logger.log('note_links', {
        outcome: derived > 0 ? 'derived' : 'unknown',
        backlinks: found.backlinks.length,
        related: found.related.length,
      });
      return {
        version: NOTO_WORKSPACE_VERSION,
        available: true,
        known: false,
        generatedAt: graph.generatedAt,
        backlinks: found.backlinks.map(absolute),
        links: [],
        related: found.related.map(absolute),
      };
    }
    this.logger.log('note_links', {
      outcome: 'found', backlinks: found.backlinks.length, links: found.links.length, related: found.related.length,
    });
    return {
      version: NOTO_WORKSPACE_VERSION,
      available: true,
      known: true,
      generatedAt: graph.generatedAt,
      backlinks: found.backlinks.map(absolute),
      links: found.links.map(absolute),
      related: found.related.map(absolute),
    };
  }

  async fileIndex(): Promise<WorkspaceIndexReplyV1> {
    if (!this.folderRoot) {
      return { version: NOTO_WORKSPACE_VERSION, root: null, entries: [], truncated: false };
    }
    if (this.indexCache?.root === this.folderRoot) return this.indexCache.reply;
    const root = this.folderRoot;
    const generation = this.indexGeneration;
    const { entries, truncated } = await buildFileIndex(root);
    const reply: WorkspaceIndexReplyV1 = {
      version: NOTO_WORKSPACE_VERSION, root, entries, truncated,
    };
    if (generation === this.indexGeneration && root === this.folderRoot) this.indexCache = { root, reply };
    return reply;
  }

  async listFolder(target: string): Promise<{ version: typeof NOTO_WORKSPACE_VERSION; entries: FileTreeEntryV1[] }> {
    if (!this.folderRoot) throw new Error('NO_FOLDER_OPEN: choose a folder first');
    const root = this.folderRoot;
    const entries = await listDirectory(root, path.resolve(target), this.treeSort(), this.codeViewer());
    // Rows carry real paths; the watcher reports names under the folder as opened.
    const base = await realpath(root).catch(() => root);
    if (root === this.folderRoot) {
      for (const entry of entries) this.listed.add(path.relative(base, entry.path).split(path.sep).join('/'));
    }
    return { version: NOTO_WORKSPACE_VERSION, entries };
  }

  /**
   * The folder changed on disk: drop what no longer matches it, and tell the
   * renderer once.
   *
   * Only a structural change (something shown appeared, went or moved) re-lists
   * the tree and re-walks the index. A note whose text was saved, by Noto or by
   * anything else, changes neither, and redrawing the tree on every autosave
   * would be the one way to make a watcher felt while typing.
   */
  private async followDisk(touched: readonly string[] | null): Promise<void> {
    const root = this.folderRoot;
    if (!root) return;
    this.memory?.changed(touched);
    let change = { structural: true, notes: true };
    if (touched !== null) {
      const indexed = this.indexCache?.root === root ? this.indexCache.reply.entries : [];
      const knownFiles = new Set(indexed.map((entry) => entry.relativePath));
      // A folder holding an indexed note is known even if the tree never showed it,
      // so moving it to the Trash still empties quick open.
      const knownFolders = new Set<string>();
      for (const file of knownFiles) {
        for (let at = file.lastIndexOf('/'); at > 0; at = file.lastIndexOf('/', at - 1)) {
          const folder = file.slice(0, at);
          if (knownFolders.has(folder)) break;
          knownFolders.add(folder);
        }
      }
      const showCode = this.codeViewer();
      change = classifyTouched(
        await inspectTouched(root, touched),
        (relative) => this.listed.has(relative) || knownFiles.has(relative) || knownFolders.has(relative),
        (relative, kind) => kind === 'directory' || isEditableFile(relative) || (showCode && isViewableCodeFile(relative)),
      );
    }
    if (root !== this.folderRoot) return;
    if (change.structural) {
      this.logger.log('workspace_disk_changed', { touched: touched === null ? 'unknown' : touched.length });
      this.invalidateFolderCaches();
      this.listed.clear();
      this.announceTreeChanged(touched === null ? null : changedListings(root, touched));
    } else if (change.notes) {
      // Saved text can change a note's tags, and nothing else the folder caches.
      this.tagIndexCache = null;
    }
  }

  /** The folder open now, for a renderer that subscribed after it opened. */
  currentFolder(): WorkspaceFolderEventV1 {
    return this.folderEvent();
  }

  private folderEvent(): WorkspaceFolderEventV1 {
    return {
      version: NOTO_WORKSPACE_VERSION,
      root: this.folderRoot,
      name: this.folderRoot ? path.basename(this.folderRoot) : null,
      chosen: this.folderChosen,
    };
  }

  /** Where the save dialog sent copies, until a save-copy request takes them. */
  private readonly copyDestinations = new CopyDestinations();

  /**
   * Ask the user where to write a copy. Returns null when dismissed.
   *
   * The answer is kept here behind a one-time token, and the save-copy channel
   * only accepts the token, so the renderer never names a path to write.
   */
  async saveAsWithDialog(): Promise<{ path: string; token: string } | null> {
    const window = this.getWindow();
    const current = this.currentPath;
    const suggested = current
      ? path.join(path.dirname(current), `${path.parse(current).name} copy.md`)
      : 'Untitled.md';
    const options = {
      title: 'Save a copy',
      defaultPath: suggested,
      filters: MARKDOWN_FILTERS,
      properties: ['createDirectory', 'showOverwriteConfirmation'] as const,
    };
    const result = window
      ? await dialog.showSaveDialog(window, { ...options, properties: [...options.properties] })
      : await dialog.showSaveDialog({ ...options, properties: [...options.properties] });
    if (result.canceled || !result.filePath) return null;
    return { path: result.filePath, token: this.copyDestinations.issue(result.filePath) };
  }

  /** The path behind a save-copy token, once. */
  takeCopyDestination(token: string): string | null {
    return this.copyDestinations.take(token);
  }

  /** Re-send the current state, for a renderer that just finished loading. */
  republish(): void {
    const current = this.current;
    if (current) this.publish(current);
    this.publishTabs();
    if (this.folderRoot) this.send(WORKSPACE_CHANNELS.folderChanged, this.folderEvent());
    if (this.git.current().files.length > 0) this.send(WORKSPACE_CHANNELS.gitMarksChanged, this.git.current());
    if (this.lastGutter) this.send(WORKSPACE_CHANNELS.gitBlocksChanged, this.lastGutter);
  }

  private openOptions() {
    return {
      title: 'Open a Markdown document',
      filters: MARKDOWN_FILTERS,
      properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[],
      defaultPath: this.currentPath ? path.dirname(this.currentPath) : undefined,
    };
  }


  private send(channel: string, payload: unknown): void {
    const window = this.getWindow();
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
    window.webContents.send(channel, payload);
  }

  private publish(opened: FileTruthOpenReplyV1): void {
    this.send(WORKSPACE_CHANNELS.documentOpened, {
      version: NOTO_WORKSPACE_VERSION,
      opened,
    });
    this.scheduleGutter();
  }

  /**
   * Compare the note in front with its committed version, once things settle.
   *
   * Debounced with the tree's refreshes and run after the note is on screen,
   * never on the open's own path: git and the diff are a background read.
   */
  private scheduleGutter(): void {
    if (this.gutterTimer !== null) clearTimeout(this.gutterTimer);
    this.gutterTimer = setTimeout(() => {
      this.gutterTimer = null;
      void this.updateGutter().catch(() => { /* Absent, quietly. */ });
    }, 300);
  }

  private async updateGutter(): Promise<void> {
    const run = ++this.gutterRun;
    const filePath = this.activePath;
    const store = filePath ? this.documents.get(filePath)?.store ?? null : null;
    const accepted = store?.acceptedBlocks ?? null;
    if (!filePath || !accepted) return;
    const git = await defaultGitRunner();
    const diff = git === null ? null : await gitBlockDiff(
      git, filePath, accepted.blocks.map((block) => block.markdown), accepted.byteLength,
    );
    // A save, a switch of tab or a newer run while git was answering.
    if (run !== this.gutterRun || store?.acceptedBlocks?.documentId !== accepted.documentId
      || store.acceptedBlocks.blocks !== accepted.blocks) return;
    const event: WorkspaceGitBlocksV1 = {
      version: NOTO_WORKSPACE_VERSION,
      documentId: accepted.documentId,
      blocks: (diff?.changed ?? []).map((entry) => ({
        blockId: accepted.blocks[entry.ordinal]!.id, change: entry.change, head: entry.head,
      })),
      deleted: (diff?.deleted ?? []).map((entry) => ({
        beforeBlockId: accepted.blocks[entry.before]?.id ?? null, head: entry.head, heads: entry.heads,
      })),
    };
    const previous = this.lastGutter;
    this.lastGutter = event;
    // Nothing to draw and nothing drawn: not news.
    if (event.blocks.length === 0 && event.deleted.length === 0
      && (previous === null || (previous.blocks.length === 0 && previous.deleted.length === 0))) return;
    this.send(WORKSPACE_CHANNELS.gitBlocksChanged, event);
  }

  private publishClosed(): void {
    this.send(WORKSPACE_CHANNELS.documentClosed, { version: NOTO_WORKSPACE_VERSION });
  }

  private publishTabs(): void {
    this.send(WORKSPACE_CHANNELS.tabsChanged, {
      version: NOTO_WORKSPACE_VERSION,
      tabs: this.tabs(),
    });
  }

  private applyWindowTitle(filePath: string): void {
    const window = this.getWindow();
    if (!window || window.isDestroyed()) return;
    window.setTitle(path.basename(filePath));
    // Gives macOS the proxy icon and the standard "edited" dot behaviour.
    window.setRepresentedFilename(filePath);
  }

  private applyEmptyTitle(): void {
    const window = this.getWindow();
    if (!window || window.isDestroyed()) return;
    window.setTitle('Noto');
    window.setRepresentedFilename('');
  }
}

/**
 * A short tag for a path in the log: the same note always gets the same tag,
 * so a run of opens can be matched to the rows pressed, and the log never
 * holds the vault's names. `shasum -a 256` of the path gives the same prefix.
 */
function pathTag(filePath: string): string {
  return createHash('sha256').update(filePath).digest('hex').slice(0, 12);
}


/** What a folder's `.noto` holds, a line each, for the sheet that asks before it goes. */
async function memoryContents(root: string): Promise<string[]> {
  const noto = path.join(root, '.noto');
  const names = (await readdir(noto).catch(() => [] as string[])).sort();
  const size = async (name: string) => (await stat(path.join(noto, name)).catch(() => null))?.size ?? 0;
  const lines: string[] = [];
  if (names.some((name) => name.startsWith('index.sqlite'))) {
    let bytes = 0;
    for (const name of names.filter((item) => item.startsWith('index.sqlite'))) bytes += await size(name);
    lines.push(`The index (${sizeWords(bytes)}), built from your notes.`);
  }
  for (const name of names) {
    if (name.startsWith('index.sqlite')) continue;
    if (name === 'events') lines.push('The read record: which notes were opened, by you and by agents.');
    else if (name === 'access.yaml') {
      const keyed = (() => { try { return agentList(root).filter((agent) => agent.keys > 0).length; } catch { return 0; } })();
      lines.push(`Who may read the folder${keyed > 0 ? `: ${keyed} ${keyed === 1 ? 'agent' : 'agents'} with a key` : ''}.`);
    } else if (name === 'brain.yaml') lines.push('How the notes are sorted into kinds.');
    else if (name === 'scripts') lines.push(`The folder's scripts: ${memoryScripts(root).join(', ') || 'none'}.`);
    else lines.push(name);
  }
  return lines;
}
