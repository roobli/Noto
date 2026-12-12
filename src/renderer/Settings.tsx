/**
 * Settings (Cursor-style full page).
 *
 * Left categories, right content — a full-page route rather than a floating
 * modal that jumps height between Remote and Plugins. Appearance stays a short
 * glance (theme, type, width, custom CSS path); colour theming is the CSS file,
 * not twenty dials. Remote and Plugins stay at the bottom of the nav and are
 * not promoted from the empty state or the title bar.
 *
 * Every control writes immediately rather than collecting changes behind a Save
 * button. Applying a setting at once lets the reader see it and change their
 * mind, which is the whole reason these are visible settings and not a config
 * file.
 */

import { BrandMark } from './brand/Brand';
import { MARK_COLOURS, MARK_WAYS } from '../shared/brand/mark';
import { MemoryPane } from './MemoryPane';
import { copyThroughSelection } from './editor/noto/clipboard';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  SETTING_RANGES,
  type ImageDestinationV1,
  type NotoNumericSetting,
  type NotoSettingsV1,
  type NotoTheme,
  type TreeHeldV1,
  type WidthModeV1,
  type ProseFaceV1,
  type RemoteStatusReplyV1,
  type UpdateChannelSettingV1,
  type AppIconTileV1,
} from '../shared/settings/v1/contracts';
import type { UpdateStatusV1 } from '../shared/updates/v1/contracts';
import { isComposing } from './ime';
import { ShortcutsBoard } from './ShortcutsBoard';
import type { PluginHotkeySource } from './shortcuts/catalog';
import { Switch } from './PrefSwitch';

export type SettingsSection = 'appearance' | 'editor' | 'markdown' | 'images' | 'updates' | 'memory' | 'shortcuts' | 'remote' | 'plugins';

export interface SettingsProps {
  readonly open: boolean;
  /** Keys are written with macOS's glyphs there, with words elsewhere. */
  readonly mac?: boolean;
  /** Every plugin main knows, with the keys it declares, for the Shortcuts pane. */
  readonly pluginHotkeys?: readonly PluginHotkeySource[];
  readonly section: SettingsSection;
  readonly onSection: (section: SettingsSection) => void;
  readonly settings: NotoSettingsV1;
  /** A patch, or a function of the settings as they are when it is applied. */
  readonly onChange: (patch: Partial<NotoSettingsV1> | ((current: NotoSettingsV1) => Partial<NotoSettingsV1>)) => void;
  readonly onClose: () => void;
  /** The plugin section's contents, supplied by the shell so this file stays
   *  free of plugin lifecycle concerns. */
  readonly plugins: ReactNode;
  /** Active plugin detail id when section is plugins, else null. */
  readonly pluginDetailId: string | null;
  /** Clear plugin detail and return to the Plugins list. */
  readonly onPluginDetailClear: () => void;
  /** Display name for the open plugin detail, when known. */
  readonly pluginDetailName: string | null;
  /** Why the custom stylesheet is not showing, if it is not. */
  readonly themeProblem: string;
  /** Re-read the stylesheet from disk, for when its contents changed but its
   *  path did not. */
  readonly onReloadCss: () => void;
  /** Open the guide at the entry that draws a command, from its Shortcuts row. */
  readonly onShowInGuide?: (commandId: string) => void;
  /** Whether the guide draws a command. */
  readonly inGuide?: (commandId: string) => boolean;
}

/**
 * One glyph per section, drawn rather than named.
 *
 * A column of words is a list; a column of words with marks beside them is a
 * place, and the eye finds the row it wants without reading. Typora's own
 * settings do this and it is most of why its panel reads as settled.
 */
