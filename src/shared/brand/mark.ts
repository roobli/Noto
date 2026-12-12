/**
 * Noto's mark and the three shapes drawn in its language, as geometry.
 *
 * The mark is the n of the name drawn as one ribbon that turns over at the
 * top: one leg is its front, the other its back. It is built on a 256 grid
 * from a centre line (two legs and a half circle) and a width that follows the
 * turn, so it is exact at every size and can move: shifting where the ribbon
 * is edge-on makes the turn travel along it.
 *
 * The same module draws the app icon files (`scripts/make-mark.mts`), the mark
 * in the window, and the website's pages, so none of them can drift. It is
 * plain TypeScript with no imports, which Node runs as it is.
 *
 * The three companions, each with one job in the app:
 * - the step, the n mid-stride: moving on (an update, what is new);
 * - seeds packed by the golden angle: growing (starting, a folder's notes);
 * - layers, two arches round a caret: what is kept (a note's history).
 */

export interface RibbonShape {
  /** Where along the stroke, 0 to 1, the ribbon is edge-on. */
  readonly at: number;
  /** How long the turn takes, as a share of the stroke. */
  readonly turn: number;
  /** Full width of a face. */
  readonly W: number;
  /** Radius of the arch's centre line. */
  readonly r: number;
  /** Top of the arch's centre line. */
  readonly top: number;
  /** Where the feet stand. */
  readonly foot: number;
}

export const RIBBON: RibbonShape = Object.freeze({ at: 0.47, turn: 0.28, W: 54, r: 45, top: 58, foot: 202 });

/** How far the turn travels each way while the mark breathes. */
export const RIBBON_SWAY = 0.09;

/** Width of a face where it is edge-on, so the two faces stay joined. */
const EDGE = 2.5;
/** Points along each edge of a face. Fixed, so every frame has the same commands and can be tweened. */
const SAMPLES = 72;
/** Points round a rounded foot. */
const CAP = 12;

type Point = readonly [number, number];

const fmt = (value: number, digits: number) => {
  const text = value.toFixed(digits);
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
};

/** The centre line at `u` (0 at the left foot, 1 at the right) and its direction. */
function centre(shape: RibbonShape, u: number): { point: Point; tangent: Point } {
  const cx = 128;
  const cy = shape.top + shape.r;
  const leg = shape.foot - cy;
  const arc = Math.PI * shape.r;
  const total = leg * 2 + arc;
  const s = Math.min(1, Math.max(0, u)) * total;
  if (s <= leg) return { point: [cx - shape.r, shape.foot - s], tangent: [0, -1] };
  if (s <= leg + arc) {
    const t = (s - leg) / shape.r;
    return { point: [cx - shape.r * Math.cos(t), cy - shape.r * Math.sin(t)], tangent: [Math.sin(t), -Math.cos(t)] };
  }
  return { point: [cx + shape.r, cy + (s - leg - arc)], tangent: [0, 1] };
}

/** Half the visible width at `u`: the full width times how square the face is to the eye. */
function halfWidth(shape: RibbonShape, u: number): number {
  const angle = Math.PI / 2 + Math.atan((u - shape.at) / (shape.turn * 0.25));
  return Math.max(EDGE, shape.W * Math.abs(Math.cos(angle))) / 2;
}

/** A rounded foot: half a turn round `c` from `from`, bulging along `out`. */
function foot(c: Point, from: Point, radius: number, out: Point): Point[] {
  const a0 = Math.atan2(from[1] - c[1], from[0] - c[0]);
  const mid = a0 + Math.PI / 2;
  const sign = Math.cos(mid) * out[0] + Math.sin(mid) * out[1] > 0 ? 1 : -1;
  const points: Point[] = [];
  for (let i = 1; i < CAP; i += 1) {
    const angle = a0 + (sign * Math.PI * i) / CAP;
    points.push([c[0] + radius * Math.cos(angle), c[1] + radius * Math.sin(angle)]);
  }
  return points;
}

