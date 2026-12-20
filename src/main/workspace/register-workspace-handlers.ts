/**
 * Workspace IPC.
 *
 * Same shape as the other handler modules: reject untrusted senders, validate
 * the request, and never let an exception escape as an unhandled rejection.
 */

import { app, ipcMain, Menu, type BrowserWindow } from 'electron';
import {
  NOTO_WORKSPACE_VERSION,
  WORKSPACE_CHANNELS,
  type WorkspaceOpenPathRequestV1,
  type WorkspaceRequestV1,
  type WorkspaceResultV1,
  type WorkspaceTabRequestV1,
  type WorkspaceFolderRequestV1,
  type WorkspaceGitScopeRequestV1,
  type WorkspaceGitScopeDiffRequestV1,
  type WorkspaceReviewRequestV1,
  type WorkspaceAgentRequestV1,
  type WorkspaceMemoryAskRequestV1,
  type WorkspaceMemoryFolderRequestV1,
  type WorkspaceMemoryPrivacyRequestV1,
  type RecentFileV1,
  type WorkspaceOpenExternalRequestV1,
  type WorkspaceTreeMenuRequestV1,
  type WorkspaceUndoLinksRequestV1,
  type WorkspaceRevealRequestV1,
  type WorkspaceContentRequestV1,
  type WorkspaceNotesByTagRequestV1,
  type WorkspaceNoteHistoryRequestV1,
  type WorkspaceNotePassageRequestV1,
  type WorkspaceNoteVersionRequestV1,
  type WorkspaceNotePreviewRequestV1,
  type WorkspaceRunMenuCommandRequestV1,
  type WorkspaceEntryRequestV1,
  type WorkspaceExportRequestV1,
} from '../../shared/workspace/v1/contracts';
import {
  isWorkspaceOpenPathRequestV1,
  isWorkspaceRequestV1,
  isWorkspaceTabRequestV1,
  isWorkspaceFolderRequestV1,
  isWorkspaceGitScopeDiffRequestV1,
  isWorkspaceGitScopeRequestV1,
  isWorkspaceReviewRequestV1,
  isWorkspaceAgentRequestV1,
  isWorkspaceMemoryAskRequestV1,
  isWorkspaceMemoryFolderRequestV1,
  isWorkspaceMemoryPrivacyRequestV1,
  isWorkspaceOpenExternalRequestV1,
  isWorkspaceTreeMenuRequestV1,
  isWorkspaceUndoLinksRequestV1,
  isWorkspaceRevealRequestV1,
  isWorkspaceContentRequestV1,
  isWorkspaceNotesByTagRequestV1,
  isWorkspaceNoteHistoryRequestV1,
  isWorkspaceNotePassageRequestV1,
  isWorkspaceNoteVersionRequestV1,
  isWorkspaceNotePreviewRequestV1,
  isWorkspaceRunMenuCommandRequestV1,
  isWorkspaceEntryRequestV1,
  isWorkspaceExportRequestV1,
} from '../../shared/workspace/v1/validate';
import { isTrustedRendererSender } from '../ipc/trusted-renderer';
import type { ReadableLogger, StructuredLogger } from '../logger';
import type { RendererConsoleEntry } from '../windows/create-editor-window';
import type { RecentFiles } from './recent-files';
import type { WorkspaceSession } from './session';
import { openedNote, openReply } from './open-reply';
import { VaultVisits } from './vault-visits';
import { listMenuCommands, runMenuCommand } from './menu-commands';

