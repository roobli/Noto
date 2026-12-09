/**
 * Changing one command's key, where the key is shown.
 *
 * The same popover opens from Settings › Shortcuts and from the guide, so a
 * key changed in either is the same change, made the same way: press the key
 * to change, press the new chord. A chord another command holds is offered
 * to take, with that command named and left without a key; a chord the system
 * keeps, the page's own keys and a bare key that would type are refused with
 * the reason. Off and back to the menu's own key live here too.
 *
 * Anchors by command id rather than holding onto a single DOM element that
 * may detach when a row moves between keyed and unkeyed lists, and suspends
 * native menu accelerators via IPC while actively recording so bound chords
 * like ⌘B can be captured for "Take it from …" from a real keyboard.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { NOTO_SETTINGS_VERSION, type MenuCommandV1 } from '../../shared/settings/v1/contracts';
import { chordOfEvent, displayChord } from '../../shared/shortcuts/chord';
import {
  canHoldCommand, chordFor, holderOf, reservedChord, withDefaultKey, withKey, type ShortcutKeys,
} from '../../shared/shortcuts/bindings';

/** A key held by something that is not a menu command: the page's own, a plugin's, the window's. */
export interface OtherKey {
  readonly chord: string;
  readonly label: string;
  readonly owner: 'the page' | 'the window' | string;
}

export interface KeyChange {
  readonly keys: ShortcutKeys;
  readonly disabled: readonly string[];
  /** Said once, briefly, where the change was made. */
  readonly said: string;
}

export interface KeyBinderProps {
  readonly mac: boolean;
  readonly command: MenuCommandV1;
  readonly commands: readonly MenuCommandV1[];
  readonly keys: ShortcutKeys;
  readonly disabled: readonly string[];
  readonly others: readonly OtherKey[];
  /** The chip it opened from: used for initial geometry and fallback lookup. */
  readonly anchor: HTMLElement;
  /** Container to re-query `[data-command="<id>"]` inside if the original chip detaches. */
  readonly anchorScope?: HTMLElement | null;
  /** Element to focus on close if the chip is no longer connected (e.g. search field). */
  readonly fallbackFocus?: HTMLElement | null;
  readonly onChange: (change: KeyChange) => void;
  readonly onClose: () => void;
  /** Where else this command is shown, as a link at the foot. */
  readonly elsewhere?: { readonly label: string; readonly follow: () => void };
}

type Phase =
  | { readonly kind: 'idle'; readonly message?: ReactNode; readonly warn?: boolean }
  | { readonly kind: 'recording' }
  | { readonly kind: 'taking'; readonly chord: string; readonly from: MenuCommandV1 };

const WIDTH = 300;

function setCapture(capturing: boolean): void {
  const api = window.notoSettings;
  if (typeof api?.setShortcutCapture !== 'function') return;
  void api.setShortcutCapture({
    version: NOTO_SETTINGS_VERSION,
    requestId: `capture:${crypto.randomUUID()}`,
    capturing,
  }).catch(() => {});
}