function SectionGlyph({ name }: { name: SettingsSection }) {
  const paths: Record<SettingsSection, string> = {
    appearance: 'M8 2.5a5.5 5.5 0 1 0 0 11c.7 0 1.2-.5 1.2-1.1 0-.3-.1-.6-.3-.8-.2-.2-.3-.4-.3-.7 0-.6.5-1.1 1.1-1.1h1.3A3.5 3.5 0 0 0 14 6.3C14 4 11.3 2.5 8 2.5Z M5.5 6.5h.01 M8 5h.01 M10.5 6.5h.01',
    editor: 'M2.5 12.5h11 M4 9.8 10.2 3.6a1.4 1.4 0 0 1 2 2L6 11.8l-2.6.6Z',
    markdown: 'M2.5 4.5h11v7h-11z M4.5 10V6.5l2 2 2-2V10 M11 6.5V10 M9.8 8.6 11 10l1.2-1.4',
    images: 'M2.5 3.5h11v9h-11z M2.5 10.2 5.9 7.4l2.4 2 2-1.7 3.2 2.7 M10.4 5.9h.01',
    updates: 'M8 2.5v6.2 M5.2 6.5 8 9.3l2.8-2.8 M3 11.5h10v2H3z',
    memory: 'M3.2 6a2.8 2.8 0 1 0 5.6 0 2.8 2.8 0 1 0-5.6 0 M8 8l5.5 5.5 M11 11l1.4-1.4 M12.7 12.7l1.2-1.2',
    remote: 'M2.5 4.5h11v7h-11z M5.5 13.5h5 M8 11.5v2',
    plugins: 'M6 2.5v2.2a1.3 1.3 0 1 1-2.6 0V2.5 M2.5 6h11v7.5h-11z M2.5 6V3.4h1',
    shortcuts: 'M2 4.5h12v7H2z M4.3 6.8h.01 M6.4 6.8h.01 M8.5 6.8h.01 M10.6 6.8h.01 M5 9.3h6',
  };
  return (
    <svg className="pref-glyph" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"
      fill="none" stroke="currentColor" style={{ strokeWidth: 'var(--icon-stroke)' }} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}

const SECTIONS: readonly { value: SettingsSection; label: string; keywords: string; buried?: boolean }[] = [
  { value: 'appearance', label: 'Appearance', keywords: 'theme dark light text size zoom interface sidebar rail tree font scale line height width rail stylesheet css font serif sans mono system family always on top float window links graph moc related backlinks' },
  { value: 'editor', label: 'Editor', keywords: 'spell check images brackets pairs focus typewriter save autosave leave unsaved draft ask line numbers guides reload external disk sync watch file tags frontmatter diagram mermaid fit scroll' },
  { value: 'markdown', label: 'Markdown', keywords: 'smart quotes dashes ellipsis punctuation typography syntax' },
  { value: 'images', label: 'Images', keywords: 'image picture paste drop screenshot assets folder copy relative path escape url upload picgo bucket web remote iframe embed page video' },
  { value: 'updates', label: 'Updates', keywords: 'update upgrade release version github alpha stable testing channel download auto check launch' },
  { value: 'memory', label: 'Memory', keywords: 'memory vault agent agents key keys mcp claude code codex access read private sealed privacy revoke index rebuild record history visits trash turn off' },
  { value: 'shortcuts', label: 'Shortcuts', keywords: 'shortcut shortcuts keyboard key keys hotkey chord accelerator binding command menu disable conflict', buried: true },
  { value: 'remote', label: 'Remote', keywords: 'remote control api token port script agent automation', buried: true },
  { value: 'plugins', label: 'Plugins', keywords: 'plugin extension enable disable palette', buried: true },
];

/** One line under each pane's name, saying what the pane is for. */
const LEADS: Readonly<Partial<Record<SettingsSection, string>>> = {
  appearance: 'Theme, type and the window around the page.',
  editor: 'How writing, code blocks and files behave.',
  markdown: 'How the punctuation you type is set.',
  images: 'Where pasted pictures go, and what loads from the web.',
  updates: 'Which builds this copy follows, and when it looks for them.',
  memory: 'Which agents may read this folder, what they may do, and the memory they read.',
  shortcuts: 'Every key the app answers to, where it comes from, and a switch to turn it off.',
  remote: 'Let a script on this machine drive the editor.',
  plugins: 'What extends the editor, and where it comes from.',
};

const THEMES: readonly { value: NotoTheme; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const CHANNELS: readonly { value: UpdateChannelSettingV1; label: string; hint: string }[] = [
  { value: 'stable', label: 'Stable', hint: 'Formal GitHub releases only.' },
  { value: 'testing', label: 'Testing', hint: 'Includes prerelease alphas such as v0.0.2-alpha.x.' },
];

/* The numbers are in the hints rather than the labels: the labels are what
   the reader chooses between, the numbers are how the choice is kept honest. */
/**
 * The remote control's own pane: the switch is in the settings above it, and
 * this is where it lives, what it is doing, and the token it takes.
 *
 * The token is the whole of the security, so it is shown only when asked for
 * and copied with one press rather than selected by hand. What is listening
 * is read from main rather than inferred from the switch: a port already in
 * use is the case where the two disagree, and that is exactly when a reader
 * needs to be told.
 */
function RemotePane({ on, onChange }: { on: boolean; onChange: (value: boolean) => void }) {
  const [status, setStatus] = useState<RemoteStatusReplyV1 | null>(null);
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);

  const read = useCallback(() => {
    void window.notoSettings.remoteStatus({ version: 1, requestId: `remote:${crypto.randomUUID()}` })
      .then((result) => { if (result.ok) setStatus(result.value); });
  }, []);

  useEffect(() => {
    read();
    return window.notoWorkspace.onRemoteChanged(() => read());
  }, [read, on]);

  const address = typeof status?.port === 'number' ? `http://127.0.0.1:${status.port}` : 'http://127.0.0.1';

  return (
    <div className="remote-pane" data-testid="remote-pane">
      <Switch
        label="Let a script drive this editor"
        hint="A program on this machine can ask what note is open, read it, open another, put text in, and run a few commands."
        checked={on}
        onChange={onChange}
        testId="setting-remote-control"
      />
      <p className="pref-note">
        Nothing outside this machine can reach it. It listens on the loopback address alone, every
        request carries the token below, and a request from a page in a browser is refused.
      </p>
      <p className="pref-status" data-testid="remote-state">
        {status?.listening
          ? `Listening on ${address}`
          : status?.problem
            ? status.problem
            : 'Not listening.'}
      </p>
      {status?.listening && (
        <>
          <div className="remote-token">
            <label htmlFor="remote-token-field">Token</label>
            <input
              id="remote-token-field"
              data-testid="remote-token"
              type={shown ? 'text' : 'password'}
              value={status.token}
              readOnly
              spellCheck={false}
            />
            <button type="button" data-testid="remote-reveal" onClick={() => setShown((was) => !was)}>
              {shown ? 'Hide' : 'Show'}
            </button>
            <button
              type="button"
              data-testid="remote-copy"
              onClick={() => {
                copyThroughSelection(status.token);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="pref-note">
            <code>{`curl -H "Authorization: Bearer TOKEN" ${address}/v1/status`}</code>
            {' '}and then <code>/v1/document</code>, <code>/v1/open</code>, <code>/v1/insert</code>
            {' '}and <code>/v1/command</code>.
          </p>
          <button
            type="button"
            className="remote-regenerate"
            data-testid="remote-regenerate"
            onClick={() => {
              void window.notoSettings.regenerateRemoteToken({
                version: 1, requestId: `remote:${crypto.randomUUID()}`,
              }).then((result) => { if (result.ok) { setStatus(result.value); setShown(true); } });
            }}
          >
            Give me a new token
          </button>
          <p className="pref-note">
            A new token stops everything holding the old one, which is what to do if it has been
            somewhere it should not have been.
          </p>
        </>
      )}
    </div>
  );
}

const FACES: readonly { value: ProseFaceV1; label: string; hint: string }[] = [
  { value: 'serif', label: 'Serif', hint: 'Recommended. Songti SC, as Typora sets Chinese prose.' },
  { value: 'sans', label: 'Sans', hint: 'PingFang SC, for reading on a screen.' },
  { value: 'mono', label: 'Mono', hint: 'Menlo, for a note that is mostly code.' },
];

/** How the folders you are in are held as the tree scrolls; see `TREE_HELD`. */
const HELD: readonly { value: TreeHeldV1; label: string; hint: string }[] = [
  { value: 'stack', label: 'Stack', hint: 'Each folder on the way to the note in front holds its own row.' },
  { value: 'trail', label: 'Trail', hint: 'The folders around what is in view fold into one row of names.' },
];

const WIDTHS: readonly { value: WidthModeV1; label: string; hint: string }[] = [
  { value: 'default', label: 'Default', hint: 'A reading column, up to 860px.' },
  { value: 'wide', label: 'Wide', hint: '78% of the canvas, between 1000 and 1180px.' },
  { value: 'full', label: 'Full', hint: 'Everything beside the rail, up to 1680px.' },
];

/**
 * A number you can drag or nudge, showing its value in its own units.
 *
 * A slider alone hides the number, and a number field alone makes finding a
 * comfortable line height an exercise in typing and re-typing. Both, with the
 * value between them, so coarse search and exact setting each have the control
 * they want.
 */
function Slider({ label, hint, setting, value, format, onChange, testId, onRelease = false }: {
  label: string;
  hint?: string;
  setting: NotoNumericSetting;
  value: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
  testId: string;
  /** Apply only when the thumb is let go: for a setting that rescales the page the thumb is on. */
  onRelease?: boolean;
}) {
  const range = SETTING_RANGES[setting];
  const [held, setHeld] = useState<number | null>(null);
  const shown = held ?? value;
  const commit = () => {
    if (held !== null && held !== value) onChange(held);
    setHeld(null);
  };
  return (
    <div className="pref-row pref-slider-row">
      <span className="pref-label">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <span className="pref-slider">
        <output className="pref-value">{format(shown)}</output>
        <input
          type="range"
          data-testid={testId}
          min={range.min}
          max={range.max}
          step={range.step}
          value={shown}
          aria-label={label}
          onChange={(event) => (onRelease ? setHeld(Number(event.target.value)) : onChange(Number(event.target.value)))}
          onPointerUp={onRelease ? commit : undefined}
          onKeyUp={onRelease ? commit : undefined}
          onBlur={onRelease ? commit : undefined}
        />
      </span>
    </div>
  );
}

/**
 * The custom stylesheet's path.
 *
 * A path typed or pasted, not a file picker: a theme is something you keep
 * open in an editor and reload, and a picker makes you find it again every
 * time. The path is committed on blur or Enter rather than per keystroke, so a
 * half-typed path is never written and never reported as unreadable.
 */
function ThemeFile({ settings, onChange, problem, onReload }: {
  settings: NotoSettingsV1;
  onChange: (patch: Partial<NotoSettingsV1>) => void;
  problem: string;
  onReload: () => void;
}) {
  const [draft, setDraft] = useState(settings.customCssPath);
  useEffect(() => { setDraft(settings.customCssPath); }, [settings.customCssPath]);
  const commit = () => {
    const next = draft.trim();
    if (next !== settings.customCssPath) onChange({ customCssPath: next });
  };
  return (
    <div className="pref-row pref-stack">
      <span className="pref-label">
        Custom stylesheet
        <small>An absolute path to a CSS file. It wins over the theme, so <code>:root &#123; --accent: … &#125;</code> is enough to retheme. Leave empty for none.</small>
      </span>
      <span className="pref-file">
        <input
          type="text"
          spellCheck={false}
          data-testid="setting-custom-css"
          placeholder="/Users/you/noto-theme.css"
          value={draft}
          aria-label="Custom stylesheet path"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => { if (!isComposing(event) && event.key === 'Enter') { event.preventDefault(); commit(); } }}
        />
        <button type="button" className="pref-inline-action" data-testid="reload-custom-css"
          disabled={!settings.customCssPath} onClick={onReload}>Reload</button>
      </span>
      {problem && <p className="pref-problem" role="status">{problem}</p>}
    </div>
  );
}


/**
 * Where a pasted picture goes.
 *
 * A column rather than a segmented control, and each row shows the reference
 * it would actually write. Four folder rules described in words are four things
 * to guess at; the same four with `./assets/image-2026….png` under them are a
 * choice the reader can make without pasting a picture to find out. The example
 * is the point of this control.
 */
function ImageDestination({ value, custom, onPick }: {
  value: ImageDestinationV1;
  custom: string;
  onPick: (value: ImageDestinationV1) => void;
}) {
  const trimmed = custom.trim() === '' ? './images' : custom.trim();
  const options: readonly { value: ImageDestinationV1; label: string; example: string }[] = [
    { value: 'assets', label: 'An assets folder beside the note', example: './assets/image-20260902.png' },
    { value: 'note-assets', label: 'A folder named after the note', example: './My Note.assets/image-20260902.png' },
    { value: 'folder', label: 'Beside the note itself', example: './image-20260902.png' },
    { value: 'custom', label: 'A folder I choose', example: `${trimmed.replace(/\/+$/, '')}/image-20260902.png` },
    { value: 'upload', label: 'Upload it with PicGo.app', example: 'https://your-bucket/typora/image-20260902.png' },
  ];
  return (
    <div className="pref-row pref-stack">
      <span className="pref-label">
        When a picture is pasted or dropped
        <small>The file is copied into the vault and the note refers to it by a relative path, so the note and its pictures travel together.</small>
      </span>
      <div className="pref-cards" role="radiogroup" aria-label="Where a pasted picture is written">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            data-testid={`image-destination-${option.value}`}
            className={value === option.value ? 'pref-card is-on' : 'pref-card'}
            onClick={() => onPick(option.value)}
          >
            <span className="pref-card-mark" aria-hidden="true" />
            <span className="pref-card-text">
              {option.label}
              <code>{option.example}</code>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The uploader, and a button that tries it.
 *
 * There is one uploader, so this is not a choice: it says what will be used and
 * lets the reader find out whether it works before pasting a picture in
 * earnest. The test sends one transparent pixel, the way Typora's Test
 * Uploader does, and shows the address that comes back or the reason none did.
 */
function ImageUploader() {
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; text: string; ok: boolean }>({ kind: 'idle' });
  const test = async () => {
    setState({ kind: 'busy' });
    const result = await window.notoAssets.testUpload({ version: 1, requestId: `upload-test:${crypto.randomUUID()}` });
    if (!result.ok) { setState({ kind: 'done', ok: false, text: result.error.message }); return; }
    if (result.value.ok) { setState({ kind: 'done', ok: true, text: result.value.url }); return; }
    const reason = result.value.reason === 'unreachable'
      ? 'PicGo.app is not running, or is not listening on 127.0.0.1:36677.'
      : result.value.reason === 'refused'
        ? `PicGo refused it: ${result.value.detail ?? 'no reason given'}.`
        : `The reply was not one PicGo gives: ${result.value.detail ?? 'unknown'}.`;
    setState({ kind: 'done', ok: false, text: reason });
  };
  return (
    <div className="pref-row pref-stack">
      <span className="pref-label">
        Image uploader
        <small>PicGo.app, listening on 127.0.0.1:36677. A pasted picture is written beside the note first, sent, and the copy removed once its address comes back. If PicGo is not running the copy stays and the note refers to it, and you are told.</small>
      </span>
      <span className="pref-file">
        <input type="text" value="PicGo.app" readOnly aria-label="Image uploader" data-testid="setting-image-uploader" />
        <button type="button" className="pref-inline-action" data-testid="test-uploader"
          disabled={state.kind === 'busy'} onClick={() => { void test(); }}>
          {state.kind === 'busy' ? 'Sending…' : 'Test uploader'}
        </button>
      </span>
      {state.kind === 'done' && (
        <p className={state.ok ? 'pref-note' : 'pref-problem'} role="status" data-testid="test-uploader-result">
          {state.ok ? `Uploaded. It came back as ${state.text}` : state.text}
        </p>
      )}
    </div>
  );
}

/** The folder the `custom` rule writes into. Relative to the note unless absolute. */
function ImageFolder({ settings, onChange }: {
  settings: NotoSettingsV1;
  onChange: (patch: Partial<NotoSettingsV1>) => void;
}) {
  const [draft, setDraft] = useState(settings.imageCustomFolder);
  useEffect(() => { setDraft(settings.imageCustomFolder); }, [settings.imageCustomFolder]);
  const commit = () => {
    const next = draft.trim();
    if (next !== settings.imageCustomFolder) onChange({ imageCustomFolder: next });
  };
  return (
    <div className="pref-row pref-stack">
      <span className="pref-label">
        The folder
        <small>Relative to the note, or an absolute path. It has to be inside the open folder: a picture written outside it is one the app then refuses to show.</small>
      </span>
      <span className="pref-file">
        <input
          type="text"
          spellCheck={false}
          data-testid="setting-image-folder"
          placeholder="./images"
          value={draft}
          aria-label="Image folder"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => { if (!isComposing(event) && event.key === 'Enter') { event.preventDefault(); commit(); } }}
        />
      </span>
    </div>
  );
}

/**
 * Preset faces plus an optional installed family from main's enumerator.
 *
 * Picking Serif / Sans / Mono clears a custom family so the preset stack is
 * what you get. Picking a system font keeps the last preset as fallback.
 * Serif is the recommended default.
 */
/** The families installed on this machine, read once from main. */
function useFamilies(): readonly string[] {
  const [families, setFamilies] = useState<readonly string[]>([]);
  useEffect(() => {
    let active = true;
    void window.notoSettings.listFonts({ version: 1, requestId: `fonts:${Date.now()}` })
      .then((result) => {
        if (!active || !result.ok) return;
        setFamilies(result.value.families);
      })
      .catch(() => { /* presets still work */ });
    return () => { active = false; };
  }, []);
  return families;
}

/** One installed family to lead a stack, or none. */
function FamilyPicker({ label, hint, value, families, none, onPick, testId }: {
  label: string;
  hint: string;
  value: string;
  families: readonly string[];
  none: string;
  onPick: (family: string) => void;
  testId: string;
}) {
  return (
    <div className="pref-row">
      <span className="pref-label">
        {label}
        <small>{hint}</small>
      </span>
      <select className="pref-select" data-testid={testId} aria-label={label} value={value}
        onChange={(event) => onPick(event.target.value)}>
        <option value="">{none}</option>
        {value && !families.includes(value) && <option value={value}>{value}</option>}
        {families.map((family) => <option key={family} value={family}>{family}</option>)}
      </select>
    </div>
  );
}

function DocumentFont({ settings, onChange, families }: {
  settings: NotoSettingsV1;
  onChange: (patch: Partial<NotoSettingsV1>) => void;
  families: readonly string[];
}) {
  return (
    <>
      <Tiles
        label="Document font"
        hint="Serif recommended. Presets keep their fallback stacks; a system font leads them."
        options={FACES}
        value={settings.proseFace}
        art={faceArt}
        onPick={(value) => onChange({ proseFace: value, proseFontFamily: '' })}
        testPrefix="face"
      />
      <FamilyPicker label="System font" hint="Installed families from this machine. Empty uses the preset alone."
        value={settings.proseFontFamily} families={families} none="Preset default"
        onPick={(family) => onChange({ proseFontFamily: family })} testId="setting-prose-font-family" />
    </>
  );
}


function updateStatusLine(status: UpdateStatusV1 | null, settings: NotoSettingsV1): string {
  if (!status) return 'Not checked yet.';
  const track = settings.updateChannel === 'testing' ? 'Testing (alphas)' : 'Stable';
  const running = `Running ${status.currentVersion} on ${track}.`;
  switch (status.phase) {
    case 'checking':
      return `${running} Checking…`;
    case 'up-to-date':
      return settings.updateChannel === 'stable'
        ? `${running} No newer Stable release.`
        : `${running} Up to date on Testing.`;
    case 'available':
      return `${running} ${status.availableVersion} is ready on this channel.`;
    case 'downloading':
      return `${running} Downloading ${status.availableVersion}…`;
    case 'downloaded':
      return `${running} ${status.availableVersion} downloaded — restart to install.`;
    case 'error':
      return status.problem || 'Update check failed.';
    case 'unsupported':
      return `${running} Updates open the release page on this platform.`;
    default:
      return running;
  }
}

/**
 * Release track and quiet update controls.
 *
 * Stable is the default for day-to-day use. Testing is opt-in and is the only
 * way to follow alpha builds. Status lives in this pane; launch checks stay
 * silent when nothing is new.
 */
function UpdatesPane({
  settings,
  onChange,
}: {
  settings: NotoSettingsV1;
  onChange: (patch: Partial<NotoSettingsV1>) => void;
}) {
  const [status, setStatus] = useState<UpdateStatusV1 | null>(null);
  const [busy, setBusy] = useState(false);

  const read = useCallback(() => {
    void window.notoUpdates.status({ version: 1, requestId: `upd-status:${crypto.randomUUID()}` })
      .then((result) => { if (result.ok) setStatus(result.value); });
  }, []);

  useEffect(() => {
    read();
    return window.notoUpdates.onChanged((event) => setStatus(event));
  }, [read]);

  const run = async (action: 'check' | 'download' | 'install' | 'open') => {
    setBusy(true);
    try {
      const request = { version: 1 as const, requestId: `upd-${action}:${crypto.randomUUID()}` };
      const result = action === 'check' ? await window.notoUpdates.check(request)
        : action === 'download' ? await window.notoUpdates.download(request)
          : action === 'install' ? await window.notoUpdates.install(request)
            : await window.notoUpdates.openRelease(request);
      if (result.ok) setStatus(result.value);
    } finally {
      setBusy(false);
    }
  };

  const channelHint = settings.updateChannel === 'testing'
    ? 'Next check can offer prerelease alphas and later Stable cuts.'
    : 'Next check offers only formal GitHub releases — not alphas.';

  return (
    <div className="updates-pane" data-testid="updates-pane">
      <Choices
        label="Update channel"
        hint={channelHint}
        options={CHANNELS}
        value={settings.updateChannel}
        onPick={(value) => onChange({ updateChannel: value })}
        testPrefix="update-channel"
      />
      <p className="pref-note" data-testid="update-channel-note">
        {settings.updateChannel === 'stable'
          ? 'Stable is the day-to-day track. Alphas stay off it until you switch to Testing.'
          : 'Testing includes prereleases such as v0.0.2-alpha.x. Switch back to Stable when you want only formal releases.'}
      </p>
      <Switch
        label="Check for updates on launch"
        hint="Quiet: when nothing is new, nothing is shown."
        checked={settings.checkUpdatesOnLaunch}
        onChange={(value) => onChange({ checkUpdatesOnLaunch: value })}
        testId="setting-check-updates-launch"
      />
      {/* Only offered where the app can install a download itself (signed builds). */}
      {status?.canAutoInstall && (
      <Switch
        label="Download updates automatically"
        hint="When a check finds a build on this channel, fetch it without asking. Install still waits for you."
        checked={settings.autoDownloadUpdates}
        onChange={(value) => onChange({ autoDownloadUpdates: value })}
        testId="setting-auto-download-updates"
      />
      )}
      <p className="pref-status" data-testid="update-status">{updateStatusLine(status, settings)}</p>
      <div className="pref-row pref-actions">
        <button
          type="button"
          className="pref-action"
          data-testid="update-check"
          disabled={busy}
          onClick={() => { void run('check'); }}
        >
          Check now
        </button>
        {status?.phase === 'available' && status.canAutoInstall && (
          <button
            type="button"
            className="pref-action"
            data-testid="update-download"
            disabled={busy}
            onClick={() => { void run('download'); }}
          >
            Download
          </button>
        )}
        {status?.phase === 'downloaded' && status.canAutoInstall && (
          <button
            type="button"
            className="pref-action"
            data-testid="update-install"
            disabled={busy}
            onClick={() => { void run('install'); }}
          >
            Restart and install
          </button>
        )}
        {(status?.phase === 'available' || status?.phase === 'downloaded' || !status?.canAutoInstall)
          && status?.availableVersion && (
          <button
            type="button"
            className="pref-action"
            data-testid="update-open-release"
            disabled={busy}
            onClick={() => { void run('open'); }}
          >
            Open release
          </button>
        )}
      </div>
      {!status?.packaged && (
        <p className="pref-note">
          Packaged builds can download and install on macOS and Windows. This development
          copy can still check the chosen channel.
        </p>
      )}
      {status?.packaged && !status.canAutoInstall && (
        <p className="pref-note">
          On this platform, updates open the matching installer from GitHub Releases.
        </p>
      )}
    </div>
  );
}

function Choices<T extends string>({ label, hint, options, value, onPick, testPrefix }: {
  label: string;
  hint?: string;
  options: readonly { value: T; label: string; hint?: string }[];
  value: T;
  onPick: (value: T) => void;
  testPrefix: string;
}) {
  return (
    <div className="pref-row">
      <span className="pref-label">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <div className="pref-segmented" role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            title={option.hint}
            data-testid={`${testPrefix}-${option.value}`}
            className={value === option.value ? 'pref-segment is-on' : 'pref-segment'}
            onClick={() => onPick(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Choices drawn as small pictures of what they do, for the settings whose
 * result is something you look at: the theme, the face and the page's width.
 * A word on a segmented control asks you to imagine "Wide"; a tile shows it.
 * Still one radio group, keyed and named as the segmented control is.
 */
function Tiles<T extends string>({ label, hint, options, value, onPick, testPrefix, art }: {
  label: string;
  hint?: string;
  options: readonly { value: T; label: string; hint?: string }[];
  value: T;
  onPick: (value: T) => void;
  testPrefix: string;
  art: (value: T) => ReactNode;
}) {
  return (
    <div className="pref-row pref-tiles-row">
      <span className="pref-label">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <div className="pref-tiles" role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            title={option.hint}
            data-testid={`${testPrefix}-${option.value}`}
            className={value === option.value ? 'pref-tile is-on' : 'pref-tile'}
            onClick={() => onPick(option.value)}
          >
            <span className="pref-tile-art" aria-hidden="true">{art(option.value)}</span>
            <span className="pref-tile-label">{option.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const APP_ICON_TILE_CHOICES: readonly { value: AppIconTileV1; label: string; hint?: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'theme', label: 'Theme', hint: 'Light or dark with Noto’s theme.' },
];

/**
 * The app icon's colourway and tile. The Dock (or the window, off macOS) takes
 * it at once; the icon in Finder or the Start menu stays the one the build
 * shipped with, which is ink and ember.
 */
function AppIconPicker({ settings, onChange }: {
  settings: NotoSettingsV1;
  onChange: (patch: Partial<NotoSettingsV1>) => void;
}) {
  const system = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const night = settings.appIconTile === 'dark'
    || (settings.appIconTile === 'theme' && (settings.theme === 'dark' || (settings.theme === 'system' && system)));
  return (
    <>
      <Tiles label="App icon" hint="The ribbon in the Dock and on the window. Finder keeps the one Noto shipped with."
        options={MARK_WAYS.map((way) => ({ value: way, label: MARK_COLOURS[way].name, hint: MARK_COLOURS[way].note }))}
        value={settings.appIcon}
        art={(way) => (
          <span className="pref-app-icon" data-way={way}
            style={{ background: night ? MARK_COLOURS[way].tileNight : MARK_COLOURS[way].tile }}>
            <BrandMark way={way} night={night} size={30} />
          </span>
        )}
        onPick={(value) => onChange({ appIcon: value })} testPrefix="app-icon" />
      <Choices label="Icon tile" options={APP_ICON_TILE_CHOICES} value={settings.appIconTile}
        onPick={(value) => onChange({ appIconTile: value })} testPrefix="app-icon-tile" />
    </>
  );
}

/** A page in miniature: the rail's ground, then three lines of text. */
function MiniPage({ tone }: { tone: 'light' | 'dark' }) {
  return <span className={`pref-mini is-${tone}`}><i /><i /><i /></span>;
}

const themeArt = (theme: NotoTheme) => theme === 'system'
  ? <><MiniPage tone="light" /><MiniPage tone="dark" /></>
  : <MiniPage tone={theme} />;

const faceArt = (face: ProseFaceV1) => <span className={`pref-face-art is-${face}`}>Aa 文</span>;

const widthArt = (width: WidthModeV1) => (
  <span className={`pref-width-art is-${width}`}><span><i /><i /><i /><i /></span></span>
);

/**
 * The page as this pane sets it, live: the theme's paper and ink, the
 * document's face, size and leading, and the width of its column inside the
 * window. Every control here changes something you would otherwise see only
 * after closing Settings, so the pane shows it as you change it. Decorative to
 * a screen reader, which hears the controls' own values instead.
 */
function PageSpecimen({ widthMode }: { widthMode: WidthModeV1 }) {
  return (
    <figure className="pref-specimen" data-testid="pref-specimen" data-width={widthMode} aria-hidden="true">
      <span className="pref-specimen-rail"><i /><i /><i /><i /><i /></span>
      <span className="pref-specimen-paper">
        <span className="pref-specimen-page">
          <span className="pref-specimen-title">On keeping notes</span>
          <span className="pref-specimen-text">
            A note is a plain file on your own disk, and the page is where you read it.
            笔记就是你磁盘上的一个普通文件，Noto 只负责把它好好地摆在你面前，排版、行距和宽度都在这里定。
          </span>
        </span>
      </span>
    </figure>
  );
}

export function Settings({
  open, mac = false, pluginHotkeys = [], section, onSection, settings, onChange, onClose, plugins,
  pluginDetailId, onPluginDetailClear, pluginDetailName,
  themeProblem, onReloadCss, onShowInGuide, inGuide,
}: SettingsProps) {
  const families = useFamilies();
  const dialogRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState('');

  /* Matched on the section's own words as well as its name, so "dark" finds
     Appearance and "brackets" finds Editor. */
  const matching = SECTIONS.filter((entry) => {
    const needle = query.trim().toLowerCase();
    if (needle.length === 0) return true;
    return entry.label.toLowerCase().includes(needle) || entry.keywords.includes(needle);
  });

  /*
   * The dialog takes the focus, not the button that closes it.
   *
   * Focus has to leave the document behind the scrim, or Escape and Tab go to
   * the editor. Putting it on Done drew a focus ring around the loudest thing
   * in the panel the moment it opened, so the eye landed on a button before
   * the settings. The dialog itself is not a control, so it takes focus
   * without drawing anything, and the first Tab still reaches Done.
   */
  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => dialogRef.current?.focus({ preventScroll: true }));
  }, [open]);

  // Attached as the panel is drawn rather than after the paint, so an Escape
  // pressed the moment Settings appears closes it instead of going nowhere.
  useLayoutEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposing(event)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const sectionLabel = SECTIONS.find((entry) => entry.value === section)?.label ?? 'Settings';
  const title = section === 'plugins' && pluginDetailId
    ? (pluginDetailName ? `Plugins › ${pluginDetailName}` : 'Plugins › Detail')
    : sectionLabel;

  return (
    <div className="settings-page" data-testid="settings-scrim">
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="settings-shell pref-dialog"
        id="settings-panel"
        data-testid="settings-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
      >
        <nav className="pref-sections" aria-label="Settings categories">
          {/* Typora puts a search over its sections and it earns the room: a
              reader who knows the name of a setting should not have to know
              which pane somebody filed it under. */}
          <label className="pref-search">
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none"
              stroke="currentColor" style={{ strokeWidth: 'var(--icon-stroke)' }} strokeLinecap="round">
              <circle cx="7" cy="7" r="4.2" /><path d="m10.2 10.2 3 3" />
            </svg>
            <input
              type="search"
              value={query}
              placeholder="Search"
              aria-label="Search settings"
              spellCheck={false}
              data-testid="pref-search"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {/* Two groups, named rather than ruled apart: what most people come
              here for, and what extends or drives the app. Unnamed while a
              search narrows the list, where a heading over one row says
              nothing. */}
          {query.length === 0 && <span className="pref-nav-label" aria-hidden="true">General</span>}
          {matching.map((entry, index) => {
            const prev = matching[index - 1];
            const showSep = entry.buried === true && prev?.buried !== true;
            return (
              <span key={entry.value} className={showSep ? 'pref-nav-block' : undefined}>
                {showSep && query.length === 0 && <span className="pref-nav-sep pref-nav-label" aria-hidden="true">Advanced</span>}
                <button
                  type="button"
                  aria-current={section === entry.value ? 'true' : undefined}
                  className={
                    [
                      'pref-section',
                      section === entry.value ? 'is-current' : '',
                      entry.buried ? 'is-buried' : '',
                    ].filter(Boolean).join(' ')
                  }
                  data-testid={`pref-${entry.value}`}
                  onClick={() => onSection(entry.value)}
                >
                  <SectionGlyph name={entry.value} />
                  {entry.label}
                </button>
              </span>
            );
          })}
          {matching.length === 0 && <p className="pref-no-match">Nothing by that name.</p>}
          {/* Said once, at the foot of the categories, rather than under
              every pane where it floated over a screen of nothing. */}
          <p className="pref-footnote">Changes apply at once and are remembered.</p>
        </nav>

        {/* The window's title bar, as the main window has one: it runs the
            width of the window and moves it, the traffic lights sit on the
            categories' ground at its left, and the pane's name and Done sit
            on the lights' line over the pane, where System Settings puts its
            own. Drawn over the page, the overlay used to take the title bar
            away, and with it the only place the window could be dragged. */}
        <header className="pref-titlebar">
          <div className="pref-heading">
            <button type="button" className="pref-close"
              data-testid="settings-close" aria-label="Close settings"
              onClick={onClose}>Done</button>
          </div>
        </header>

        <div className="pref-body">
          <div className="pref-content">
            {/* The pane's name at the head of the pane, in the document's own
                face: the one place the settings borrow the page's type, so
                they read as the same app rather than as a form beside it. It
                was a caption on the title bar's line, which left the pane a
                column of rows with nothing saying what they were. */}
            <header className="pref-pane-head">
              {/* The pane's own mark, the glyph its row carries in the list,
                  drawn large in a ring of soft light: the one ornament the
                  settings allow themselves, so each pane opens on something
                  that says where you are before any of its words do. */}
              <span className="pref-pane-emblem" aria-hidden="true"><SectionGlyph name={section} /></span>
              <h2 className="settings-title">
                {section === 'plugins' && pluginDetailId ? (
                  <>
                    <button type="button" className="settings-crumb" data-testid="plugins-crumb"
                      onClick={onPluginDetailClear}>Plugins</button>
                    <span className="settings-crumb-sep" aria-hidden="true">›</span>
                    <span>{pluginDetailName ?? 'Detail'}</span>
                  </>
                ) : title}
              </h2>
              {!(section === 'plugins' && pluginDetailId) && LEADS[section] && (
                <p className="pref-pane-lead">{LEADS[section]}</p>
              )}
            </header>
            {section === 'appearance' && (
              <>
                {/* Glance surface: theme, type, width, then the CSS escape hatch.
                    Colour theming is the stylesheet path — not independent dials. */}
                <PageSpecimen widthMode={settings.widthMode} />
                <Tiles label="Theme" hint="System follows the computer between light and dark."
                  options={THEMES} value={settings.theme} art={themeArt}
                  onPick={(value) => onChange({ theme: value })} testPrefix="theme" />
                <AppIconPicker settings={settings} onChange={onChange} />
                <p className="pref-group">Document</p>
                <Slider label="Text size" hint="100% of the zoom. Command with plus and minus zoom a note as a browser does; Command-0 comes back here."
                  setting="fontSize" value={settings.fontSize}
                  format={(value) => `${value} px`} testId="setting-font-size"
                  onChange={(value) => onChange({ fontSize: value })} />
                <Slider label="Line height" setting="lineHeight" value={settings.lineHeight}
                  format={(value) => value.toFixed(2)} testId="setting-line-height"
                  onChange={(value) => onChange({ lineHeight: Number(value.toFixed(2)) })} />
                <DocumentFont settings={settings} onChange={onChange} families={families} />
                <p className="pref-group">Interface</p>
                <Slider label="Interface size" hint="The title bar, status line, panels and these settings, all in proportion. The note and the sidebar keep their own sizes."
                  setting="uiScale" value={settings.uiScale}
                  format={(value) => `${Math.round(value * 100)}%`} testId="setting-ui-scale" onRelease
                  onChange={(value) => onChange({ uiScale: Number(value.toFixed(2)) })} />
                <FamilyPicker label="Interface font" hint="Menus aside, which are the system's."
                  value={settings.uiFontFamily} families={families} none="System default"
                  onPick={(family) => onChange({ uiFontFamily: family })} testId="setting-ui-font-family" />
                <p className="pref-group">Sidebar</p>
                <Slider label="Sidebar text size" hint="The file tree, outline, search and links. Rows grow with the names."
                  setting="railFontSize" value={settings.railFontSize}
                  format={(value) => `${value} px`} testId="setting-rail-font-size"
                  onChange={(value) => onChange({ railFontSize: value })} />
                <FamilyPicker label="Sidebar font" hint="Empty sets the tree in the document's serif, as Typora's sidebar is."
                  value={settings.railFontFamily} families={families} none="Document serif"
                  onPick={(family) => onChange({ railFontFamily: family })} testId="setting-rail-font-family" />
                <Tiles label="Page width" hint="Also on the View menu."
                  options={WIDTHS} value={settings.widthMode} art={widthArt}
                  onPick={(value) => onChange({ widthMode: value })} testPrefix="width" />
                <ThemeFile settings={settings} onChange={onChange}
                  problem={themeProblem} onReload={onReloadCss} />
                <p className="pref-group">Window</p>
                <Switch
                  label="Open the rail at launch"
                  hint="Start with the file tree showing."
                  checked={settings.sidebarOnLaunch}
                  onChange={(value) => onChange({ sidebarOnLaunch: value })}
                  testId="setting-sidebar-launch"
                />
                <Switch
                  label="Keep the window on top"
                  hint="Above every other window, for writing beside something you are reading from."
                  checked={settings.alwaysOnTop}
                  onChange={(value) => onChange({ alwaysOnTop: value })}
                  testId="setting-always-on-top"
                />
                <p className="pref-group">File tree</p>
                <Choices label="Folders you are in" hint="How they stay in sight at the top of the tree as it scrolls."
                  options={HELD} value={settings.treeHeld}
                  onPick={(value) => onChange({ treeHeld: value })} testPrefix="tree-held" />
                <Switch
                  label="Show .md in the tree"
                  hint="Off leaves a note's row its name alone, which gives a deep tree in a narrow rail more room."
                  checked={settings.treeNoteExtensions}
                  onChange={(value) => onChange({ treeNoteExtensions: value })}
                  testId="setting-tree-note-extensions"
                />
              </>
            )}

            {section === 'editor' && (
              <>
                {/* Fourteen switches in a row read as one list nobody finished
                    sorting; grouped by what they act on, the eye finds the
                    group first. Web images live under Images alone. */}
                <p className="pref-group">Writing</p>
                <Switch
                  label="Check spelling"
                  hint="In a note of thousands of paragraphs, only the ones around the caret, so the whole note is never checked in one go."
                  checked={settings.spellCheck}
                  onChange={(value) => onChange({ spellCheck: value })}
                  testId="setting-spell-check"
                />
                <Switch
                  label="Close brackets and quotes"
                  hint="Typing an opening bracket writes its partner. Never inside a word, so an apostrophe stays an apostrophe."
                  checked={settings.autoPair}
                  onChange={(value) => onChange({ autoPair: value })}
                  testId="setting-auto-pair"
                />
                <Switch
                  label="Focus mode"
                  hint="Everything but the block you are writing recedes."
                  checked={settings.focusMode}
                  onChange={(value) => onChange({ focusMode: value })}
                  testId="setting-focus-mode"
                />
                <Switch
                  label="Typewriter mode"
                  hint="The line you are writing stays at the middle of the window and the page moves under it."
                  checked={settings.typewriterMode}
                  onChange={(value) => onChange({ typewriterMode: value })}
                  testId="setting-typewriter-mode"
                />
                <Switch
                  label="Task check time"
                  hint="Appends ✅ and today's date when a task is checked. Off leaves a bare tick."
                  checked={settings.todoCheckTime}
                  onChange={(value) => onChange({ todoCheckTime: value })}
                  testId="setting-todo-check-time"
                />
                <Switch
                  label="File tags"
                  hint="Chips for the tags in a note's frontmatter. Click one to open other notes that share it."
                  checked={settings.fileTags}
                  onChange={(value) => onChange({ fileTags: value })}
                  testId="setting-file-tags"
                />
                <Switch
                  label="Git changes"
                  hint="Bars beside changed blocks and marks on changed notes in the tree, in a folder under git. Off for a clean screenshot; View > Show Git Changes flips it too."
                  checked={settings.gitMarks}
                  onChange={(value) => onChange({ gitMarks: value })}
                  testId="setting-git-marks"
                />
                <Switch
                  label="Suggestions in notes"
                  hint="A faint dotted line under a few words a plugin has something to say about, such as a note named but not linked; rest the pointer on them for what to do. View > Show Suggestions in Notes flips it too."
                  checked={settings.noteMarks}
                  onChange={(value) => onChange({ noteMarks: value })}
                  testId="setting-note-marks"
                />
                <p className="pref-group">Code blocks</p>
                <Switch
                  label="Line numbers"
                  hint="The gutter is as wide as each block's own line count."
                  checked={settings.codeLineNumbers}
                  onChange={(value) => onChange({ codeLineNumbers: value })}
                  testId="setting-code-line-numbers"
                />
                <Switch
                  label="Wrap long lines"
                  hint="A line longer than its block goes on below, under its one number, instead of the block scrolling sideways. View > Wrap Lines in Code Blocks flips it too."
                  checked={settings.codeWrap}
                  onChange={(value) => onChange({ codeWrap: value })}
                  testId="setting-code-wrap"
                />
                <Switch
                  label="Indent guides"
                  hint="A rule at each tab stop of a line's indentation."
                  checked={settings.codeIndentGuides}
                  onChange={(value) => onChange({ codeIndentGuides: value })}
                  testId="setting-code-indent-guides"
                />
                <Switch
                  label="Tab markers"
                  hint="A quiet arrow on every tab character, so a Makefile or a Go file reads as structure rather than as empty gaps."
                  checked={settings.codeTabMarkers}
                  onChange={(value) => onChange({ codeTabMarkers: value })}
                  testId="setting-code-tab-markers"
                />
                <Switch
                  label="Timelines"
                  hint="Draws a timeline fence as a vertical chronology. Off leaves the fence as source."
                  checked={settings.timelines}
                  onChange={(value) => onChange({ timelines: value })}
                  testId="setting-timelines"
                />
                <Switch
                  label="Fit large diagrams to view"
                  hint="Fits wide or tall Mermaid diagrams into the page and window by default so the whole drawing shows without scrolling. Off draws every diagram at 1:1 text scale and scrolls wide ones; each diagram's Fit button can still flip its own view."
                  checked={settings.diagramFit}
                  onChange={(value) => onChange({ diagramFit: value })}
                  testId="setting-diagram-fit"
                />
                <p className="pref-group">Files</p>
                <Switch
                  label="Save automatically"
                  hint="Save on a timer after typing stops. A save is still refused if the file changed underneath it."
                  checked={settings.autoSave}
                  onChange={(value) => onChange({ autoSave: value })}
                  testId="setting-auto-save"
                />
                {settings.autoSave && (
                  <Slider label="Save after" setting="autoSaveDelayMs" value={settings.autoSaveDelayMs}
                    format={(value) => `${(value / 1000).toFixed(1)} s`} testId="setting-auto-save-delay"
                    onChange={(value) => onChange({ autoSaveDelayMs: Math.round(value) })} />
                )}
                <Choices label="Leaving a note with unsaved changes"
                  hint="When another note or file is opened over it. Saving keeps no draft behind to meet a change on disk or a quit later."
                  options={[
                    { value: 'save' as const, label: 'Save it' },
                    { value: 'ask' as const, label: 'Ask' },
                  ]}
                  value={settings.leaveUnsaved} onPick={(value) => onChange({ leaveUnsaved: value })} testPrefix="leave-unsaved" />
                <Switch
                  label="Follow changes made outside Noto"
                  hint="Another program edits the file and the note follows it, as one undoable step. A note with unsaved changes is never replaced this way: it asks."
                  checked={settings.reloadExternalChanges}
                  onChange={(value) => onChange({ reloadExternalChanges: value })}
                  testId="setting-reload-external"
                />
                <Switch
                  label="Close a note deleted on disk"
                  hint="When another program deletes the file of a note with nothing unsaved, its tab closes, with Undo in the status line. A note with unsaved changes stays open and asks."
                  checked={settings.closeRemovedNotes}
                  onChange={(value) => onChange({ closeRemovedNotes: value })}
                  testId="setting-close-removed"
                />
                <Switch
                  label="Code viewer"
                  hint="Open non-Markdown text and code files as a read-only highlighted pane. The original file is never modified."
                  checked={settings.codeViewer}
                  onChange={(value) => onChange({ codeViewer: value })}
                  testId="setting-code-viewer"
                />
              </>
            )}

            {section === 'markdown' && (
              <>
                <p className="pref-group">Substitutions</p>
                <Switch
                  label="Smart quotes"
                  hint="Straight quotes become curled ones as you type."
                  checked={settings.smartQuotes}
                  onChange={(value) => onChange({ smartQuotes: value })}
                  testId="setting-smart-quotes"
                />
                <Switch
                  label="Smart dashes"
                  hint="Two hyphens become an em dash."
                  checked={settings.smartDashes}
                  onChange={(value) => onChange({ smartDashes: value })}
                  testId="setting-smart-dashes"
                />
                <Switch
                  label="Ellipsis"
                  hint="Three full stops become one character."
                  checked={settings.smartEllipsis}
                  onChange={(value) => onChange({ smartEllipsis: value })}
                  testId="setting-smart-ellipsis"
                />
                <p className="pref-group">Syntax Typora adds</p>
                <Switch
                  label="Highlight"
                  hint="Draws ==marked text== as a highlight."
                  checked={settings.markHighlight}
                  onChange={(value) => onChange({ markHighlight: value })}
                  testId="setting-mark-highlight"
                />
                <Switch
                  label="Superscript"
                  hint="Draws ^raised^ text above the line. Off leaves the carets as characters."
                  checked={settings.markSuperscript}
                  onChange={(value) => onChange({ markSuperscript: value })}
                  testId="setting-mark-superscript"
                />
                <Switch
                  label="Subscript"
                  hint="Draws ~lowered~ text below the line. Off leaves the tildes as characters."
                  checked={settings.markSubscript}
                  onChange={(value) => onChange({ markSubscript: value })}
                  testId="setting-mark-subscript"
                />
              </>
            )}

            {section === 'images' && (
              <>
                <ImageDestination
                  value={settings.imageDestination}
                  custom={settings.imageCustomFolder}
                  onPick={(value) => onChange({ imageDestination: value })}
                />
                {settings.imageDestination === 'custom' && (
                  <ImageFolder settings={settings} onChange={onChange} />
                )}
                {settings.imageDestination === 'upload' && <ImageUploader />}
                <Switch
                  label="Escape the address"
                  hint="Percent-encode the reference, so a space or a Chinese character in a folder name still resolves. Off writes the name as it is, which other editors read too."
                  checked={settings.imageEscapeUrl}
                  onChange={(value) => onChange({ imageEscapeUrl: value })}
                  testId="setting-image-escape"
                />
                <Switch
                  label="Load images from the web"
                  hint="Off shows a placeholder for a picture on the web and leaves the note untouched."
                  checked={settings.remoteImages}
                  onChange={(value) => onChange({ remoteImages: value })}
                  testId="setting-remote-images-image-pane"
                />
                <Switch
                  label="Load web pages embedded in notes"
                  hint="A page a note embeds with <iframe>, in a sandboxed frame. Off shows a card naming the page, with a button that loads that one."
                  checked={settings.webEmbeds}
                  onChange={(value) => onChange({ webEmbeds: value })}
                  testId="setting-web-embeds"
                />
              </>
            )}

            {section === 'updates' && (
              <UpdatesPane settings={settings} onChange={onChange} />
            )}

            {section === 'shortcuts' && (
              <ShortcutsBoard mac={mac} disabled={settings.disabledShortcuts} keys={settings.shortcutKeys} plugins={pluginHotkeys}
                onChange={(change) => onChange((current) => ({ disabledShortcuts: change(current.disabledShortcuts) }))}
                onKeyChange={(change) => onChange({ shortcutKeys: change.keys, disabledShortcuts: change.disabled })}
                onShowInGuide={onShowInGuide} inGuide={inGuide} />
            )}

            {section === 'memory' && <MemoryPane />}

            {section === 'remote' && (
              <RemotePane on={settings.remoteControl} onChange={(value) => onChange({ remoteControl: value })} />
            )}
            {section === 'plugins' && plugins}
          </div>
        </div>
      </section>
    </div>
  );
}
