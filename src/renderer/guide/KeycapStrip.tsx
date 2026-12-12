/**
 * Shallow-3D oblique hand-drawn keycaps for the guide stage.
 *
 * The one three-dimensional detail in the guide: each key is drawn as a pen
 * rectangle with quiet side and bottom walls, and its top face shifts down
 * and right when pressed. Works identically for macOS glyphs (`⌃⌘↑`) and
 * Windows/Linux names (`Ctrl+Alt+T`).
 */
import { useMemo } from 'react';
import { capWidth, capsOfLabel, penBox, penLine } from './pen';

export interface KeycapStripProps {
  /** Platform display text (`⌃⌘↑`, `Ctrl+Shift+P`), or empty for a dashed "no key" cap. */
  readonly label: string;
  readonly mac: boolean;
  /** Number of leading caps currently held down (0 = released, caps.length = all down). */
  readonly pressed?: number;
  /** Whether the binding is currently switched off in Settings. */
  readonly off?: boolean;
}

const CAP_HEIGHT = 30;
const DEPTH_X = 3.5;
const DEPTH_Y = 6;
const GAP = 8;

export function KeycapStrip({ label, mac, pressed = 0, off = false }: KeycapStripProps) {
  const caps = useMemo(() => {
    const legends = label ? capsOfLabel(label, mac) : [];
    const list = legends.length > 0 ? legends : ['no key'];
    let x = 2;
    return list.map((legend, index) => {
      const width = legends.length === 0 ? 68 : capWidth(legend);
      const item = {
        legend,
        empty: legends.length === 0,
        x,
        width,
        walls: [
          ...penLine(width, 0, width + DEPTH_X, DEPTH_Y, `k:${legend}:${index}:a`, 'is-quiet'),
          ...penLine(width, CAP_HEIGHT, width + DEPTH_X, CAP_HEIGHT + DEPTH_Y, `k:${legend}:${index}:b`, 'is-quiet'),
          ...penLine(0, CAP_HEIGHT, DEPTH_X, CAP_HEIGHT + DEPTH_Y, `k:${legend}:${index}:c`, 'is-quiet'),
          ...penLine(DEPTH_X, CAP_HEIGHT + DEPTH_Y, width + DEPTH_X, CAP_HEIGHT + DEPTH_Y, `k:${legend}:${index}:d`, 'is-quiet'),
          ...penLine(width + DEPTH_X, DEPTH_Y, width + DEPTH_X, CAP_HEIGHT + DEPTH_Y, `k:${legend}:${index}:e`, 'is-quiet'),
        ],
        top: penBox(0, 0, width, CAP_HEIGHT, `k:${legend}:${index}:top`, legends.length === 0 || off ? 'is-quiet is-dashed' : ''),
      };
      x += width + GAP;
      return item;
    });
  }, [label, mac, off]);

  const totalWidth = caps.length > 0 ? caps[caps.length - 1]!.x + caps[caps.length - 1]!.width + DEPTH_X + 4 : 80;

  return (
    <svg
      className="guide-keycaps"
      width={totalWidth}
      height={CAP_HEIGHT + DEPTH_Y + 6}
      viewBox={`0 0 ${totalWidth} ${CAP_HEIGHT + DEPTH_Y + 6}`}
      aria-hidden="true"
    >
      {caps.map((cap, index) => {
        const down = !cap.empty && !off && index < pressed;
        return (
          <g
            key={`${cap.legend}-${index}`}
            className={`guide-keycap${down ? ' is-down' : ''}${cap.empty ? ' is-empty' : ''}${off ? ' is-off' : ''}`}
            transform={`translate(${cap.x} 2)`}
          >
            {cap.walls.map((path, pathIndex) => (
              <path key={pathIndex} d={path.d} className={path.cls} />
            ))}
            <g className="guide-keycap-top">
              <rect className="guide-keycap-face" x={0.5} y={0.5} width={cap.width - 1} height={CAP_HEIGHT - 1} rx={3} />
              {cap.top.map((path, pathIndex) => (
                <path key={pathIndex} d={path.d} className={path.cls} />
              ))}
              <text className="guide-keycap-glyph" x={cap.width / 2} y={CAP_HEIGHT / 2 + 0.5}>
                {cap.legend}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}
