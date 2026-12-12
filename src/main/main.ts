import { randomUUID } from 'node:crypto';
import { isTrustedRendererSender } from './ipc/trusted-renderer';
import { startTrackpadSwipe, swipeBridgePath, type TrackpadSwipe } from './trackpad-swipe';
import { ipcMain } from 'electron';
import { isWorkspaceDirtyEventV1, isWorkspaceSwipeAnswerV1, isWorkspaceTextReplyV1, isWorkspaceUnsavedEventV1 } from '../shared/workspace/v1/validate';
import {
  NOTO_WORKSPACE_VERSION, WORKSPACE_CHANNELS,
} from '../shared/workspace/v1/contracts';
import { startRemoteServer, type RunningRemote } from './remote/server';
import { TokenStore } from './remote/token-store';
import { confineRemoteOpenPath } from './remote/resolve-open-path';
import {
  NOTO_SETTINGS_VERSION, SETTINGS_CHANNELS, type MenuCommandV1, type MenuShortcutV1, type NotoSettingsV1, type NotoTheme, type RemoteStatusReplyV1,
} from '../shared/settings/v1/contracts';
import { ensureThemeFolder, listThemes } from './workspace/themes';
import path from 'node:path';
import { statSync } from 'node:fs';
import { readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { app, BrowserWindow, dialog, nativeTheme, shell } from 'electron';
import { FileTruthStoreV1 } from './file-truth/v1/file-truth-store';
import { registerFileTruthHandlers } from './file-truth/v1/register-file-truth-handlers';
import { registerIpcHandlers } from './ipc/register-handlers';
import { createLogger } from './logger';
import { QUIT_DEADLINE_MS, QuitGuard } from './quit-guard';
import { CapabilityBroker } from './plugins/capability-broker';
import { LocalPluginStateStore } from './plugins/local-plugin-state-store';
import { PluginRegistry, bundledPluginCatalog } from './plugins/plugin-registry';
import {
  bundledPluginResourceRoot,
  discoverBundledPluginCatalog,
} from './plugins/bundled-plugin-discovery';
import { RendererLeaseBridge } from './plugins/renderer-lease-bridge';
import { ServiceHost } from './plugins/service-host';
import { memoryWorkerPath, systemMemoryWorker } from './workspace/memory-host';
import { FolderList, MemoryTrust } from './workspace/memory-trust';
import { ExperimentalPluginRuntimeHost } from './plugins/experimental-plugin-runtime-host';
import { PluginInstaller } from './plugins/plugin-installer';
import { discoverUserPlugins, FRESH_MARKER, joinCatalog, readUserPluginCode, userPluginCodeUrl, type SetAsidePlugin, type UserPlugin } from './plugins/user-plugins';
import { describeSource } from '../shared/plugins/install-record';
import { installNotoProtocol, isAllowedRendererUrl, registerNotoScheme } from './protocol/register-app-protocol';
import { IPC_CHANNELS } from '../shared/ipc/contracts';
import type { PluginCatalog } from '../shared/plugins/catalog';
import { PLUGIN_LIFECYCLE_VERSION } from '../shared/plugins/lifecycle';
import { createEditorWindow, headless, type RendererConsoleState } from './windows/create-editor-window';
import {
  EDITOR_CHROME_COLORS,
  resolveEditorChromeTone,
  syncEditorTitleBarOverlay,
} from './windows/editor-window-chrome';
import { FrontAtQuit, noteToReopen, RecentFiles } from './workspace/recent-files';
import { SettingsStore } from './workspace/settings-store';
import { registerSettingsHandlers } from './workspace/register-settings-handlers';
import { WorkspaceSession, MAX_TABS } from './workspace/session';
import { installApplicationMenu, sendPasteText } from './workspace/menu';
import { registerWorkspaceHandlers } from './workspace/register-workspace-handlers';
import { registerAssetHandlers } from './workspace/register-asset-handlers';
import { AppUpdater } from './updates/app-updater';
import { applyAppIcon } from './app-icon';
import { UPDATE_CHECK_EVERY_MS } from '../shared/updates/v1/contracts';
import { portableDataDirectory, runsPortable } from './portable';
import { registerUpdateHandlers } from './updates/register-update-handlers';
import { useSha256 } from '../shared/sha256';
import { nativeSha256 } from './native-sha256';

/** An `http://127.0.0.1:<port>` origin, and nothing that only starts like one. */
function isLoopbackOrigin(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port !== '' && value === url.origin;
  } catch {
    return false;
  }
}

// The shared Markdown layer hashes in plain JavaScript so that it runs in any
// host. This process has Node's native hash, which gives the same digests three
// to four times faster, and a large save hashes the whole file several times.
useSha256(nativeSha256);

registerNotoScheme();

const argumentValue = (name: string): string | null => {
  const prefix = `--${name}=`;
  const argument = process.argv.find((value) => value.startsWith(prefix));
  return argument ? argument.slice(prefix.length) : null;
};

const explicitUserData = argumentValue('user-data-dir');
if (explicitUserData) app.setPath('userData', path.resolve(explicitUserData));

/**
 * A document named on the command line, from a file association, or by the
 * `open-file` event. This is a convenience, not the only way in: the
 * application menu opens documents without any of it.
 */
const markdownArgument = (argv: readonly string[]): string | null =>
  argv.find((value) => !value.startsWith('-') && /\.(md|markdown|mdown|mkd|txt)$/i.test(value)) ?? null;

const isDirectory = (candidate: string): boolean => {
  try {
    return statSync(candidate).isDirectory();
  } catch {
    return false;
  }
};

/*
 * The portable zip's `data` folder beside Noto.exe holds this Noto's settings
 * (`portable.ts`). Set before anything reads the user data path, the single
 * instance lock included; an explicit --user-data-dir still wins.
 */
const portableInput = {
  execPath: process.execPath,
  platform: process.platform,
  packaged: app.isPackaged,
  isDirectory,
  appImage: process.env.APPIMAGE,
};
const portableData = explicitUserData ? null : portableDataDirectory(portableInput);
if (portableData) app.setPath('userData', portableData);

/**
 * A folder named on the command line, as `noto ~/notes`.
 *
 * Resolved against the working directory, since that is what a shell means
 * by a relative path. In development the first argument is the app itself,
 * which is a directory, so the scan starts after it there.
 */
const folderArgument = (argv: readonly string[], cwd: string = process.cwd()): string | null => {
  for (const value of argv) {
    if (value.startsWith('-')) continue;
    const candidate = path.resolve(cwd, value);
    if (isDirectory(candidate)) return candidate;
  }
  return null;
};

