/**
 * The shared drawing stage for the guide.
 *
 * Renders the currently selected entry's hand-drawn scene (interactive table
 * sandbox for Tables, animated page or miniature-window diagram for the
 * other drawn features, or a crisp hand-drawn key card for text-only entries)
 * plus a replay control and direct live-binding key chips for every command
 * the entry covers. Never floats over the entry list: sits in its own column
 * on wide sheets and inline under the selected row on narrow sheets.
 */
import { useState } from 'react';
import type { MenuCommandV1 } from '../../shared/settings/v1/contracts';
import { displayChord } from '../../shared/shortcuts/chord';
import { chordFor, isMoved, type ShortcutKeys } from '../../shared/shortcuts/bindings';
import type { GuideEntry, GuideTry } from './entries';
import { FeatureScene } from './FeatureScene';
import { KeycapStrip } from './KeycapStrip';
import { TABLE_SCENE_IDS, TableScene, type TableSceneId } from './TableScene';

export interface GuideStageProps {
  readonly entry: GuideEntry;
  readonly mac: boolean;
  readonly commands: readonly MenuCommandV1[];
  readonly keys: ShortcutKeys;
  readonly disabled: readonly string[];
  readonly onBind: (command: MenuCommandV1, anchor: HTMLElement) => void;
  readonly onTry?: (action: GuideTry) => void;
  readonly unavailable?: (action: GuideTry) => string | null;
}

export function GuideStage({ entry, mac, commands, keys, disabled, onBind, onTry, unavailable }: GuideStageProps) {
  const [replayKey, setReplayKey] = useState(0);

  const resolvedCommands = (entry.commands ?? [])
    .map((id) => commands.find((command) => command.id === id))
    .filter((command): command is MenuCommandV1 => command !== undefined);

  const primaryCommand = resolvedCommands[0];
  const primaryChord = primaryCommand ? chordFor(primaryCommand, keys) : null;
  const primaryKeyLabel = primaryChord
    ? displayChord(primaryChord, mac)
    : (entry.keys?.[0] ?? '');
  const primaryKeyOff = primaryChord !== null && disabled.includes(primaryChord);

  const tryReason = entry.tryIt ? unavailable?.(entry.tryIt) ?? null : null;

  return (
    <aside className="guide-stage" aria-label={entry.title} data-testid="guide-stage">
      <div className="guide-stage-head">
        <h3 className="guide-stage-title">{entry.title}</h3>
        {entry.scene && (
          <button
            type="button"
            className="guide-stage-replay"
            title="Draw it again"
            onClick={() => setReplayKey((n) => n + 1)}
          >
            ↺ Again
          </button>
        )}
      </div>

      <div className="guide-stage-canvas">
        {entry.scene && TABLE_SCENE_IDS.has(entry.scene) ? (
          <TableScene
            scene={entry.scene as TableSceneId}
            mac={mac}
            commands={commands}
            keys={keys}
            disabled={disabled}
            replayKey={replayKey}
          />
        ) : entry.scene ? (
          <FeatureScene
            scene={entry.scene}
            mac={mac}
            keyLabel={primaryKeyLabel}
            keyOff={primaryKeyOff}
            replayKey={replayKey}
          />
        ) : (
          <div className="guide-key-card" data-testid="guide-key-card">
            <KeycapStrip label={primaryKeyLabel} mac={mac} off={primaryKeyOff} />
            <p className="guide-stage-caption">{entry.what}</p>
          </div>
        )}
      </div>

      {entry.needs && <p className="guide-stage-needs">{entry.needs}</p>}

      {resolvedCommands.length > 0 && (
        <div className="guide-stage-bindings">
          <p className="guide-stage-bindings-label">Shortcuts (click to change)</p>
          <ul className="guide-stage-binding-list">
            {resolvedCommands.map((command) => {
              const chord = chordFor(command, keys);
              const off = chord !== null && disabled.includes(chord);
              const moved = isMoved(command, keys);
              const label = chord ? displayChord(chord, mac) : '';
              return (
                <li key={command.id} className="guide-stage-binding-item">
                  <span className="guide-stage-binding-name">{command.label}</span>
                  {command.fixed ? (
                    <kbd className="shortcut-keys">{label}</kbd>
                  ) : (
                    <button
                      type="button"
                      className={`shortcut-chip${moved ? ' is-moved' : ''}${chord === null ? ' is-unset' : ''}`}
                      data-testid="guide-stage-chip"
                      data-command={command.id}
                      aria-label={chord ? `${command.label}: ${label}. Change the key` : `${command.label}: no key. Give it one`}
                      onClick={(event) => onBind(command, event.currentTarget)}
                    >
                      <kbd className="shortcut-keys" data-off={String(off)}>{label || 'Add a key'}</kbd>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {entry.tryIt && onTry && (
        <div className="guide-stage-try-bar">
          {tryReason ? (
            <span className="guide-stage-later">{tryReason}</span>
          ) : (
            <button
              type="button"
              className="guide-stage-try-btn"
              onClick={() => onTry(entry.tryIt!)}
            >
              Open in Noto →
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