export function KeyBinder(props: KeyBinderProps) {
  const {
    mac, command, commands, keys, disabled, others,
    anchor, anchorScope, fallbackFocus, onChange, onClose, elsewhere,
  } = props;
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const recorder = useRef<HTMLButtonElement>(null);
  const show = (chord: string) => displayChord(chord, mac);

  const current = chordFor(command, keys);
  const off = current !== null && disabled.includes(current);
  const moved = keys[command.id] !== undefined;

  const findLiveAnchor = (): HTMLElement | null => {
    if (anchor.isConnected) return anchor;
    const root: ParentNode = anchorScope && anchorScope.isConnected ? anchorScope : document;
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(command.id)
      : command.id.replace(/["\\]/g, '\\$&');
    const found = root.querySelector<HTMLElement>(`[data-command="${escaped}"]`);
    if (!found) return null;
    // Prefer the clickable chip button inside a row if `[data-command]` sits on the row wrapper.
    return found.matches('button') ? found : found.querySelector<HTMLElement>('button[data-testid="shortcut-chip"], button[data-testid="guide-key-chip"]') ?? found;
  };

  // Position against the live chip once when the popover opens (or changes
  // phase height while still anchored to the same connected chip). When a
  // binding edit detaches the original chip (e.g. "No key" or moving rows
  // between lists), keep the popover steady in place instead of jumping.
  useLayoutEffect(() => {
    const target = anchor.isConnected ? anchor : place === null ? findLiveAnchor() : null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const height = box.current?.offsetHeight ?? 220;
    const dialog = target.closest('[role="dialog"]')?.getBoundingClientRect();
    const minLeft = dialog ? dialog.left + 10 : 8;
    const maxLeft = (dialog ? dialog.right - 10 : window.innerWidth - 8) - WIDTH;
    const preferred = rect.left + WIDTH <= maxLeft + WIDTH ? rect.left : rect.right - WIDTH;
    const left = Math.min(Math.max(minLeft, preferred), Math.max(minLeft, maxLeft));
    const below = rect.bottom + 8;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - 8 - height) : below;
    setPlace({ left, top });
  }, [anchor, anchorScope, command.id, phase]);

  useEffect(() => { recorder.current?.focus(); }, []);

  // Suspend native menu accelerators while recording so already-bound chords
  // (like ⌘B) reach the recorder instead of executing their menu command.
  useEffect(() => {
    if (phase.kind !== 'recording') return;
    setCapture(true);
    return () => { setCapture(false); };
  }, [phase.kind]);

  const close = () => {
    onClose();
    const target = findLiveAnchor();
    if (target?.isConnected) { target.focus(); return; }
    if (fallbackFocus?.isConnected) fallbackFocus.focus();
  };

  const apply = (chord: string | null, takeFrom?: MenuCommandV1) => {
    const next = withKey(keys, commands, command.id, chord, takeFrom?.id);
    // Off belongs to the key it was pressed on: a moved command is on at its new key.
    const disabledNext = disabled.filter((held) => held !== current && held !== chord);
    const said = chord === null
      ? `${command.label} has no key now.`
      : takeFrom
        ? `${command.label} is ${show(chord)} now; ${takeFrom.label} has no key.`
        : `${command.label} is ${show(chord)} now.`;
    onChange({ keys: next, disabled: disabledNext, said });
    setPhase({ kind: 'idle', message: chord === null ? 'No key. Press above to give it one.' : <>Done: <b>{show(chord)}</b>, in the menu and the page.</> });
  };

  const consider = (chord: string) => {
    const reserved = reservedChord(chord, mac);
    if (reserved) return setPhase({ kind: 'idle', warn: true, message: <><b>{show(chord)}</b> is reserved for {reserved}. Try another.</> });
    if (!canHoldCommand(chord, mac)) {
      return setPhase({ kind: 'idle', warn: true, message: <><b>{show(chord)}</b> would type or move the caret. Add {mac ? '⌘ or ⌃' : 'Ctrl'}.</> });
    }
    if (chord === current) return setPhase({ kind: 'idle', message: <>It is <b>{show(chord)}</b> already.</> });
    const other = others.find((candidate) => candidate.chord === chord);
    if (other) {
      return setPhase({ kind: 'idle', warn: true, message: <><b>{show(chord)}</b> is {other.owner}&rsquo;s own key, for {other.label}. Try another.</> });
    }
    const holder = holderOf(chord, commands, keys, command.id);
    if (holder?.fixed) {
      return setPhase({ kind: 'idle', warn: true, message: <><b>{show(chord)}</b> stays with {holder.label}. Try another.</> });
    }
    if (holder) return setPhase({ kind: 'taking', chord, from: holder });
    apply(chord);
  };

  // While recording, every key is the new chord's, Escape excepted; otherwise Escape closes.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (phase.kind === 'recording') {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') { setPhase({ kind: 'idle' }); return; }
        const chord = chordOfEvent(event, mac);
        if (chord) consider(chord);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (box.current?.contains(target) || anchor.contains(target))) return;
      onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [anchor, onClose]);

  const defaultText = command.defaultChord ? show(command.defaultChord) : 'no key';
  const putBack = () => {
    const holder = command.defaultChord ? holderOf(command.defaultChord, commands, keys, command.id) : null;
    if (holder && !holder.fixed) { setPhase({ kind: 'taking', chord: command.defaultChord, from: holder }); return; }
    const next = withDefaultKey(keys, command.id);
    onChange({ keys: next, disabled: disabled.filter((held) => held !== current), said: `${command.label} is back to ${defaultText}.` });
    setPhase({ kind: 'idle', message: <>Back to <b>{defaultText}</b>.</> });
  };

  let message: ReactNode;
  if (phase.kind === 'recording') message = <>Esc cancels. A key needs {mac ? '⌘ or ⌃' : 'Ctrl'}, or {mac ? '⌥' : 'Alt'} with Up/Down.</>;
  else if (phase.kind === 'taking') message = <><b>{show(phase.chord)}</b> is {phase.from.label}&rsquo;s now.</>;
  else message = phase.message ?? 'Press the key above to change it. It changes in the menu, the page, Settings and the guide alike.';

  return (
    <div ref={box} className="key-binder" role="dialog" aria-modal="false" aria-label={`Key for ${command.label}`}
      data-testid="key-binder" style={place ? { left: place.left, top: place.top } : { visibility: 'hidden' }}>
      <p className="key-binder-title">{command.label}</p>
      <p className="key-binder-where">{command.menu} &middot; {defaultText} by default</p>
      <button ref={recorder} type="button" data-testid="key-binder-record"
        className={phase.kind === 'recording' ? 'key-binder-record is-recording' : 'key-binder-record'}
        aria-label={phase.kind === 'recording' ? 'Press the new keys; Escape cancels' : `Change the key, now ${current ? show(current) : 'none'}`}
        onClick={() => setPhase(phase.kind === 'recording' ? { kind: 'idle' } : { kind: 'recording' })}>
        {phase.kind === 'recording' ? 'Press the new keys…' : current ? show(current) : 'Give it a key'}
      </button>
      <p className={phase.kind === 'idle' && phase.warn ? 'key-binder-message is-warn' : 'key-binder-message'}
        data-testid="key-binder-message" aria-live="polite">{message}</p>
      <div className="key-binder-actions">
        {phase.kind === 'taking' ? (
          <>
            <button type="button" className="key-binder-action is-primary" data-testid="key-binder-take"
              onClick={() => apply(phase.chord, phase.from)}>Take it from {phase.from.label}</button>
            <button type="button" className="key-binder-action" onClick={() => setPhase({ kind: 'idle' })}>Cancel</button>
          </>
        ) : (
          <>
            {moved && <button type="button" className="key-binder-action" data-testid="key-binder-reset" onClick={putBack}>Back to {defaultText}</button>}
            {current !== null && <button type="button" className="key-binder-action" data-testid="key-binder-none" onClick={() => apply(null)}>No key</button>}
          </>
        )}
      </div>
      <div className="key-binder-foot">
        {current !== null ? (
          <label className="key-binder-switch pref-switch">
            <input type="checkbox" role="switch" data-testid="key-binder-on" checked={!off}
              onChange={(event) => {
                const on = event.target.checked;
                const next = on ? disabled.filter((held) => held !== current) : [...disabled, current];
                onChange({ keys, disabled: next, said: `${command.label} is ${on ? 'on' : 'off'} now.` });
              }} />
            <span className="pref-track" aria-hidden="true" />
            <span>{off ? 'Off' : 'On'}</span>
          </label>
        ) : <span />}
        {elsewhere && <button type="button" className="key-binder-link" onClick={() => { onClose(); elsewhere.follow(); }}>{elsewhere.label} &rarr;</button>}
      </div>
    </div>
  );
}