const launchArguments = app.isPackaged ? process.argv.slice(1) : process.argv.slice(2);
const openArgument = argumentValue('open');
const folderFlag = argumentValue('folder');
/*
 * Folder resolution order: an explicit `--folder=`, then `--open=` when that
 * path is itself a directory, then a bare positional directory. The code-viewer
 * e2e (and anyone launching `noto --open=note.md --folder=vault`) needs the
 * flag; without it the note still brings its parent folder, but as a restore
 * rather than a choice, so the rail stays shut.
 */
let pendingOpenFolder: string | null = folderFlag && isDirectory(folderFlag)
  ? path.resolve(folderFlag)
  : openArgument && isDirectory(openArgument)
    ? path.resolve(openArgument)
    : folderArgument(launchArguments);
let pendingOpenPath: string | null = openArgument && !isDirectory(openArgument)
  ? openArgument
  : markdownArgument(launchArguments);

const evidenceDirectory = path.resolve(
  process.env.NTO_EVIDENCE_DIR ?? path.join(app.getPath('userData'), 'evidence'),
);
const logger = createLogger(evidenceDirectory);
const rendererConsole: RendererConsoleState = { errors: 0, warnings: 0, recent: [] };
let editorWindow: BrowserWindow | null = null;
let trackpadSwipe: TrackpadSwipe | null = null;
let session: WorkspaceSession | null = null;

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  // A folder dropped on the dock icon opens as the workspace, not as a file.
  if (isDirectory(filePath)) {
    if (session) void session.openFolderPath(filePath).catch(() => logger.log('workspace_open_folder_failed', {}));
    else pendingOpenFolder = filePath;
    return;
  }
  if (session) void session.openPath(filePath).catch((error) => logger.log('workspace_open_file_failed', {
    code: error instanceof Error ? error.message.split(':', 1)[0] : 'OPEN_FAILED',
  }));
  else pendingOpenPath = filePath;
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    // Relative to where the second launch was run, not to this process: a
    // shell's `noto notes.md` means the notes.md beside that shell.
    const folder = folderArgument(argv.slice(1), workingDirectory);
    if (folder && session) {
      void session.openFolderPath(folder).catch(() => logger.log('workspace_open_folder_failed', {}));
    }
    const named = markdownArgument(argv);
    const candidate = named ? path.resolve(workingDirectory, named) : null;
    if (candidate && session) {
      void session.openPath(candidate).catch((error) => {
        const message = error instanceof Error ? error.message : '';
        logger.log('workspace_open_file_failed', { code: message.split(':', 1)[0] || 'OPEN_FAILED', error: message.slice(0, 300) });
      });
    }
    if (editorWindow && !headless()) {
      if (editorWindow.isMinimized()) editorWindow.restore();
      editorWindow.focus();
    }
  });
}

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

/**
 * Whether a window should come up above the others.
 *
 * Held here rather than read from the store, because a window is rebuilt on
 * `activate` after every window has been closed, which happens outside the
 * scope the store lives in. Losing the setting at that moment would be losing
 * it exactly when the reader notices.
 */
let windowAlwaysOnTop = false;

/*
 * Unsaved notes, as the renderer last reported them, and the question asked
 * before they are lost.
 *
 * Nothing used to ask: Close Tab, closing the window and quitting all went
 * through with edits in notes that were never saved, and autosave is off by
 * default. Each now asks first. Main only learns about the note in front
 * through `dirtyChanged`, so the renderer reports every loaded note that has
 * unsaved changes. A packaged test build asks only when a test opts in, since
 * the harness closes the app between tests with notes left unsaved.
 */
let unsavedPaths: readonly string[] = [];
/** Set once the reader chose to discard, so the quit that follows goes through. */
let discardConfirmed = false;
const unsavedPromptEnabled = __NTO_PACKAGE_VARIANT__ !== 'e2e' || process.env.NOTO_UNSAVED_PROMPT === '1';
const quitHeldForUnsaved = (): boolean => unsavedPromptEnabled && !discardConfirmed && unsavedPaths.length > 0;
let askingAboutUnsaved = false;

/** A page's scheme only, for the log: its address can name a note. */
function pageKind(url: string): string {
  try { return new URL(url).protocol.replace(/:$/, ''); } catch { return 'none'; }
}

/**
 * Keeps a quit that has begun from leaving a process behind (`quit-guard.ts`).
 * Registered here rather than in `run()`, so it also covers a quit that comes
 * before start-up has finished, as Playwright's close often does.
 */
const quitDeadline = Number(process.env.NOTO_E2E_QUIT_DEADLINE_MS);
const quitGuard = new QuitGuard({
  deadlineMs: __NTO_PACKAGE_VARIANT__ === 'e2e' && quitDeadline > 0 ? quitDeadline : QUIT_DEADLINE_MS,
  log: (event, details) => logger.log(event, details),
  exit: (code) => app.exit(code),
  openWindows: () => BrowserWindow.getAllWindows().map((window) => ({
    visible: window.isVisible(),
    page: window.webContents.isDestroyed() ? 'gone' : pageKind(window.webContents.getURL()),
  })),
  onUncaught: (listener) => { process.on('uncaughtException', listener); },
});
app.on('before-quit', () => { if (!quitHeldForUnsaved()) quitGuard.begin(); });
app.on('will-quit', () => quitGuard.reached('will-quit'));

// A test build can be told to break its own quit, so a spec can prove that a
// quit which throws, or which something keeps holding, still ends.
if (__NTO_PACKAGE_VARIANT__ === 'e2e') {
  const fault = process.env.NOTO_E2E_QUIT_FAULT;
  if (fault === 'throw') app.on('before-quit', () => { throw new Error('QUIT_FAULT: the test build was told to throw'); });
  if (fault === 'hold') app.on('before-quit', (event) => event.preventDefault());
}

function holdQuitForUnsaved(): void {
  if (askingAboutUnsaved) return;
  askingAboutUnsaved = true;
  const names = unsavedPaths.map((filePath) => path.basename(filePath));
  const listed = names.slice(0, 6).join('\n') + (names.length > 6 ? `\nand ${names.length - 6} more` : '');
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    message: names.length === 1 ? `"${names[0]}" has unsaved changes.` : `${names.length} notes have unsaved changes.`,
    detail: `${names.length > 1 ? `${listed}\n\n` : ''}Quitting now loses those changes.`,
    buttons: ['Review Changes', 'Discard and Quit'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const window = editorWindow && !editorWindow.isDestroyed() ? editorWindow : null;
  void (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)).then(({ response }) => {
    askingAboutUnsaved = false;
    if (response === 1) {
      logger.log('unsaved_discarded_on_quit', { notes: names.length });
      discardConfirmed = true;
      app.quit();
      return;
    }
    // Back to the first of them, so the reader can save or drop it.
    window?.show();
    window?.focus();
    const first = unsavedPaths[0];
    if (first) void session?.openPath(first).catch(() => {});
  });
}

