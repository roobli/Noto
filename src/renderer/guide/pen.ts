/**
 * Hand-drawn ink primitives for the guide's drawings.
 *
 * Every line is drawn twice with a slight bow and a small overshoot past its
 * ends, seeded from a stable string key so the strokes hold still from frame
 * to frame instead of jittering. Pure geometry, no DOM: React and SVG scenes
 * share it.
 */

export interface PenPath {
  readonly d: string;
  readonly cls: string;
}

export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashKey(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** One wandering stroke: slightly bowed, running a little past its corners. */
export function penStroke(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  random: () => number,
  wobble = 1,
): string {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const bow = Math.min(2.4, length * 0.015) * (random() * 2 - 1) * wobble;
  const ux = (x2 - x1) / length;
  const uy = (y2 - y1) / length;
  const over = Math.min(3, length * 0.028);
  const sx = x1 - ux * over * random();
  const sy = y1 - uy * over * random();
  const ex = x2 + ux * over * random();
  const ey = y2 + uy * over * random();
  const nx = -uy;
  const ny = ux;
  const jitter = () => (random() - 0.5) * 1.4 * wobble;
  const mx = (sx + ex) / 2 + nx * bow;
  const my = (sy + ey) / 2 + ny * bow;
  const fix = (value: number) => value.toFixed(1);
  return `M${fix(sx + jitter())} ${fix(sy + jitter())} Q${fix(mx)} ${fix(my)} ${fix(ex + jitter())} ${fix(ey + jitter())}`;
}

/** Two strokes for one line, as a pen goes over it twice. */
export function penLine(x1: number, y1: number, x2: number, y2: number, key: string, cls = ''): PenPath[] {
  const random = seeded(hashKey(key));
  const suffix = cls ? ` ${cls}` : '';
  return [
    { d: penStroke(x1, y1, x2, y2, random, 1), cls: `guide-pen${suffix}` },
    { d: penStroke(x1, y1, x2, y2, random, 1.45), cls: `guide-pen is-second${suffix}` },
  ];
}

/** Four double-traced lines forming an open or filled rectangle. */
export function penBox(x: number, y: number, w: number, h: number, key: string, cls = ''): PenPath[] {
  return [
    ...penLine(x, y, x + w, y, `${key}:t`, cls),
    ...penLine(x + w, y, x + w, y + h, `${key}:r`, cls),
    ...penLine(x + w, y + h, x, y + h, `${key}:b`, cls),
    ...penLine(x, y + h, x, y, `${key}:l`, cls),
  ];
}

/** A curved ink arrow from (x1, y1) through control (mx, my) to (x2, y2). */
export function penArrowPaths(
  x1: number,
  y1: number,
  mx: number,
  my: number,
  x2: number,
  y2: number,
): { readonly shaft: string; readonly head: string } {
  const angle = Math.atan2(y2 - my, x2 - mx);
  const barb = (offset: number) =>
    `M${x2.toFixed(1)} ${y2.toFixed(1)} L${(x2 - 6.5 * Math.cos(angle + offset)).toFixed(1)} ${(y2 - 6.5 * Math.sin(angle + offset)).toFixed(1)}`;
  return {
    shaft: `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
    head: `${barb(0.45)} ${barb(-0.45)}`,
  };
}

/**
 * Split a platform key label into individual keycap legends:
 * `⌃⌘↑` → ['⌃', '⌘', '↑']; `Ctrl+Alt+T` → ['Ctrl', 'Alt', 'T'].
 */
export function capsOfLabel(label: string, mac: boolean): string[] {
  const trimmed = label.trim();
  if (!trimmed) return [];
  if (mac && !trimmed.includes('+') && !trimmed.includes(' ')) {
    const caps: string[] = [];
    let index = 0;
    while (index < trimmed.length && '⌃⌥⇧⌘'.includes(trimmed[index]!)) {
      caps.push(trimmed[index]!);
      index += 1;
    }
    if (index < trimmed.length) caps.push(trimmed.slice(index));
    return caps;
  }
  if (trimmed.includes('+')) {
    // Keep a trailing literal `+` key (`Ctrl++` or `CmdOrCtrl++`).
    const parts = trimmed.endsWith('++') ? [...trimmed.slice(0, -2).split('+'), '+'] : trimmed.split('+');
    return parts.filter(Boolean);
  }
  return trimmed.split(/\s+/).filter(Boolean);
}

/** Width of one sketched keycap for its legend. */
export function capWidth(legend: string): number {
  if (legend.length <= 1) return 34;
  return Math.max(36, 16 + legend.length * 8.5);
}