function face(shape: RibbonShape, from: number, to: number, footAt: 'start' | 'end'): Point[] {
  const left: Point[] = [];
  const right: Point[] = [];
  for (let i = 0; i < SAMPLES; i += 1) {
    const u = from + ((to - from) * i) / (SAMPLES - 1);
    const { point, tangent } = centre(shape, u);
    const w = halfWidth(shape, u);
    const normal: Point = [-tangent[1], tangent[0]];
    left.push([point[0] + normal[0] * w, point[1] + normal[1] * w]);
    right.push([point[0] - normal[0] * w, point[1] - normal[1] * w]);
  }
  if (footAt === 'end') {
    const { point, tangent } = centre(shape, to);
    return [...left, ...foot(point, left[SAMPLES - 1]!, halfWidth(shape, to), tangent), ...right.reverse()];
  }
  const { point, tangent } = centre(shape, from);
  const round = foot(point, right[0]!, halfWidth(shape, from), [-tangent[0], -tangent[1]]);
  return [...left, ...right.reverse(), ...round];
}

const toPath = (points: readonly Point[], digits: number) =>
  `M${points.map(([x, y]) => `${fmt(x, digits)} ${fmt(y, digits)}`).join(' L')} Z`;

/** The two faces as path data on the 256 grid. Every shape gives the same commands. */
export function ribbonPaths(shape: RibbonShape = RIBBON, digits = 1): { readonly front: string; readonly back: string } {
  return {
    front: toPath(face(shape, 0, shape.at, 'start'), digits),
    back: toPath(face(shape, shape.at, 1, 'end'), digits),
  };
}

/**
 * Frames of one breath: the turn travels toward the left foot, back past its
 * rest, and home, as a ribbon moves in air. The first and last are the rest.
 */
export function ribbonBreath(frames = 9, shape: RibbonShape = RIBBON): Array<{ readonly front: string; readonly back: string }> {
  const out: Array<{ readonly front: string; readonly back: string }> = [];
  for (let i = 0; i < frames; i += 1) {
    const phase = (i / (frames - 1)) * Math.PI * 2;
    out.push(ribbonPaths({ ...shape, at: shape.at - RIBBON_SWAY * Math.sin(phase), W: shape.W + 1.5 * Math.sin(phase * 2) }));
  }
  return out;
}

/* Colourways ------------------------------------------------------------ */

export const MARK_WAYS = ['ink-ember', 'indigo-coral', 'teal-sun', 'gradient'] as const;
export type MarkWay = (typeof MARK_WAYS)[number];

export const MARK_TILES = ['light', 'dark', 'theme'] as const;
export type MarkTile = (typeof MARK_TILES)[number];

export interface MarkColours {
  readonly name: string;
  readonly note: string;
  /** The front face on a light ground. */
  readonly front: string;
  /** The front face on a dark ground, lifted so it still reads. */
  readonly frontNight: string;
  readonly back: string;
  readonly tile: string;
  readonly tileNight: string;
  /** For the gradient way: stops of each face, top to bottom. */
  readonly frontStops?: readonly [string, string];
  readonly backStops?: readonly [string, string];
}

export const MARK_COLOURS: Readonly<Record<MarkWay, MarkColours>> = Object.freeze({
  'ink-ember': {
    name: 'Ink and ember', note: 'Dark ink turning into a warm ember.',
    front: '#17171A', frontNight: '#F4F2EE', back: '#FF6B3D', tile: '#F1EFEA', tileNight: '#141416',
  },
  'indigo-coral': {
    name: 'Indigo and coral', note: 'Brighter and younger.',
    front: '#3A36E0', frontNight: '#8C89FF', back: '#FF8A65', tile: '#F3F2FF', tileNight: '#12121C',
  },
  'teal-sun': {
    name: 'Deep teal and sun', note: 'Calm and fresh.',
    front: '#0E6E6C', frontNight: '#5FD0C9', back: '#FFC145', tile: '#EEF5F3', tileNight: '#0E1615',
  },
  gradient: {
    name: 'Living gradient', note: 'Each side catching the light.',
    front: '#5A63FF', frontNight: '#7B7CFF', back: '#FF8A62', tile: '#F6F4F1', tileNight: '#131316',
    frontStops: ['#7B5CFF', '#2F6BFF'], backStops: ['#FFB38A', '#FF6A4D'],
  },
});