/**
 * The interface's size (`uiScale`), applied as the window's zoom, as a
 * browser zooms a page, so every part of the interface grows in proportion.
 * The renderer holds the document's text and the sidebar's names to their
 * own sizes against it. Set again on each load, since a reload starts over.
 */
let interfaceZoom = 1;
/** Whether the tree lists code files, as the git marks were last read for. */
let codeViewerShown = true;
function applyInterfaceZoom(): void {
  if (editorWindow && !editorWindow.isDestroyed()) editorWindow.webContents.setZoomFactor(interfaceZoom);
}

function createApplicationWindow(preloadPath: string, theme: NotoTheme = 'system'): BrowserWindow {
  editorWindow = createEditorWindow(preloadPath, logger, rendererConsole, {
    theme,
    shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
  });
  if (windowAlwaysOnTop) editorWindow.setAlwaysOnTop(true);
  editorWindow.webContents.on('did-finish-load', applyInterfaceZoom);
  editorWindow.on('closed', () => { editorWindow = null; });
  // Two fingers across the trackpad go back and forward, as in a browser (macOS).
  trackpadSwipe?.stop();
  trackpadSwipe = startTrackpadSwipe(editorWindow, swipeBridgePath(app.isPackaged, process.resourcesPath, app.getAppPath()),
    (event, detail) => logger.log(event, detail));
  editorWindow.on('closed', () => { trackpadSwipe?.stop(); trackpadSwipe = null; });
  // Closing the window quits the app (`window-all-closed`), so it asks the
  // same question quitting does, while the window is still there to go back to.
  editorWindow.on('close', (event) => {
    if (!quitHeldForUnsaved()) return;
    event.preventDefault();
    holdQuitForUnsaved();
  });
  // Back from another program, which may have been a terminal that committed
  // or an editor that wrote a note. Not a poll: once per return, debounced.
  editorWindow.on('focus', () => session?.refreshGitMarks());
  return editorWindow;
}

function syncWindowChromeTheme(theme: NotoTheme): void {
  const window = editorWindow;
  if (!window || window.isDestroyed()) return;
  syncEditorTitleBarOverlay(
    process.platform,
    (options) => window.setTitleBarOverlay(options),
    theme,
    nativeTheme,
  );
  /* Match the frame fill to the title bar so a resize flash is not a white strip. */
  const tone = resolveEditorChromeTone(theme, nativeTheme.shouldUseDarkColors);
  window.setBackgroundColor(EDITOR_CHROME_COLORS[tone].background);
}