export function registerWorkspaceHandlers(deps: {
  session: WorkspaceSession;
  recent: RecentFiles;
  getWindow: () => BrowserWindow | null;
  logger: StructuredLogger & Partial<Pick<ReadableLogger, 'tail'>>;
  consoleRecent?: () => readonly RendererConsoleEntry[];
  /**
   * Something the application menu shows has changed.
   *
   * The recent list, and also which document is in front: the Line Endings
   * items show what the note being edited is written with, so switching tabs
   * changes them as surely as opening a file does.
   */
  onMenuStale: () => void;
  /** The folders opened before, read at call time so the list is current. */
  recentFolders: () => Promise<readonly RecentFileV1[]>;
}): void {
  const visits = new VaultVisits((event, data) => deps.logger.log(event, data), (root) => deps.session.recordsReads(root));
  // A note opened again and again is counted; the count is written before Noto goes.
  app.on('will-quit', () => visits.flush());
  const register = <TRequest extends { requestId: string }, TReply>(
    channel: string,
    validate: (value: unknown) => value is TRequest,
    operation: (request: TRequest) => Promise<TReply> | TReply,
  ) => {
    ipcMain.handle(channel, async (event, value: unknown): Promise<WorkspaceResultV1<TReply>> => {
      const candidateId = typeof value === 'object' && value !== null && 'requestId' in value
        ? String((value as { requestId: unknown }).requestId).slice(0, 96)
        : 'invalid';
      if (!isTrustedRendererSender(deps.getWindow(), event) || !validate(value)) {
        deps.logger.log('workspace_ipc_rejected', { channel, requestId: candidateId });
        return { ok: false, requestId: candidateId, error: { code: 'BAD_REQUEST', message: 'Workspace request validation failed.' } };
      }
      try {
        return { ok: true, requestId: value.requestId, value: await operation(value) };
      } catch (error) {
        // Why, as well as which: the reply carries the message to the window,
        // and a log with only the channel could not say why every open after
        // the 24th failed. The messages are the app's own sentences; at most
        // they name a file, and this log is the owner's alone (mode 0600).
        deps.logger.log('workspace_operation_failed', {
          channel,
          requestId: value.requestId,
          error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
        });
        return {
          ok: false,
          requestId: value.requestId,
          error: {
            code: 'WORKSPACE_FAILED',
            message: error instanceof Error ? error.message.slice(0, 2048) : 'The workspace operation failed.',
          },
        };
      }
    });
  };

  register(WORKSPACE_CHANNELS.openFolder, isWorkspaceRequestV1,
    () => deps.session.openFolderWithDialog());

  register(WORKSPACE_CHANNELS.listFolder, isWorkspaceFolderRequestV1,
    (request: WorkspaceFolderRequestV1) => deps.session.listFolder(request.path));

  register(WORKSPACE_CHANNELS.fileIndex, isWorkspaceRequestV1,
    () => deps.session.fileIndex());

  register(WORKSPACE_CHANNELS.noteLinks, isWorkspaceFolderRequestV1,
    (request: WorkspaceFolderRequestV1) => deps.session.noteLinks(request.path));

  register(WORKSPACE_CHANNELS.recentFolders, isWorkspaceRequestV1,
    async () => ({ version: NOTO_WORKSPACE_VERSION, files: await deps.recentFolders() } as const));

  register(WORKSPACE_CHANNELS.openRecentFolder, isWorkspaceOpenPathRequestV1,
    (request: WorkspaceOpenPathRequestV1) => deps.session.openFolderPath(request.path));

  register(WORKSPACE_CHANNELS.folder, isWorkspaceRequestV1,
    () => deps.session.currentFolder());

  register(WORKSPACE_CHANNELS.reveal, isWorkspaceRevealRequestV1,
    (request: WorkspaceRevealRequestV1) => deps.session.reveal(request.target));

  register(WORKSPACE_CHANNELS.openExternal, isWorkspaceOpenExternalRequestV1,
    (request: WorkspaceOpenExternalRequestV1) => deps.session.openExternal(request.url));

  register(WORKSPACE_CHANNELS.newFile, isWorkspaceRequestV1,
    () => deps.session.newFile());

  register(WORKSPACE_CHANNELS.treeMenu, isWorkspaceTreeMenuRequestV1,
    (request: WorkspaceTreeMenuRequestV1) => deps.session.treeMenu(request.path, request.kind, request.also ?? []));

  register(WORKSPACE_CHANNELS.searchContent, isWorkspaceContentRequestV1,
    (request: WorkspaceContentRequestV1) => deps.session.searchContent(request.query, {
      caseSensitive: request.caseSensitive,
      wholeWord: request.wholeWord,
      regex: request.regex,
      ...(request.smartCase !== undefined ? { smartCase: request.smartCase } : {}),
      ...(request.extended !== undefined ? { extended: request.extended } : {}),
    }, request.scope, {
      ...(request.maxPerFile !== undefined ? { maxPerFile: request.maxPerFile } : {}),
      ...(request.maxFiles !== undefined ? { maxFiles: request.maxFiles } : {}),
    }));

  register(WORKSPACE_CHANNELS.tagIndex, isWorkspaceRequestV1,
    () => deps.session.tagIndex());

  register(WORKSPACE_CHANNELS.notesByTag, isWorkspaceNotesByTagRequestV1,
    (request: WorkspaceNotesByTagRequestV1) => deps.session.notesByTag(request.tag));

  // Read-only: git log and cat-file on one note in the open folder, and only
  // a commit and path from that note's own history.
  register(WORKSPACE_CHANNELS.undoLinks, isWorkspaceUndoLinksRequestV1,
    (request: WorkspaceUndoLinksRequestV1) => deps.session.undoLinks(request.pass));
  register(WORKSPACE_CHANNELS.gitScope, isWorkspaceGitScopeRequestV1,
    (request: WorkspaceGitScopeRequestV1) => deps.session.gitScope(request.scope, request.back));
  register(WORKSPACE_CHANNELS.gitScopeDiff, isWorkspaceGitScopeDiffRequestV1,
    (request: WorkspaceGitScopeDiffRequestV1) => deps.session.gitScopeDiff(request.path, request.scope, request.back));

  register(WORKSPACE_CHANNELS.folderHistory, isWorkspaceFolderRequestV1,
    (request: WorkspaceFolderRequestV1) => deps.session.folderHistory(request.path));
  register(WORKSPACE_CHANNELS.folderMemory, isWorkspaceFolderRequestV1,
    (request: WorkspaceFolderRequestV1) => deps.session.folderMemory(request.path));
  register(WORKSPACE_CHANNELS.notePassage, isWorkspaceNotePassageRequestV1,
    (request: WorkspaceNotePassageRequestV1) => deps.session.notePassage(request.path, request.text));
  register(WORKSPACE_CHANNELS.noteHistory, isWorkspaceNoteHistoryRequestV1,
    (request: WorkspaceNoteHistoryRequestV1) => deps.session.noteHistory(request.path));

  // The one write here: the files `noto-vault init` makes, in the open folder,
  // after the window has said what they are and the person has agreed.
  // Both ask the person in a sheet main shows, so nothing in the window can answer for them.
  register(WORKSPACE_CHANNELS.keepMemory, isWorkspaceRequestV1,
    () => deps.session.keepMemory());
  register(WORKSPACE_CHANNELS.trustMemory, isWorkspaceRequestV1,
    () => deps.session.trustMemory());
  // Agents: listing them, and adding one or taking a key back after main has asked the person.
  register(WORKSPACE_CHANNELS.memoryAgents, isWorkspaceAgentRequestV1,
    (request: WorkspaceAgentRequestV1) => deps.session.memoryAgents(request.action));
  register(WORKSPACE_CHANNELS.memoryPrivacy, isWorkspaceMemoryPrivacyRequestV1,
    (request: WorkspaceMemoryPrivacyRequestV1) => deps.session.memoryPrivacy(request.note));
  register(WORKSPACE_CHANNELS.memoryFolder, isWorkspaceMemoryFolderRequestV1,
    (request: WorkspaceMemoryFolderRequestV1) => deps.session.memoryFolder(request.action));
  register(WORKSPACE_CHANNELS.memoryAsk, isWorkspaceMemoryAskRequestV1,
    (request: WorkspaceMemoryAskRequestV1) => deps.session.memoryAsk(request.cue, request.note));
  // Review: reads, and the writes the person asked for (accept, link, take back), each refusing notes with unsaved edits.
  register(WORKSPACE_CHANNELS.memoryReview, isWorkspaceReviewRequestV1,
    (request: WorkspaceReviewRequestV1) => deps.session.memoryReview(request.action));

  // Read-only: what the folder's memory holds about one note in it.
  register(WORKSPACE_CHANNELS.noteMemory, isWorkspaceFolderRequestV1,
    (request: WorkspaceFolderRequestV1) => deps.session.noteMemory(request.path));

  register(WORKSPACE_CHANNELS.noteVersion, isWorkspaceNoteVersionRequestV1,
    (request: WorkspaceNoteVersionRequestV1) => deps.session.noteVersion(request.path, request.commit, request.at));

  register(WORKSPACE_CHANNELS.notePreview, isWorkspaceNotePreviewRequestV1,
    (request: WorkspaceNotePreviewRequestV1) => deps.session.notePreview(request.path, request.line));

  // The command palette lists the application menu and runs a choice as the
  // menu does (`menu-commands.ts`).
  register(WORKSPACE_CHANNELS.menuCommands, isWorkspaceRequestV1, () => ({
    version: NOTO_WORKSPACE_VERSION, commands: listMenuCommands(Menu.getApplicationMenu()),
  }));
  register(WORKSPACE_CHANNELS.runMenuCommand, isWorkspaceRunMenuCommandRequestV1,
    (request: WorkspaceRunMenuCommandRequestV1) => ({
      version: NOTO_WORKSPACE_VERSION, ran: runMenuCommand(Menu.getApplicationMenu(), request.id),
    }));

  // Rename, duplicate, trash and new folder. Main re-resolves the target and
  // checks it against the open folder at the moment it acts, so a row that has
  // gone stale since the menu opened is refused rather than acted on.
  register(WORKSPACE_CHANNELS.manageEntry, isWorkspaceEntryRequestV1,
    (request: WorkspaceEntryRequestV1) => deps.session.manageEntry(request));

  // Read-only and cheap: the marks main already holds, never a fresh status.
  register(WORKSPACE_CHANNELS.gitMarks, isWorkspaceRequestV1,
    () => deps.session.gitMarks());

  register(WORKSPACE_CHANNELS.exportRendered, isWorkspaceExportRequestV1,
    (request: WorkspaceExportRequestV1) => deps.session.exportRendered(request));

  register(WORKSPACE_CHANNELS.activateTab, isWorkspaceTabRequestV1,
    (request: WorkspaceTabRequestV1) => {
      const opened = deps.session.activate(request.path);
      // A tab that is not open is not an error worth failing the call over; the
      // renderer's list was simply a moment out of date.
      if (opened) {
        deps.onMenuStale();
        void visits.opened(deps.session.folder, request.path);
      }
      return { version: NOTO_WORKSPACE_VERSION, opened: opened ? openedNote(opened) : null } as const;
    });

  register(WORKSPACE_CHANNELS.closeTab, isWorkspaceTabRequestV1,
    (request: WorkspaceTabRequestV1) => {
      deps.session.close(request.path, { remember: request.release !== true, ...(request.keep !== undefined ? { keep: request.keep } : {}) });
      deps.onMenuStale();
      return { version: NOTO_WORKSPACE_VERSION, tabs: deps.session.tabs() } as const;
    });

  register(WORKSPACE_CHANNELS.openDialog, isWorkspaceRequestV1, async () => {
    const opened = await deps.session.openWithDialog();
    if (opened) deps.onMenuStale();
    return { version: NOTO_WORKSPACE_VERSION, opened: opened ? openedNote(opened) : null } as const;
  });

  register(WORKSPACE_CHANNELS.openPath, isWorkspaceOpenPathRequestV1,
    async (request: WorkspaceOpenPathRequestV1) => {
      const reply = await deps.session.openPath(request.path);
      deps.onMenuStale();
      if ('opened' in reply) void visits.opened(deps.session.folder, request.path, request.from);
      return openReply(reply);
    });

  register(WORKSPACE_CHANNELS.saveAsDialog, isWorkspaceRequestV1, async () => {
    const chosen = await deps.session.saveAsWithDialog();
    return { version: NOTO_WORKSPACE_VERSION, path: chosen?.path ?? null, token: chosen?.token ?? null } as const;
  });

  register(WORKSPACE_CHANNELS.recent, isWorkspaceRequestV1, async (_request: WorkspaceRequestV1) => {
    await deps.recent.load();
    return { version: NOTO_WORKSPACE_VERSION, files: deps.recent.list() } as const;
  });

  register(WORKSPACE_CHANNELS.debugFeed, isWorkspaceRequestV1, () => {
    const consoleEntries = (deps.consoleRecent?.() ?? []).slice(-200).map((entry) => ({
      timestamp: entry.timestamp.slice(0, 64),
      level: Math.min(Math.max(0, Math.floor(entry.level)), 10),
      message: entry.message.slice(0, 4096),
      line: Math.max(0, Math.floor(entry.line)),
      source: entry.source.slice(0, 256),
      noise: Boolean(entry.noise),
    }));
    const rawLogs = typeof deps.logger.tail === 'function' ? deps.logger.tail(200, null) : [];
    const logEntries = rawLogs.map((raw) => {
      const { timestamp, event, process: _proc, ...rest } = raw;
      const summary = Object.keys(rest).length === 0 ? '' : JSON.stringify(rest).slice(0, 2048);
      return {
        timestamp: String(timestamp ?? '').slice(0, 64),
        event: String(event ?? 'event').slice(0, 128),
        summary,
      };
    });
    return { version: NOTO_WORKSPACE_VERSION, consoleEntries, logEntries } as const;
  });
}