/** Fills for the two faces, with the gradients they need (ids prefixed so two marks on a page do not share them). */
export function markFills(way: MarkWay, night: boolean, id: string): { readonly defs: string; readonly front: string; readonly back: string } {
  const colours = MARK_COLOURS[way];
  if (!colours.frontStops || !colours.backStops) {
    return { defs: '', front: night ? colours.frontNight : colours.front, back: colours.back };
  }
  const gradient = (name: string, [a, b]: readonly [string, string]) =>
    `<linearGradient id="${id}-${name}" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  return {
    defs: gradient('front', colours.frontStops) + gradient('back', colours.backStops),
    front: `url(#${id}-front)`,
    back: `url(#${id}-back)`,
  };
}

/**
 * The app icon on the 1024 grid platforms ask for: an 824 tile with a soft
 * shadow inside the square (the macOS grid), the mark at three quarters of it.
 */
export function appIconSvg(way: MarkWay, night: boolean): string {
  const colours = MARK_COLOURS[way];
  const { front, back } = ribbonPaths(RIBBON, 2);
  const fills = markFills(way, night, 'noto');
  const tile = night ? colours.tileNight : colours.tile;
  const hairline = night ? '#FFFFFF' : '#1D1915';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    ${fills.defs}
    <linearGradient id="noto-sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity="${night ? 0.06 : 0.55}"/><stop offset="0.5" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient>
    <filter id="noto-lift" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#1D1915" flood-opacity="${night ? 0.34 : 0.24}"/></filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="${tile}" filter="url(#noto-lift)"/>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#noto-sheen)"/>
  <rect x="100.5" y="100.5" width="823" height="823" rx="184.5" fill="none" stroke="${hairline}" stroke-opacity="0.08"/>
  <g transform="translate(100 100) scale(3.21875) translate(128 130) scale(0.76) translate(-128 -130)">
    <path d="${front}" fill="${fills.front}"/>
    <path d="${back}" fill="${fills.back}"/>
  </g>
</svg>
`;
}

/* The companions --------------------------------------------------------- */

/** The step on the 256 grid: an n mid-stride, its right leg swung forward. Stroked, round ends. */
export const STEP_PATH = 'M82 206V112a46 46 0 0 1 92 0l12 70';
export const STEP_STROKE = 40;
/** The step drawn for a 16 box, to be stroked like the window's other icons. */
export const STEP_GLYPH = 'M4.5 12.75V7.5a3 3 0 0 1 6 0l1.6 4.75';

/** Layers on the 256 grid: two arches round a caret, one per version kept. */
export const LAYERS_PATHS = ['M44 214V124a84 84 0 0 1 168 0v90', 'M86 214V124a42 42 0 0 1 84 0v90', 'M128 118v96'] as const;
export const LAYERS_STROKE = 22;
/** Layers for a 16 box. */
export const LAYERS_GLYPH = 'M2.75 13.25V8a5.25 5.25 0 0 1 10.5 0v5.25M5.5 13.25V8a2.5 2.5 0 0 1 5 0v5.25M8 7.75v5.5';

export interface Seed {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/**
 * Seeds packed by the golden angle round (128, 128): small at the heart,
 * fuller outward, the way a seed head grows. The first seed is the heart.
 */
export function seeds(count: number, reach = 96, from = 5, to = 13): Seed[] {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const out: Seed[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = (i + 0.5) / count;
    const radius = reach * Math.sqrt(t);
    const angle = i * golden - Math.PI / 2;
    out.push({ x: 128 + radius * Math.cos(angle), y: 128 + radius * Math.sin(angle), r: from + (to - from) * Math.sqrt(t) });
  }
  return out;
}