async function run(): Promise<void> {
  await app.whenReady();
  app.setAppUserModelId('dev.lr00rl.noto');
  const rendererRoot = path.join(__dirname, '..', 'renderer', 'main_window');
  // Plugins the reader installed, found below once the bundled ones are; the
  // protocol asks this map for a plugin's code, so it is declared first.
  let userPlugins = new Map<string, UserPlugin>();
  let userPluginsSetAside: SetAsidePlugin[] = [];
  await installNotoProtocol(rendererRoot, logger, { roots: () => session?.imageRoots() ?? [], pageRoots: () => session?.pageRoots() ?? [] }, async (id, digest, trust) => {
    // Served only at the address for the trust it has: a sandboxed plugin's
    // code never at the page's own origin.
    const plugin = userPlugins.get(id);
    return plugin && plugin.trust === trust ? readUserPluginCode(plugin, digest) : null;
  });

  const serviceModulePath = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', '.vite', 'build', 'fs-service.js')
    : path.join(__dirname, 'fs-service.js');
  const broker = new CapabilityBroker();
  const serviceHost = new ServiceHost(serviceModulePath, null, broker, logger);
  const experimentalRuntimeRoot = path.join(__dirname, '..', 'renderer', 'plugin_runtime');
  const experimentalRuntimeHost = new ExperimentalPluginRuntimeHost({
    pluginPreloadPath: path.join(__dirname, 'plugin-preload.js'),
    runtimeHtmlBytes: await readFile(path.join(experimentalRuntimeRoot, 'index.html')),
    bootstrapModuleBytes: await readFile(path.join(experimentalRuntimeRoot, 'bootstrap.js')),
    diagnostic: (event, details) => logger.log(`experimental_plugin_${event}`, details),
  }, () => {
    const window = editorWindow;
    return window && !window.webContents.isDestroyed() ? window.webContents.getOSProcessId() : null;
  });

  const pluginResourceRoot = bundledPluginResourceRoot({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
  });
  let pluginCatalog: PluginCatalog;
  let pluginDiscoveryFailure: string | undefined;
  try {
    pluginCatalog = await discoverBundledPluginCatalog(pluginResourceRoot);
  } catch (error) {
    pluginCatalog = bundledPluginCatalog;
    pluginDiscoveryFailure = error instanceof Error ? error.message.split(':', 1)[0] : 'PLUGIN_DISCOVERY_UNAVAILABLE';
    logger.log('plugin_manifest_discovery_failed_visible', { code: pluginDiscoveryFailure });
  }
  const userPluginRoot = path.join(app.getPath('userData'), 'plugins', 'user');
  try {
    const found = await discoverUserPlugins(userPluginRoot);
    const joined = joinCatalog(pluginCatalog, found.plugins);
    pluginCatalog = joined.catalog;
    userPlugins = new Map(joined.joined.map((plugin) => [plugin.manifest.id, plugin]));
    userPluginsSetAside = [...found.setAside, ...joined.setAside];
    if (userPluginsSetAside.length > 0) {
      logger.log('user_plugins_set_aside', { plugins: userPluginsSetAside.map((item) => `${item.folder}: ${item.reason}`.slice(0, 200)) });
    }
  } catch (error) {
    logger.log('user_plugins_unreadable', { error: error instanceof Error ? error.message.slice(0, 200) : 'unknown' });
  }
  const pluginInstaller = new PluginInstaller({
    root: userPluginRoot,
    getWindow: () => editorWindow,
    logger,
    installed: () => userPlugins,
    setAside: () => userPluginsSetAside,
    bundled: () => {
      const bundledManifests = pluginCatalog.plugins.filter((manifest) => !userPlugins.has(manifest.id));
      return {
        ids: new Set(bundledManifests.map((manifest) => manifest.id)),
        hotkeys: new Map(bundledManifests.flatMap((manifest) => manifest.hotkeys.map((hotkey) => [hotkey.keys, manifest.name] as const))),
      };
    },
    marketplace: () => settings.current().pluginMarketplace,
    // A test serves plugin files from this machine instead of GitHub; only
    // the end-to-end build reads the variable.
    ...(__NTO_PACKAGE_VARIANT__ === 'e2e' && isLoopbackOrigin(process.env.NOTO_PLUGIN_RAW_ORIGIN)
      ? { rawOrigin: process.env.NOTO_PLUGIN_RAW_ORIGIN }
      : {}),
  });
  pluginInstaller.register();
  const pluginStateStore = new LocalPluginStateStore(
    path.join(app.getPath('userData'), 'plugins', 'local-state.json'),
    pluginCatalog,
  );
  const rendererLeaseBridge = new RendererLeaseBridge({
    dispatch: (request) => {
      const window = editorWindow;
      if (!window || window.isDestroyed() || window.webContents.isDestroyed()) {
        throw new Error('PLUGIN_RENDERER_DISPOSED');
      }
      if (!isAllowedRendererUrl(window.webContents.mainFrame.url)) {
        throw new Error('PLUGIN_RENDERER_NAVIGATED');
      }
      window.webContents.send(IPC_CHANNELS.pluginRendererRequest, request);
    },
    diagnostic: (code) => logger.log('plugin_renderer_transport_failed', { code }),
  });
  let pluginRegistry!: PluginRegistry;
  pluginRegistry = new PluginRegistry({
    catalog: pluginCatalog,
    install: (pluginId) => {
      const plugin = userPlugins.get(pluginId);
      return plugin ? {
        source: describeSource(plugin.record?.source ?? null),
        trust: plugin.trust,
        codeUrl: userPluginCodeUrl(plugin),
        manifest: plugin.manifest,
      } : null;
    },
    initialDiscoveryFailure: pluginDiscoveryFailure,
    stateStore: pluginStateStore,
    rendererHost: rendererLeaseBridge,
    serviceHost,
    publish: () => {
      const window = editorWindow;
      if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
      if (!isAllowedRendererUrl(window.webContents.mainFrame.url)) return;
      try {
        window.webContents.send(IPC_CHANNELS.pluginSnapshots, {
          version: PLUGIN_LIFECYCLE_VERSION,
          snapshots: pluginRegistry.getSnapshots(),
        });
      } catch {
        logger.log('plugin_snapshot_publish_failed', { code: 'PLUGIN_RENDERER_DISPOSED' });
      }
    },
  });
  try {
    await pluginRegistry.hydrate();
    // Installed or replaced since the last start: switched off, whatever the
    // id's switch said before.
    for (const plugin of userPlugins.values()) {
      if (!plugin.fresh) continue;
      await pluginRegistry.disable(plugin.manifest.id).catch(() => undefined);
      await rm(path.join(plugin.directory, '.noto', FRESH_MARKER), { force: true }).catch(() => undefined);
    }
  } catch (error) {
    logger.log('plugin_state_hydration_failed_visible', {
      code: error instanceof Error ? error.message.split(':', 1)[0] : 'PLUGIN_FAILED',
    });
  }

  const userData = app.getPath('userData');
  // One store per open document, created on demand. Each owns its own accepted
  // revision and recovery journal, which is what keeps tabs from sharing save
  // state.
  const createStore = () => new FileTruthStoreV1(userData, logger);

  const recent = new RecentFiles(path.join(userData, 'recent-files.json'));
  await recent.load();
  // The same store, a second time: a recent folder is a path with a name and a
  // timestamp, exactly like a recent document, so it does not need its own class.
  const recentFolders = new RecentFiles(path.join(userData, 'recent-folders.json'));
  await recentFolders.load();
  const frontAtQuit = new FrontAtQuit(path.join(userData, 'front-at-quit.json'));
  const settings = new SettingsStore(path.join(userData, 'settings.json'));
  await settings.load();
  interfaceZoom = settings.current().uiScale;
  const updater = new AppUpdater({
    getWindow: () => editorWindow,
    logger,
    getChannel: () => settings.current().updateChannel,
    getAutoDownload: () => settings.current().autoDownloadUpdates,
    portable: runsPortable(portableInput),
  });
  /** The update track the updater was last set to, so only a change of track resets what it found. */
  let updateTrack = settings.current().updateChannel;
  session = new WorkspaceSession(
    createStore, recent, () => editorWindow, logger, recentFolders,
    () => settings.current().treeSort,
    () => settings.current().codeViewer,
    () => settings.current().remoteImages,
  );
  session.useMemory({
    startWorker: systemMemoryWorker(memoryWorkerPath(app.isPackaged, process.resourcesPath, __dirname)),
    trust: new MemoryTrust(path.join(app.getPath('userData'), 'memory-trust.json'), (event, fields) => logger.log(event, fields)),
    // The vault's command line, which an agent's copied setup runs with Node.
    cli: memoryWorkerPath(app.isPackaged, process.resourcesPath, __dirname, 'noto-vault.js'),
    unrecorded: new FolderList(path.join(app.getPath('userData'), 'memory-unrecorded.json'), (event, fields) => logger.log(event, fields)),
  });
  // Registered first of the quit listeners. Node runs every listener even
  // when one prevents the quit, so the others check the same hold.
  app.prependListener('before-quit', (event) => {
    if (!quitHeldForUnsaved()) return;
    event.preventDefault();
    holdQuitForUnsaved();
  });
  let documentsClosed = false;
  app.on('before-quit', () => {
    if (quitHeldForUnsaved() || documentsClosed) return;
    documentsClosed = true;
    // Before the notes close, while the one in front is still known.
    frontAtQuit.save(session?.currentPath ?? null);
    session?.closeAll();
  });

  /*
   * The two ticks in the View menu.
   *
   * Read-only lives here rather than in settings because it is a property of
   * this window right now, not a preference: a reader turns it on to consult a
   * note and expects a fresh window to be writable.
   */
  windowAlwaysOnTop = settings.current().alwaysOnTop;
  /*
   * The line endings shown as ticked.
   *
   * Read from the document in front, because that is where the truth is, with
   * an override for the moment between the reader choosing an ending and the
   * save that writes it: until then the file still has the old one and the menu
   * would keep saying so. Cleared when a different document comes forward.
   */
  const chosen: { lineEnding?: 'lf' | 'crlf'; finalNewline?: boolean } = {};
  let shownDocument: string | null = null;
  const documentShape = () => {
    const current = session?.current ?? null;
    if (current?.document.documentId !== shownDocument) {
      shownDocument = current?.document.documentId ?? null;
      chosen.lineEnding = undefined;
      chosen.finalNewline = undefined;
    }
    const own = current?.document.envelope;
    return {
      // A file with no newline at all in it has no ending of its own, so the
      // menu shows the one a new file would be written with.
      lineEnding: chosen.lineEnding ?? (own?.lineEnding === 'crlf' ? 'crlf' : 'lf'),
      finalNewline: chosen.finalNewline ?? own?.hasFinalNewline ?? true,
    } as const;
  };
  /*
   * The themes folder, beside the settings file.
   *
   * A folder rather than a preference holding one path, because a reader with
   * three themes wants to try them, and a menu of what is there is the whole
   * of Typora's interaction with them. Picking one writes the same
   * `customCssPath` a hand-typed path writes, so there is one way a stylesheet
   * reaches the window.
   */
  const themeFolder = await ensureThemeFolder(path.join(userData, 'themes'));
  let themes = await listThemes(themeFolder);
  const menuState = {
    readOnly: false,
    alwaysOnTop: windowAlwaysOnTop,
    gitMarks: settings.current().gitMarks,
    noteMarks: settings.current().noteMarks,
    codeWrap: settings.current().codeWrap,
    treeSort: settings.current().treeSort,
    themes,
    themePath: settings.current().customCssPath,
    disabledShortcuts: settings.current().disabledShortcuts,
    shortcutKeys: settings.current().shortcutKeys,
  };
  // What the menu held when it was last built, for the Shortcuts pane, and
  // every command with its own key, for moving one.
  let menuShortcutList: readonly MenuShortcutV1[] = [];
  let menuCommandList: readonly MenuCommandV1[] = [];
  if (windowAlwaysOnTop) editorWindow?.setAlwaysOnTop(true);
  const refreshMenu = () => { ({ shortcuts: menuShortcutList, commands: menuCommandList } = installApplicationMenu(() => editorWindow, recent.list(), {
    openDialog: () => { void session?.openWithDialog().then(refreshMenu).catch(reportOpenFailure); },
    openPath: (filePath) => { void session?.openPath(filePath).then(refreshMenu).catch(reportOpenFailure); },
    openFolder: () => { void session?.openFolderWithDialog().catch(reportOpenFailure); },
    refreshFolder: () => { session?.refreshFolder(); },
    pastePlain: () => sendPasteText(editorWindow),
    print: () => {
      editorWindow?.webContents.print({ printBackground: true }, (ok, reason) => {
        logger.log('print', { ok, reason: reason || undefined });
      });
    },
    importDocument: () => {
      void session?.importDocument().then((outcome) => {
        refreshMenu();
        if (!outcome.imported && outcome.reason !== 'cancelled') reportImportRefusal(outcome.reason);
      }).catch(() => reportImportRefusal('failed'));
    },
    closeTab: () => {
      const current = session?.currentPath;
      if (!current) return;
      if (!unsavedPromptEnabled || !unsavedPaths.includes(current)) {
        session?.close(current);
        return;
      }
      const window = editorWindow;
      if (!window || window.isDestroyed()) return;
      void dialog.showMessageBox(window, {
        type: 'warning',
        message: `Save the changes to "${path.basename(current)}" before closing it?`,
        detail: 'If you don\'t save, the changes are lost.',
        buttons: ['Save', 'Don\'t Save', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      }).then(({ response }) => {
        // The note in front may have changed while the question was up.
        if (session?.currentPath !== current) return;
        if (response === 0) {
          window.webContents.send(WORKSPACE_CHANNELS.menuCommand, { version: NOTO_WORKSPACE_VERSION, command: 'save-and-close' });
        } else if (response === 1) {
          session?.close(current);
        }
      });
    },
    reopenClosed: () => {
      void session?.reopenClosed().then(() => refreshMenu()).catch(reportOpenFailure);
    },
    chooseTheme: (themePath: string) => {
      void settings.update({ customCssPath: themePath }).then((written: NotoSettingsV1) => {
        menuState.themePath = written.customCssPath;
        refreshMenu();
        editorWindow?.webContents.send(SETTINGS_CHANNELS.changed, {
          version: NOTO_SETTINGS_VERSION, settings: written,
        });
      }).catch(() => logger.log('settings_theme_write_failed', {}));
    },
    openThemeFolder: () => {
      // Listed again on the way out, so a stylesheet dropped in while the
      // folder is open is on the menu the next time it is pulled down.
      void shell.openPath(themeFolder).then(async () => {
        themes = await listThemes(themeFolder);
        menuState.themes = themes;
        refreshMenu();
      }).catch(() => logger.log('settings_theme_folder_failed', {}));
    },
    clearRecent: () => {
      void Promise.all(recent.list().map((file) => recent.forget(file.path))).then(refreshMenu);
    },
    checkUpdates: () => {
      void updater.check('manual').catch(() => logger.log('update_menu_check_failed', {}));
    },
  }, { ...menuState, ...documentShape() }, (command) => {
    // The renderer owns whether the editor is read-only, and this menu shows a
    // tick for it. Both flip on the same press, from the same starting point,
    // so the tick and the editor agree without a second message to keep them
    // in step.
    if (command === 'line-endings-lf' || command === 'line-endings-crlf') {
      chosen.lineEnding = command === 'line-endings-lf' ? 'lf' : 'crlf';
      refreshMenu();
      return;
    }
    if (command === 'toggle-final-newline') {
      chosen.finalNewline = !documentShape().finalNewline;
      refreshMenu();
      return;
    }
    if (command !== 'toggle-read-only') return;
    menuState.readOnly = !menuState.readOnly;
    refreshMenu();
  })); };
  /*
   * Say why an import did nothing, in a box rather than in the log.
   *
   * The one that matters is pandoc being absent: the reader has asked for a
   * conversion this app cannot do on its own, and the useful answer names the
   * program and how to get it rather than reporting a failure they cannot act
   * on. It is a message box because main owns the whole operation and there is
   * nothing in the page to attach a message to.
   */
  const reportImportRefusal = (reason: string) => {
    const window = editorWindow;
    const message = reason === 'no-pandoc'
      ? 'Importing needs Pandoc, which is not installed.'
      : reason === 'no-folder'
        ? 'Open a folder first, and the imported note goes in it.'
        : reason === 'unsupported'
          ? 'Noto cannot import that kind of file.'
          : 'That document could not be converted.';
    const detail = reason === 'no-pandoc'
      ? 'Install it with "brew install pandoc", then try again. Noto does not ship Pandoc: it is a large program with its own releases, and one you may already have.'
      : undefined;
    logger.log('document_import_reported', { reason });
    if (!window) return;
    void dialog.showMessageBox(window, { type: 'info', message, detail, buttons: ['OK'] });
  };

  const reportOpenFailure = (error: unknown) => logger.log('workspace_open_failed', {
    code: error instanceof Error ? error.message.split(':', 1)[0] : 'OPEN_FAILED',
  });
  refreshMenu();

  registerIpcHandlers({
    getWindow: () => editorWindow,
    logger,
    rendererConsole,
    pluginRegistry,
    rendererLeaseBridge,
    serviceHost,
  });
  registerFileTruthHandlers({
    session,
    getWindow: () => editorWindow,
    logger,
  });
  registerAssetHandlers({
    session,
    settings: () => settings.current(),
    getWindow: () => editorWindow,
    logger,
  });
  /*
   * The remote control: off until the setting says otherwise.
   *
   * Built in rather than a plugin because what it does is drive the
   * workspace, which is exactly what a plugin is kept away from. It listens
   * on the loopback interface, takes a token from a file only this account
   * can read, and the window says while it is on.
   */
  // What the renderer last said about unsaved changes, which is the only
  // side that knows and the one thing a remote reader needs told.
  let documentDirty = false;
  ipcMain.on(WORKSPACE_CHANNELS.swipeAnswer, (event, value: unknown) => {
    if (!isTrustedRendererSender(editorWindow, event) || !isWorkspaceSwipeAnswerV1(value)) return;
    trackpadSwipe?.answer(value.serial, value.back, value.forward);
  });
  ipcMain.on(WORKSPACE_CHANNELS.dirtyChanged, (event, value: unknown) => {
    if (!isTrustedRendererSender(editorWindow, event) || !isWorkspaceDirtyEventV1(value)) return;
    documentDirty = value.dirty;
  });
  ipcMain.on(WORKSPACE_CHANNELS.unsavedChanged, (event, value: unknown) => {
    if (!isTrustedRendererSender(editorWindow, event) || !isWorkspaceUnsavedEventV1(value)) return;
    unsavedPaths = value.paths;
    session?.setUnsavedPaths(value.paths);
    // What main last heard, readable by a test build, so a spec can wait for
    // the quit's question to have nothing to ask about before it closes.
    if (__NTO_PACKAGE_VARIANT__ === 'e2e') (globalThis as { __notoUnsaved?: readonly string[] }).__notoUnsaved = value.paths;
  });

  /**
   * Ask the window for the note as the editor holds it.
   *
   * Answered on its own channel with the id it was asked with, so two
   * questions in flight cannot be confused for one another, and given up on
   * after a moment: a window busy enough not to answer is one whose file on
   * disk is the better answer anyway.
   */
  const askWindowForText = (): Promise<string | null> => {
    const window = editorWindow;
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return Promise.resolve(null);
    const requestId = `text:${randomUUID()}`;
    return new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => { ipcMain.removeListener(WORKSPACE_CHANNELS.documentTextReply, listener); resolve(null); }, 700);
      const listener = (event: Electron.IpcMainEvent, value: unknown) => {
        if (!isTrustedRendererSender(editorWindow, event) || !isWorkspaceTextReplyV1(value)) return;
        if (value.requestId !== requestId) return;
        clearTimeout(timer);
        ipcMain.removeListener(WORKSPACE_CHANNELS.documentTextReply, listener);
        resolve(value.markdown);
      };
      ipcMain.on(WORKSPACE_CHANNELS.documentTextReply, listener);
      window.webContents.send(WORKSPACE_CHANNELS.documentText, {
        version: NOTO_WORKSPACE_VERSION, requestId,
      });
    });
  };

  const tokens = new TokenStore(path.join(userData, 'remote-token'));
  let remote: RunningRemote | null = null;
  let remoteProblem = '';

  const remoteStatus = async (): Promise<RemoteStatusReplyV1> => ({
    version: NOTO_SETTINGS_VERSION,
    listening: remote !== null,
    port: remote?.port ?? null,
    // Prefer peek() when the socket is up so the pane shows exactly what
    // getToken() accepts — never a second mint that raced the listen path.
    token: settings.current().remoteControl
      ? (tokens.peek() ?? await tokens.current())
      : '',
    problem: remoteProblem,
  });

  /*
   * Where it is listening, written beside the token.
   *
   * A caller has to find the port somehow, and reading it out of a
   * preferences pane by eye is not something a script can do. The file says
   * the port and the process it belongs to, is readable by this account
   * alone like the token, and is removed the moment it stops listening so a
   * stale one never points somewhere nothing is.
   */
  const addressFile = path.join(userData, 'remote.json');
  const writeAddress = async (port: number | null): Promise<void> => {
    try {
      if (port === null) await rm(addressFile, { force: true });
      else {
        await writeFile(
          addressFile,
          `${JSON.stringify({ version: 1, port, pid: process.pid }, null, 2)}\n`,
          { encoding: 'utf8', mode: 0o600 },
        );
      }
    } catch {
      // A file that cannot be written is not worth failing to listen over.
    }
  };

  const applyRemote = async (wanted: boolean): Promise<void> => {
    if (!wanted) {
      remoteProblem = '';
      const running = remote;
      remote = null;
      await running?.stop();
      await writeAddress(null);
      editorWindow?.webContents.send(WORKSPACE_CHANNELS.remoteChanged, {
        version: NOTO_WORKSPACE_VERSION, listening: false, port: null,
      });
      return;
    }
    if (remote) return;
    try {
      // Load once so peek() is set before the first request; the socket then
      // reads through getToken so it stays aligned with whatever the pane shows.
      await tokens.current();
      // A second instance, a build under development beside the one in daily
      // use, needs a port of its own or it can never listen; the default is
      // taken. Loopback only either way, and anything not a user port is ignored.
      const asked = Number.parseInt(process.env.NOTO_REMOTE_PORT ?? '', 10);
      const port = Number.isInteger(asked) && asked >= 1024 && asked <= 65535 ? asked : undefined;
      remote = await startRemoteServer({
        ...(port !== undefined ? { port } : {}),
        deps: {
          getToken: () => tokens.peek() ?? '',
          status: () => ({
            version: app.getVersion(),
            vault: session?.folder ?? null,
            note: session?.currentPath ?? null,
            dirty: documentDirty,
          }),
          readCurrent: async () => {
            const target = session?.currentPath ?? null;
            if (target === null) return null;
            // The editor's own copy first, since that is the one with the
            // unsaved changes in it; the file is the answer when there is no
            // window to ask, or it does not answer in time.
            const live = await askWindowForText();
            if (live !== null) {
              return { path: target, markdown: live, source: 'editor' as const, dirty: documentDirty };
            }
            return {
              path: target,
              markdown: await readFile(target, 'utf8'),
              source: 'disk' as const,
              dirty: documentDirty,
            };
          },
          open: async (target) => {
            // Relative to the open folder, or absolute — but only inside it.
            // openPath itself does not confine (File > Open may leave the
            // folder); the remote path is the one that must not.
            const root = session?.folder ?? null;
            const resolved = await confineRemoteOpenPath(root, target, { realpath });
            if (resolved === null) {
              return {
                opened: false,
                code: 'outside-folder',
                reason: 'That is not in this folder.',
              };
            }
            try {
              await session?.openPath(resolved);
              refreshMenu();
              return { opened: true };
            } catch (error) {
              const code = error instanceof Error ? error.message.split(':', 1)[0] : 'OPEN_FAILED';
              return {
                opened: false,
                code: code === 'ENOENT' ? 'no-such-note'
                  : code.includes('OUTSIDE') ? 'outside-folder'
                    : 'open-failed',
                // The app's own reason, where it has one: "That note could
                // not be opened" alone left a caller as blind as the window
                // was when the 25th note would not open.
                reason: code === 'ENOENT'
                  ? 'There is no note at that path.'
                  : error instanceof Error && error.message.length > 0
                    ? `That note could not be opened: ${error.message.slice(0, 300)}`
                    : 'That note could not be opened.',
              };
            }
          },
          insert: (text, at) => {
            const window = editorWindow;
            if (!window || window.isDestroyed()) return { inserted: false, reason: 'No window is open.' };
            window.webContents.send(WORKSPACE_CHANNELS.pasteText, {
              version: NOTO_WORKSPACE_VERSION, text, at,
            });
            return { inserted: true };
          },
          debug: {
            state: () => ({
              version: app.getVersion(),
              platform: process.platform,
              uptimeSeconds: Math.round(process.uptime()),
              folder: session?.folder ?? null,
              note: session?.currentPath ?? null,
              dirty: documentDirty,
              documents: {
                open: (session?.tabs() ?? []).map((tab) => ({ name: tab.name, path: tab.path, active: tab.active, activatedAt: tab.activatedAt })),
                max: MAX_TABS,
              },
              renderer: { errors: rendererConsole.errors, warnings: rendererConsole.warnings },
              recentFailures: logger.tail(20, 'workspace_operation_failed'),
              logFile: logger.filePath,
            }),
            log: (lines, event) => logger.tail(lines, event),
            console: (lines) => rendererConsole.recent.slice(-lines),
          },
          search: async (query, flags) => {
            const found = await session?.searchContent(query, flags, '');
            return {
              matches: (found?.matches ?? []).map((match) => ({
                path: match.path,
                relativePath: match.relativePath,
                occurrences: match.occurrences,
                lines: match.lines,
              })),
              truncated: found?.truncated ?? false,
              timedOut: found?.timedOut ?? false,
              invalidPattern: found?.invalidPattern ?? false,
            };
          },
          run: (command) => {
            const window = editorWindow;
            if (!window || window.isDestroyed()) return { ran: false, reason: 'No window is open.' };
            window.webContents.send(WORKSPACE_CHANNELS.menuCommand, {
              version: NOTO_WORKSPACE_VERSION, command,
            });
            return { ran: true };
          },
        },
        log: (event, detail) => logger.log(event, detail),
      });
      remoteProblem = '';
      await writeAddress(remote.port);
    } catch (error) {
      remote = null;
      await writeAddress(null);
      remoteProblem = error instanceof Error && 'code' in error && error.code === 'EADDRINUSE'
        ? 'Something else is already listening on that port.'
        : 'The remote control could not start.';
      logger.log('remote_failed', { problem: remoteProblem });
    }
    editorWindow?.webContents.send(WORKSPACE_CHANNELS.remoteChanged, {
      version: NOTO_WORKSPACE_VERSION,
      listening: remote !== null,
      port: remote?.port ?? null,
    });
  };

  if (settings.current().remoteControl) await applyRemote(true);
  let remoteStopped = false;
  app.on('before-quit', () => {
    if (quitHeldForUnsaved() || remoteStopped) return;
    remoteStopped = true;
    void applyRemote(false);
  });

  registerSettingsHandlers({
    settings,
    getWindow: () => editorWindow,
    logger,
    menuShortcuts: () => menuShortcutList,
    menuCommands: () => menuCommandList,
    setShortcutCapture: (capturing) => {
      const win = editorWindow;
      if (win && !win.isDestroyed()) win.webContents.setIgnoreMenuShortcuts(capturing);
    },
    remote: {
      status: remoteStatus,
      regenerate: async () => {
        await tokens.regenerate();
        // The socket holds the token it started with, so it is restarted.
        if (remote) { await applyRemote(false); await applyRemote(true); }
        return remoteStatus();
      },
    },
    onChanged: (reply) => {
      logger.log('settings_changed', { theme: reply.settings.theme });
      syncWindowChromeTheme(reply.settings.theme);
      if (reply.settings.uiScale !== interfaceZoom) {
        interfaceZoom = reply.settings.uiScale;
        applyInterfaceZoom();
      }
      // The window has to be told, and the menu's tick has to follow, or the
      // preference and what the window is doing drift apart.
      if (!reply.settings.codeViewer) session?.clearCodeView();
      if (reply.settings.codeViewer !== codeViewerShown) {
        codeViewerShown = reply.settings.codeViewer;
        session?.refreshGitMarks();
      }
      if (reply.settings.alwaysOnTop !== menuState.alwaysOnTop) {
        menuState.alwaysOnTop = reply.settings.alwaysOnTop;
        windowAlwaysOnTop = reply.settings.alwaysOnTop;
        editorWindow?.setAlwaysOnTop(reply.settings.alwaysOnTop);
        refreshMenu();
      }
      if (reply.settings.gitMarks !== menuState.gitMarks) {
        menuState.gitMarks = reply.settings.gitMarks;
        refreshMenu();
      }
      if (reply.settings.codeWrap !== menuState.codeWrap) {
        menuState.codeWrap = reply.settings.codeWrap;
        refreshMenu();
      }
      if (reply.settings.noteMarks !== menuState.noteMarks) {
        menuState.noteMarks = reply.settings.noteMarks;
        refreshMenu();
      }
      // The tree's order shows as a tick in the View menu, and the tree
      // itself is listed again when it changes.
      if (reply.settings.remoteControl !== (remote !== null)) void applyRemote(reply.settings.remoteControl);
      // A chord switched off or on in the Shortcuts pane is taken off the
      // menu, or put back, at once: the menu claims a key before the page.
      if (reply.settings.disabledShortcuts.join('\n') !== menuState.disabledShortcuts.join('\n')) {
        menuState.disabledShortcuts = reply.settings.disabledShortcuts;
        refreshMenu();
      }
      // A key moved in the Shortcuts pane or the guide goes onto the menu at once, likewise.
      if (JSON.stringify(reply.settings.shortcutKeys) !== JSON.stringify(menuState.shortcutKeys)) {
        menuState.shortcutKeys = reply.settings.shortcutKeys;
        refreshMenu();
      }
      if (reply.settings.customCssPath !== menuState.themePath) {
        menuState.themePath = reply.settings.customCssPath;
        refreshMenu();
      }
      if (reply.settings.treeSort !== menuState.treeSort) {
        menuState.treeSort = reply.settings.treeSort;
        refreshMenu();
        // The listing is made in main, so the tree has to ask for it again.
        // The same event a file action sends, since the answer is the same:
        // what you have is stale.
        session?.announceTreeChanged();
      }
      // Only a change of track makes a found build stale; any other setting
      // written must not wipe the chip that says one is out.
      if (reply.settings.updateChannel !== updateTrack) {
        updateTrack = reply.settings.updateChannel;
        updater.applyPreferences();
      }
      applyAppIcon(editorWindow, reply.settings);
    },
  });
  registerUpdateHandlers({
    updater,
    getWindow: () => editorWindow,
    logger,
  });
  registerWorkspaceHandlers({
    session,
    recent,
    getWindow: () => editorWindow,
    logger,
    consoleRecent: () => rendererConsole.recent,
    onMenuStale: refreshMenu,
    recentFolders: async () => { await recentFolders.load(); return recentFolders.list(); },
  });

  const preloadPath = path.join(__dirname, 'preload.js');
  const window = createApplicationWindow(preloadPath, settings.current().theme);
  nativeTheme.on('updated', () => {
    if (settings.current().theme === 'system') syncWindowChromeTheme('system');
  });
  applyAppIcon(window, settings.current());
  nativeTheme.on('updated', () => applyAppIcon(editorWindow, settings.current()));
  // A check when Noto opens and once a day after, while the setting is on.
  // One that finds nothing says nothing; one that finds a build puts a chip in
  // the title bar. Test builds ask only when a test says so, so a run never
  // waits on the network.
  const checksUpdates = () => settings.current().checkUpdatesOnLaunch
    && (__NTO_PACKAGE_VARIANT__ !== 'e2e' || process.env.NOTO_E2E_UPDATE_CHECKS === '1');
  if (checksUpdates()) {
    window.webContents.once('did-finish-load', () => {
      void updater.check('launch').catch(() => logger.log('update_launch_check_failed', {}));
    });
  }
  updater.every(UPDATE_CHECK_EVERY_MS, checksUpdates);
  const disposeRendererAuthority = () => {
    const leases = rendererLeaseBridge.activeLeases();
    rendererLeaseBridge.rendererDisposed();
    for (const lease of leases) {
      void pluginRegistry.rendererDisposed(lease.pluginId, lease.leaseId, lease.generation)
        .catch((error) => logger.log('plugin_renderer_disposal_failed', {
          code: error instanceof Error ? error.message.split(':', 1)[0] : 'PLUGIN_FAILED',
        }));
    }
  };
  window.webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => {
    if (isMainFrame) disposeRendererAuthority();
  });
  window.webContents.once('destroyed', disposeRendererAuthority);

  // A folder or a document named on the command line opens once the renderer
  // can receive it. The folder first, so a document inside it opens with its
  // tree already showing.
  if (pendingOpenFolder || pendingOpenPath) {
    const folder = pendingOpenFolder;
    const target = pendingOpenPath;
    pendingOpenFolder = null;
    pendingOpenPath = null;
    window.webContents.once('did-finish-load', () => {
      if (folder) void session?.openFolderPath(folder).catch(() => logger.log('workspace_open_folder_failed', {}));
      if (target) void session?.openPath(target).then(refreshMenu).catch(reportOpenFailure);
    });
  } else {
    /*
     * Nothing named, so the folder from last time comes back, and the note
     * that was in front of it.
     *
     * Launching from the dock gave an empty window and an invitation to open a
     * folder, to somebody who has opened the same one every day, and then a
     * blank page in it (daily-use audit, finding 9). Typora puts you back in
     * the note you left. Opening a note only reads it and its recovery
     * journal; a journal that holds unsaved work is shown as it would be on
     * any open, which is the moment the reader most needs to see it. The
     * note is the one in front at the last quit, when it is inside the
     * folder and still on disk; none when every note had been closed; the
     * newest recent one inside the folder when there is no record yet.
     *
     * Not recorded as a read in the vault's memory: main opens it here, not
     * the reader, and only the reader's opens reach the read record.
     *
     * Not marked as chosen, because the reader is not choosing it now. That
     * leaves the rail obeying its own setting instead of springing open.
     */
    window.webContents.once('did-finish-load', () => {
      /*
       * Loaded again here rather than trusted from startup. The window can
       * finish loading before the read of the recent folders that startup
       * began has come back, and then the list is empty and there is nothing
       * to restore. The renderer catches a folder that arrives after it has
       * mounted: it attaches its listener before it asks.
       */
      void (async () => {
        await recentFolders.load();
        const [last] = recentFolders.list();
        if (!last) return;
        await session?.openFolderPath(last.path, false)
          .catch(() => logger.log('workspace_restore_folder_failed', {}));
        await recent.load();
        const note = await noteToReopen(await frontAtQuit.read(), recent.list(), last.path);
        if (note) {
          await session?.openPath(note).then(refreshMenu)
            .catch(() => logger.log('workspace_restore_note_failed', {}));
        }
      })();
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      const restored = createApplicationWindow(preloadPath, settings.current().theme);
      restored.webContents.once('did-finish-load', () => session?.republish());
    }
  });

  let shutdownStarted = false;
  /*
   * Each step of the shutdown gets a deadline. A step that never settles (a
   * plugin whose task queue is stuck behind an activation, a service that does
   * not answer) used to hold the quit for good: the window was gone and the
   * process stayed. Past its deadline a step is logged and the quit goes on.
   */
  const step = (name: string, deadlineMs: number, work: () => Promise<unknown>): Promise<void> => {
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), deadlineMs); });
    const done = work().then(
      () => 'done' as const,
      (error: unknown) => {
        logger.log('shutdown_step_failed', { step: name, code: error instanceof Error ? error.message.split(':', 1)[0] : 'FAILED' });
        return 'done' as const;
      },
    );
    return Promise.race([done, deadline]).then((outcome) => {
      clearTimeout(timer);
      const ms = Date.now() - started;
      if (outcome === 'late') logger.log('shutdown_step_timed_out', { step: name, ms });
      else if (ms > 1000) logger.log('shutdown_step_slow', { step: name, ms });
    });
  };
  app.on('before-quit', (event) => {
    if (shutdownStarted || quitHeldForUnsaved()) return;
    shutdownStarted = true;
    event.preventDefault();
    void step('plugins', 4000, () => pluginRegistry.shutdown())
      .then(() => step('experimental-runtime', 3000, () => experimentalRuntimeHost.shutdown()))
      .then(() => step('service', 3000, () => serviceHost.stop()))
      // Drain settings so a preference written moments before close (quick-open
      // width, rail width, …) lands on disk before the process exits.
      .then(() => step('settings', 5000, () => settings.drain()))
      .finally(() => {
        rendererLeaseBridge.rendererDisposed();
        quitGuard.reached('steps-done');
        app.quit();
      });
  });
}

void run().catch((error) => {
  logger.log('application_start_failed', {
    code: error instanceof Error ? error.message.split(':', 1)[0] : 'BOOTSTRAP_FAILED',
  });
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
